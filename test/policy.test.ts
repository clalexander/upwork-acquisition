// TST-001: dispositions and score.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draftProblems } from '../src/policy/draft-checks.ts';
import { isNewClient, type Client } from '../src/policy/client.ts';
import { decide, isSampled, jobPolicy, overrides, postingCost, prefilter, totalScore, underpaid, worthFullAssessment, type AssessmentInput } from '../src/policy/score.ts';
import { minutesBetween, type Settings } from '../src/settings.ts';
import { settings } from './fixtures.ts';

const { policy } = settings;
const now = Date.parse('2026-01-10T12:00:00Z');
const hoursAgo = (h: number) => new Date(now - h * 3_600_000).toISOString();
const unknown: Client = { country: null, verified: null, rating: null, total_spent: null, total_hires: null, total_posted_jobs: null };
const fresh = { applied: null, has_application: false, excluded: null, published_at: hoursAgo(1), invited: false, pay: { contract_type: 'hourly', budget_max: 80 }, client: unknown } as const;

const good: AssessmentInput = {
  facts: {
    contract_type: 'hourly', budget_is_firm: false, effective_hourly_at_budget: 90, expected_hours: 40, exclusivity_required: false,
    azure_centered_build: false, ai_training_data_work: false, unpaid_or_speculative: false, survey_or_recruiting: false,
    openings_filled: false, mandatory_non_ai_gap: '',
  },
  listing: { budget_max: 90, client: unknown, description_words: 300 },
  ratings: { evidence: 4, commercial: 4, credibility: 4, timing_competition: 4, value_stability: 4, arrangement: 4 },
  conditions: [],
  ai_gaps: [],
  soft_downsides: [],
};
const withFacts = (facts: Partial<AssessmentInput['facts']>) => decide({ ...good, facts: { ...good.facts, ...facts } }, policy);
const withRatings = (ratings: Partial<AssessmentInput['ratings']>) => decide({ ...good, ratings: { ...good.ratings, ...ratings } }, policy);

test('prefilter settles jobs that need no judgment (DISP-001 to DISP-003)', () => {
  assert.equal(prefilter(fresh, policy, now), null);
  assert.equal(prefilter({ ...fresh, applied: true }, policy, now)?.disposition, 'already_applied');
  assert.equal(prefilter({ ...fresh, has_application: true, excluded: 'job' }, policy, now)?.disposition, 'already_applied');
  assert.equal(prefilter({ ...fresh, excluded: 'client' }, policy, now)?.disposition, 'skip');
  assert.equal(prefilter({ ...fresh, published_at: hoursAgo(37) }, policy, now)?.disposition, 'expired');
  assert.equal(prefilter({ ...fresh, published_at: hoursAgo(37), invited: true }, policy, now), null);
  assert.equal(prefilter({ ...fresh, published_at: null }, policy, now), null);
});

test('advertised pay below the limits skips a job unless the client invited Chris (DISP-012)', () => {
  const pay = (contract_type: 'hourly' | 'fixed' | null, budget_max: number | null) => underpaid({ contract_type, budget_max }, policy);
  assert.ok(pay('hourly', 29));
  assert.equal(pay('hourly', 30), null);
  assert.ok(pay('fixed', 200));
  assert.equal(pay('fixed', 201), null);
  for (const unknown of [null, 0]) assert.equal(pay('hourly', unknown), null);
  assert.equal(pay(null, 5), null);
  const low = { ...fresh, pay: { contract_type: 'fixed', budget_max: 50 } } as const;
  assert.equal(prefilter(low, policy, now)?.disposition, 'skip');
  assert.equal(prefilter({ ...low, invited: true }, policy, now), null);
});

test('a client who asks for many times what they spent is rated down, not skipped (DEC-077)', () => {
  // Made-up rules: more than 10 times the spending raised to 1.1; clients in the made-up Freedonia and Ruritania usually pay less. 40 hours at $90 are worth $3,600.
  const client = (c: Partial<Client>, facts: Partial<AssessmentInput['facts']> = {}) => {
    const input = { ...good, facts: { ...good.facts, ...facts }, listing: { ...good.listing, client: { ...unknown, ...c } } };
    return { held: overrides(input, policy).credibility, verdict: decide(input, policy) };
  };
  const low = client({ total_spent: 160, verified: true });
  assert.deepEqual([low.held?.rating, low.verdict.disposition], [1, 'apply']);
  assert.match(low.held!.why, /about \$3,600, 22 times the \$160 the client has spent on Upwork, above the \$2,658 /);
  assert.ok(low.verdict.score < decide(good, policy).score);
  assert.equal(client({ total_spent: 360 }).held, undefined);
  assert.equal(client({ total_posted_jobs: 8, verified: true }).held?.rating, 0, 'many jobs, never spent');
  // An unknown hourly budget counts at the floor: 40 hours at $50 are $2,000.
  assert.equal(client({ total_spent: 100 }, { effective_hourly_at_budget: 0 }).held?.rating, 1);
  // The exponent gives larger spenders more room: the same 22 times is fine for $5,000 (1,250 hours at $90 are $112,500,
  // within $117,180).
  assert.equal(client({ total_spent: 5000 }, { expected_hours: 1250 }).held, undefined);
  assert.equal(client({ total_hires: 3, total_posted_jobs: 5 }).held, undefined, 'hires without a sum: spending unknown');
});

