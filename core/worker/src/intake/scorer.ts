import type { ProjectSpec, TaskType } from '../types';

/**
 * Deterministic intake scorer.
 *
 * The CEO prompt would normally involve an LLM. Until model keys are wired in,
 * this module applies the checklist from section 2.4 of the brief with explicit,
 * inspectable heuristics. It never claims more than it can prove: every score
 * maps to a concrete, listed field.
 */

export const INTAKE_WEIGHTS = {
  goalUsers: 15,
  features: 20,
  outOfScope: 5,
  platform: 10,
  dataSources: 10,
  authRoles: 10,
  design: 5,
  languages: 5,
  integrations: 5,
  deployment: 5,
  success: 10,
} as const;

export type IntakeDecision = 'start' | 'ask' | 'interview';

export interface IntakeOption {
  value: string;
  label_ar: string;
  label_en: string;
  recommended?: boolean;
  reason?: string;
}

export interface IntakeQuestion {
  id: string;
  field: keyof ProjectSpec;
  prompt_ar: string;
  prompt_en: string;
  options: IntakeOption[];
}

export interface IntakeResult {
  score: number;
  decision: IntakeDecision;
  missing: string[];
  questions: IntakeQuestion[];
  summary_ar: string;
  summary_en: string;
  assumptions: string[];
  round: number;
}

const KEYWORD_GROUPS = {
  features: [
    'login',
    'authentication',
    'signup',
    'ordering',
    'cart',
    'checkout',
    'payment',
    'search',
    'dashboard',
    'profile',
    'notification',
    'admin',
    'upload',
    'export',
    'report',
    'booking',
    'menu',
    'inventory',
  ],
  design: ['design', 'style', 'theme', 'color', 'ui', 'ux', 'minimal', 'modern', 'warm', 'brand'],
  integrations: ['integrate', 'integration', 'stripe', 'whatsapp', 'google', 'slack', 'github', 'api'],
  deployment: ['deploy', 'cloudflare', 'vercel', 'netlify', 'aws', 'render', 'server', 'host'],
  success: ['success', 'must', 'so that', 'acceptance', 'should work', 'goal is'],
  data: ['csv', 'xlsx', 'json', 'database', 'dump', 'dataset', 'spreadsheet'],
  outOfScope: ['exclude', 'out of scope', 'without', 'not included', 'no payments', 'لا يشمل'],
  auth: ['login', 'auth', 'account', 'admin', 'customer', 'role', 'permission'],
  languages: ['arabic', 'english', 'bilingual', 'عربي', 'إنجليزي', 'rtl', 'ltr'],
};

function containsAny(text: string, words: string[]): boolean {
  return words.some((word) => text.includes(word));
}

function detectPlatform(text: string): string {
  if (containsAny(text, ['flutter', 'mobile app', 'android', 'ios'])) return 'flutter';
  if (containsAny(text, ['automation', 'workflow', 'cron', 'pipeline'])) return 'automation';
  // A website that also exposes an API is still a website: the explicit web
  // surface wins over the incidental mention of an endpoint.
  if (containsAny(text, ['website', 'web app', 'webapp', 'landing', 'site', 'store', 'shop'])) return 'web';
  if (containsAny(text, ['api', 'backend', 'endpoint'])) return 'api';
  if (containsAny(text, ['data product', 'dashboard', 'dataset', 'csv'])) return 'data';
  return '';
}

function detectType(text: string, platform: string): TaskType {
  if (containsAny(text, ['extend', 'add feature', 'bug fix', 'existing repo'])) return 'extend';
  if (containsAny(text, ['refactor', 'clean code', 'dead code', 'lint'])) return 'clean_code';
  // Mentioning a CSV or a dashboard does not turn a website into a data job.
  // Only an explicit data task, or a data-only platform, selects clean_data.
  if (containsAny(text, ['clean data', 'clean the data', 'data cleaning', 'analyze data', 'data analysis'])) {
    return 'clean_data';
  }
  if (platform === 'data') return 'clean_data';
  if (platform === 'automation') return 'automation';
  if (!platform) return 'chat';
  return 'build_new';
}

