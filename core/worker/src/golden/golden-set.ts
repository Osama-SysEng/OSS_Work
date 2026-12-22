/**
 * M9 power-up: the golden-project evaluation set.
 *
 * Brief section 14.6: "five small benchmark projects run weekly and whenever a
 * provider chain changes; their scores re-rank the chains, because free models
 * rotate."
 *
 * The set is deliberately small and deterministic so it can run anywhere, with
 * no account and no card. Each benchmark has a fixed prompt and a fixed check,
 * so a score is reproducible. The runner takes an injected completion function:
 * tests pass a mock, and a real deployment passes the router or a local
 * gateway. This module performs no I/O of its own.
 */

export interface GoldenCheckResult {
  passed: boolean;
  detail: string;
}

export interface GoldenBenchmark {
  id: string;
  name: string;
  description: string;
  prompt: string;
  maxTokens: number;
  /** Deterministic check of the model's reply. */
  check: (response: string) => GoldenCheckResult;
}

function contains(needle: string): (response: string) => GoldenCheckResult {
  return (response) => {
    const passed = response.toLowerCase().includes(needle.toLowerCase());
    return { passed, detail: passed ? `found "${needle}"` : `missing "${needle}"` };
  };
}

const jsonOkCheck = (response: string): GoldenCheckResult => {
  // Tolerate code fences and leading prose, but require a parseable status.
  const match = response.match(/\{[\s\S]*\}/);
  if (!match) return { passed: false, detail: 'no JSON object found' };
  try {
    const parsed = JSON.parse(match[0]) as { status?: string };
    if (parsed.status === 'ok') return { passed: true, detail: 'valid JSON with status=ok' };
    return { passed: false, detail: `status was "${parsed.status}", expected "ok"` };
  } catch {
    return { passed: false, detail: 'JSON did not parse' };
  }
};

const codeCheck = (response: string): GoldenCheckResult => {
  const hasFunction = /function\s+add|const\s+add|add\s*=|def\s+add/.test(response);
  const returnsSum = /return|=>|\+=/.test(response);
  if (hasFunction && returnsSum) return { passed: true, detail: 'defines add and returns a value' };
  return { passed: false, detail: `hasFunction=${hasFunction}, returnsSum=${returnsSum}` };
};

/** The five benchmark projects. Order is stable so scores are comparable. */
export const GOLDEN_SET: GoldenBenchmark[] = [
  {
    id: 'golden-arithmetic',
    name: 'Exact arithmetic',
    description: 'A single deterministic arithmetic answer.',
    prompt: 'What is 17 + 25? Reply with only the number.',
    maxTokens: 10,
    check: contains('42'),
  },
  {
    id: 'golden-json',
    name: 'Structured JSON output',
    description: 'The model must return a valid JSON object and nothing else.',
    prompt: 'Return exactly the JSON object {"status":"ok"} and nothing else.',
    maxTokens: 30,
    check: jsonOkCheck,
  },
  {
    id: 'golden-code',
    name: 'Tiny code generation',
    description: 'The model writes a minimal function.',
    prompt: 'Write a function named add that returns the sum of two numbers. Reply with only the code.',
    maxTokens: 80,
    check: codeCheck,
  },
  {
    id: 'golden-classify',
    name: 'Sentiment classification',
    description: 'One-word classification with a fixed expected label.',
    prompt: 'Classify the sentiment of "This is great!" as positive, negative, or neutral. Reply with one word.',
    maxTokens: 10,
    check: contains('positive'),
  },
  {
    id: 'golden-extract',
    name: 'Information extraction',
    description: 'Extract a fixed value from a sentence.',
    prompt: 'Extract the email from "Contact me at alice@example.com." Reply with only the email.',
    maxTokens: 20,
    check: contains('alice@example.com'),
  },
];

/** One provider/model's answer to one benchmark. */
export interface GoldenCompletion {
  provider: string;
  model: string;
  response: string;
}

/** Injected so the runner stays free of I/O and testable. */
export type GoldenCompletionFn = (benchmark: GoldenBenchmark) => Promise<GoldenCompletion>;

export interface GoldenBenchmarkResult {
  benchmarkId: string;
  passed: boolean;
  detail: string;
  provider: string;
  model: string;
}

export interface GoldenChainScore {
  chain: string;
  provider: string;
  model: string;
  passed: number;
  total: number;
  score: number;
  results: GoldenBenchmarkResult[];
}

export interface GoldenSetReport {
  ranAt: string;
  benchmarkCount: number;
  chains: GoldenChainScore[];
  /** Chains sorted best-first; this is what re-ranks the router. */
  ranking: GoldenChainScore[];
}

/** Runs the whole set against one completion function and scores it. */
export async function runGoldenChain(chain: string, provider: string, model: string, complete: GoldenCompletionFn): Promise<GoldenChainScore> {
  const results: GoldenBenchmarkResult[] = [];
  for (const benchmark of GOLDEN_SET) {
    const completion = await complete(benchmark);
    const check = benchmark.check(completion.response);
    results.push({
      benchmarkId: benchmark.id,
      passed: check.passed,
      detail: check.detail,
      provider: completion.provider,
      model: completion.model,
    });
  }
  const passed = results.filter((result) => result.passed).length;
  return {
    chain,
    provider,
    model,
    passed,
    total: results.length,
    score: results.length === 0 ? 0 : passed / results.length,
    results,
  };
}

/** Runs every chain and returns the report with a best-first ranking. */
export async function runGoldenSet(
  chains: Array<{ chain: string; provider: string; model: string; complete: GoldenCompletionFn }>,
): Promise<GoldenSetReport> {
  const scored: GoldenChainScore[] = [];
  for (const entry of chains) {
    scored.push(await runGoldenChain(entry.chain, entry.provider, entry.model, entry.complete));
  }
  // Best-first; ties broken by chain name so the order is deterministic.
  const ranking = [...scored].sort((a, b) => (b.score - a.score) || a.chain.localeCompare(b.chain));
  return {
    ranAt: new Date().toISOString(),
    benchmarkCount: GOLDEN_SET.length,
    chains: scored,
    ranking,
  };
}

/**
 * Re-ranks provider chains from golden-set scores. A chain that scores worse
 * than the current primary is not promoted; this is the rule prompt versioning
 * and adapter promotion rely on (brief 14.6 and 14.14).
 */
export function applyGoldenRanking<T extends { id: string; score: number }>(items: T[], ranking: GoldenChainScore[]): T[] {
  const scoreById = new Map(ranking.map((entry) => [`${entry.provider}/${entry.model}`, entry.score]));
  return [...items]
    .map((item) => ({ item, score: scoreById.get(item.id) ?? item.score }))
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.item);
}
