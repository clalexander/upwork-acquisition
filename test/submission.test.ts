// TST-003: nothing is written to Upwork without Chris's two taps on the same preview.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { questionsIn, SubmissionService, type SubmissionStore } from '../src/submission.ts';
import type { BoostRefusal } from '../src/policy/proposals.ts';
import type { ApplicationRow, DraftRow, JobRow, PreviewRow, Stage } from '../src/store.ts';
import { isAllowed } from '../src/upwork/access.ts';
import type { ProposalState } from '../src/upwork/parse.ts';
import { UpworkError } from '../src/upwork/gateway.ts';
import { settings } from './fixtures.ts';

const CHRIS = 'U_CHRIS';
const JOB = '1';
const PROPOSAL = '7';
type Json = Record<string, any>;

function setup(options: { responses?: Record<string, (params: Json, count: number) => Json>; amount?: number; active?: boolean; score?: number; cooldown?: number; unread?: boolean; questions?: string[]; applied?: boolean; application?: Partial<ApplicationRow>; auto?: number; letter?: string } = {}) {
  const clock = { now: Date.parse('2026-01-10T12:00:00Z') };
  const job = { id: JOB, stage: 'awaiting_user' as Stage, score: options.score ?? 90, turn: 0, interest_level: 3, boost_max: null, invitation_uid: null, auto_boost: options.auto === undefined ? null : { max: options.auto, approved_at: '', outcome: null, tell: false }, submit_failure: null, pasted_page: null, detail: options.unread ? null : { screening_questions: options.questions ?? ['Why you?'] } } as unknown as JobRow;
  const draft = {
    job_id: JOB, version: 1,
    strategy_snapshot: { bidding: { boost: 'when_client_active', share_of_ceiling: 1 } },
    output: {
      cover_letter: options.letter ?? 'Hello', screening_answers: [{ question: 'Why you?', answer: 'Because.' }], highlight_evidence_ids: [],
      terms: { contract_type: 'hourly', amount: options.amount ?? 80, hours: { low: 20, base: 40, high: 60 }, duration: '1_to_3_months', milestones: [] },
    },
  } as unknown as DraftRow;
  const previews = new Map<string, PreviewRow>();
  const calls: { name: string; params: Json }[] = [];
  const listed: Json[] = [];
  const issues: string[] = [];
  let cancelled = 0;
  let refusal: BoostRefusal | null = null;
  let boosted: number | null = null;

  const store: SubmissionStore = {
    job: async () => job,
    draft: async () => draft,
    application: async (id) =>
      id === PROPOSAL ? ({ proposal_id: id, job_id: JOB, status: 'Submitted', boosted: false, strategy: null, submitted_at: new Date(clock.now - 7_200_000), ...options.application } as ApplicationRow) : undefined,
    hasApplication: async () => options.applied ?? false,
    keepPage: async (_, response) => {
      const detail = { applied: response.applied ?? null, can_apply: response.can_apply ?? null, open: response.open ?? true, screening_questions: response.screening_questions ?? [] } as unknown as JobRow['detail'] & {};
      job.detail = detail;
      return detail;
    },
    connectsBalance: async () => 500,
    boostCase: async (a) => ({ boosted: a.boosted, posted_at: new Date(clock.now - 10_800_000), refusal, balance: 500, active_since: options.active === false ? null : new Date(clock.now - 3_600_000) }),
    proposalStates: async () => (options.auto === undefined ? [] : [{ observed_at: new Date(clock.now), state: { status: 'Submitted' } as ProposalState }]),
    changeAutoBoost: async (_, patch) => {
      if (!job.auto_boost || job.auto_boost.outcome) return false;
      job.auto_boost = { ...job.auto_boost, ...patch };
      return true;
    },
    readyPreview: async () => [...previews.values()].find((p) => p.status === 'ready'),
    saveBoostRefusal: async (_, r) => void (refusal = r),
    markBoosted: async (_, connects) => void (boosted = connects),
    advance: async (_, from, to, patch = {}, { turn } = {}) => {
      if (![from].flat().includes(job.stage) || (turn !== undefined && turn !== job.turn)) return false;
      Object.assign(job, patch, { stage: to });
      return true;
    },
    isCurrent: async ({ stage, turn }) => job.stage === stage && job.turn === turn,
    savePreview: async (p) => void previews.set(p.preview_id, p),
    preview: async (id) => previews.get(id),
    claimPreview: async (id, hash) => {
      const p = previews.get(id);
      if (!p || p.status !== 'ready' || p.terms_hash !== hash || p.expires_at.getTime() <= clock.now) return undefined;
      p.status = 'confirming';
      return p;
    },
    finishPreview: async (id, status) => void (previews.get(id)!.status = status),
    cancelPreviews: async () => {
      cancelled++;
      for (const p of previews.values()) if (p.status === 'ready') p.status = 'cancelled';
    },
    recordAction: async () => {},
    patch: async (_, patch) => void Object.assign(job, patch),
  };

  const defaults: Record<string, (params: Json, count: number) => Json> = {
    'find_jobs get': () => ({ open: true, can_apply: true, screening_questions: ['Why you?'] }),
    'list_freelancer_proposals invitations': () => ({ data: { invitations: [] } }),
    'list_freelancer_proposals list': () => ({ data: { vendorProposals: { edges: listed.map((node) => ({ node })) } } }),
    'manage_proposals create': (_, count) => ({
      status: 'ok', preview_id: `p${count}`, connects_cost: 8, connects_balance: 500,
      boost: { available: true, recommended_connects: 30, max_boost_connects: 492 },
    }),
    'manage_proposals accept_invitation': (_, count) => ({ status: 'ok', preview_id: `i${count}`, connects_cost: 0, connects_balance: 500 }),
    'manage_proposals edit': ({ boost_connects }, count) => ({ status: 'ok', preview_id: `b${count}`, boost: { available: true, recommended_connects: 30 }, boost_connects }),
    'list_freelancer_proposals get': () => ({ data: { vendorProposal: { id: PROPOSAL, boosted: count('confirm_preview confirm') > 0, terms: { connectsBid: 30 } } } }),
    'confirm_preview confirm': () => {
      listed.push({ marketplaceJobPosting: { id: JOB } });
      return { status: 'ok' };
    },
  };
  const count = (name: string) => calls.filter((c) => c.name === name).length;
  const service = new SubmissionService({
    userId: CHRIS,
    store,
    upwork: {
      call: async (lane, tool, action, params = {}) => {
        assert.ok(isAllowed(lane, tool, action, params), `${tool} ${action}`);
        const name = `${tool} ${action}`;
        calls.push({ name, params });
        return (options.responses?.[name] ?? defaults[name])(params, count(name));
      },
      gate: { interactive: (action) => action(), cooldownLeft: () => options.cooldown ?? 0 },
    },
    settings: () => settings,
    highlights: () => ({}),
    issues: { record: async (type) => void issues.push(type) },
    now: () => clock.now,
  });
  const ready = async () => {
    const result = await service.prepare(CHRIS, JOB);
    assert.equal(result.type, 'ready');
    return (result as Extract<typeof result, { type: 'ready' }>).preview;
  };
  return { service, job, previews, calls, issues, count, clock, ready, store, cancellations: () => cancelled, refusal: () => refusal, boosted: () => boosted };
}

