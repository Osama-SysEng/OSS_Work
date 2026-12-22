import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { v4 as uuidv4 } from 'uuid';
import type { Env } from '../env.ts';
import type { AdaptationProposal, ChangeClass } from '../types';

export const improvementsRoutes = new Hono<{ Bindings: Env }>();

// Get improvements (weekly report + pending proposals)
improvementsRoutes.get('/', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  // Get pending proposals
  const proposals = await env.DB.prepare(`
    SELECT * FROM adaptation_proposals
    WHERE state IN ('proposed', 'approved')
    ORDER BY created_at DESC
  `).all();

  // Get recent changes
  const changes = await env.DB.prepare(`
    SELECT * FROM change_records
    ORDER BY created_at DESC LIMIT 20
  `).all();

  // Get weekly platform report (from canary runs)
  const weeklyReport = await generateWeeklyReport(env);

  return c.json({
    proposals: proposals.results,
    recent_changes: changes.results,
    weekly_report: weeklyReport,
  });
});

// Decide on a proposal
improvementsRoutes.post('/:proposalId/decide', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const proposalId = c.req.param('proposalId');
  const body = await c.req.json() as { decision: 'approve' | 'reject' };

  const proposal = await env.DB.prepare(`
    SELECT * FROM adaptation_proposals WHERE id = ?
  `).bind(proposalId).first();

  if (!proposal) {
    throw new HTTPException(404, { message: 'Proposal not found' });
  }

  if (body.decision === 'approve') {
    await env.DB.prepare(`
      UPDATE adaptation_proposals SET state = 'approved' WHERE id = ?
    `).bind(proposalId).run();

    // Apply the change (would trigger the substitution controller)
    await applyProposal(env, proposal);
  } else {
    await env.DB.prepare(`
      UPDATE adaptation_proposals SET state = 'rejected' WHERE id = ?
    `).bind(proposalId).run();
  }

  return c.json({ success: true, decision: body.decision });
});

// Get autonomy levels
improvementsRoutes.get('/autonomy', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const autonomy = await env.DB.prepare(`
    SELECT * FROM autonomy
  `).all();

  return c.json({ autonomy: autonomy.results });
});

