import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Hono } from 'hono';
import { chatRoutes } from '../src/routes/chat';
import { callForAccount } from '../src/services/account-router';
import { draftSpecFromMessage, scoreSpec } from '../src/intake/scorer';
import type { Env } from '../src/env';

vi.mock('../src/services/account-router', () => ({ callForAccount: vi.fn() }));

function setup() {
  const entries = new Map<string, unknown>([['session:test', { accountId: 'acc_test' }]]);
  const db = { bind: vi.fn(), run: vi.fn(async () => ({ success: true })) };
  db.bind.mockReturnValue(db);
  const env = {
    CACHE_KV: {
      get: vi.fn(async (key: string) => entries.get(key) ?? null),
      put: vi.fn(async (key: string, value: string) => { entries.set(key, JSON.parse(value)); }),
    },
    DB: { prepare: vi.fn(() => db) },
  } as unknown as Env;
  const app = new Hono<{ Bindings: Env }>();
  app.route('/api/v1', chatRoutes);
  const post = (message: string, endpoint = '/chat/stream', authenticated = true) => app.fetch(
    new Request(`http://localhost/api/v1${endpoint}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(authenticated ? { 'X-Session-Token': 'test' } : {}) },
      body: JSON.stringify({ message, session_id: 'conversation' }),
    }), env,
  );
  return { post, entries };
}

beforeEach(() => vi.resetAllMocks());

describe('Unicode chat transport (mocked provider, not live model verification)', () => {
  it.each([
    ['مرحبا، كيف حالك؟', 'مرحباً! كيف أساعدك؟'],
    ['Hello, how are you?', 'Hello! How can I help?'],
    ['Bonjour, parlez-vous français ?', 'Bonjour ! Oui, je parle français.'],
    ['こんにちは、日本語で話せますか？', 'はい、日本語でお話しできます。'],
    ['I am happy today', 'That is wonderful!'],
  ])('forwards and preserves %s', async (message, reply) => {
    vi.mocked(callForAccount).mockResolvedValue({ response: reply } as never);
    const { post, entries } = setup();
    const response = await post(message);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain('charset=utf-8');
    const stream = await response.text();
    expect(callForAccount).toHaveBeenCalledWith(expect.anything(), 'acc_test', message, 'ar', 'chat', expect.any(Function));
    expect(stream).toContain(JSON.stringify({ text: reply }));
    expect(stream).not.toContain('event: error');
    expect(entries.get('messages:acc_test:conversation')).toEqual(expect.arrayContaining([
      expect.objectContaining({ role: 'user', text: message }),
      expect.objectContaining({ role: 'assistant', text: reply }),
    ]));
  });

  it.each(['/chat/stream', '/messages'])('reports provider failure honestly at %s', async (endpoint) => {
    vi.mocked(callForAccount).mockRejectedValue(new Error('offline'));
    const { post, entries } = setup();
    const stream = await (await post('مرحبا', endpoint)).text();
    expect(stream).toContain('MODEL_UNAVAILABLE');
    expect(stream).toContain('لا يوجد مزود نموذج متصل');
    expect(stream).toContain('"state":"failed"');
    expect(stream).not.toContain('"state":"completed"');
    expect(entries.get('messages:acc_test:conversation')).toHaveLength(1);
  });

  it('does not call a provider without authentication', async () => {
    const { post } = setup();
    expect((await post('Hello', '/chat/stream', false)).status).toBe(401);
    expect(callForAccount).not.toHaveBeenCalled();
  });

  it('keeps Arabic intake text readable', () => {
    const result = scoreSpec(draftSpecFromMessage('Build a website'));
    expect(result.questions[0].prompt_ar).toContain('المستخدمون');
    expect(result.summary_ar).toContain('درجة الاكتمال');
    expect(JSON.stringify(result)).not.toMatch(/[╪┘]/u);
  });

  it('ends the interview at the last round with recorded assumptions', () => {
    const result = scoreSpec(draftSpecFromMessage('Build a website'), 3);
    expect(result.decision).toBe('start');
    expect(result.questions).toHaveLength(0);
    expect(result.assumptions.length).toBeGreaterThan(0);
    expect(result.assumptions.every((item) => item.startsWith('assumed:'))).toBe(true);
  });
});