test('a new client with verified payment and few jobs may be real, and is called out (DEC-077)', () => {
  const fresh = { ...unknown, country: 'United States', verified: true, total_posted_jobs: 2 };
  const rated = (c: Client) => overrides({ ...good, listing: { ...good.listing, client: c } }, policy).credibility?.rating;
  assert.ok(isNewClient(fresh));
  assert.equal(rated(fresh), undefined);
  assert.equal(rated({ ...fresh, verified: null }), 0, 'payment not known to be verified');
  assert.equal(rated({ ...fresh, total_posted_jobs: 4 }), 0, 'too many jobs');
  assert.equal(rated({ ...fresh, country: 'FRD' }), 0, 'a region that usually pays less');
  assert.ok(!isNewClient({ ...fresh, total_spent: 50 }));
  assert.ok(!isNewClient(unknown), 'the search said nothing');
});

test('a region that usually pays less holds the client at 3, and skips it with payment not verified (DISP-016, DEC-077)', () => {
  const rich = { ...unknown, country: 'Ruritania', verified: true, total_spent: 90_000 };
  const held = (c: Client, effective_hourly_at_budget = 90) => overrides({ ...good, facts: { ...good.facts, effective_hourly_at_budget }, listing: { ...good.listing, client: c } }, policy).credibility?.rating;
  assert.equal(held(rich), undefined, 'the budget pays the floor');
  assert.equal(held(rich, 30), 3);
  assert.equal(held({ ...rich, country: 'Germany' }, 30), undefined);
  const unverified = { ...fresh, client: { ...rich, verified: false } };
  assert.match(prefilter(unverified, policy, now)!.reason!, /payment not verified/);
  assert.equal(prefilter({ ...unverified, invited: true }, policy, now)?.disposition, 'skip', 'always');
  assert.equal(prefilter({ ...unverified, client: { ...rich, verified: null } }, policy, now), null, 'not known');
  assert.equal(prefilter({ ...unverified, client: { ...rich, verified: false, country: 'Canada' } }, policy, now), null);
  assert.equal(decide({ ...good, listing: { ...good.listing, client: unverified.client } }, policy).disposition, 'skip');
});

test('score is the weighted total of the six ratings', () => {
  assert.equal(totalScore(good.ratings, policy), 80);
  assert.equal(totalScore({ ...good.ratings, evidence: 5, value_stability: 3 }, policy), 83);
  assert.equal(totalScore({ ...good.ratings, evidence: 9 }, policy), 85);
});

test('each hard gate skips the job whatever its score (DISP-005)', () => {
  for (const gate of ['exclusivity_required', 'azure_centered_build', 'ai_training_data_work', 'unpaid_or_speculative', 'survey_or_recruiting', 'openings_filled'] as const) {
    assert.equal(withFacts({ [gate]: true }).disposition, 'skip', gate);
  }
  assert.equal(withFacts({ mandatory_non_ai_gap: 'security clearance' }).disposition, 'skip');
});

test('only a firm low budget is a gate, and unknown values never are', () => {
  assert.equal(withFacts({ effective_hourly_at_budget: 49, budget_is_firm: true }).disposition, 'skip');
  assert.equal(withFacts({ effective_hourly_at_budget: 50, budget_is_firm: true }).disposition, 'apply');
  assert.equal(withFacts({ effective_hourly_at_budget: 49 }).disposition, 'apply');
  assert.equal(withFacts({ effective_hourly_at_budget: 0, expected_hours: 0, budget_is_firm: true }).disposition, 'apply');
});

