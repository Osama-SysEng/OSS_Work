import React from 'react';
import ReactDOM from 'react-dom/client';
import { create } from 'zustand';
import { Sparkles, ArrowUp, Plus, Globe2, Sun, Moon, Command, Code2, Layers3, Wand2, MessageSquare, ShieldCheck, Plug, X, KeyRound } from 'lucide-react';
import './index.css';
import './providers.css';

interface Message {
  id: string;
  role: 'user' | 'assistant' | 'system';
  text: string;
}

interface ChatState {
  messages: Message[];
  language: 'ar' | 'en';
  theme: 'dark' | 'light';
  status: 'idle' | 'think' | 'build' | 'err';
  busy: boolean;
  addMessage: (message: Message) => void;
  clearMessages: () => void;
  setBusy: (busy: boolean) => void;
  setStatus: (status: ChatState['status']) => void;
  toggleLanguage: () => void;
  toggleTheme: () => void;
}

const useChatStore = create<ChatState>((set) => ({
  messages: [],
  language: 'ar',
  theme: 'dark',
  status: 'idle',
  busy: false,
  addMessage: (message) => set((state) => ({ messages: [...state.messages, message] })),
  clearMessages: () => set({ messages: [] }),
  setBusy: (busy) => set({ busy }),
  setStatus: (status) => set({ status }),
  toggleLanguage: () => set((state) => ({ language: state.language === 'ar' ? 'en' : 'ar' })),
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

interface ProviderModel {
  id: string;
  api_model: string;
  tier: string[];
  context: number;
}

interface ProviderRow {
  id: string;
  connected: boolean;
  source: 'account' | 'server' | null;
  key_env: string | null;
  base_url: string;
  gateway: boolean;
  notes: string | null;
  connectable: boolean;
  tiers: string[];
  models: ProviderModel[];
}

function ParticleField({ state }: { state: ChatState['status'] }) {
  return (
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
  onEvent: (event: string, data: any) => void,
): Promise<void> {
  const response = await authedFetch('/api/v1/chat/stream', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message }),
  });

  if (!response.ok) throw new Error(`HTTP ${response.status}`);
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
}

function App() {
  const state = useChatStore();
  const [text, setText] = React.useState('');
  const [sse, setSse] = React.useState<EventSource | null>(null);
  const chatEndRef = React.useRef<HTMLDivElement>(null);

  const [originMessage, setOriginMessage] = React.useState('');
  const [questions, setQuestions] = React.useState<IntakeQuestion[]>([]);
  const [draftSpec, setDraftSpec] = React.useState<DraftSpec | null>(null);
  const [answers, setAnswers] = React.useState<Record<string, string>>({});
  const [round, setRound] = React.useState(0);
  const [intakeScore, setIntakeScore] = React.useState<number | null>(null);
  const [projectId, setProjectId] = React.useState('');
  const [gateOpen, setGateOpen] = React.useState(false);
  const [editMode, setEditMode] = React.useState(false);
  const [editGoal, setEditGoal] = React.useState('');
  const [editUsers, setEditUsers] = React.useState('');
  const [editFeatures, setEditFeatures] = React.useState('');
  const [plan, setPlan] = React.useState<PlanView | null>(null);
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

  const connectedProviders = providers.filter((provider) => provider.connected).length;

  React.useEffect(() => {
    document.documentElement.dir = state.language === 'ar' ? 'rtl' : 'ltr';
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

      await streamChat(value, (event, data) => {
        if (event === 'delta' && data.text) assistantText += data.text;
        if (event === 'error') assistantText = data.message || 'The AI provider is unavailable.';
        if (event === 'status' && data.stage) state.setStatus('think');
        if (event === 'done') void handleDone(data);
      });

      if (assistantText) say(assistantText);
    } catch {
      state.setStatus('err');
      say(state.language === 'ar'
        ? 'تعذر الاتصال بالخادم. يرجى المحاولة مرة أخرى.'
        : 'Could not reach the server. Please try again.');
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
        body: JSON.stringify({ message: originMessage, round: round + 1, answers }),
      });
      const data = await response.json();

      if (!response.ok) throw new Error(data?.error || 'intake failed');

      setDraftSpec(data.spec);
      setIntakeScore(data.score);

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
    if (!plan) return;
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

  return (
    <div className="app-shell">
      <header className="header">
        <div className="brand">
          <div className="brand-mark"><Layers3 size={22} /></div>
          <span>OSS Work</span>
        </div>
        <div className="header-actions">
          <span className="model-chip"><i className={`status-dot ${connectedProviders > 0 ? '' : 'offline'}`} /> {connectedProviders > 0 ? (isAr ? `${connectedProviders} مزوّد متصل` : `${connectedProviders} connected`) : (isAr ? 'لا مزود متصل' : 'No provider yet')}</span>
          <button className="icon-button" onClick={() => { setProvidersOpen(true); void loadProviders(); }} title={isAr ? 'المزودون' : 'Providers'}>
            <Plug size={17} /> <span className="button-label">{isAr ? 'المزودون' : 'Providers'}</span>
          </button>
          <button className="icon-button" onClick={state.toggleLanguage} title="Toggle language">
            <Globe2 size={17} /> {state.language === 'ar' ? 'EN' : 'ع'}
          </button>
          <button className="icon-button" onClick={state.toggleTheme} title="Toggle theme">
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
        }}>
          <Plus size={18} /> {isAr ? 'محادثة جديدة' : 'New conversation'} <kbd>⌘ K</kbd>
        </button>
        <input className="search" placeholder={isAr ? 'بحث...' : 'Search...'} />
        <div className="chat-history">
          <small>{isAr ? 'المحادثة الحالية' : 'CURRENT CONVERSATION'}</small>
          <div className="history-item"><MessageSquare size={16} /> {originMessage.slice(0, 28) || (isAr ? 'مساحة لأفكارك' : 'A space for your ideas')}</div>
          {projectId && (
            <div className="history-item" dir="ltr">{projectId.slice(0, 8)}</div>
          )}
        </div>
        <div className="sidebar-footer"><div className="avatar">OS</div><div><b>{isAr ? 'مساحة العمل المحلية' : 'Local workspace'}</b><small>{isAr ? 'خصوصيتك أولاً' : 'Built around your ideas'}</small></div><ShieldCheck size={17} /></div>
      </aside>

      <main className="chat-area">
        <div className="messages">
          {state.messages.length === 0 && !questions.length && !plan && (
            <div className="welcome">
              <div className="hero-orbit"><div className="orbit-ring" /><div className="hero-cube"><Layers3 size={48} strokeWidth={1.2} /></div><span className="orbit-spark"><Sparkles size={16} /></span></div>
              <span className="eyebrow">OSS WORK · AI WORKSPACE</span>
              <h1>{isAr ? 'أفكار كبيرة. بداية بسيطة.' : 'Big ideas. A simple start.'}</h1>
              <p>{isAr ? 'فكّر بصوت عالٍ. خطّط، صمّم، وابنِ مع وكيلك الذكي.' : 'Think out loud. Plan, design, and build with your AI agent.'}</p>
              <div className="suggestions">{[
                { icon: <Code2 size={22} />, title: isAr ? 'ابنِ شيئاً جديداً' : 'Build something new', desc: isAr ? 'من الفكرة إلى خطة واضحة' : 'From an idea to a clear plan', text: isAr ? 'ساعدني في تخطيط تطبيق ويب جديد' : 'Help me plan a new web app' },
                { icon: <Wand2 size={22} />, title: isAr ? 'طوّر فكرتك' : 'Explore an idea', desc: isAr ? 'زوايا جديدة واحتمالات أوسع' : 'Fresh angles. New possibilities.', text: isAr ? 'ساعدني على تطوير فكرة مشروعي' : 'Help me explore a project idea' },
                { icon: <Command size={22} />, title: isAr ? 'حل مشكلة' : 'Solve a problem', desc: isAr ? 'فهم أعمق، خطوة بخطوة' : 'Get clarity, one step at a time', text: isAr ? 'أريد مساعدتك في فهم مشكلة برمجية' : 'Help me understand a coding problem' },
              ].map(item => <button key={item.title} className="suggestion" onClick={() => setText(item.text)}>{item.icon}<b>{item.title}</b><span>{item.desc}</span><span className="suggestion-arrow">↗</span></button>)}</div>
            </div>
          )}

          {state.messages.map((message) => (
            <div key={message.id} className={`message ${message.role}`} dir="auto">
              <div className="message-author">{message.role === 'assistant' ? <><Sparkles size={16} /> OSS Work</> : (isAr ? 'أنت' : 'You')}</div>
              <div className="message-content">{message.text}</div>
            </div>
          ))}

          {questions.length > 0 && (
            <section className="card" aria-label={isAr ? 'أسئلة النطاق' : 'Scope questions'}>
              <div className="card-head">
                <h3>{isAr ? 'أسئلة قبل البناء' : 'Questions before the build'}</h3>
                <span className="badge amber">{isAr ? `درجة الاكتمال ${intakeScore ?? 0}` : `Completeness ${intakeScore ?? 0}`}</span>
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
                        {option.recommended && <em>{isAr ? 'مُوصى به' : 'Recommended'}</em>}
                        {option.reason && <small>{option.reason}</small>}
                      </label>
                    ))}
                  </div>
                </div>
              ))}
              <div className="card-actions">
                <button className="primary" onClick={() => void submitAnswers()} disabled={state.busy}>
                  {isAr ? 'متابعة' : 'Continue'}
                </button>
              </div>
            </section>
          )}

          {gateOpen && draftSpec && (
            <section className="card" aria-label="Gate A">
              <div className="card-head">
                <h3>{isAr ? 'Gate A: مراجعة المواصفات' : 'Gate A: Spec review'}</h3>
                <span className="badge green">{isAr ? 'موافقة بشرية مطلوبة' : 'Human approval required'}</span>
              </div>

              {!editMode ? (
                <dl className="spec">
                  <dt>{isAr ? 'الهدف' : 'Goal'}</dt><dd>{draftSpec.goal}</dd>
                  <dt>{isAr ? 'المستخدمون' : 'Users'}</dt><dd>{draftSpec.users || '—'}</dd>
                  <dt>{isAr ? 'الميزات' : 'Features'}</dt><dd>{draftSpec.features.join('، ') || '—'}</dd>
                  <dt>{isAr ? 'خارج النطاق' : 'Out of scope'}</dt><dd>{draftSpec.out_of_scope.join('، ') || '—'}</dd>
                  <dt>{isAr ? 'المنصة' : 'Platform'}</dt><dd>{draftSpec.platform}</dd>
                  <dt>{isAr ? 'اللغات' : 'Languages'}</dt><dd>{draftSpec.languages.join(', ')}</dd>
                  <dt>{isAr ? 'النشر' : 'Deployment'}</dt><dd>{draftSpec.deployment_target}</dd>
                </dl>
              ) : (
                <div className="edit-grid">
                  <label>{isAr ? 'الهدف' : 'Goal'}<input value={editGoal} onChange={(event) => setEditGoal(event.target.value)} /></label>
                  <label>{isAr ? 'المستخدمون' : 'Users'}<input value={editUsers} onChange={(event) => setEditUsers(event.target.value)} /></label>
                  <label>{isAr ? 'الميزات (مفصولة بفاصلة)' : 'Features (comma separated)'}<input value={editFeatures} onChange={(event) => setEditFeatures(event.target.value)} /></label>
                  <div className="card-actions">
                    <button onClick={saveEdits} disabled={state.busy}>{isAr ? 'حفظ التعديلات' : 'Save edits'}</button>
                    <button onClick={() => setEditMode(false)}>{isAr ? 'إلغاء' : 'Cancel'}</button>
                  </div>
                </div>
              )}

              {!editMode && (
                <div className="card-actions">
                  <button className="primary" onClick={() => void decideGate('approve')} disabled={state.busy}>
                    {isAr ? 'موافقة' : 'Approve'}
                  </button>
                  <button onClick={() => setEditMode(true)} disabled={state.busy}>{isAr ? 'تعديل' : 'Edit'}</button>
                  <button className="danger" onClick={() => void decideGate('cancel')} disabled={state.busy}>{isAr ? 'إلغاء' : 'Cancel'}</button>
                </div>
              )}
            </section>
          )}

          {plan && (
            <>
              <section className="card" aria-label={isAr ? 'الخطة' : 'Plan'}>
                <div className="card-head">
                  <h3>{isAr ? 'الخطة والعقود' : 'Plan and contracts'}</h3>
                  <span className="badge green">{plan.tasks.length} {isAr ? 'مهمة' : 'tasks'}</span>
                </div>
                <div className="metrics">
                  <div><b>{plan.eta_hours}</b><span>{isAr ? 'ساعة تقديرية' : 'estimated hours'}</span></div>
                  <div><b>{plan.active_teams.length}</b><span>{isAr ? 'فرق نشطة' : 'active teams'}</span></div>
                  <div><b>{plan.connection_plan.platforms.filter((row) => row.required).length}</b><span>{isAr ? 'اتصالات مطلوبة' : 'required connections'}</span></div>
                </div>

                <p className="muted">{isAr ? 'الفرق النشطة: ' : 'Active teams: '}{plan.active_teams.join(', ')}</p>
                <p className="muted">{isAr ? 'المسار الحرج: ' : 'Critical path: '}<span dir="ltr">{plan.critical_path.join(' → ')}</span></p>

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
                  <h3>{isAr ? 'Connect: خطة الاتصال' : 'Connect: connection plan'}</h3>
                  <span className="badge green">{isAr ? 'بلا بطاقة دفع' : 'No payment card'}</span>
                </div>
                <p className="muted">
                  {isAr
                    ? 'كل صف يوضح المنصة والسبب والحدود المجانية. المنصات التي تحتاج بطاقة لا تُستخدم إطلاقاً.'
                    : 'Each row shows the platform, why it is needed and its free limits. Card-gated platforms are never used.'}
                </p>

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
                  <button className="primary" onClick={() => void continueWithFallbacks()}>{isAr ? 'متابعة بالبدائل المجانية' : 'Continue with free fallbacks'}</button>
                </div>
                {notice && <p className="notice">{notice}</p>}
              </section>
            </>
          )}

          <div ref={chatEndRef} />
          {state.busy && <div className="thinking" role="status"><Sparkles size={16} /> {isAr ? 'جارٍ التفكير' : 'Thinking'}<span>•••</span></div>}
        </div>

        <div className="composer-wrap">
          {state.busy && (
            <button className="stop-button" onClick={() => {
              sse?.close();
              state.setBusy(false);
              state.setStatus('idle');
            }}>
              {isAr ? 'إيقاف' : 'Stop'}
            </button>
          )}
          <textarea
            className="composer"
            dir="auto"
            aria-label={isAr ? 'رسالتك للوكيل' : 'Message your agent'}
            value={text}
            onChange={(event) => setText(event.target.value)}
            onKeyDown={handleKeyDown}
            placeholder={isAr ? 'اسأل، خطّط، أو ابدأ بفكرة…' : 'Ask, plan, or start with an idea…'}
            rows={1}
          />
          <button className="send-button" onClick={() => void sendMessage()} disabled={state.busy || !text.trim()}>
            <ArrowUp size={21} />
          </button>
          <div className="composer-meta"><span><Globe2 size={13} /> {isAr ? 'تحدث بلغتك' : 'Speak your language'}</span><span>{isAr ? 'Enter للإرسال · Shift + Enter لسطر جديد' : 'Enter to send · Shift + Enter for a new line'}</span></div>
        </div>
      </main>

      {providersOpen && (
        <div
          className="modal-backdrop"
          role="presentation"
          onClick={(event) => { if (event.target === event.currentTarget) setProvidersOpen(false); }}
        >
          <section className="provider-modal" role="dialog" aria-modal="true" aria-label={isAr ? 'مزودو النماذج' : 'Model providers'}>
            <div className="provider-modal-head">
              <div>
                <h2>{isAr ? 'مزودو النماذج' : 'Model providers'}</h2>
                <p>{isAr ? 'حالة الموجّه الحقيقية. لا تُعرض المفاتيح أبداً.' : 'Live routing state. Keys are never displayed.'}</p>
              </div>
              <button className="icon-button" onClick={() => setProvidersOpen(false)} aria-label={isAr ? 'إغلاق' : 'Close'}>
                <X size={16} />
              </button>
            </div>

            {vaultAvailable === false && (
              <div className="provider-note warn">
                {isAr
                  ? 'خزنة المفاتيح غير مفعّلة على الخادم. اضبط VAULT_KEY لتتمكن من حفظ مفتاحك.'
                  : 'The key vault is not configured on the server. Set VAULT_KEY to store your own key.'}
              </div>
            )}
            {providerNotice && <div className="provider-note" dir="auto">{providerNotice}</div>}

            <div className="provider-list">
              {providers.length === 0 && (
                <p className="provider-empty">{isAr ? 'لا توجد بيانات بعد.' : 'Nothing loaded yet.'}</p>
              )}
              {providers.map((provider) => (
                <article key={provider.id} className="provider-row">
                  <header>
                    <span className="provider-name"><i className={`status-dot ${provider.connected ? '' : 'offline'}`} />{provider.id}</span>
                    <span className={`badge ${provider.connected ? 'green' : ''}`}>
                      {provider.connected
                        ? (provider.source === 'account' ? (isAr ? 'مفتاحك' : 'your key') : (isAr ? 'مفتاح الخادم' : 'server key'))
                        : (isAr ? 'غير متصل' : 'not connected')}
                    </span>
                  </header>
                  <div className="provider-models" dir="ltr">{provider.models.map((model) => model.api_model).join(' · ')}</div>
                  {provider.notes && <small className="provider-notes" dir="auto">{provider.notes}</small>}
                  {!provider.connected && provider.connectable && (
                    <div className="provider-connect">
                      <input
                        type="password"
                        dir="ltr"
                        autoComplete="off"
                        placeholder={isAr ? 'ألصق مفتاح المزود' : 'Paste the provider key'}
                        value={keyDrafts[provider.id] ?? ''}
                        onChange={(event) => setKeyDrafts((prev) => ({ ...prev, [provider.id]: event.target.value }))}
                      />
                      <button
                        className="primary"
                        onClick={() => void connectProvider(provider.id)}
                        disabled={connectingId === provider.id || !(keyDrafts[provider.id] ?? '').trim()}
                      >
                        {connectingId === provider.id ? (isAr ? 'جارٍ التحقق' : 'Checking') : (isAr ? 'ربط' : 'Connect')}
                      </button>
                    </div>
                  )}
                  {!provider.connected && !provider.connectable && provider.key_env && (
                    <small className="provider-env" dir="ltr"><KeyRound size={12} /> {provider.key_env}</small>
                  )}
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
