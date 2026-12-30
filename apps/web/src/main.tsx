import React from 'react';
import ReactDOM from 'react-dom/client';
import { create } from 'zustand';
import { Sparkles, ArrowUp, Plus, Globe2, Sun, Moon, Command, Code2, Layers3, Wand2, MessageSquare, ShieldCheck, Plug, X, ExternalLink } from 'lucide-react';
import './index.css';
import './providers.css';
import './design.css';
import { LOCALES, localeDir, translate, type Locale } from './i18n';

const STORED_LOCALE = (typeof localStorage !== 'undefined' ? localStorage.getItem('osw_locale') : null) as Locale | null;

interface Message {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
}

interface ChatState {
  messages: Message[];
  language: Locale;
  theme: 'dark' | 'light';
  status: 'idle' | 'think' | 'build' | 'err';
  busy: boolean;
  addMessage: (message: Message) => void;
  updateMessage: (id: string, text: string) => void;
  clearMessages: () => void;
  setBusy: (busy: boolean) => void;
  setStatus: (status: ChatState['status']) => void;
  setLanguage: (language: Locale) => void;
  toggleTheme: () => void;
}

const useChatStore = create<ChatState>((set) => ({
  messages: [],
  language: STORED_LOCALE && LOCALES.some((entry) => entry.id === STORED_LOCALE) ? STORED_LOCALE : 'ar',
  theme: 'dark',
  status: 'idle',
  busy: false,
  addMessage: (message) => set((state) => ({ messages: [...state.messages, message] })),
  updateMessage: (id, text) => set((state) => ({
    messages: state.messages.map((message) => (message.id === id ? { ...message, text } : message)),
  })),
  clearMessages: () => set({ messages: [] }),
  setBusy: (busy) => set({ busy }),
  setStatus: (status) => set({ status }),
  setLanguage: (language) => {
    if (typeof localStorage !== 'undefined') localStorage.setItem('osw_locale', language);
    set({ language });
  },
  toggleTheme: () => set((state) => ({ theme: state.theme === 'dark' ? 'light' : 'dark' })),
}));

interface IntakeOption {
  value: string;
  label_ar: string;
  label_en: string;
  recommended?: boolean;
  reason?: string;
}

interface IntakeQuestion {
  id: string;
  field: string;
  prompt_ar: string;
  prompt_en: string;
  options: IntakeOption[];
}

interface DraftSpec {
  id: string;
  type: string;
  goal: string;
  users: string;
  features: string[];
  out_of_scope: string[];
  platform: string;
  project_type: string;
  data_sources: string[];
  auth_roles: string[];
  design_preferences: string[];
  languages: string[];
  integrations: string[];
  deployment_target: string;
  success_criteria: string[];
  confidential: boolean;
  private_repo: boolean;
  created_at: string;
}

interface PlanTaskView {
  id: string;
  team: string;
  title: string;
  size: string;
  dependencies: string[];
  platform: string;
  acceptance_tests: Array<{ id: string; description: string; command: string }>;
}

interface ConnectionRow {
  platform: string;
  required: boolean;
  reason: string;
  needs_card: boolean;
  free_tier: string;
  scopes: string[];
  status: string;
}

interface PlanView {
  project_id: string;
  tasks: PlanTaskView[];
  active_teams: string[];
  skipped_teams: string[];
  eta_hours: number;
  critical_path: string[];
  connection_plan: {
    platforms: ConnectionRow[];
    skipped?: Array<{ platform: string; reason: string; needs_card: boolean }>;
  };
}

type ConnectionMode = { kind: 'url'; url: string } | { kind: 'api_key'; keyUrl?: string } | { kind: 'browser'; url: string } | { kind: 'note'; text: string };

interface GatewayStatus {
  gateway: string;
  connected: boolean;
  source: 'account' | 'server' | null;
  key_env: string | null;
  key_url: string | null;
  signup_url: string | null;
  connectable: boolean;
  dynamic: boolean;
  model_count: number;
  base_url: string;
  requires_base_url: boolean;
  ready: boolean;
}

interface ProviderLane {
  id: 'chat' | 'work' | 'company';
  tier: string;
  connected: boolean;
  serving: string | null;
  source: string | null;
  gateways: GatewayStatus[];
}

interface ProviderRow {
  id: string;
  name: string;
  connected: boolean;
  lanes: ProviderLane[];
}

interface ProjectRow {
  id: string;
  type: string;
  state: string;
  created_at: string;
}

/**
 * Interactive 3D hero: three stacked planes (idea, spec, plan) that tilt with
 * the pointer and separate on hover. Pure CSS transforms, no WebGL, so it stays
 * calm and cheap on low-end devices.
 */
function Hero3D({ labels }: { labels: [string, string, string] }) {
  const [tilt, setTilt] = React.useState({ x: -16, y: 18 });
  const frame = React.useRef<number | null>(null);

  const move = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    const px = (event.clientX - rect.left) / rect.width - 0.5;
    const py = (event.clientY - rect.top) / rect.height - 0.5;
    if (frame.current) cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => setTilt({ x: -16 - py * 16, y: 18 + px * 24 }));
  };

  return (
    <div
      className="hero3d"
      onPointerMove={move}
      onPointerLeave={() => setTilt({ x: -16, y: 18 })}
      style={{ '--tilt-x': `${tilt.x}deg`, '--tilt-y': `${tilt.y}deg` } as React.CSSProperties}
      aria-hidden="true"
    >
      <div className="hero3d-stage">
        {labels.map((label, index) => (
          <div key={label} className={`hero3d-layer layer-${index + 1}`}>
            <span className="hero3d-dot" />
            <span className="hero3d-label">{label}</span>
          </div>
        ))}
      </div>
      <span className="hero3d-floor" />
    </div>
  );
}

function ParticleField({ state }: { state: ChatState['status'] }) {  return (
    <div className={`particle-field particle-${state}`} aria-hidden="true">
      {Array.from({ length: window.innerWidth < 768 ? 90 : 190 }).map((_, i) => (
        <span
          key={i}
          className="particle"
          style={{
            left: `${(i * 37) % 100}%`,
            top: `${(i * 53) % 100}%`,
            animationDelay: `${(i % 20) * 0.15}s`,
          }}
        />
      ))}
    </div>
  );
}