// Propose a new platform (from scout or user)
improvementsRoutes.post('/propose', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const body = await c.req.json() as {
    class: ChangeClass;
    slot_id: string;
    platform: string;
    change: Record<string, unknown>;
    evidence: string[];
  };

  const proposalId = uuidv4();
  const proposal: AdaptationProposal = {
    id: proposalId,
    class: body.class,
    slot_id: body.slot_id,
    change: { platform: body.platform, ...body.change },
    golden_before: 0,
    golden_after: 0,
    state: 'proposed',
    rollback_ref: '',
    created_at: new Date().toISOString(),
    evidence: body.evidence,
  };

  await env.DB.prepare(`
    INSERT INTO adaptation_proposals (id, class, slot_id, change, golden_before, golden_after, state, rollback_ref, created_at, evidence)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    proposal.id,
    proposal.class,
    proposal.slot_id,
    JSON.stringify(proposal.change),
    proposal.golden_before,
    proposal.golden_after,
    proposal.state,
    proposal.rollback_ref,
    proposal.created_at,
    JSON.stringify(proposal.evidence)
  ).run();

  // If Class S, notify user via Consent Center
  if (body.class === 'S') {
    await notifyUserConsent(env, session.accountId, proposal);
  }

  return c.json({ proposal });
});

// Get platform candidates for a slot
improvementsRoutes.get('/candidates/:slotId', async (c) => {
  const env = c.env;
  const session = await getSession(c);
  if (!session) {
    throw new HTTPException(401, { message: 'Authentication required' });
  }

  const slotId = c.req.param('slotId');

  const candidates = await env.DB.prepare(`
    SELECT * FROM candidates WHERE slot = ? ORDER BY created_at DESC
  `).bind(slotId).all();

  return c.json({ candidates: candidates.results });
});

async function generateWeeklyReport(env: Env) {
  // Get canary results from last 7 days
  const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString();

  const canaries = await env.DB.prepare(`
    SELECT platform, slot, passed, created_at FROM canary_runs
    WHERE created_at >= ? ORDER BY created_at DESC
  `).bind(weekAgo).all();

  // Group by platform
  const platformStats: Record<string, { total: number; passed: number; slots: Set<string> }> = {};

  const canaryRows = canaries.results as Array<{
    platform: string;
    slot: string;
    passed: number | boolean;
    created_at: string;
  }>;

  for (const c of canaryRows) {
    const entry = platformStats[c.platform] ?? { total: 0, passed: 0, slots: new Set<string>() };
    entry.total++;
    if (c.passed) entry.passed++;
    entry.slots.add(c.slot);
    platformStats[c.platform] = entry;
  }

  // Get vetting results
  const vettings = await env.DB.prepare(`
    SELECT platform, score, hard_fails, created_at FROM vetting_reports
    WHERE created_at >= ? ORDER BY created_at DESC
  `).bind(weekAgo).all();

  // Get promoted platforms
  const promotions = await env.DB.prepare(`
    SELECT slot, platform, created_at FROM change_records
    WHERE class = 'O' AND status = 'promoted' AND created_at >= ?
  `).bind(weekAgo).all();

  // Get rolled back
  const rollbacks = await env.DB.prepare(`
    SELECT slot, platform, created_at FROM change_records
    WHERE status = 'rolled_back' AND created_at >= ?
  `).bind(weekAgo).all();

  return {
    period: { from: weekAgo, to: new Date().toISOString() },
    canaries: Object.entries(platformStats).map(([platform, stats]) => ({
      platform,
      total_runs: stats.total,
      passed: stats.passed,
      pass_rate: stats.total > 0 ? stats.passed / stats.total : 0,
      slots: Array.from(stats.slots),
    })),
    vettings: vettings.results,
    promotions: promotions.results,
    rollbacks: rollbacks.results,
    summary: {
      platforms_tested: Object.keys(platformStats).length,
      total_canaries: canaries.results.length,
      platforms_promoted: promotions.results.length,
      platforms_rolled_back: rollbacks.results.length,
    },
  };
}

async function applyProposal(env: Env, proposal: any) {
  // This would trigger the actual substitution/adaptation
  // For now, just log it
  console.log('[Improvements] Applying proposal:', proposal.id, proposal.class, proposal.slot_id);

  // Create change record
  const changeId = uuidv4();
  await env.DB.prepare(`
    INSERT INTO change_records (id, class, slot_id, before, after, evidence, status, watch_until, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    changeId,
    proposal.class,
    proposal.slot_id,
    '{}', // before state
    JSON.stringify(proposal.change),
    JSON.stringify(proposal.evidence),
    'watching',
    new Date(Date.now() + 48 * 3600000).toISOString(), // 48 hour watch window
    new Date().toISOString()
  ).run();

  // Update proposal with rollback ref
  await env.DB.prepare(`
    UPDATE adaptation_proposals SET state = 'applied', rollback_ref = ? WHERE id = ?
  `).bind(changeId, proposal.id).run();
}

async function notifyUserConsent(env: Env, accountId: string, proposal: any) {
  // Create notification for Consent Center
  await env.DB.prepare(`
    INSERT INTO notifications (id, account_id, type, title, body, data, read, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).bind(
    uuidv4(),
    accountId,
    'improvement',
    'New Capability Proposed',
    `A new ${proposal.class} change is proposed for slot ${proposal.slot_id}: ${JSON.stringify(proposal.change)}`,
    JSON.stringify({ proposal_id: proposal.id }),
    0,
    new Date().toISOString()
  ).run();
}

async function getSession(c: any): Promise<any | null> {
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