function detectFeatures(text: string): string[] {
  return KEYWORD_GROUPS.features.filter((word) => text.includes(word));
}

function detectMatches(text: string, group: keyof typeof KEYWORD_GROUPS): string[] {
  return KEYWORD_GROUPS[group].filter((word) => text.includes(word));
}

function detectRoles(text: string): string[] {
  const roles: string[] = [];
  if (containsAny(text, ['admin', 'owner', 'manager'])) roles.push('admin');
  if (containsAny(text, ['customer', 'user', 'login', 'signup', 'account'])) roles.push('user');
  return roles;
}

function detectUsers(text: string): string {
  if (containsAny(text, ['customers', 'shoppers', 'consumers', 'clients'])) return 'customers';
  if (containsAny(text, ['businesses', 'companies', 'b2b', 'organizations'])) return 'businesses';
  if (containsAny(text, ['internal team', 'employees', 'staff', 'team members'])) return 'internal team';
  if (containsAny(text, ['users', 'people', 'visitors'])) return 'users';
  return '';
}

function hasNegatedTopic(text: string, topic: string): boolean {
  return new RegExp(`(no|without|exclude|out of scope[:\\s]*)[^.]{0,20}${topic}`).test(text);
}

function detectLanguages(text: string): string[] {
  const found: string[] = [];
  if (containsAny(text, ['arabic', 'عربي', 'rtl'])) found.push('ar');
  if (containsAny(text, ['english', 'إنجليزي', 'ltr'])) found.push('en');
  return found;
}

/**
 * Builds an editable draft spec from a free-text first message.
 * Fields not present stay empty so the scorer can ask for them.
 */
export function draftSpecFromMessage(message: string, base: Partial<ProjectSpec> = {}): ProjectSpec {
  const text = message.toLowerCase();
  const platform = base.platform ?? detectPlatform(text);
  const design = detectMatches(text, 'design');
  const data = detectMatches(text, 'data');
  const integrations = detectMatches(text, 'integrations')
    .filter((word) => word !== 'integrate' && word !== 'integration');
  const roles = detectRoles(text);

  return {
    id: base.id ?? crypto.randomUUID(),
    type: base.type ?? detectType(text, platform),
    goal: base.goal ?? message.trim(),
    users: base.users ?? detectUsers(text),
    features: base.features ?? detectFeatures(text),
    out_of_scope: base.out_of_scope ?? (containsAny(text, KEYWORD_GROUPS.outOfScope) ? ['items explicitly excluded'] : []),
    platform,
    project_type: base.project_type ?? (platform === 'web' ? 'website' : platform || 'unknown'),
    data_sources: base.data_sources ?? (hasNegatedTopic(text, 'data') ? ['none'] : (data.length > 0 ? data : [])),
    auth_roles: base.auth_roles ?? (hasNegatedTopic(text, 'auth') || hasNegatedTopic(text, 'login') ? ['none'] : roles),
    design_preferences: base.design_preferences ?? (design.length > 0 ? design : []),
    languages: base.languages ?? detectLanguages(text),
    integrations: base.integrations ?? (hasNegatedTopic(text, 'integrations?') ? ['none'] : (integrations.length > 0 ? integrations : [])),
    deployment_target: base.deployment_target ?? (containsAny(text, KEYWORD_GROUPS.deployment) ? 'cloudflare' : ''),
    success_criteria: base.success_criteria ?? (containsAny(text, KEYWORD_GROUPS.success) ? ['user acceptance'] : []),
    confidential: base.confidential ?? false,
    private_repo: base.private_repo ?? false,
    created_at: base.created_at ?? new Date().toISOString(),
  };
}

function hasList(value: string[] | undefined): boolean {
  return Array.isArray(value) && value.length > 0;
}