const WRITES: [string, string, Json?][] = [
  ['manage_proposals', 'create'],
  ['manage_proposals', 'edit', { proposal_id: PROPOSAL, boost_connects: 10 }],
  ['confirm_preview', 'confirm', { type: 'proposal' }],
  ['manage_proposals', 'accept_invitation', { invitation_uid: 'i' }],
  ['confirm_preview', 'confirm', { type: 'proposal_edit_terms' }],
  ['confirm_preview', 'confirm', { type: 'proposal_accept_invitation' }],
];

test('background lanes can only read, and the interactive lane can only propose, boost and confirm (SR-007)', () => {
  for (const lane of ['discovery', 'detail', 'account'] as const) {
    for (const [tool, action, params] of WRITES) assert.equal(isAllowed(lane, tool, action, params), false);
    assert.equal(isAllowed(lane, 'find_jobs', 'get'), true);
  }
  for (const [tool, action, params] of WRITES) assert.equal(isAllowed('interactive', tool, action, params), true);
  assert.equal(isAllowed('interactive', 'manage_proposals', 'create', { job_reference: JOB, boost_connects: 10 }), false);
  assert.equal(isAllowed('interactive', 'manage_proposals', 'accept_invitation', { invitation_uid: 'i', boost_connects: 10 }), false);
  for (const action of ['withdraw', 'edit', 'decline_invitation', 'send_proposal', 'acknowledge_policy']) {
    assert.equal(isAllowed('interactive', 'manage_proposals', action), false, action);
  }
  assert.equal(isAllowed('interactive', 'manage_proposals', 'edit', { proposal_id: PROPOSAL, charge_rate: '10.00' }), false);
  assert.equal(isAllowed('interactive', 'manage_proposals', 'edit', { proposal_id: PROPOSAL, boost_connects: 10, cover_letter: 'x' }), false);
  for (const type of ['proposal_withdraw', 'proposal_decline_invitation', 'profile_set_rate', undefined]) {
    assert.equal(isAllowed('interactive', 'confirm_preview', 'confirm', { type }), false, type);
  }
  // An answer goes only into a conversation that exists already, as plain text.
  assert.equal(isAllowed('interactive', 'send_message', 'send', { room_id: 'r', message: 'x' }), true);
  assert.equal(isAllowed('account', 'send_message', 'send', { room_id: 'r', message: 'x' }), false);
  assert.equal(isAllowed('interactive', 'send_message', 'send', { room_id: 'r', message: 'x', attachments: [] }), false);
  for (const action of ['send_to_user', 'message_proposal', 'create_room', 'edit']) assert.equal(isAllowed('interactive', 'send_message', action, { room_id: 'r', message: 'x' }), false, action);
});

