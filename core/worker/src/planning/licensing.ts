import type { LicenseReport, LicenseVerdict, ResearchReport } from '../types';

/**
 * Permissive licenses the factory may reuse code from, keeping attribution.
 * Everything else is learn-only. When in doubt, learn-only.
 */
const REUSABLE_LICENSES = new Set([
  'mit',
  'apache-2.0',
  'apache 2.0',
  'bsd-2-clause',
  'bsd-3-clause',
  'bsd',
  'isc',
  '0bsd',
  'cc0-1.0',
  'unlicense',
]);

const LEARN_ONLY_LICENSES = new Set([
  'gpl-2.0',
  'gpl-3.0',
  'agpl-3.0',
  'lgpl-2.1',
  'lgpl-3.0',
  'mpl-2.0',
  'epl-2.0',
  'cddl-1.0',
  'sspl-1.0',
  'bsl-1.1',
  'sustainable use license',
  'proprietary',
  'unlicensed',
  'none',
  'unknown',
]);

/** Normalises SPDX-ish strings so the same license always matches. */
export function normalizeLicense(license: string): string {
  return license
    .trim()
    .toLowerCase()
    .replace(/\s+licen[cs]e$/, '')
    .replace(/^the\s+/, '')
    .replace(/\s+/g, ' ');
}

/**
 * License team classification.
 *
 * The Worker applies the policy table directly. Deep file-level scanning
 * (ScanCode, FOSSology, license texts inside vendored folders) runs in the
 * runner job, which is why every verdict keeps `needs_runner_scan: true`.
 */
export function classifyLicense(license: string): {
  verdict: 'reuse' | 'learn_only';
  reason: string;
  attribution_required: boolean;
} {
  const normalized = normalizeLicense(license);

  if (REUSABLE_LICENSES.has(normalized)) {
    return {
      verdict: 'reuse',
      reason: `Permissive license (${license}); reuse is allowed with attribution kept.`,
      attribution_required: true,
    };
  }

  if (LEARN_ONLY_LICENSES.has(normalized)) {
    return {
      verdict: 'learn_only',
      reason: `License (${license}) is copyleft, source-available or unclear; learn from behaviour only.`,
      attribution_required: false,
    };
  }

  return {
    verdict: 'learn_only',
    reason: `Unrecognised license (${license}); the policy is learn-only when in doubt.`,
    attribution_required: false,
  };
}

export function classifyLicenses(report: ResearchReport): LicenseReport {
  const verdicts: LicenseVerdict[] = report.candidates.map((candidate) => {
    const result = classifyLicense(candidate.license);
    return {
      candidate_id: candidate.id,
      name: candidate.name,
      license: candidate.license,
      verdict: result.verdict,
      reason: result.reason,
      attribution_required: result.attribution_required,
      needs_runner_scan: true,
    };
  });

  return {
    project_id: report.project_id,
    verdicts,
    tooling: 'Policy table in the core; ScanCode and FOSSology run in the runner job before reuse.',
    created_at: new Date().toISOString(),
  };
}

export function reusableCandidates(report: LicenseReport): string[] {
  return report.verdicts
    .filter((verdict) => verdict.verdict === 'reuse')
    .map((verdict) => verdict.candidate_id);
}
