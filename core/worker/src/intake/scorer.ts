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
  outOfScope: ['exclude', 'out of scope', 'without', 'not included', 'no payments', '┘ä╪º ┘è╪┤┘à┘ä'],
  auth: ['login', 'auth', 'account', 'admin', 'customer', 'role', 'permission'],
  languages: ['arabic', 'english', 'bilingual', '╪╣╪▒╪¿┘è', '╪Ñ┘å╪¼┘ä┘è╪▓┘è', 'rtl', 'ltr'],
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
  if (containsAny(text, ['arabic', '╪╣╪▒╪¿┘è', 'rtl'])) found.push('ar');
  if (containsAny(text, ['english', '╪Ñ┘å╪¼┘ä┘è╪▓┘è', 'ltr'])) found.push('en');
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
    prompt_ar: '┘à┘å ╪º┘ä┘à╪│╪¬╪«╪»┘à┘ê┘å ╪º┘ä╪ú╪│╪º╪│┘è┘ê┘å╪ƒ',
    prompt_en: 'Who are the primary users?',
    options: [
      { value: 'consumers', label_ar: '┘à╪│╪¬┘ç┘ä┘â┘ê┘å ╪ú┘ü╪▒╪º╪»', label_en: 'Consumers', recommended: true, reason: '╪ú╪│╪▒╪╣ ┘å╪╖╪º┘é ┘ä┘ä╪Ñ╪╖┘ä╪º┘é' },
      { value: 'businesses', label_ar: '╪┤╪▒┘â╪º╪¬', label_en: 'Businesses', reason: '┘è╪¬╪╖┘ä╪¿ ╪╡┘ä╪º╪¡┘è╪º╪¬ ┘ê┘ü┘ê╪º╪¬┘è╪▒' },
      { value: 'internal_team', label_ar: '┘ü╪▒┘è┘é ╪»╪º╪«┘ä┘è', label_en: 'Internal team', reason: '┘å╪╖╪º┘é ╪ú╪╡╪║╪▒ ┘ê╪ú╪│╪▒╪╣' },
    ],
  },
  features: {
    id: 'q_features',
    field: 'features',
    prompt_ar: '┘à╪º ╪ú┘ç┘à ┘à┘è╪▓╪¬┘è┘å ┘ü┘è ╪º┘ä┘å╪│╪«╪⌐ ╪º┘ä╪ú┘ê┘ä┘ë╪ƒ',
    prompt_en: 'What are the two most important features for v1?',
    options: [
      { value: 'browse,contact', label_ar: '╪¬╪╡┘ü╪¡ ┘ê╪¬┘ê╪º╪╡┘ä', label_en: 'Browse and contact', recommended: true, reason: '╪ú┘é┘ä ┘å╪╖╪º┘é ┘é╪º╪¿┘ä ┘ä┘ä╪Ñ╪╖┘ä╪º┘é' },
      { value: 'browse,ordering', label_ar: '╪¬╪╡┘ü╪¡ ┘ê╪╖┘ä╪¿', label_en: 'Browse and ordering', reason: '┘è╪¬╪╖┘ä╪¿ ╪│┘ä╪⌐ ┘ê╪»┘ü╪╣' },
      { value: 'dashboard,reports', label_ar: '┘ä┘ê╪¡╪⌐ ┘ê╪¬┘é╪º╪▒┘è╪▒', label_en: 'Dashboard and reports', reason: '┘à┘å╪º╪│╪¿ ┘ä┘ä╪ú╪»┘ê╪º╪¬ ╪º┘ä╪»╪º╪«┘ä┘è╪⌐' },
    ],
  },
  out_of_scope: {
    id: 'q_out_of_scope',
    field: 'out_of_scope',
    prompt_ar: '┘à╪º ╪º┘ä╪░┘è ┘ä╪º ┘è╪»╪«┘ä ┘ü┘è ╪º┘ä┘å╪│╪«╪⌐ ╪º┘ä╪ú┘ê┘ä┘ë╪ƒ',
    prompt_en: 'What is explicitly out of scope for v1?',
    options: [
      { value: 'payments', label_ar: '╪º┘ä┘à╪»┘ü┘ê╪╣╪º╪¬', label_en: 'Payments', recommended: true, reason: '┘è┘é┘ä┘ä ╪º┘ä╪¬╪╣┘é┘è╪» ┘ê╪º┘ä╪º┘à╪¬╪½╪º┘ä' },
      { value: 'mobile_app', label_ar: '╪¬╪╖╪¿┘è┘é ╪º┘ä╪¼┘ê╪º┘ä', label_en: 'Mobile app', reason: '┘è┘à┘â┘å ╪¬╪ú╪¼┘è┘ä┘ç' },
      { value: 'none', label_ar: '┘ä╪º ╪┤┘è╪í ┘à╪¡╪»╪»', label_en: 'Nothing yet', reason: '╪│┘å╪│╪¼┘ä ╪º┘ü╪¬╪▒╪º╪╢╪º┘ï' },
    ],
  },
  platform: {
    id: 'q_platform',
    field: 'platform',
    prompt_ar: '┘à╪º ╪º┘ä┘à┘å╪╡╪⌐ ╪º┘ä┘à╪│╪¬┘ç╪»┘ü╪⌐╪ƒ',
    prompt_en: 'Which platform should this target?',
    options: [
      { value: 'web', label_ar: '┘ê┘è╪¿', label_en: 'Web', recommended: true, reason: '╪ú╪│╪▒╪╣ ╪Ñ╪╖┘ä╪º┘é ┘à╪¼╪º┘å┘è' },
      { value: 'api', label_ar: 'API/╪«╪º╪»┘à', label_en: 'API/Backend', reason: '┘à┘å╪º╪│╪¿ ┘ä┘ä╪¬┘â╪º┘à┘ä╪º╪¬' },
      { value: 'flutter', label_ar: '╪¬╪╖╪¿┘è┘é Flutter', label_en: 'Flutter app', reason: '┘è╪¬╪╖┘ä╪¿ ╪¿┘å╪º╪í┘ï ┘à┘å┘ü╪╡┘ä╪º┘ï' },
      { value: 'automation', label_ar: '╪ú╪¬┘à╪¬╪⌐', label_en: 'Automation', reason: '┘à┘å╪º╪│╪¿ ┘ä┘ä┘à┘ç╪º┘à ╪º┘ä┘à╪¬┘â╪▒╪▒╪⌐' },
    ],
  },
  data_sources: {
    id: 'q_data_sources',
    field: 'data_sources',
    prompt_ar: '┘ç┘ä ╪│╪¬╪│╪¬╪«╪»┘à ╪¿┘è╪º┘å╪º╪¬ ┘à┘ê╪¼┘ê╪»╪⌐╪ƒ',
    prompt_en: 'Will you use existing data?',
    options: [
      { value: 'none', label_ar: '┘ä╪º ╪¿┘è╪º┘å╪º╪¬', label_en: 'No existing data', recommended: true, reason: '┘å╪¿╪»╪ú ╪¿┘é╪º╪╣╪»╪⌐ ╪¼╪»┘è╪»╪⌐' },
      { value: 'csv_upload', label_ar: '╪▒┘ü╪╣ CSV', label_en: 'CSV upload', reason: '┘è╪¬╪╖┘ä╪¿ ╪¬┘å╪╕┘è┘ü╪º┘ï ┘ê╪¬╪¡┘é┘é╪º┘ï' },
      { value: 'api_sync', label_ar: '┘à╪▓╪º┘à┘å╪⌐ API', label_en: 'API sync', reason: '┘è╪¬╪╖┘ä╪¿ ┘à┘ü╪º╪¬┘è╪¡ ┘ê╪¡╪»┘ê╪»' },
    ],
  },
  auth_roles: {
    id: 'q_auth_roles',
    field: 'auth_roles',
    prompt_ar: '┘à╪º ╪º┘ä╪ú╪»┘ê╪º╪▒ ┘ê╪º┘ä╪╡┘ä╪º╪¡┘è╪º╪¬ ╪º┘ä┘à╪╖┘ä┘ê╪¿╪⌐╪ƒ',
    prompt_en: 'Which roles and permissions are required?',
    options: [
      { value: 'none', label_ar: '╪¿╪»┘ê┘å ╪¬╪│╪¼┘è┘ä ╪»╪«┘ê┘ä', label_en: 'No login', recommended: true, reason: '╪ú┘é┘ä ┘à╪«╪º╪╖╪▒ ┘ê╪ú╪│╪▒╪╣' },
      { value: 'user', label_ar: '┘à╪│╪¬╪«╪»┘à ┘à╪│╪¼┘ä', label_en: 'Registered user', reason: '┘è╪¬╪╖┘ä╪¿ ╪¡╪│╪º╪¿╪º┘ï ┘ê╪¼┘ä╪│╪º╪¬' },
      { value: 'admin,user', label_ar: '┘à╪»┘è╪▒ ┘ê┘à╪│╪¬╪«╪»┘à', label_en: 'Admin and user', reason: '┘è╪¬╪╖┘ä╪¿ ╪╡┘ä╪º╪¡┘è╪º╪¬' },
    ],
  },
  design_preferences: {
    id: 'q_design',
    field: 'design_preferences',
    prompt_ar: '┘à╪º ╪º┘ä╪ú╪│┘ä┘ê╪¿ ╪º┘ä╪¿╪╡╪▒┘è ╪º┘ä┘à┘ü╪╢┘ä╪ƒ',
    prompt_en: 'What visual style do you prefer?',
    options: [
      { value: 'clean,modern', label_ar: '╪¿╪│┘è╪╖ ┘ê╪╣╪╡╪▒┘è', label_en: 'Clean and modern', recommended: true, reason: '╪º┘ü╪¬╪▒╪º╪╢┘è ╪ó┘à┘å' },
      { value: 'warm,friendly', label_ar: '╪»╪º┘ü╪ª ┘ê┘ê╪»┘ê╪»', label_en: 'Warm and friendly', reason: '┘à┘å╪º╪│╪¿ ┘ä┘ä┘à╪¬╪º╪¼╪▒' },
      { value: 'formal,corporate', label_ar: '╪▒╪│┘à┘è ┘ê┘à╪ñ╪│╪│┘è', label_en: 'Formal and corporate', reason: '┘à┘å╪º╪│╪¿ ┘ä┘ä╪ú╪╣┘à╪º┘ä' },
    ],
  },
  languages: {
    id: 'q_languages',
    field: 'languages',
    prompt_ar: '┘à╪º ┘ä╪║╪º╪¬ ╪º┘ä┘ê╪º╪¼┘ç╪⌐╪ƒ',
    prompt_en: 'Which interface languages?',
    options: [
      { value: 'ar', label_ar: '╪º┘ä╪╣╪▒╪¿┘è╪⌐ ┘ü┘é╪╖', label_en: 'Arabic only', recommended: true, reason: '┘è┘å╪º╪│╪¿ ╪º┘ä╪¼┘à┘ç┘ê╪▒ ╪º┘ä┘à╪¡┘ä┘è' },
      { value: 'ar,en', label_ar: '╪º┘ä╪╣╪▒╪¿┘è╪⌐ ┘ê╪º┘ä╪Ñ┘å╪¼┘ä┘è╪▓┘è╪⌐', label_en: 'Arabic and English', reason: '┘è╪¬╪╖┘ä╪¿ RTL ┘êLTR' },
      { value: 'en', label_ar: '╪º┘ä╪Ñ┘å╪¼┘ä┘è╪▓┘è╪⌐ ┘ü┘é╪╖', label_en: 'English only', reason: '╪ú╪¿╪│╪╖ ┘ä┘ä┘å╪╖╪º┘é ╪º┘ä╪╣╪º┘ä┘à┘è' },
    ],
  },
  integrations: {
    id: 'q_integrations',
    field: 'integrations',
    prompt_ar: '╪ú┘è ╪¬┘â╪º┘à┘ä╪º╪¬ ╪«╪º╪▒╪¼┘è╪⌐ ┘à╪╖┘ä┘ê╪¿╪⌐╪ƒ',
    prompt_en: 'Which external integrations are required?',
    options: [
      { value: 'none', label_ar: '┘ä╪º ╪¬┘â╪º┘à┘ä╪º╪¬', label_en: 'None', recommended: true, reason: '┘â┘ä┘ç╪º ┘à╪¼╪º┘å┘è╪⌐ ╪¿╪»┘ê┘å ┘à┘ü╪º╪¬┘è╪¡' },
      { value: 'email', label_ar: '╪¿╪▒┘è╪» ╪Ñ┘ä┘â╪¬╪▒┘ê┘å┘è', label_en: 'Email', reason: '┘è╪¬╪╖┘ä╪¿ ┘à╪▓┘ê╪»╪º┘ï ┘à╪¼╪º┘å┘è╪º┘ï' },
      { value: 'payments', label_ar: '┘à╪»┘ü┘ê╪╣╪º╪¬', label_en: 'Payments', reason: '┘è╪¬╪╖┘ä╪¿ ╪¡╪│╪º╪¿ ╪»┘ü╪╣' },
    ],
  },
  deployment_target: {
    id: 'q_deployment',
    field: 'deployment_target',
    prompt_ar: '╪ú┘è┘å ╪¬╪▒┘è╪» ╪º┘ä┘å╪┤╪▒╪ƒ',
    prompt_en: 'Where should it deploy?',
    options: [
      { value: 'cloudflare_pages', label_ar: 'Cloudflare Pages', label_en: 'Cloudflare Pages', recommended: true, reason: '╪╖╪¿┘é╪⌐ ┘à╪¼╪º┘å┘è╪⌐ ╪»╪º╪ª┘à╪⌐' },
      { value: 'cloudflare_workers', label_ar: 'Cloudflare Workers', label_en: 'Cloudflare Workers', reason: '┘à┘å╪º╪│╪¿ ┘ä┘ä┘Ç API' },
      { value: 'render', label_ar: 'Render', label_en: 'Render', reason: '╪«╪»┘à╪⌐ ┘à╪¼╪º┘å┘è╪⌐ ╪¬┘å╪º┘à ╪¿╪╣╪» 15 ╪»┘é┘è┘é╪⌐' },
    ],
  },
  success_criteria: {
    id: 'q_success',
    field: 'success_criteria',
    prompt_ar: '┘â┘è┘ü ┘å╪╣╪▒┘ü ╪ú┘å ╪º┘ä┘å╪│╪«╪⌐ ╪º┘ä╪ú┘ê┘ä┘ë ┘å╪¼╪¡╪¬╪ƒ',
    prompt_en: 'How will we know v1 succeeded?',
    options: [
      { value: 'deploy_and_use', label_ar: '┘à┘å╪┤┘ê╪▒ ┘ê┘é╪º╪¿┘ä ┘ä┘ä╪º╪│╪¬╪«╪»╪º┘à', label_en: 'Deployed and usable', recommended: true, reason: '┘à╪╣┘è╪º╪▒ ┘é╪º╪¿┘ä ┘ä┘ä╪¬╪¡┘é┘é' },
      { value: 'order_completed', label_ar: '╪Ñ╪¬┘à╪º┘à ╪╖┘ä╪¿ ┘â╪º┘à┘ä', label_en: 'A full order completes', reason: '┘è╪¬╪╖┘ä╪¿ ╪¬╪»┘ü┘é ╪º┘ä╪╖┘ä╪¿' },
      { value: 'tests_pass', label_ar: '┘â┘ä ╪º┘ä╪º╪«╪¬╪¿╪º╪▒╪º╪¬ ╪¬┘à╪▒', label_en: 'All tests pass', reason: '╪¼┘ê╪»╪⌐ ┘é╪º╪¿┘ä╪⌐ ┘ä┘ä┘é┘è╪º╪│' },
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

  const decision: IntakeDecision = score >= 85 ? 'start' : score >= 60 ? 'ask' : 'interview';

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

  const missingAr = missing.length > 0 ? missing.join('╪î ') : '┘ä╪º ╪┤┘è╪í';
  const summaryAr = `╪»╪▒╪¼╪⌐ ╪º┘ä╪º┘â╪¬┘à╪º┘ä ${score} ┘à┘å 100. ╪º┘ä┘å╪º┘é╪╡: ${missingAr}.`;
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