test('a preview does not count once Chris has asked for something else (SUB-025)', async () => {
  for (const late of ['list_freelancer_proposals invitations', 'manage_proposals create']) {
    const t = setup({ responses: { [late]: () => (Object.assign(t.job, { stage: 'revise_queued', turn: t.job.turn + 1 }), { data: { invitations: [] }, preview_id: 'p1', connects_cost: 8 }) } });
    assert.deepEqual(await t.service.prepare(CHRIS, JOB), { type: 'superseded' });
    assert.equal(t.job.stage, 'revise_queued');
    assert.equal([...t.previews.values()].filter((p) => p.status === 'ready').length, 0);
  }
});

test('the first tap makes a preview and submits nothing (SUB-001)', async () => {
  const t = setup();
  const preview = await t.ready();
  assert.equal(t.job.stage, 'preview_ready');
  assert.equal(preview.connects_base, 8);
  assert.equal(t.count('confirm_preview confirm'), 0);
});

test('a proposal goes out without a boost, and Submit approves one for later up to the number on its button (SUB-014)', async () => {
  for (const max of [0, 80]) {
    const t = setup();
    const preview = await t.ready();
    assert.equal(preview.connects_boost, 0);
    assert.equal(t.job.auto_boost === null, true);
    assert.equal((await t.service.confirm(CHRIS, preview.preview_id, preview.terms_hash, max)).type, 'submitted');
    assert.ok(t.calls.every((c) => !('boost_connects' in c.params)));
    assert.equal((t.job as JobRow).auto_boost?.max, max || undefined);
  }
});

test('the second tap submits once, however often it is tapped (SUB-004, SUB-005)', async () => {
  const t = setup();
  const p = await t.ready();
  const results = await Promise.all([1, 2, 3].map(() => t.service.confirm(CHRIS, p.preview_id, p.terms_hash)));
  assert.deepEqual(results.map((r) => r.type).sort(), ['blocked', 'blocked', 'submitted']);
  assert.equal(t.count('confirm_preview confirm'), 1);
  assert.equal(t.job.stage, 'submitted');
});