// A session token is only reused after the server accepts it. A stale token
// (for example after the local server reset its state) is replaced instead of
// turning every request into a 401.
let sessionCache: { token: string; checkedAt: number } = { token: '', checkedAt: 0 };
const SESSION_RECHECK_MS = 30_000;

async function createSessionToken(): Promise<string> {
  try {
    const response = await fetch('/api/v1/auth/dev-session', { method: 'POST' });
    if (!response.ok) return '';
    const data = await response.json();
    const token = data.session_token || '';
    if (token) localStorage.setItem('osv_session', token);
    return token;
  } catch {
    return '';
  }
}

async function ensureSessionToken(): Promise<string> {
  const now = Date.now();
  if (sessionCache.token && now - sessionCache.checkedAt < SESSION_RECHECK_MS) {
    return sessionCache.token;
  }

  const existing = localStorage.getItem('osv_session');
  if (existing) {
    try {
      const check = await fetch('/api/v1/auth/me', { headers: { 'X-Session-Token': existing } });
      if (check.ok) {
        sessionCache = { token: existing, checkedAt: now };
        return existing;
      }
    } catch {
      // Offline: fall through and try to mint a session.
    }
    localStorage.removeItem('osv_session');
  }

  const token = await createSessionToken();
  sessionCache = { token, checkedAt: token ? now : 0 };
  return token;
}

function forgetSession() {
  sessionCache = { token: '', checkedAt: 0 };
  localStorage.removeItem('osv_session');
}

/** Authenticated fetch that replaces a rejected session once and retries. */
async function authedFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('X-Session-Token', await ensureSessionToken());
  const response = await fetch(path, { ...init, headers });
  if (response.status !== 401) return response;
  forgetSession();
  headers.set('X-Session-Token', await ensureSessionToken());
  return fetch(path, { ...init, headers });
}

function parseSseBlock(block: string): { event: string; data: any } | null {
  let event = 'message';
  const dataLines: string[] = [];
  for (const line of block.split('\n')) {
    if (line.startsWith('event:')) event = line.slice(6).trim();
    else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
  }
  if (dataLines.length === 0) return null;
  const raw = dataLines.join('\n');
  try {
    return { event, data: JSON.parse(raw) };
  } catch {
    return { event, data: { text: raw } };
  }
}

