import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { v4 as uuidv4 } from 'uuid';
import type { Env } from '../env.ts';
import type { ChatMessageRequest, ChatMessageResponse, SSEEvent } from '../types';
import { draftSpecFromMessage, scoreSpec } from '../intake/scorer';
import { createProjectRecord, startProjectWorkflow } from '../services/projects';
import { callForAccount } from '../services/account-router';

export const chatRoutes = new Hono<{ Bindings: Env }>();

/** Hard ceiling for one chat turn, so a stalled provider never freezes the UI. */
const CHAT_DEADLINE_MS = 20_000;

function withDeadline<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('CHAT_DEADLINE')), ms);
    promise.then(
      (value) => { clearTimeout(timer); resolve(value); },
      (error) => { clearTimeout(timer); reject(error); },
    );
  });
}

// Legacy chat stream (SSE)
chatRoutes.post('/chat/stream', async (c) => {
  const env = c.env;
  const body = await c.req.json() as ChatMessageRequest;

  const session = await getSessionFromRequest(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const sessionId = body.session_id || uuidv4();
  const messageId = uuidv4();

  // Store user message
  await storeMessage(env, session.accountId, sessionId, {
    id: messageId,
    session_id: sessionId,
    role: 'user',
    text: body.message,
    attachments: body.attachments,
    created_at: new Date().toISOString(),
  });

  // Create SSE stream
  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();
      let eventId = 0;

      const sendEvent = (event: string, data: unknown) => {
        eventId++;
        const sseData = `id: ${eventId}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
        controller.enqueue(encoder.encode(sseData));
      };

      sendEvent('status', { text: 'Thinking…', stage: 'intake' });

      // Classify message (chat vs build vs other)
      const taskType = await classifyMessage(env, body.message);

      if (taskType === 'chat') {
        try {
          let streamed = false;
          const result = await withDeadline(
            callForAccount(env, session.accountId, body.message, 'ar', 'chat', (delta) => {
              if (!delta) return;
              streamed = true;
              sendEvent('delta', { text: delta });
            }),
            CHAT_DEADLINE_MS,
          );
          const text = String(result.response).trim();
          if (!text) throw new Error('Empty model response');
          await storeMessage(env, session.accountId, sessionId, {
            id: uuidv4(), session_id: sessionId, role: 'assistant', text,
            created_at: new Date().toISOString(),
          });
          if (!streamed) sendEvent('delta', { text });
          sendEvent('done', {
            state: 'completed',
            outcome: 'chat_response',
            session_id: sessionId,
            provider: result.provider ?? null,
            model: result.model ?? null,
            latency_ms: result.usage?.latency_ms ?? null,
          });
        } catch (error) {
          const isArabic = /[\u0600-\u06ff]/u.test(body.message);
          const timedOut = (error as Error)?.message === 'CHAT_DEADLINE';
          const failed = !timedOut && /failed:/.test(String((error as Error)?.message ?? ''));
          sendEvent('error', {
            code: timedOut ? 'MODEL_TIMEOUT' : failed ? 'MODEL_FAILED' : 'MODEL_UNAVAILABLE',
            message: timedOut
              ? (isArabic
                ? 'استغرق المزود وقتاً طويلاً ولم يُكمل الرد. حاول مرة أخرى أو اربط مزوداً أسرع.'
                : 'The provider took too long and did not finish. Try again or connect a faster provider.')
              : failed
                ? (isArabic
                  ? 'المزود متصل لكنه لم يُكمل الرد الآن. تحقق من اتصالك أو جرّب مزوداً آخر.'
                  : 'The provider is connected but did not complete the reply. Check your connection or try another provider.')
                : (isArabic
                  ? 'لا يوجد مزود نموذج متصل بعد. اضغط زر «المزودون» أعلى الصفحة وألصق مفتاحك، أو اضبط SENSENOVA_API_KEY على الخادم، ثم أعد المحاولة.'
                  : 'No model provider is connected yet. Open “Providers” at the top of the page and paste your key, or set SENSENOVA_API_KEY on the server, then try again.'),
          });
          sendEvent('done', {
            state: 'failed',
            outcome: timedOut ? 'provider_timeout' : failed ? 'provider_failed' : 'provider_unavailable',
            session_id: sessionId,
          });
        }
      } else {
        // CEO intake: deterministic completeness score against the checklist.
        const spec = draftSpecFromMessage(body.message);
        const intake = scoreSpec(spec);

        if (intake.decision === 'start') {
          const project = await createProjectRecord(env, session.accountId, spec);
          const workflowInstanceId = await startProjectWorkflow(env, project, spec);

          sendEvent('summary_card', {
            score: intake.score,
            project_id: project.id,
            summary_ar: intake.summary_ar,
            summary_en: intake.summary_en,
            cancel_window_seconds: 60,
          });
          await storeMessage(env, session.accountId, sessionId, {
            id: uuidv4(),
            session_id: sessionId,
            role: 'assistant',
            text: `${intake.summary_ar} بدأت المهمة.`,
            created_at: new Date().toISOString(),
          });
          sendEvent('delta', { text: `${intake.summary_ar}\nبدأت المهمة: ${project.id}` });
          sendEvent('done', {
            state: 'started',
            outcome: 'work_started',
            project_id: project.id,
            workflow_instance_id: workflowInstanceId,
          });
        } else {
          sendEvent('question_card', {
            score: intake.score,
            decision: intake.decision,
            questions: intake.questions,
            round: intake.round,
            spec,
          });
          await storeMessage(env, session.accountId, sessionId, {
            id: uuidv4(),
            session_id: sessionId,
            role: 'assistant',
            text: intake.summary_ar,
            created_at: new Date().toISOString(),
          });
          sendEvent('delta', { text: intake.summary_ar });
          sendEvent('done', {
            state: 'awaiting_input',
            outcome: 'intake_questions',
            score: intake.score,
            questions: intake.questions,
            spec,
            round: intake.round,
          });
        }
      }

      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    },
  });
});

// Unified messages endpoint
chatRoutes.post('/messages', async (c) => {
  const env = c.env;
  const body = await c.req.json() as ChatMessageRequest;

  const session = await getSessionFromRequest(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const sessionId = body.session_id || uuidv4();
  const messageId = uuidv4();

  // Store user message
  await storeMessage(env, session.accountId, sessionId, {
    id: messageId,
    session_id: sessionId,
    role: 'user',
    text: body.message,
    attachments: body.attachments,
    created_at: new Date().toISOString(),
  });

  // Classify and route
  const taskType = await classifyMessage(env, body.message);

  if (taskType === 'chat') {
    // Handle as chat - stream response
    return handleChatResponse(c, env, session, sessionId, body.message);
  } else {
    // Start a job
    const jobId = uuidv4();
    await env.CACHE_KV.put(`job:${jobId}`, JSON.stringify({
      sessionId,
      accountId: session.accountId,
      task: body.message,
      type: taskType,
      status: 'queued',
      createdAt: new Date().toISOString(),
    }), { expirationTtl: 86400 * 7 });

    // Trigger workflow
    // In real implementation, this would start the ProjectWorkflow

    return c.json({
      message_id: messageId,
      session_id: sessionId,
      job_id: jobId,
      task_type: taskType,
      status: 'queued',
    }, 202);
  }
});

// Get history
chatRoutes.get('/history/:sessionId', async (c) => {
  const env = c.env;
  const session = await getSessionFromRequest(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const sessionId = c.req.param('sessionId');
  const messages = await getMessages(env, session.accountId, sessionId);

  return c.json({ messages });
});

// List sessions
chatRoutes.get('/sessions', async (c) => {
  const env = c.env;
  const session = await getSessionFromRequest(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const sessions = await getSessions(env, session.accountId);
  return c.json({ sessions });
});

async function handleChatResponse(c: any, env: Env, session: any, sessionId: string, message: string) {
  const stream = new ReadableStream({
    async start(controller) {
      const encoder = new TextEncoder();
      let eventId = 0;

      const sendEvent = (event: string, data: unknown) => {
        eventId++;
        const sseData = `id: ${eventId}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
        controller.enqueue(encoder.encode(sseData));
      };

      // Only real provider output counts as a successful chat response.
      let response: string;
      let callMeta: Record<string, unknown> | null = null;
      let streamed = false;
      try {
        const result = await withDeadline(
          callForAccount(env, session.accountId, message, 'ar', 'chat', (delta) => {
            if (!delta) return;
            streamed = true;
            sendEvent('delta', { text: delta });
          }),
          CHAT_DEADLINE_MS,
        );
        response = String(result.response).trim();
        if (!response) throw new Error('Empty model response');
        callMeta = {
          provider: result.provider ?? null,
          model: result.model ?? null,
          latency_ms: result.usage?.latency_ms ?? null,
        };
      } catch (error) {
        const timedOut = (error as Error)?.message === 'CHAT_DEADLINE';
        const failed = !timedOut && /failed:/.test(String((error as Error)?.message ?? ''));
        const isArabic = /[\u0600-\u06ff]/u.test(message);
        sendEvent('error', {
          code: timedOut ? 'MODEL_TIMEOUT' : failed ? 'MODEL_FAILED' : 'MODEL_UNAVAILABLE',
          message: timedOut
            ? (isArabic
              ? 'استغرق المزود وقتاً طويلاً ولم يُكمل الرد. حاول مرة أخرى أو اربط مزوداً أسرع.'
              : 'The provider took too long and did not finish. Try again or connect a faster provider.')
            : failed
              ? (isArabic
                ? 'المزود متصل لكنه لم يُكمل الرد الآن. تحقق من اتصالك أو جرّب مزوداً آخر.'
                : 'The provider is connected but did not complete the reply. Check your connection or try another provider.')
              : generateChatResponse(message),
        });
        sendEvent('done', {
          state: 'failed',
          outcome: timedOut ? 'provider_timeout' : failed ? 'provider_failed' : 'provider_unavailable',
          session_id: sessionId,
        });
        controller.close();
        return;
      }

      // Stream response (deltas already sent when the provider streams)
      if (!streamed) sendEvent('delta', { text: response });

      // Store assistant message
      const assistantMessageId = uuidv4();
      await storeMessage(env, session.accountId, sessionId, {
        id: assistantMessageId,
        session_id: sessionId,
        role: 'assistant',
        text: response,
        created_at: new Date().toISOString(),
      });

      sendEvent('done', { state: 'completed', outcome: 'chat_response', ...(callMeta ?? {}) });
      controller.close();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache',
      'Connection': 'keep-alive',
    },
  });
}