test('nobody but Chris can prepare, confirm or cancel (SUB-010)', async () => {
  const t = setup();
  assert.equal((await t.service.prepare('U_OTHER', JOB)).type, 'blocked');
  assert.equal(t.calls.length, 0);
  const p = await t.ready();
  const before = t.cancellations();
  assert.equal((await t.service.confirm('U_OTHER', p.preview_id, p.terms_hash)).type, 'blocked');
  await t.service.cancel('U_OTHER', JOB);
  assert.equal(t.cancellations(), before);
  assert.equal(t.count('confirm_preview confirm'), 0);
});

test('an expired, changed, cancelled or unknown preview is never confirmed (SUB-006, SUB-007)', async () => {
  const expired = setup();
  const p = await expired.ready();
  expired.clock.now += 21 * 60_000;
  assert.match(((await expired.service.confirm(CHRIS, p.preview_id, p.terms_hash)) as { reason: string }).reason, /run out/);
  assert.equal(expired.count('confirm_preview confirm'), 0);

  const other = setup();
  const q = await other.ready();
  assert.equal((await other.service.confirm(CHRIS, q.preview_id, 'another-hash')).type, 'blocked');
  assert.equal((await other.service.confirm(CHRIS, 'unknown', q.terms_hash)).type, 'blocked');
  await other.service.cancel(CHRIS, JOB);
  assert.equal((await other.service.confirm(CHRIS, q.preview_id, q.terms_hash)).type, 'blocked');
  assert.equal(other.count('confirm_preview confirm'), 0);
});

test('preparing again replaces the older preview', async () => {
  const t = setup();
  const first = await t.ready();
  const second = await t.ready();
  assert.notEqual(first.preview_id, second.preview_id);
  assert.equal((await t.service.confirm(CHRIS, first.preview_id, first.terms_hash)).type, 'blocked');
  assert.equal((await t.service.confirm(CHRIS, second.preview_id, second.terms_hash)).type, 'submitted');
});

test('no preview is kept for a job that cannot be applied to (SUB-003)', async () => {
  const applied = setup({ applied: true });
  assert.equal((await applied.service.prepare(CHRIS, JOB)).type, 'unavailable');
  assert.deepEqual([applied.count('manage_proposals create'), applied.job.stage], [0, 'awaiting_user']);
  const refused = setup({ responses: { 'manage_proposals create': () => ({ preview_id: 'p', can_apply: false }) } });
  assert.equal((await refused.service.prepare(CHRIS, JOB)).type, 'unavailable');
  assert.deepEqual([refused.previews.size, refused.job.stage], [0, 'awaiting_user']);
  for (const page of [{ applied: true }, { open: false }, { can_apply: false }]) {
    const t = setup({ unread: true, responses: { 'find_jobs get': () => page } });
    assert.equal((await t.service.prepare(CHRIS, JOB)).type, 'unavailable');
    assert.equal(t.count('manage_proposals create'), 0);
  }
});

test('a job that became private stays with Chris and says why (SUB-021)', async () => {
  const unreadable = () => {
    throw new Error("Could not read this job's payment terms. Try again. (trace_id: x)");
  };
  const gone = setup({ responses: { 'manage_proposals create': unreadable } });
  const refused = await gone.service.prepare(CHRIS, JOB);
  assert.match((refused as { reason: string }).reason, /private/);
  assert.deepEqual([refused.type, gone.job.stage, gone.job.is_private], ['blocked', 'awaiting_user', true]);
});

