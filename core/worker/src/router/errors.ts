import type { QuotaEntry } from '../types.ts';

export type ProviderErrorKind = 'auth' | 'quota' | 'unavailable' | 'rejected' | 'timeout';

export interface ProviderErrorContext {
  provider: string;
  model?: string;
  status?: number;
  body?: string;
  cause?: unknown;
  timedOut?: boolean;
  resetAt?: string;
}

export class ProviderCallError extends Error {
  readonly kind: ProviderErrorKind;
  readonly provider: string;
  readonly model?: string;
  readonly status?: number;
  readonly retryable: boolean;
  readonly failover: boolean;
  readonly pause: boolean;
  readonly resetAt?: string;

  constructor(context: ProviderErrorContext & { kind: ProviderErrorKind }) {
    const { kind, provider, model, status, resetAt, cause } = context;
    super(`Provider ${provider}${model ? `/${model}` : ''} failed: ${kind}${status ? ` (HTTP ${status})` : ''}`);
    this.name = 'ProviderCallError';
    this.kind = kind;
    this.provider = provider;
    this.model = model;
    this.status = status;
    this.resetAt = resetAt;
    this.retryable = kind === 'quota' || kind === 'unavailable' || kind === 'timeout';
    this.failover = this.retryable;
    this.pause = kind === 'quota';
    if (cause) this.cause = cause;
  }
}

function isAbortError(error: unknown): boolean {
  if (!error) return false;
  const name = (error as { name?: string }).name;
  return name === 'AbortError' || name === 'TimeoutError';
}

function looksLikeModelNotFound(body: string): boolean {
  return /\b(model|not found|no such model|unknown model)\b/i.test(body);
}

export function classifyProviderError(context: ProviderErrorContext): ProviderCallError {
  const { provider, model, status, body = '', cause, timedOut } = context;

  if (timedOut || isAbortError(cause)) {
    return new ProviderCallError({ ...context, kind: 'timeout' });
  }

  if (status === 401 || status === 403) {
    return new ProviderCallError({ ...context, kind: 'auth' });
  }

  if (status === 408) {
    return new ProviderCallError({ ...context, kind: 'timeout' });
  }

  if (status === 429) {
    return new ProviderCallError({ ...context, kind: 'quota' });
  }

  if (status && status >= 500) {
    return new ProviderCallError({ ...context, kind: 'unavailable' });
  }

  if (status === 404) {
    return new ProviderCallError({
      ...context,
      kind: looksLikeModelNotFound(body) ? 'rejected' : 'unavailable',
    });
  }

  if (status === 400 || status === 422) {
    return new ProviderCallError({ ...context, kind: 'rejected' });
  }

  if (status && status >= 400) {
    return new ProviderCallError({ ...context, kind: 'rejected' });
  }

  if (cause) {
    return new ProviderCallError({ ...context, kind: 'unavailable' });
  }

  return new ProviderCallError({ ...context, kind: 'unavailable' });
}

export function statusForKind(kind: ProviderErrorKind): QuotaEntry['status'] {
  switch (kind) {
    case 'auth':
      return 'auth_failed';
    case 'quota':
      return 'quota';
    case 'unavailable':
      return 'unavailable';
    case 'rejected':
      return 'rejected';
    case 'timeout':
      return 'timeout';
  }
}