test('guessed hours never skip a fixed price that pays at least a share of the floor (DEC-070)', () => {
  const fixedListing = { ...good.listing, budget_max: 3600 };
  const fixed = (effective_hourly_at_budget: number, commercial: number, budget_is_firm = false) =>
    decide({ ...good, facts: { ...good.facts, contract_type: 'fixed', effective_hourly_at_budget, budget_is_firm }, listing: fixedListing, ratings: { ...good.ratings, commercial } }, policy);
  assert.deepEqual([fixed(25, 2).disposition, fixed(25, 2).score], ['apply', 75]);
  assert.equal(fixed(0, 1).disposition, 'apply', 'unknown pay');
  assert.match(fixed(19, 2).reason!, /pay rated below/);
  assert.equal(fixed(25, 2, true).disposition, 'apply');
  assert.match(fixed(19, 4, true).reason!, /firm budget/);
  assert.match(decide({ ...good, facts: { ...good.facts, effective_hourly_at_budget: 25 }, ratings: { ...good.ratings, commercial: 2 } }, policy).reason!, /pay rated below/, 'hourly');
  const first = { ...good, facts: { ...good.facts, contract_type: 'fixed', effective_hourly_at_budget: 30 }, listing: fixedListing, ratings: { ...good.ratings, commercial: 1.5 } } as const;
  assert.ok(worthFullAssessment(first, policy), 'the first pass too');
});

test('small jobs need the public rate to qualify', () => {
  assert.equal(withFacts({ expected_hours: 9 }).disposition, 'skip');
  assert.equal(withFacts({ expected_hours: 4, effective_hourly_at_budget: 100 }).disposition, 'apply');
  assert.equal(withFacts({ expected_hours: 3, effective_hourly_at_budget: 100 }).disposition, 'skip');
});

test('factor minimums and the threshold skip weak jobs, and a weak client only costs points (DISP-006, DISP-007)', () => {
  assert.match(withRatings({ arrangement: 2, evidence: 5, commercial: 5 }).reason!, /arrangement rated/);
  assert.deepEqual(withRatings({ credibility: 0, evidence: 5, commercial: 5 }), { disposition: 'apply', reason: null, score: 78 });
  assert.equal(withRatings({ timing_competition: 1 }).disposition, 'apply');
  assert.match(withRatings({ evidence: 3, commercial: 3, credibility: 3 }).reason!, /threshold/);
});

test('the cheap first pass drops only jobs that are clearly below the full bounds (DISP-013)', () => {
  const worth = (ratings: Partial<AssessmentInput['ratings']>) => worthFullAssessment({ ...good, ratings: { ...good.ratings, ...ratings } }, policy);
  assert.ok(worth({}));
  assert.ok(worth({ evidence: 2, commercial: 2 }), 'below the minimum rating, but close');
  assert.ok(!worth({ commercial: 1.5 }));
  assert.ok(worth({ timing_competition: 0 }), 'timing has no minimum');
  assert.ok(!worth({ evidence: 2, commercial: 2, credibility: 2, timing_competition: 2, value_stability: 2, arrangement: 2 }), 'score too low');
});

test('one in so many jobs that just miss the full assessment gets it all the same (DISP-014)', () => {
  const near = { ...good, ratings: { ...good.ratings, evidence: 1.5, commercial: 2, credibility: 2, value_stability: 2, arrangement: 2 } };
  assert.ok(!worthFullAssessment(near, policy));
  assert.deepEqual(['1230', '1231'].map((id) => isSampled(id, near, policy)), [true, false]);
  assert.ok(!isSampled('1230', { ...near, ratings: { ...near.ratings, commercial: 1, timing_competition: 1 } }, policy), 'too far below');
});

test('a short, generic or small posting costs points, the shorter or smaller the more (DEC-078)', () => {
  // Made-up costs: up to 12 points below 80 words, 6 for a generic posting, up to 6 below $2,000.
  const posting = (facts: Partial<AssessmentInput['facts']>, listing: Partial<AssessmentInput['listing']>) => ({
    ...good, facts: { ...good.facts, ...facts }, listing: { ...good.listing, ...listing },
  });
  assert.equal(decide(posting({}, { description_words: 40 }), policy).score, 74);
  assert.equal(decide(posting({}, { description_words: 8 }), policy).score, 69, '69.2 rounded down');
  assert.equal(decide(posting({ generic_posting: true }, {}), policy).score, 74);
  const small = posting({ contract_type: 'fixed', generic_posting: true }, { budget_max: 1000, description_words: 60 });
  assert.deepEqual(postingCost(small, policy), { points: 12, why: ['short posting (60 words)', 'generic posting', 'small job (about $1,000)'] });
  assert.equal(decide(small, policy).score, 68);
  assert.match(decide(small, policy).reason!, /threshold/);
  assert.deepEqual(postingCost(posting({}, { description_words: null }), policy), { points: 0, why: [] }, 'length unknown');
  assert.equal(postingCost(posting({ generic_posting: undefined }, {}), policy).points, 0, 'assessed before the fact existed');
  assert.ok(!worthFullAssessment(posting({ generic_posting: true }, { description_words: 10 }), { ...policy, full_assessment_from: { ...policy.full_assessment_from, score: 70 } }), 'the first pass too');
});