test('an invitation is answered with the same two taps, as an answer and not as a new proposal (SUB-022)', async () => {
  const invitations = { 'list_freelancer_proposals invitations': () => ({ data: { invitations: [{ id: 'i' }] } }) };
  const t = setup({ responses: invitations });
  const p = await t.ready();
  assert.deepEqual([t.job.stage, t.job.invitation_uid, t.count('manage_proposals create'), t.count('confirm_preview confirm')], ['preview_ready', 'i', 0, 0]);
  assert.deepEqual(t.calls.find((c) => c.name === 'manage_proposals accept_invitation')!.params, { invitation_uid: 'i', bid: 80, cover_letter: 'Hello', answers: [{ question: 'Why you?', answer: 'Because.' }] });
  assert.equal((await t.service.confirm(CHRIS, p.preview_id, p.terms_hash)).type, 'submitted');
  assert.deepEqual(t.calls.filter((c) => c.name === 'confirm_preview confirm').map((c) => c.params), [{ type: 'proposal_accept_invitation', preview_id: p.preview_id }]);
  assert.equal(t.job.stage, 'submitted');

  // When the reply of Upwork is lost, the answer is found among the accepted invitations.
  const lost = setup({ responses: {
    ...invitations,
    'confirm_preview confirm': () => { throw new Error('timeout'); },
    'list_freelancer_proposals list': ({ status }) => ({ data: { vendorProposals: { edges: status === 'Activated' ? [{ node: { marketplaceJobPosting: { id: JOB } } }] : [] } } }),
  } });
  const q = await lost.ready();
  assert.equal((await lost.service.confirm(CHRIS, q.preview_id, q.terms_hash)).type, 'submitted');

  const refused = setup({ responses: { ...invitations, 'manage_proposals accept_invitation': () => { throw new Error('Could not read this job'); } } });
  assert.deepEqual([await refused.service.prepare(CHRIS, JOB), refused.job.stage], [{ type: 'blocked', reason: 'Upwork refused: Could not read this job' }, 'awaiting_user']);
});

test('a proposal that Upwork fails to submit comes back to Chris to send by hand, and is not repeated at once (SUB-023)', async () => {
  let broken = true;
  const t = setup({
    responses: {
      'confirm_preview confirm': () => {
        if (broken) throw new UpworkError('rejected', 'Proposal submission failed: UNEXPECTED_ERROR', 0, { trace_id: 't1' });
        return { status: 'ok' };
      },
    },
  });
  const p = await t.ready();
  const failed = await t.service.confirm(CHRIS, p.preview_id, p.terms_hash);
  assert.deepEqual(failed, { type: 'failed', failure: { at: new Date(t.clock.now).toISOString(), error: 'Proposal submission failed: UNEXPECTED_ERROR', trace_id: 't1', verified: true } });
  assert.deepEqual([t.job.stage, t.job.submit_failure?.trace_id, t.issues], ['awaiting_user', 't1', ['submission_failed']]);
  assert.equal((await t.service.confirm(CHRIS, p.preview_id, p.terms_hash)).type, 'blocked');
  const again = await t.service.prepare(CHRIS, JOB);
  assert.match((again as { reason: string }).reason, /in 60 minutes/);
  assert.equal(t.count('manage_proposals create'), 1);
  broken = false;
  t.clock.now += 61 * 60_000;
  const q = await t.ready();
  assert.equal((await t.service.confirm(CHRIS, q.preview_id, q.terms_hash)).type, 'submitted');
});

test('a job that is gone when Chris confirms closes, and is not offered to send by hand (SUB-027)', async () => {
  const t = setup({ responses: { 'confirm_preview confirm': () => { throw new UpworkError('rejected', 'Proposal submission failed: JOB_IS_NO_LONGER_AVAILABLE', 0, { trace_id: 't2' }); } } });
  const p = await t.ready();
  const gone = await t.service.confirm(CHRIS, p.preview_id, p.terms_hash);
  assert.equal(gone.type, 'unavailable');
  assert.deepEqual([t.job.stage, t.job.disposition, t.job.submit_failure, t.issues], ['closed', 'closed', null, []]);
});

test('a proposal with a gap in it never becomes a preview (SUB-024)', async () => {
  const t = setup({ letter: 'I can start on [Chris: start date].' });
  assert.match(((await t.service.prepare(CHRIS, JOB)) as { reason: string }).reason, /\[Chris: start date\]/);
  assert.equal(t.calls.length, 0);
});