const QUESTION_BANK: Record<string, IntakeQuestion> = {
  users: {
    id: 'q_users',
    field: 'users',
    prompt_ar: 'من المستخدمون الأساسيون؟',
    prompt_en: 'Who are the primary users?',
    options: [
      { value: 'consumers', label_ar: 'مستهلكون أفراد', label_en: 'Consumers', recommended: true, reason: 'أسرع نطاق للإطلاق' },
      { value: 'businesses', label_ar: 'شركات', label_en: 'Businesses', reason: 'يتطلب صلاحيات وفواتير' },
      { value: 'internal_team', label_ar: 'فريق داخلي', label_en: 'Internal team', reason: 'نطاق أصغر وأسرع' },
    ],
  },
  features: {
    id: 'q_features',
    field: 'features',
    prompt_ar: 'ما أهم ميزتين في النسخة الأولى؟',
    prompt_en: 'What are the two most important features for v1?',
    options: [
      { value: 'browse,contact', label_ar: 'تصفح وتواصل', label_en: 'Browse and contact', recommended: true, reason: 'أقل نطاق قابل للإطلاق' },
      { value: 'browse,ordering', label_ar: 'تصفح وطلب', label_en: 'Browse and ordering', reason: 'يتطلب سلة ودفع' },
      { value: 'dashboard,reports', label_ar: 'لوحة وتقارير', label_en: 'Dashboard and reports', reason: 'مناسب للأدوات الداخلية' },
    ],
  },
  out_of_scope: {
    id: 'q_out_of_scope',
    field: 'out_of_scope',
    prompt_ar: 'ما الذي لا يدخل في النسخة الأولى؟',
    prompt_en: 'What is explicitly out of scope for v1?',
    options: [
      { value: 'payments', label_ar: 'المدفوعات', label_en: 'Payments', recommended: true, reason: 'يقلل التعقيد والامتثال' },
      { value: 'mobile_app', label_ar: 'تطبيق الجوال', label_en: 'Mobile app', reason: 'يمكن تأجيله' },
      { value: 'none', label_ar: 'لا شيء محدد', label_en: 'Nothing yet', reason: 'سنسجل افتراضاً' },
    ],
  },
  platform: {
    id: 'q_platform',
    field: 'platform',
    prompt_ar: 'ما المنصة المستهدفة؟',
    prompt_en: 'Which platform should this target?',
    options: [
      { value: 'web', label_ar: 'ويب', label_en: 'Web', recommended: true, reason: 'أسرع إطلاق مجاني' },
      { value: 'api', label_ar: 'API/خادم', label_en: 'API/Backend', reason: 'مناسب للتكاملات' },
      { value: 'flutter', label_ar: 'تطبيق Flutter', label_en: 'Flutter app', reason: 'يتطلب بناءً منفصلاً' },
      { value: 'automation', label_ar: 'أتمتة', label_en: 'Automation', reason: 'مناسب للمهام المتكررة' },
    ],
  },
  data_sources: {
    id: 'q_data_sources',
    field: 'data_sources',
    prompt_ar: 'هل ستستخدم بيانات موجودة؟',
    prompt_en: 'Will you use existing data?',
    options: [
      { value: 'none', label_ar: 'لا بيانات', label_en: 'No existing data', recommended: true, reason: 'نبدأ بقاعدة جديدة' },
      { value: 'csv_upload', label_ar: 'رفع CSV', label_en: 'CSV upload', reason: 'يتطلب تنظيفاً وتحققاً' },
      { value: 'api_sync', label_ar: 'مزامنة API', label_en: 'API sync', reason: 'يتطلب مفاتيح وحدود' },
    ],
  },
  auth_roles: {
    id: 'q_auth_roles',
    field: 'auth_roles',
    prompt_ar: 'ما الأدوار والصلاحيات المطلوبة؟',
    prompt_en: 'Which roles and permissions are required?',
    options: [
      { value: 'none', label_ar: 'بدون تسجيل دخول', label_en: 'No login', recommended: true, reason: 'أقل مخاطر وأسرع' },
      { value: 'user', label_ar: 'مستخدم مسجل', label_en: 'Registered user', reason: 'يتطلب حساباً وجلسات' },
      { value: 'admin,user', label_ar: 'مدير ومستخدم', label_en: 'Admin and user', reason: 'يتطلب صلاحيات' },
    ],
  },
  design_preferences: {
    id: 'q_design',
    field: 'design_preferences',
    prompt_ar: 'ما الأسلوب البصري المفضل؟',
    prompt_en: 'What visual style do you prefer?',
    options: [
      { value: 'clean,modern', label_ar: 'بسيط وعصري', label_en: 'Clean and modern', recommended: true, reason: 'افتراضي آمن' },
      { value: 'warm,friendly', label_ar: 'دافئ وودود', label_en: 'Warm and friendly', reason: 'مناسب للمتاجر' },
      { value: 'formal,corporate', label_ar: 'رسمي ومؤسسي', label_en: 'Formal and corporate', reason: 'مناسب للأعمال' },
    ],
  },
  languages: {
    id: 'q_languages',
    field: 'languages',
    prompt_ar: 'ما لغات الواجهة؟',
    prompt_en: 'Which interface languages?',
    options: [
      { value: 'ar', label_ar: 'العربية فقط', label_en: 'Arabic only', recommended: true, reason: 'يناسب الجمهور المحلي' },
      { value: 'ar,en', label_ar: 'العربية والإنجليزية', label_en: 'Arabic and English', reason: 'يتطلب RTL وLTR' },
      { value: 'en', label_ar: 'الإنجليزية فقط', label_en: 'English only', reason: 'أبسط للنطاق العالمي' },
    ],
  },
  integrations: {
    id: 'q_integrations',
    field: 'integrations',
    prompt_ar: 'أي تكاملات خارجية مطلوبة؟',
    prompt_en: 'Which external integrations are required?',
    options: [
      { value: 'none', label_ar: 'لا تكاملات', label_en: 'None', recommended: true, reason: 'كلها مجانية بدون مفاتيح' },
      { value: 'email', label_ar: 'بريد إلكتروني', label_en: 'Email', reason: 'يتطلب مزوداً مجانياً' },
      { value: 'payments', label_ar: 'مدفوعات', label_en: 'Payments', reason: 'يتطلب حساب دفع' },
    ],
  },
  deployment_target: {
    id: 'q_deployment',
    field: 'deployment_target',
    prompt_ar: 'أين تريد النشر؟',
    prompt_en: 'Where should it deploy?',
    options: [
      { value: 'cloudflare_pages', label_ar: 'Cloudflare Pages', label_en: 'Cloudflare Pages', recommended: true, reason: 'طبقة مجانية دائمة' },
      { value: 'cloudflare_workers', label_ar: 'Cloudflare Workers', label_en: 'Cloudflare Workers', reason: 'مناسب للـ API' },
      { value: 'render', label_ar: 'Render', label_en: 'Render', reason: 'خدمة مجانية تنام بعد 15 دقيقة' },
    ],
  },
  success_criteria: {
    id: 'q_success',
    field: 'success_criteria',
    prompt_ar: 'كيف نعرف أن النسخة الأولى نجحت؟',
    prompt_en: 'How will we know v1 succeeded?',
    options: [
      { value: 'deploy_and_use', label_ar: 'منشور وقابل للاستخدام', label_en: 'Deployed and usable', recommended: true, reason: 'معيار قابل للتحقق' },
      { value: 'order_completed', label_ar: 'إتمام طلب كامل', label_en: 'A full order completes', reason: 'يتطلب تدفق الطلب' },
      { value: 'tests_pass', label_ar: 'كل الاختبارات تمر', label_en: 'All tests pass', reason: 'جودة قابلة للقياس' },
    ],
  },
};