function generateChatResponse(message: string): string {
  return /[\u0600-\u06ff]/u.test(message)
    ? 'لا يوجد مزود نموذج متصل بعد. اضغط زر «المزودون» أعلى الصفحة وألصق مفتاحك ثم أعد المحاولة.'
    : 'No model provider is connected yet. Open “Providers” at the top of the page, paste your key, then try again.';
}

async function classifyMessage(env: Env, message: string): Promise<string> {
  // Simplified classification - in production would use the CEO intake module
  const lower = message.toLowerCase();

  const buildKeywords = ['بناء', 'ابن', 'إنشاء', 'انشاء', 'موقع', 'تطبيق', 'صمم', 'صمّم', 'build', 'create', 'website', 'app', 'api', 'automation'];
  const extendKeywords = ['توسيع', 'إضافة', 'اضافة', 'ميزة', 'إصلاح', 'اصلح', 'extend', 'add', 'feature', 'fix', 'bug'];
  const cleanCodeKeywords = ['تنظيف', 'إعادة هيكلة', 'اعادة هيكلة', 'refactor', 'clean code'];
  const cleanDataKeywords = ['تنظيف البيانات', 'تحليل البيانات', 'تحليل', 'clean data', 'analyze', 'csv', 'excel'];

  const hasKeyword = (keyword: string) => new RegExp(`(?:^|[^\\p{L}\\p{N}_])${keyword}(?=$|[^\\p{L}\\p{N}_])`, 'u').test(lower);
  if (buildKeywords.some(hasKeyword)) return 'build_new';
  if (extendKeywords.some(hasKeyword)) return 'extend';
  if (cleanCodeKeywords.some(hasKeyword)) return 'clean_code';
  if (cleanDataKeywords.some(hasKeyword)) return 'clean_data';

  return 'chat';
}