test('Prepare opens a job page that was never read, and goes by one read before (SUB-002, DEC-073)', async () => {
  const read = setup();
  await read.ready();
  assert.equal(read.count('find_jobs get'), 0);
  const t = setup({ unread: true });
  await t.ready();
  assert.equal(t.count('find_jobs get'), 1);
  assert.deepEqual(t.job.detail?.screening_questions, ['Why you?']);
});

test('without the job page, Chris pastes the questions and the preview is made from them (SUB-026, DEC-073)', async () => {
  for (const options of [{ cooldown: 60_000 }, { responses: { 'find_jobs get': () => { throw new UpworkError('throttled', 'refused'); } } }]) {
    const t = setup({ unread: true, ...options });
    assert.deepEqual(await t.service.prepare(CHRIS, JOB), { type: 'needs_page' });
    assert.deepEqual([t.count('manage_proposals create'), t.job.stage], [0, 'awaiting_user']);
    assert.equal(await t.service.pastePage(CHRIS, JOB, '1. Why you?\n2. When can you start?'), 2);
    assert.deepEqual(await t.service.prepare(CHRIS, JOB), { type: 'questions', questions: ['Why you?', 'When can you start?'] });
    await t.service.pastePage(CHRIS, JOB, 'Why you?');
    assert.match((await t.ready()).details!.notes.join(), /ones you pasted/);
  }
  await assert.rejects(setup().service.pastePage('U_OTHER', JOB, 'none'));
});

test('pasted questions are read one per line, and "none" means none', () => {
  assert.deepEqual(questionsIn('None.'), []);
  assert.deepEqual(questionsIn(' 1) Why you?\n\n- What is your rate?\n\u2022 Describe a similar project '), ['Why you?', 'What is your rate?', 'Describe a similar project']);
});

test('a question on a job page read before that the draft does not answer comes back before anything is prepared', async () => {
  const t = setup({ questions: ['Why you?', 'When?'] });
  assert.deepEqual(await t.service.prepare(CHRIS, JOB), { type: 'questions', questions: ['Why you?', 'When?'] });
  assert.equal(t.count('manage_proposals create'), 0);
});

test('terms below the floor never reach Upwork', async () => {
  const t = setup({ amount: 40 });
  assert.equal((await t.service.prepare(CHRIS, JOB)).type, 'blocked');
  assert.equal(t.calls.length, 0);
});

test('unanswered screening questions come back instead of a preview', async () => {
  const t = setup({ responses: { 'manage_proposals create': () => ({ preview_id: 'p', screening_questions: [{ question: 'why  you?' }, { question: 'When?' }] }) } });
  const result = await t.service.prepare(CHRIS, JOB);
  assert.equal(result.type, 'questions');
  assert.equal(t.previews.size, 0);
});

test('a failed confirmation is not retried and not reported as submitted (SUB-008)', async () => {
  const failures: ['failed' | 'blocked', () => Json][] = [
    ['failed', () => {
      throw new Error('connection lost');
    }],
    ['blocked', () => ({ submitted: false, message: 'outbid' })],
    ['blocked', () => ({ status: 'ok', boost: { recommended_connects: 60 } })],
  ];
  for (const [outcome, fail] of failures) {
    const t = setup({ responses: { 'confirm_preview confirm': fail } });
    const p = await t.ready();
    assert.equal((await t.service.confirm(CHRIS, p.preview_id, p.terms_hash)).type, outcome);
    assert.equal(t.job.stage, 'awaiting_user');
    assert.equal((await t.service.confirm(CHRIS, p.preview_id, p.terms_hash)).type, 'blocked');
    assert.equal(t.count('confirm_preview confirm'), 1);
  }
});

test('a lost reply is reported as submitted when Upwork lists the proposal', async () => {
  const t = setup({
    responses: {
      'confirm_preview confirm': () => {
        throw new Error('timeout');
      },
      'list_freelancer_proposals list': () => ({ data: { vendorProposals: { edges: [{ node: { marketplaceJobPosting: { id: JOB } } }] } } }),
    },
  });
  const p = await t.ready();
  assert.equal((await t.service.confirm(CHRIS, p.preview_id, p.terms_hash)).type, 'submitted');
  assert.equal(t.job.stage, 'submitted');
});