/**
 * Scores a spec and returns the next intake action.
 * `round` is 0-based and capped at 3 by the caller.
 */
export function scoreSpec(spec: ProjectSpec, round = 0): IntakeResult {
  let score = 0;
  const missing: string[] = [];

  const goalUsers = Boolean(spec.goal && spec.users);
  if (goalUsers) score += INTAKE_WEIGHTS.goalUsers;
  else missing.push(spec.goal ? 'users' : 'goal');

  if (hasList(spec.features) && spec.features.length >= 2) score += INTAKE_WEIGHTS.features;
  else missing.push('features');

  if (hasList(spec.out_of_scope)) score += INTAKE_WEIGHTS.outOfScope;
  else missing.push('out_of_scope');

  if (spec.platform && spec.project_type) score += INTAKE_WEIGHTS.platform;
  else missing.push('platform');

  if (hasList(spec.data_sources)) score += INTAKE_WEIGHTS.dataSources;
  else missing.push('data_sources');

  if (hasList(spec.auth_roles)) score += INTAKE_WEIGHTS.authRoles;
  else missing.push('auth_roles');

  if (hasList(spec.design_preferences)) score += INTAKE_WEIGHTS.design;
  else missing.push('design_preferences');

  if (hasList(spec.languages)) score += INTAKE_WEIGHTS.languages;
  else missing.push('languages');

  if (hasList(spec.integrations)) score += INTAKE_WEIGHTS.integrations;
  else missing.push('integrations');

  if (spec.deployment_target) score += INTAKE_WEIGHTS.deployment;
  else missing.push('deployment_target');

  if (hasList(spec.success_criteria)) score += INTAKE_WEIGHTS.success;
  else missing.push('success_criteria');

  // Rounds are finite. After the last round the interview must end even when the
  // score is still below the start threshold; the remaining gaps are recorded as
  // explicit assumptions for Gate A instead of leaving the person with no
  // questions and no next step.
  const exhausted = round >= 3;
  const decision: IntakeDecision = score >= 85 || exhausted ? 'start' : score >= 60 ? 'ask' : 'interview';

  // At most three questions per turn; after three rounds we stop asking and
  // record explicit assumptions for Gate A.
  const questions = round >= 3
    ? []
    : missing
        .map((field) => QUESTION_BANK[field])
        .filter((question): question is IntakeQuestion => Boolean(question))
        .slice(0, 3);

  const assumptions = round >= 3
    ? missing.map((field) => `assumed:${field}`)
    : [];

  const missingAr = missing.length > 0 ? missing.join('، ') : 'لا شيء';
  const summaryAr = `درجة الاكتمال ${score} من 100. الناقص: ${missingAr}.`;
  const summaryEn = `Completeness ${score}/100. Missing: ${missing.join(', ') || 'nothing'}.`;

  return {
    score,
    decision,
    missing,
    questions,
    summary_ar: summaryAr,
    summary_en: summaryEn,
    assumptions,
    round,
  };
}

const SCALAR_FIELDS = new Set<string>([
  'id',
  'type',
  'goal',
  'users',
  'platform',
  'project_type',
  'deployment_target',
  'created_at',
]);

const BOOLEAN_FIELDS = new Set<string>(['confidential', 'private_repo']);

/** Applies answers keyed by ProjectSpec field name to a draft spec. */
export function applyAnswers(spec: ProjectSpec, answers: Record<string, string | string[]>): ProjectSpec {
  const next: ProjectSpec = { ...spec };
  for (const [field, raw] of Object.entries(answers)) {
    if (!(field in next)) continue;

    const values = Array.isArray(raw)
      ? raw
      : raw.split(',').map((item) => item.trim()).filter(Boolean);

    if (BOOLEAN_FIELDS.has(field)) {
      (next as unknown as Record<string, unknown>)[field] = values[0] === 'true' || values[0] === '1';
      continue;
    }

    if (SCALAR_FIELDS.has(field)) {
      (next as unknown as Record<string, unknown>)[field] = values[0] ?? '';
      continue;
    }

    (next as unknown as Record<string, unknown>)[field] = values;
  }
  return next;
}