async function storeMessage(env: Env, accountId: string, sessionId: string, message: any): Promise<void> {
  const key = `messages:${accountId}:${sessionId}`;
  const existing = await env.CACHE_KV.get(key, 'json') as any[] || [];
  existing.push(message);
  // Keep last 100 messages
  const trimmed = existing.slice(-100);
  await env.CACHE_KV.put(key, JSON.stringify(trimmed), { expirationTtl: 86400 * 30 });

  // Also store in D1. The KV copy above is the history the app reads; the D1 row
  // is a durable mirror for reporting. A local database without its migrations
  // must not turn a normal chat turn into a 500, so a mirror failure is logged
  // and the conversation continues.
  try {
    await env.DB.prepare(`
      INSERT INTO messages (id, session_id, role, text, attachments, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).bind(
      message.id,
      sessionId,
      message.role,
      message.text,
      message.attachments ? JSON.stringify(message.attachments) : null,
      message.created_at
    ).run();
  } catch (error) {
    console.error('[chat] D1 message mirror failed; history stays in KV', error);
  }
}

async function getMessages(env: Env, accountId: string, sessionId: string): Promise<any[]> {
  const key = `messages:${accountId}:${sessionId}`;
  const messages = await env.CACHE_KV.get(key, 'json') as any[] || [];
  return messages;
}

async function getSessions(env: Env, accountId: string): Promise<any[]> {
  const key = `sessions:${accountId}`;
  const sessions = await env.CACHE_KV.get(key, 'json') as any[] || [];
  return sessions;
}

async function getSessionFromRequest(c: any): Promise<any | null> {
  const authHeader = c.req.header('Authorization');
  const sessionToken = c.req.header('X-Session-Token') || c.req.query('session');

  let token = sessionToken;
  if (!token && authHeader?.startsWith('Bearer ')) {
    token = authHeader.slice(7);
  }

  if (!token) return null;

  try {
    const { payload } = await (await import('jose')).jwtVerify(token, new TextEncoder().encode(c.env.JWT_SECRET));
    return payload;
  } catch {
    const sessionData = await c.env.CACHE_KV.get(`session:${token}`, 'json');
    return sessionData;
  }
}