async function streamChat(
  message: string,
  conversationId: string,
  onEvent: (event: string, data: any) => void,
): Promise<void> {
  // A stalled stream must never leave the composer thinking forever.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);

  try {
    const response = await authedFetch('/api/v1/chat/stream', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message, session_id: conversationId }),
      signal: controller.signal,
    });

    if (!response.ok) {
      // Surface the server's own message; "HTTP 500" alone tells the person nothing.
      let detail = '';
      try {
        const body = await response.json();
        detail = body?.message || body?.error || '';
      } catch {
        detail = '';
      }
      throw new Error(detail || `HTTP ${response.status}`);
    }
    if (!response.body) throw new Error('No response body');

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';

    const flush = (final = false) => {
      let index = buffer.indexOf('\n\n');
      while (index >= 0) {
        const block = buffer.slice(0, index);
        buffer = buffer.slice(index + 2);
        const parsed = parseSseBlock(block);
        if (parsed) onEvent(parsed.event, parsed.data);
        index = buffer.indexOf('\n\n');
      }
      if (final && buffer.trim()) {
        const parsed = parseSseBlock(buffer);
        if (parsed) onEvent(parsed.event, parsed.data);
        buffer = '';
      }
    };

    while (true) {
      const { done, value: chunk } = await reader.read();
      buffer += decoder.decode(chunk, { stream: true });
      flush(false);
      if (done) break;
    }
    flush(true);
  } catch (error) {
    if ((error as Error)?.name === 'AbortError') throw new Error('timeout');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

function App() {
  const state = useChatStore();
  const [text, setText] = React.useState('');
  const [sse, setSse] = React.useState<EventSource | null>(null);
  const chatEndRef = React.useRef<HTMLDivElement>(null);
  // The conversation survives a reload: the id is kept locally and the worker
  // stores the turns under it in KV.
  const [conversationId, setConversationId] = React.useState<string>(() => {
    const stored = localStorage.getItem('osw_conversation');
    if (stored) return stored;
    const fresh = crypto.randomUUID();
    localStorage.setItem('osw_conversation', fresh);
    return fresh;
  });
  const [query, setQuery] = React.useState('');

  const [originMessage, setOriginMessage] = React.useState('');
  const [questions, setQuestions] = React.useState<IntakeQuestion[]>([]);
  const [draftSpec, setDraftSpec] = React.useState<DraftSpec | null>(null);
  const [answers, setAnswers] = React.useState<Record<string, string>>({});
  const [round, setRound] = React.useState(0);
  const [intakeScore, setIntakeScore] = React.useState<number | null>(null);
  const [assumptions, setAssumptions] = React.useState<string[]>([]);
  const [projectId, setProjectId] = React.useState('');
  const [gateOpen, setGateOpen] = React.useState(false);
  const [editMode, setEditMode] = React.useState(false);
  const [editGoal, setEditGoal] = React.useState('');
  const [editUsers, setEditUsers] = React.useState('');
  const [editFeatures, setEditFeatures] = React.useState('');
  const [plan, setPlan] = React.useState<PlanView | null>(null);
  const [startingBuild, setStartingBuild] = React.useState(false);
  const [connectionModes, setConnectionModes] = React.useState<Record<string, ConnectionMode>>({});
  const [apiKeys, setApiKeys] = React.useState<Record<string, string>>({});
  const [notice, setNotice] = React.useState('');

  // Model providers: the real routing list, with its connection state.
  const [providers, setProviders] = React.useState<ProviderRow[]>([]);
  const [providersOpen, setProvidersOpen] = React.useState(false);
  const [vaultAvailable, setVaultAvailable] = React.useState<boolean | null>(null);
  const [providerNotice, setProviderNotice] = React.useState('');
  const [keyDrafts, setKeyDrafts] = React.useState<Record<string, string>>({});
  const [connectingId, setConnectingId] = React.useState('');

  const loadProviders = React.useCallback(async () => {
    try {
      const response = await authedFetch('/api/v1/connections/providers');
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = await response.json();
      setProviders((data.providers ?? []) as ProviderRow[]);
      setVaultAvailable(Boolean(data.vault_available));
    } catch {
      setProviders([]);
      setProviderNotice(state.language === 'ar'
        ? 'تعذّر تحميل حالة المزودين الآن.'
        : 'Could not load provider status right now.');
    }
  }, [state.language]);

  React.useEffect(() => {
    void loadProviders();
  }, [loadProviders]);

  const connectProvider = async (id: string) => {
    const apiKey = (keyDrafts[id] ?? '').trim();
    if (!apiKey) return;
    setConnectingId(id);
    setProviderNotice('');
    try {
      const response = await authedFetch(`/api/v1/connections/${id}/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ api_key: apiKey }),
      });
      const data = await response.json().catch(() => ({} as { message?: string }));
      if (!response.ok) throw new Error(data.message || `HTTP ${response.status}`);
      setKeyDrafts((prev) => ({ ...prev, [id]: '' }));
      setProviderNotice(state.language === 'ar'
        ? `تم ربط ${id} بنجاح.`
        : `${id} connected successfully.`);
      await loadProviders();
    } catch (error) {
      setProviderNotice((error as Error).message);
    } finally {
      setConnectingId('');
    }
  };

  const disconnectProvider = async (id: string) => {
    try {
      const response = await authedFetch(`/api/v1/connections/${id}`, { method: 'DELETE' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setProviderNotice(state.language === 'ar' ? `تم فصل ${id}.` : `${id} disconnected.`);
      await loadProviders();
    } catch (error) {
      setProviderNotice((error as Error).message);
    }
  };

  const connectedProviders = providers.filter((provider) => provider.connected).length;
  // Every gateway reachable through OS_V1, deduplicated across the lanes, so a
  // key can be added for any provider, not just the first one in a lane.
  const allGateways = React.useMemo(() => {
    const map = new Map<string, GatewayStatus>();
    for (const provider of providers) {
      for (const lane of provider.lanes) {
        for (const gateway of lane.gateways) {
          if (!map.has(gateway.gateway)) map.set(gateway.gateway, gateway);
        }
      }
    }
    return [...map.values()];
  }, [providers]);

  const t = React.useCallback(
    (key: string, vars?: Record<string, string | number>) => translate(state.language, key, vars),
    [state.language],
  );

  const [projects, setProjects] = React.useState<ProjectRow[]>([]);

  const loadProjects = React.useCallback(async () => {
    try {
      const response = await authedFetch('/api/v1/projects');
      if (!response.ok) return;
      const data = await response.json();
      setProjects((data.projects ?? []) as ProjectRow[]);
    } catch {
      // The sidebar list is a convenience; chat keeps working without it.
    }
  }, []);

  React.useEffect(() => {
    void loadProjects();
  }, [loadProjects]);

  // Restore the last turns of this conversation after a reload.
  React.useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const response = await authedFetch(`/api/v1/chat/history/${conversationId}`);
        if (!response.ok) return;
        const data = await response.json();
        const list = (data.messages ?? []) as Array<{ id?: string; role?: string; text?: string }>;
        if (cancelled || list.length === 0) return;
        if (useChatStore.getState().messages.length > 0) return;
        for (const item of list) {
          if ((item.role === 'user' || item.role === 'assistant') && item.text) {
            useChatStore.getState().addMessage({
              id: item.id ?? crypto.randomUUID(),
              role: item.role,
              text: item.text,
            });
          }
        }
      } catch {
        // History is a convenience; the chat works without it.
      }
    })();
    return () => { cancelled = true; };
  }, [conversationId]);

  const openProject = async (id: string) => {
    try {
      const response = await authedFetch(`/api/v1/projects/${id}/plan`);
      if (!response.ok) return;
      const data = await response.json();
      setProjectId(id);
      setPlan(data.plan as PlanView);
      setQuestions([]);
      setGateOpen(false);
      setOriginMessage(id.slice(0, 8));
    } catch {
      // The plan may not exist yet; nothing to open.
    }
  };

  React.useEffect(() => {
    document.documentElement.dir = localeDir(state.language);
    document.documentElement.lang = state.language;
    document.documentElement.dataset.theme = state.theme;
  }, [state.language, state.theme]);

  React.useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [state.messages, questions.length, gateOpen, plan]);

  const say = (text: string) => state.addMessage({ id: crypto.randomUUID(), role: 'assistant', text });

  const pollPlan = async (id: string) => {
    const token = await ensureSessionToken();
    for (let attempt = 0; attempt < 40; attempt += 1) {
      const response = await fetch(`/api/v1/projects/${id}/plan`, {
        headers: { 'X-Session-Token': token },
      }).catch(() => null);

      if (response?.ok) {
        const data = await response.json();
        setPlan(data.plan as PlanView);
        state.setStatus('build');
        void loadProjects();
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 1500));
    }
    say(state.language === 'ar'
      ? 'التخطيط يستغرق وقتاً أطول من المتوقع. يمكنك متابعة الحالة من زر الخطة لاحقاً.'
      : 'Planning is taking longer than expected. You can reopen the plan later.');
  };

  const handleDone = async (data: any) => {
    if (data?.questions?.length) {
      setQuestions(data.questions as IntakeQuestion[]);
      setDraftSpec(data.spec ?? null);
      setRound(data.round ?? 0);
      setIntakeScore(typeof data.score === 'number' ? data.score : null);
      setAnswers({});
      return;
    }

    if (data?.spec) {
      setDraftSpec(data.spec as DraftSpec);
    }

    if (data?.outcome === 'work_started' && data.project_id) {
      setProjectId(data.project_id);
      setQuestions([]);
      await pollPlan(data.project_id);
    }
  };

  const sendMessage = async () => {
    const value = text.trim();
    if (!value) return;

    state.addMessage({ id: crypto.randomUUID(), role: 'user', text: value });
    setOriginMessage(value);
    setQuestions([]);
    setPlan(null);
    setProjectId('');
    setGateOpen(false);
    state.setBusy(true);
    state.setStatus('think');
    setText('');

    try {
      let assistantText = '';
      let assistantId: string | null = null;
      // Deltas are rendered as they arrive, so the reply grows instead of
      // appearing all at once when the provider finishes.
      const render = () => {
        if (!assistantId) {
          assistantId = crypto.randomUUID();
          state.addMessage({ id: assistantId, role: 'assistant', text: assistantText });
        } else {
          state.updateMessage(assistantId, assistantText);
        }
      };

      await streamChat(value, conversationId, (event, data) => {
        if (event === 'delta' && data.text) { assistantText += data.text; render(); }
        if (event === 'error') { assistantText = data.message || 'The AI provider is unavailable.'; render(); }
        if (event === 'status' && data.stage) state.setStatus('think');
        if (event === 'done') void handleDone(data);
      });

      if (!assistantId && assistantText) render();
    } catch (error) {
      state.setStatus('err');
      const detail = (error as Error)?.message ?? '';
      const isHttpCode = /^HTTP \d+$/.test(detail);
      const statusCode = isHttpCode ? detail.slice(5) : '';
      if (detail === 'timeout') {
        say(state.language === 'ar'
          ? 'تأخر الرد كثيراً فأُلغي الطلب. حاول مرة أخرى أو اربط مزوداً أسرع.'
          : 'The reply took too long, so the request was cancelled. Try again or connect a faster provider.');
      } else if (detail && !isHttpCode) {
        say(detail);
      } else {
        say(state.language === 'ar'
          ? `تعذر إكمال الطلب${statusCode ? ` (رمز ${statusCode})` : ''}. حاول مرة أخرى.`
          : `The request could not be completed${statusCode ? ` (${statusCode})` : ''}. Try again.`);
      }
    } finally {
      state.setBusy(false);
      state.setStatus('idle');
    }
  };

  const submitAnswers = async () => {
    if (!draftSpec) return;
    state.setBusy(true);
    state.setStatus('think');

    try {
      const token = await ensureSessionToken();
      const response = await fetch('/api/v1/intake', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Session-Token': token },
        body: JSON.stringify({ message: originMessage, spec: draftSpec, round: round + 1, answers }),
      });
      const data = await response.json();

      if (!response.ok) throw new Error(data?.error || 'intake failed');

      setDraftSpec(data.spec);
      setIntakeScore(data.score);
      setAssumptions(Array.isArray(data.assumptions) ? data.assumptions : []);
      void loadProjects();

      if (data.decision === 'start') {
        setQuestions([]);
        setProjectId(data.project_id);

        if (data.requires_gate_a) {
          setGateOpen(true);
          setEditGoal(data.spec.goal);
          setEditUsers(data.spec.users);
          setEditFeatures((data.spec.features ?? []).join(', '));
          say(state.language === 'ar'
            ? `اكتملت المواصفات بدرجة ${data.score}. راجعها ثم وافق على Gate A.`
            : `Spec is complete at ${data.score}/100. Review it, then approve Gate A.`);
        } else {
          say(state.language === 'ar'
            ? `اكتملت المواصفات بدرجة ${data.score}. بدأ التخطيط.`
            : `Spec is complete at ${data.score}/100. Planning started.`);
          await pollPlan(data.project_id);
        }
      } else {
        setQuestions(data.questions ?? []);
        setRound(data.round ?? round + 1);
        setAnswers({});
      }
    } catch {
      say(state.language === 'ar' ? 'تعذر حفظ الإجابات.' : 'Could not save the answers.');
    } finally {
      state.setBusy(false);
      state.setStatus('idle');
    }
  };

  const decideGate = async (decision: 'approve' | 'edit' | 'cancel', edits?: DraftSpec) => {
    if (!projectId) return;
    state.setBusy(true);

    try {
      const token = await ensureSessionToken();
      const response = await fetch(`/api/v1/projects/${projectId}/gate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Session-Token': token },
        body: JSON.stringify({ gate: 'A', decision, edits }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || 'gate failed');

      if (decision === 'cancel') {
        setGateOpen(false);
        say(state.language === 'ar' ? 'أُلغيت المهمة عند Gate A.' : 'Task cancelled at Gate A.');
        return;
      }

      if (decision === 'edit') {
        if (edits) setDraftSpec(edits);
        setEditMode(false);
        say(state.language === 'ar' ? 'حُفظت التعديلات. راجع المواصفات ثم وافق.' : 'Edits saved. Review the spec, then approve.');
        return;
      }

      setGateOpen(false);
      say(state.language === 'ar' ? 'تمت الموافقة على Gate A. بدأ التسليم والتخطيط.' : 'Gate A approved. Delivery and planning started.');
      void loadProjects();
      await pollPlan(projectId);
    } catch {
      say(state.language === 'ar' ? 'تعذر تنفيذ قرار Gate A.' : 'Could not apply the Gate A decision.');
    } finally {
      state.setBusy(false);
    }
  };

  const saveEdits = () => {
    if (!draftSpec) return;
    const updated: DraftSpec = {
      ...draftSpec,
      goal: editGoal.trim() || draftSpec.goal,
      users: editUsers.trim() || draftSpec.users,
      features: editFeatures.split(',').map((item) => item.trim()).filter(Boolean),
    };
    void decideGate('edit', updated);
  };

  const startConnection = async (platform: string) => {
    try {
      const token = await ensureSessionToken();
      const response = await fetch(`/api/v1/connections/${platform}/start`, {
        method: 'POST',
        headers: { 'X-Session-Token': token },
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || 'connection failed');

      if (data.url) {
        setConnectionModes((prev) => ({ ...prev, [platform]: { kind: 'url', url: data.url } }));
        window.open(data.url, '_blank', 'noopener,noreferrer');
      } else if (data.form) {
        setConnectionModes((prev) => ({ ...prev, [platform]: { kind: 'api_key', keyUrl: data.form.key_url } }));
      } else if (data.signup_url) {
        setConnectionModes((prev) => ({ ...prev, [platform]: { kind: 'browser', url: data.signup_url } }));
        window.open(data.signup_url, '_blank', 'noopener,noreferrer');
      } else {
        setConnectionModes((prev) => ({ ...prev, [platform]: { kind: 'note', text: JSON.stringify(data) } }));
      }
    } catch {
      setNotice(state.language === 'ar' ? 'تعذر بدء الاتصال بهذه المنصة.' : 'Could not start the connection.');
    }
  };

  const completeApiKey = async (platform: string) => {
    const apiKey = (apiKeys[platform] ?? '').trim();
    if (!apiKey) return;

    try {
      const token = await ensureSessionToken();
      const response = await fetch(`/api/v1/connections/${platform}/complete`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Session-Token': token },
        body: JSON.stringify({ api_key: apiKey }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data?.error || 'invalid key');
      setApiKeys((prev) => ({ ...prev, [platform]: '' }));
      setNotice(state.language === 'ar' ? `تم ربط ${platform}.` : `${platform} connected.`);
      if (plan) {
        setPlan({
          ...plan,
          connection_plan: {
            ...plan.connection_plan,
            platforms: plan.connection_plan.platforms.map((row) =>
              row.platform === platform ? { ...row, status: 'connected' } : row,
            ),
          },
        });
      }
    } catch {
      setNotice(state.language === 'ar' ? 'المفتاح غير صالح أو التحقق فشل.' : 'The key is invalid or verification failed.');
    }
  };

  const continueWithFallbacks = async () => {
    if (!plan || startingBuild) return;
    setStartingBuild(true);
    const required = plan.connection_plan.platforms.filter((row) => row.required).map((row) => row.platform);

    try {
      const token = await ensureSessionToken();
      const response = await fetch(`/api/v1/projects/${plan.project_id}/connections/ready`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Session-Token': token },
        body: JSON.stringify({ skipped: required }),
      });
      const data = await response.json();

      if (!response.ok) {
        setNotice(state.language === 'ar'
          ? `ما زالت هناك منصات غير محسومة: ${(data.unresolved ?? []).join(', ')}`
          : `Still unresolved: ${(data.unresolved ?? []).join(', ')}`);
        return;
      }

      say(state.language === 'ar'
        ? 'اخترت البدائل المجانية. سيعمل البناء بلا مفاتيح مدفوعة، وسيظهر أي نقص كفشل صادق.'
        : 'Free fallbacks selected. The build runs without paid keys, and any gap is reported as an honest failure.');
      state.setStatus('build');
    } catch {
      setNotice(state.language === 'ar' ? 'تعذر تأكيد خطة الاتصال.' : 'Could not confirm the connection plan.');
    } finally {
      setStartingBuild(false);
    }
  };

  const openContract = async (name: string) => {
    if (!plan) return;
    try {
      const token = await ensureSessionToken();
      const response = await fetch(`/api/v1/projects/${plan.project_id}/plan/file/${name}`, {
        headers: { 'X-Session-Token': token },
      });
      if (!response.ok) throw new Error('missing');
      const text = await response.text();
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
      window.open(URL.createObjectURL(blob), '_blank', 'noopener,noreferrer');
    } catch {
      setNotice(state.language === 'ar' ? 'لم أجد هذا الملف بعد.' : 'That file is not available yet.');
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      void sendMessage();
    }
  };

  const isAr = state.language === 'ar';
  const stageIndex = gateOpen ? 2 : questions.length ? 1 : plan ? 3 : state.busy ? 4 : state.messages.length ? 1 : 0;
  const LANE_LABEL: Record<ProviderLane['id'], string> = {
    chat: isAr ? 'المحادثة' : 'Chat',
    work: isAr ? 'العمل' : 'Work',
    company: isAr ? 'الشركات' : 'Companies',
  };

  return (
    <div className="app-shell">
      <header className="header">
        <div className="brand">
          <div className="brand-mark"><Layers3 size={22} /></div>
          <div className="brand-text">
            <span>OSS Work</span>
            <small>{t('tagline')}</small>
          </div>
        </div>
        <div className="header-actions">
          <span className="model-chip"><i className={`status-dot ${connectedProviders > 0 ? '' : 'offline'}`} /> {providers.length > 0 ? `${providers[0].name} · ${connectedProviders > 0 ? t('stat.providers') : t('notConnected')}` : t('noProvider')}</span>
          <button className="icon-button" onClick={() => { setProvidersOpen(true); void loadProviders(); }} title={t('providers')}>
            <Plug size={17} /> <span className="button-label">{t('providers')}</span>
          </button>
          <label className="icon-button lang-select" title={t('language')}>
            <Globe2 size={16} />
            <select
              aria-label={t('language')}
              value={state.language}
              onChange={(event) => state.setLanguage(event.target.value as Locale)}
            >
              {LOCALES.map((entry) => (
                <option key={entry.id} value={entry.id}>{entry.label}</option>
              ))}
            </select>
          </label>
          <button className="icon-button" onClick={state.toggleTheme} title={t('theme')} aria-label={t('theme')}>
            {state.theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        </div>
      </header>

      <aside className="sidebar">
        <button className="new-task" onClick={() => {
          state.clearMessages();
          setQuestions([]);
          setPlan(null);
          setGateOpen(false);
          setProjectId('');
          setAssumptions([]);
          const fresh = crypto.randomUUID();
          localStorage.setItem('osw_conversation', fresh);
          setConversationId(fresh);
        }}>
          <Plus size={18} /> {t('newChat')} <kbd>⌘ K</kbd>
        </button>
        <input className="search" placeholder={t('search')} value={query} onChange={(event) => setQuery(event.target.value)} />
        <div className="pipeline" aria-label={t('pipeline')}>
          <small>{t('pipeline')}</small>
          <ol>
            {(['idea', 'spec', 'gate', 'plan', 'build', 'release'] as const).map((stage, index) => (
              <li key={stage} className={index < stageIndex ? 'done' : index === stageIndex ? 'current' : ''}>
                <i /> {t(`stage.${stage}`)}
              </li>
            ))}
          </ol>
        </div>
        <div className="chat-history">
          <small>{t('projects')}</small>
          {projects.length === 0 && (
            <div className="history-item"><MessageSquare size={16} /> {t('noProjects')}</div>
          )}
          {projects
            .filter((project) => {
              const needle = query.trim().toLowerCase();
              return !needle
                || project.id.toLowerCase().includes(needle)
                || project.type.toLowerCase().includes(needle);
            })
            .slice(0, 8)
            .map((project) => (
            <button
              key={project.id}
              className={`history-item project-item ${project.id === projectId ? 'active' : ''}`}
              onClick={() => void openProject(project.id)}
              title={project.id}
            >
              <MessageSquare size={15} />
              <span dir="ltr">{project.id.slice(0, 8)}</span>
              <em>{project.type}</em>
            </button>
          ))}
        </div>
        <div className="sidebar-footer"><div className="avatar">OS</div><div><b>OSS Work</b><small>{t('tagline')}</small></div><ShieldCheck size={17} /></div>
      </aside>

      <main className="chat-area">
        <div className="messages">
          {state.messages.length === 0 && !questions.length && !plan && (
            <div className="welcome">
              <Hero3D labels={[t('stage.idea'), t('stage.spec'), t('stage.plan')]} />
              <span className="eyebrow">{t('hero.eyebrow')}</span>
              <h1>{t('hero.title')}</h1>
              <p>{t('hero.subtitle')}</p>
              <div className="factory-stats">
                <div><b>12</b><span>{t('stat.teams')}</span></div>
                <div><b>13</b><span>{t('stat.stages')}</span></div>
                <div><b>3</b><span>{t('stat.gates')}</span></div>
                <div><b>{connectedProviders}</b><span>{t('stat.providers')}</span></div>
              </div>
              {projects.length > 0 && (
                <button className="resume-chip" onClick={() => void openProject(projects[0].id)} title={projects[0].id}>
                  <Sparkles size={13} />
                  <span dir="ltr">{projects[0].id.slice(0, 8)}</span>
                  <em>{projects[0].type}</em>
                </button>
              )}
              <div className="suggestions">{[
                { icon: <Code2 size={22} />, title: t('sug1.title'), desc: t('sug1.desc'), text: isAr ? 'ساعدني في تخطيط تطبيق ويب جديد' : 'Help me plan a new web app' },
                { icon: <Wand2 size={22} />, title: t('sug2.title'), desc: t('sug2.desc'), text: isAr ? 'ساعدني على تطوير فكرة مشروعي' : 'Help me explore a project idea' },
                { icon: <Command size={22} />, title: t('sug3.title'), desc: t('sug3.desc'), text: isAr ? 'أريد مساعدتك في فهم مشكلة برمجية' : 'Help me understand a coding problem' },
              ].map(item => <button key={item.title} className="suggestion" onClick={() => setText(item.text)}>{item.icon}<b>{item.title}</b><span>{item.desc}</span><span className="suggestion-arrow">↗</span></button>)}</div>
            </div>
          )}

          {state.messages.map((message) => (
            <div key={message.id} className={`message ${message.role}`} dir="auto">
              <div className="message-author">{message.role === 'assistant' ? <><Sparkles size={16} /> {t('agent')}</> : t('you')}</div>
              <div className="message-content">{message.text}</div>
            </div>
          ))}

          {questions.length > 0 && (
            <section className="card" aria-label={isAr ? 'أسئلة النطاق' : 'Scope questions'}>
              <div className="card-head">
                <h3>{t('questionsTitle')}</h3>
                <span className="badge amber">{t('score', { n: intakeScore ?? 0 })}</span>
              </div>
              {questions.map((question) => (
                <div key={question.id} className="question">
                  <p>{isAr ? question.prompt_ar : question.prompt_en}</p>
                  <div className="options">
                    {question.options.map((option) => (
                      <label key={option.value} className={`option ${answers[question.field] === option.value ? 'selected' : ''}`}>
                        <input
                          type="radio"
                          name={question.field}
                          checked={answers[question.field] === option.value}
                          onChange={() => setAnswers((prev) => ({ ...prev, [question.field]: option.value }))}
                        />
                        <span>{isAr ? option.label_ar : option.label_en}</span>
                        {option.recommended && <em>{t('recommended')}</em>}
                        {option.reason && <small>{option.reason}</small>}
                      </label>
                    ))}
                  </div>
                </div>
              ))}
              <div className="card-actions">
                <button className="primary" onClick={() => void submitAnswers()} disabled={state.busy}>
                  {t('continue')}
                </button>
              </div>
            </section>
          )}

          {gateOpen && draftSpec && (
            <section className="card" aria-label="Gate A">
              <div className="card-head">
                <h3>{t('gateTitle')}</h3>
                <span className="badge green">{t('stage.gate')}</span>
              </div>

              {!editMode ? (
                <>
                <dl className="spec">
                  <dt>{isAr ? 'الهدف' : 'Goal'}</dt><dd>{draftSpec.goal}</dd>
                  <dt>{isAr ? 'المستخدمون' : 'Users'}</dt><dd>{draftSpec.users || '—'}</dd>
                  <dt>{isAr ? 'الميزات' : 'Features'}</dt><dd>{draftSpec.features.join('، ') || '—'}</dd>
                  <dt>{isAr ? 'خارج النطاق' : 'Out of scope'}</dt><dd>{draftSpec.out_of_scope.join('، ') || '—'}</dd>
                  <dt>{isAr ? 'المنصة' : 'Platform'}</dt><dd>{draftSpec.platform}</dd>
                  <dt>{isAr ? 'اللغات' : 'Languages'}</dt><dd>{draftSpec.languages.join(', ')}</dd>
                  <dt>{isAr ? 'النشر' : 'Deployment'}</dt><dd>{draftSpec.deployment_target}</dd>
                </dl>
                {assumptions.length > 0 && (
                  <p className="notice">
                    {t('assumptions')}
                    {assumptions.map((item) => item.replace('assumed:', '').replace(/_/g, ' ')).join(isAr ? '، ' : ', ')}
                  </p>
                )}
                </>
              ) : (
                <div className="edit-grid">
                  <label>{isAr ? 'الهدف' : 'Goal'}<input value={editGoal} onChange={(event) => setEditGoal(event.target.value)} /></label>
                  <label>{isAr ? 'المستخدمون' : 'Users'}<input value={editUsers} onChange={(event) => setEditUsers(event.target.value)} /></label>
                  <label>{isAr ? 'الميزات (مفصولة بفاصلة)' : 'Features (comma separated)'}<input value={editFeatures} onChange={(event) => setEditFeatures(event.target.value)} /></label>
                  <div className="card-actions">
                    <button onClick={saveEdits} disabled={state.busy}>{t('edit')}</button>
                    <button onClick={() => setEditMode(false)}>{t('cancel')}</button>
                  </div>
                </div>
              )}

              {!editMode && (
                <div className="card-actions">
                  <button className="primary" onClick={() => void decideGate('approve')} disabled={state.busy}>
                    {t('approve')}
                  </button>
                  <button onClick={() => setEditMode(true)} disabled={state.busy}>{t('edit')}</button>
                  <button className="danger" onClick={() => void decideGate('cancel')} disabled={state.busy}>{t('cancel')}</button>
                </div>
              )}
            </section>
          )}

          {plan && (
            <>
              <section className="card" aria-label={isAr ? 'الخطة' : 'Plan'}>
                <div className="card-head">
                  <h3>{t('planTitle')}</h3>
                  <span className="badge green">{plan.tasks.length} {t('tasks')}</span>
                </div>
                <div className="metrics">
                  <div><b>{plan.eta_hours}</b><span>{t('hours')}</span></div>
                  <div><b>{plan.active_teams.length}</b><span>{t('teams').replace(/[:：]\s*$/, '')}</span></div>
                  <div><b>{plan.connection_plan.platforms.filter((row) => row.required).length}</b><span>{t('connections')}</span></div>
                </div>

                <p className="muted">{t('teams')}{plan.active_teams.join(', ')}</p>
                <p className="muted">{t('criticalPath')}<span dir="ltr">{plan.critical_path.join(' → ')}</span></p>

                <div className="contracts">
                  {['spec.md', 'architecture.md', 'openapi.yaml', 'schema.sql', 'tasks.json', 'similar.json', 'license-verdicts.json'].map((name) => (
                    <button key={name} className="chip" onClick={() => void openContract(name)}>{name}</button>
                  ))}
                </div>

                <details className="task-list">
                  <summary>{isAr ? 'عرض المهام' : 'Show tasks'}</summary>
                  {plan.tasks.map((task) => (
                    <div key={task.id} className="task-row">
                      <span className="mono">{task.id}</span>
                      <span className="team">{task.team}</span>
                      <span>{task.title}</span>
                      <span className="badge">{task.size}</span>
                    </div>
                  ))}
                </details>
              </section>

              <section className="card" aria-label={isAr ? 'خطة الاتصال' : 'Connection plan'}>
                <div className="card-head">
                  <h3>{t('connectionTitle')}</h3>
                  <span className="badge green">{t('noCard')}</span>
                </div>
                <p className="muted">{t('connections')}</p>

                {plan.connection_plan.platforms.map((row) => (
                  <div key={row.platform} className="connection-row">
                    <div className="connection-main">
                      <b>{row.platform}</b>
                      {row.required && <span className="badge amber">{isAr ? 'مطلوب' : 'required'}</span>}
                      <span className={`badge ${row.needs_card ? 'red' : 'green'}`}>{row.needs_card ? (isAr ? 'يحتاج بطاقة' : 'needs card') : (isAr ? 'مجاني' : 'free')}</span>
                      <span className={`status ${row.status}`}>{row.status}</span>
                    </div>
                    <p>{row.reason}</p>
                    <small>{row.free_tier}{row.scopes.length ? ` · ${row.scopes.join(' ')}` : ''}</small>

                    {row.status !== 'connected' && (
                      <div className="connection-actions">
                        <button onClick={() => void startConnection(row.platform)}>{isAr ? 'اتصال' : 'Connect'}</button>
                        {connectionModes[row.platform]?.kind === 'api_key' && (
                          <>
                            <input
                              type="password"
                              placeholder={isAr ? 'ألصق المفتاح' : 'Paste key'}
                              value={apiKeys[row.platform] ?? ''}
                              onChange={(event) => setApiKeys((prev) => ({ ...prev, [row.platform]: event.target.value }))}
                            />
                            <button className="primary" onClick={() => void completeApiKey(row.platform)}>{isAr ? 'حفظ' : 'Save'}</button>
                            {connectionModes[row.platform]?.kind === 'api_key' && (connectionModes[row.platform] as Extract<ConnectionMode, { kind: 'api_key' }>).keyUrl && (
                              <a href={(connectionModes[row.platform] as Extract<ConnectionMode, { kind: 'api_key' }>).keyUrl} target="_blank" rel="noreferrer">{isAr ? 'احصل على مفتاح' : 'Get a key'}</a>
                            )}
                          </>
                        )}
                        {connectionModes[row.platform]?.kind === 'browser' && (
                          <small>{isAr ? 'أكمل تسجيل الدخول في المتصفح ثم أعد المحاولة.' : 'Finish sign-in in the browser, then retry.'}</small>
                        )}
                      </div>
                    )}
                  </div>
                ))}

                {(plan.connection_plan.skipped ?? []).length > 0 && (
                  <details className="skipped">
                    <summary>{isAr ? 'منصات مستبعدة' : 'Skipped platforms'} ({(plan.connection_plan.skipped ?? []).length})</summary>
                    {(plan.connection_plan.skipped ?? []).map((row) => (
                      <div key={row.platform} className="skip-row">
                        <b>{row.platform}</b>
                        <span className={`badge ${row.needs_card ? 'red' : ''}`}>{row.needs_card ? (isAr ? 'بطاقة' : 'card') : '—'}</span>
                        <small>{row.reason}</small>
                      </div>
                    ))}
                  </details>
                )}

                <div className="card-actions">
                  <button className="primary" onClick={() => void continueWithFallbacks()} disabled={startingBuild}>{t('continueFree')}</button>
                </div>
                {notice && <p className="notice">{notice}</p>}
              </section>
            </>
          )}

          <div ref={chatEndRef} />
          {state.busy && <div className="thinking" role="status"><Sparkles size={16} /> {t('thinking')}<span>•••</span></div>}
        </div>

        <div className="composer-wrap">
          {state.busy && (
            <button className="stop-button" onClick={() => {
              sse?.close();
              state.setBusy(false);
              state.setStatus('idle');
            }}>
              {t('stop')}
            </button>
          )}
          <textarea
            className="composer"
            dir="auto"
            aria-label={t('placeholder')}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={t('placeholder')}
            rows={1}
          />
          <button className="send-button" onClick={() => void sendMessage()} disabled={state.busy || !text.trim()}>
            <ArrowUp size={21} />
          </button>
          <div className="composer-meta"><span><Globe2 size={13} /> {t('speak')}</span><span>{t('sendHint')}</span></div>
        </div>
      </main>

      {providersOpen && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={(event) => { if (event.target === event.currentTarget) setProvidersOpen(false); }}
        >
          <section className="provider-modal" role="dialog" aria-modal="true" aria-label={t('providersTitle')}>
            <div className="provider-modal-head">
              <div>
                <h2>{providers[0]?.name ?? t('providersTitle')}</h2>
                <p>{t('providersSub')}</p>
              </div>
              <button className="icon-button" onClick={() => setProvidersOpen(false)} aria-label={t('cancel')}>
                <X size={16} />
              </button>
            </div>

            {vaultAvailable === false && (
              <div className="provider-note warn">
                <span>{t('vaultWarn')}</span>
                <code dir="ltr">echo VAULT_KEY=change-me &gt;&gt; core/worker/.dev.vars</code>
              </div>
            )}
            {providerNotice && <div className="provider-note" dir="auto">{providerNotice}</div>}

            <div className="provider-list">
              {providers.length === 0 && (
                <p className="provider-empty">{t('loadFailed')}</p>
              )}
              {providers.map((provider) => (
                <article key={provider.id} className="provider-row osv1">
                  <header>
                    <span className="provider-name"><i className={`status-dot ${provider.connected ? '' : 'offline'}`} />{provider.name}</span>
                    <span className={`badge ${provider.connected ? 'green' : ''}`}>
                      {provider.connected ? t('stat.providers') : t('notConnected')}
                    </span>
                  </header>

                  {provider.lanes.map((lane) => {
                    const target = lane.gateways.find((entry) => entry.connected)
                      ?? lane.gateways.find((entry) => entry.connectable && entry.ready)
                      ?? lane.gateways[0];
                    if (!target) return null;

                    return (
                      <div key={lane.id} className="lane-row">
                        <div className="lane-head">
                          <span className="lane-name">{LANE_LABEL[lane.id]}</span>
                          <span className={`badge ${lane.connected ? 'green' : ''}`}>
                            {lane.connected ? lane.serving : t('notConnected')}
                          </span>
                        </div>
                        <div className="lane-meta" dir="ltr">
                          {target.dynamic ? `${target.gateway} · ${target.model_count} models` : target.gateway}
                          {target.requires_base_url && !target.ready ? ` · ${target.key_env}` : ''}
                        </div>

                        <div className="provider-keyrow">
                          <div className="provider-links">
                            {target.key_url && (
                              <a className="provider-key-link" href={target.key_url} target="_blank" rel="noopener noreferrer">
                                <ExternalLink size={12} /> {t('createKey')}
                              </a>
                            )}
                            {target.signup_url && (
                              <a className="provider-signup" href={target.signup_url} target="_blank" rel="noopener noreferrer">
                                {t('signup')}
                              </a>
                            )}
                          </div>
                          <div className="provider-connect">
                            <input
                              type="password"
                              dir="ltr"
                              autoComplete="off"
                              placeholder={target.key_env ?? t('paste')}
                              value={keyDrafts[target.gateway] ?? ''}
                              disabled={!target.connectable}
                              onChange={(event) => setKeyDrafts((prev) => ({ ...prev, [target.gateway]: event.target.value }))}
                            />
                            <button
                              className="primary"
                              onClick={() => void connectProvider(target.gateway)}
                              disabled={!target.connectable || connectingId === target.gateway || !(keyDrafts[target.gateway] ?? '').trim()}
                            >
                              {connectingId === target.gateway ? t('checking') : t('connect')}
                            </button>
                          </div>
                        </div>

                        {lane.gateways.length > 1 && (
                          <small className="lane-fallbacks" dir="ltr">
                            {lane.gateways.filter((entry) => entry.gateway !== target.gateway).map((entry) => entry.gateway).join(' · ')}
                          </small>
                        )}
                      </div>
                    );
                  })}

                  <details className="all-providers" open>
                    <summary>{isAr ? 'كل المزودين والمفاتيح' : 'All providers and keys'}</summary>
                    <div className="all-list">
                      {allGateways.map((gateway) => (
                        <div key={gateway.gateway} className="all-row">
                          <div className="all-head">
                            <span className="all-name"><i className={`status-dot ${gateway.connected ? '' : 'offline'}`} />{gateway.gateway}</span>
                            <span className={`badge ${gateway.connected ? 'green' : ''}`}>
                              {gateway.connected ? (gateway.source === 'account' ? t('yourKey') : t('serverKey')) : t('notConnected')}
                            </span>
                          </div>
                          <small className="all-meta" dir="ltr">
                            {gateway.key_env}
                            {gateway.dynamic ? ` · ${gateway.model_count} models` : ''}
                            {gateway.requires_base_url && !gateway.ready ? ' · base URL missing' : ''}
                          </small>
                          <div className="all-actions">
                            {gateway.connected ? (
                              <button className="provider-disconnect" onClick={() => void disconnectProvider(gateway.gateway)}>
                                {isAr ? 'فصل' : 'Disconnect'}
                              </button>
                            ) : (
                              <>
                                <input
                                  type="password"
                                  dir="ltr"
                                  autoComplete="off"
                                  placeholder={gateway.key_env ?? t('paste')}
                                  value={keyDrafts[gateway.gateway] ?? ''}
                                  disabled={!gateway.connectable}
                                  onChange={(event) => setKeyDrafts((prev) => ({ ...prev, [gateway.gateway]: event.target.value }))}
                                />
                                <button
                                  className="primary"
                                  onClick={() => void connectProvider(gateway.gateway)}
                                  disabled={!gateway.connectable || connectingId === gateway.gateway || !(keyDrafts[gateway.gateway] ?? '').trim()}
                                >
                                  {connectingId === gateway.gateway ? t('checking') : t('connect')}
                                </button>
                                {gateway.key_url && (
                                  <a className="provider-key-link" href={gateway.key_url} target="_blank" rel="noopener noreferrer">
                                    <ExternalLink size={12} /> {t('createKey')}
                                  </a>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </details>
                </article>
              ))}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode><App /></React.StrictMode>,
);