test('a score is rounded down to a whole number, and a job at the threshold passes (DISP-007, DEC-085)', () => {
  // 80 points less 10.2 for a posting of 12 words: 69.8.
  const at = (apply_threshold: number) => decide({ ...good, listing: { ...good.listing, description_words: 12 } }, { ...policy, apply_threshold });
  assert.deepEqual([at(69).disposition, at(69).score], ['apply', 69]);
  assert.deepEqual([at(70).disposition, at(70).score], ['skip', 69]);
});

test('on a weekend new jobs are looked for less often and meet bounds of their own (DEC-063, DEC-083)', () => {
  // Friday 23:30 and Saturday 00:30 in New York.
  const [friday, saturday] = [new Date('2026-01-10T04:30:00Z'), new Date('2026-01-10T05:30:00Z')];
  const job = { priority: 0, invitation_uid: null, notified_at: null };
  const bounds = ({ apply_threshold, full_assessment_from: { score, sample } }: Settings['policy']) => [apply_threshold, score, sample.score];
  assert.deepEqual(bounds(jobPolicy(settings, job, friday)), [70, 45, 40]);
  assert.deepEqual(bounds(jobPolicy(settings, job, saturday)), [75, 50, 44]);
  const raised = { ...settings, policy: { ...settings.policy, apply_threshold: 85 } };
  assert.equal(jobPolicy(raised, job, friday).apply_threshold, 85);
  assert.equal(jobPolicy(raised, job, saturday).apply_threshold, 75, 'the weekend does not follow the weekdays');

  // A job with a card, one that Chris asked for and an invitation are not held back by the weekend, whichever threshold is higher.
  for (const known of [{ ...job, notified_at: friday }, { ...job, priority: 100 }, { ...job, invitation_uid: 'i' }]) {
    assert.equal(jobPolicy(settings, known, saturday).apply_threshold, 70);
    assert.equal(jobPolicy(raised, known, saturday).apply_threshold, 75);
    assert.equal(jobPolicy(raised, known, friday).apply_threshold, 85);
  }
  assert.equal(jobPolicy(raised, { ...job, notified_at: saturday }, new Date('2026-01-12T15:00:00Z')).apply_threshold, 75, 'suggested on a weekend, assessed again on Monday');
  assert.deepEqual([minutesBetween(settings, 'market', friday), minutesBetween(settings, 'market', saturday)], [30, 120]);
  assert.equal(minutesBetween(settings, 'proposals', saturday), 120);
});

test('conditions outrank downsides, and an AI gap is only ever a condition (DISP-008 to DISP-010)', () => {
  assert.equal(decide(good, policy).disposition, 'apply');
  assert.equal(decide({ ...good, soft_downsides: ['late'] }, policy).disposition, 'optional_apply');
  assert.equal(decide({ ...good, soft_downsides: ['late'], conditions: ['send a video'] }, policy).disposition, 'conditional_apply');
  assert.equal(decide({ ...good, ai_gaps: ['Have you run RAG in production?'] }, policy).disposition, 'conditional_apply');
});

test('a draft has no gaps and offers no other hours than the evidence register', () => {
  const rules = { evidenceIds: new Set<string>(), links: ['https://github.com/someone/tool', 'https://someone.github.io/tool/'], jobText: 'Our site is https://shop.example.com/.', clientSetsLength: false };
  const letter = (text: string) => ({ cover_letter: `${text} ${'word '.repeat(60)}`, screening_answers: [], claim_audit: [] });
  const problems = (text: string, hours: { min: number; max: number } | null = { min: 10, max: 15 }) => draftProblems(letter(text), { ...rules, hours });
  assert.deepEqual(problems('I can give this 10 to 15 hours a week. It saves you 40 hours a week. We could rebuild the todo app.'), []);
  assert.match(problems('I can give this 40 hours per week.').join(), /10 to 15/);
  assert.match(problems('I am available 10 hours a week.', null).join(), /Do not state weekly hours/);
  for (const gap of ['[Chris: start date]', '[your name]', 'TBD', '{{link}}']) assert.match(problems(`It starts on ${gap}.`).join(), /left to fill in/);
  assert.deepEqual(problems('The code is at https://github.com/someone/tool, the docs at someone.github.io/tool. I looked at https://shop.example.com.'), []);
  assert.match(problems('The code is at github.com/someone/other.').join(), /only links.*github.com\/someone\/other/);
});