test('a boost for a submitted proposal takes two taps and bids what a top slot needs (SUB-015)', async () => {
  const t = setup();
  t.job.stage = 'monitoring';
  const result = await t.service.prepareBoost(CHRIS, PROPOSAL);
  assert.equal(result.type, 'ready');
  const { preview } = result as Extract<typeof result, { type: 'ready' }>;
  assert.equal(preview.connects_boost, 30);
  assert.equal(t.count('confirm_preview confirm'), 0);
  assert.equal((await t.service.confirm(CHRIS, preview.preview_id, preview.terms_hash)).type, 'submitted');
  assert.deepEqual(t.calls.filter((c) => c.name === 'confirm_preview confirm').map((c) => c.params.type), ['proposal_edit_terms']);
  assert.equal((await t.service.confirm(CHRIS, preview.preview_id, preview.terms_hash)).type, 'blocked');
  assert.equal(t.job.stage, 'monitoring');
  assert.equal(t.boosted(), 30);
});

const REFUSED = 'Boosting is not available for this job, so boost_connects was not submitted. The 4 paid slots on this job are held by bids of [61 60 58 55] connects, so taking one needs at least 56. You can bid 492 at most.';
const refuse = () => {
  throw new Error(REFUSED);
};

test('a bid that Upwork refuses is explained with the price of a slot, and remembered (SUB-017)', async () => {
  const t = setup({ responses: { 'manage_proposals edit': refuse } });
  const result = await t.service.prepareBoost(CHRIS, PROPOSAL, 40);
  assert.match((result as { reason: string }).reason, /at least 56 Connects right now, and you named 40/);
  assert.equal(t.refusal()?.needed, 56);
  assert.equal(t.previews.size, 0);
});

test('no boost is prepared while the client is silent, not even with an amount from Chris (SUB-020)', async () => {
  for (const connects of [null, 40]) {
    const t = setup({ active: false });
    const result = await t.service.prepareBoost(CHRIS, PROPOSAL, connects);
    assert.equal(result.type, 'blocked');
    assert.match((result as { reason: string }).reason, /No boost yet/);
    assert.equal(t.calls.length, 0);
  }
});

test('a boost never goes over the limit unless Chris names the amount (SUB-016)', async () => {
  const pricey = { 'manage_proposals edit': () => ({ preview_id: 'b', boost: { available: true, recommended_connects: 81 } }) };
  const limited = setup({ responses: pricey });
  assert.equal((await limited.service.prepareBoost(CHRIS, PROPOSAL)).type, 'blocked');
  assert.equal(limited.previews.size, 0);
  const without = setup({ responses: pricey, score: 10 });
  assert.match(((await without.service.prepareBoost(CHRIS, PROPOSAL)) as { reason: string }).reason, /at least 81 .* limit for this job is 0/);
  assert.equal(without.refusal()?.needed, 81);
  const named = await setup({ responses: pricey }).service.prepareBoost(CHRIS, PROPOSAL, 90);
  assert.equal(named.type === 'ready' && named.preview.connects_boost, 90);
});

test('nothing is asked of Upwork for a proposal that cannot be boosted, or by anyone but Chris', async () => {
  for (const application of [{ boosted: true }, { status: 'Declined' }] as Partial<ApplicationRow>[]) {
    const t = setup({ application });
    assert.equal((await t.service.prepareBoost(CHRIS, PROPOSAL)).type, 'unavailable');
    assert.equal(t.calls.length, 0);
  }
  const t = setup();
  assert.equal((await t.service.prepareBoost('U_OTHER', PROPOSAL)).type, 'blocked');
  assert.equal(t.calls.length, 0);
});

const live = (current_top_bids: number[]) => ({ boost: { available: true, current_top_bids, min_boost_connects: 6, max_boost_connects: 492, recommended_connects: Math.min(...current_top_bids) + 1 } });
const auction = (bids: number[]) => ({ 'manage_proposals edit': (_: Json, count: number) => ({ preview_id: `b${count}`, ...live(bids) }) });

test('an approved boost goes out once by itself, with the bid of the rule (SUB-028)', async () => {
  const t = setup({ auto: 80, responses: auction([50, 30, 25, 20]) });
  t.job.stage = 'monitoring';
  assert.deepEqual([await t.service.autoBoost(PROPOSAL), await t.service.autoBoost(PROPOSAL)], [true, false]);
  assert.equal(t.boosted(), 33);
  assert.equal(t.count('confirm_preview confirm'), 1);
  assert.deepEqual([t.job.auto_boost?.outcome?.type, t.job.auto_boost?.outcome?.place, t.job.auto_boost?.tell], ['boosted', 2, true]);
});

test('no boost goes out by itself without approval, without an active client, or above the maximum (SUB-028)', async () => {
  for (const options of [{}, { auto: 0 }, { auto: 80, active: false }, { auto: 80, application: { boosted: true } }]) {
    const t = setup(options);
    assert.equal(await t.service.autoBoost(PROPOSAL), false);
    assert.equal(t.calls.length, 0);
  }
  const dear = setup({ auto: 40, responses: auction([61, 60, 58, 55]) });
  assert.equal(await dear.service.autoBoost(PROPOSAL), true);
  assert.equal(dear.count('confirm_preview confirm'), 0);
  // Chris hears of it once, and it goes on when they raise the maximum.
  assert.equal(await dear.service.autoBoost(PROPOSAL), false);
  assert.equal(dear.job.auto_boost?.outcome, null);
  dear.job.auto_boost!.max = 80;
  assert.equal(await dear.service.autoBoost(PROPOSAL), true);
  assert.ok(dear.boosted()! > 55 && dear.boosted()! <= 80);
});

test('Chris can call the boost off while it is prepared', async () => {
  const t = setup({ auto: 80, responses: { 'manage_proposals edit': (_, count) => {
    t.job.auto_boost!.max = 0;
    return { preview_id: `b${count}`, ...live([50, 30, 25, 20]) };
  } } });
  assert.equal(await t.service.autoBoost(PROPOSAL), false);
  assert.equal(t.count('confirm_preview confirm'), 0);
});

test('when Upwork refuses the boost it goes to Chris, and is not tried again; when Upwork is busy it is (SUB-030)', async () => {
  const fail = (type: 'rejected' | 'throttled') => () => {
    throw new UpworkError(type, 'This proposal cannot be boosted.');
  };
  const refused = setup({ auto: 80, responses: { 'manage_proposals edit': fail('rejected') } });
  assert.deepEqual([await refused.service.autoBoost(PROPOSAL), await refused.service.autoBoost(PROPOSAL)], [true, false]);
  assert.equal(refused.job.auto_boost?.outcome?.type, 'refused');
  assert.equal(refused.count('manage_proposals edit'), 1);
  const busy = setup({ auto: 80, responses: { 'manage_proposals edit': fail('throttled') } });
  assert.equal(await busy.service.autoBoost(PROPOSAL), false);
  assert.equal(busy.job.auto_boost?.outcome, null);
});

test('a boost that is refused at the last step, or whose result is unknown, is never sent twice', async () => {
  const broken = () => {
    throw new UpworkError('network', 'Connection lost');
  };
  for (const get of [() => ({ data: { vendorProposal: { boosted: false } } }), broken]) {
    const t = setup({ auto: 80, responses: { ...auction([50, 30, 25, 20]), 'confirm_preview confirm': broken, 'list_freelancer_proposals get': get } });
    assert.deepEqual([await t.service.autoBoost(PROPOSAL), await t.service.autoBoost(PROPOSAL)], [true, false]);
    assert.equal(t.count('confirm_preview confirm'), 1);
    assert.equal(t.job.auto_boost?.outcome?.connects, 33);
  }
});
