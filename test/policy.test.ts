// TST-001: dispositions and score.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { draftProblems } from '../src/policy/draft-checks.ts';
import { countedRatings, decide, isSampled, prefilter, totalScore, underpaid, worthFullAssessment, type AssessmentInput } from '../src/policy/score.ts';
import { minutesBetween, policyAt } from '../src/settings.ts';
import { settings } from './fixtures.ts';

const { policy } = settings;
const now = Date.parse('2026-01-10T12:00:00Z');
const hoursAgo = (h: number) => new Date(now - h * 3_600_000).toISOString();
const fresh = { applied: null, has_application: false, excluded: null, published_at: hoursAgo(1), invited: false, pay: { contract_type: 'hourly', budget_max: 80 }, client_spent: null } as const;

const good: AssessmentInput = {
  facts: {
    contract_type: 'hourly', budget_is_firm: false, effective_hourly_at_budget: 90, expected_hours: 40, exclusivity_required: false,
    azure_centered_build: false, ai_training_data_work: false, unpaid_or_speculative: false, survey_or_recruiting: false,
    openings_filled: false, mandatory_non_ai_gap: '',
  },
  listing: { budget_max: 90, client_spent: null },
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

test('a client who has spent little and asks for many times that is not serious, whatever the score (DISP-016, DEC-075)', () => {
  // Made-up rule: under $500 spent, more than 10 times the spending. 40 hours at $90 are worth $3,600.
  const client = (client_spent: number | null) => decide({ ...good, listing: { ...good.listing, client_spent } }, policy);
  assert.match(client(160).reason!, /^client not serious: the job is worth about \$3,600, 22 times the \$160/);
  assert.match(client(0).reason!, /spent nothing/);
  for (const fine of [null, 360, 500]) assert.equal(client(fine).disposition, 'apply', String(fine));
  // An unknown hourly budget counts at the floor: 40 hours at $50 are $2,000.
  assert.equal(decide({ ...good, facts: { ...good.facts, effective_hourly_at_budget: 0 }, listing: { budget_max: null, client_spent: 190 } }, policy).disposition, 'skip');
  // A fixed price shows it before anything is spent, unless the client invited Chris.
  const fixed = { ...fresh, pay: { contract_type: 'fixed', budget_max: 5000 }, client_spent: 100 } as const;
  assert.match(prefilter(fixed, policy, now)!.reason!, /50 times/);
  assert.equal(prefilter({ ...fixed, invited: true }, policy, now), null);
  assert.equal(prefilter({ ...fixed, pay: { contract_type: 'hourly', budget_max: 5000 } }, policy, now), null);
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
  const fixed = (effective_hourly_at_budget: number, commercial: number, budget_is_firm = false) =>
    decide({ ...good, facts: { ...good.facts, contract_type: 'fixed', effective_hourly_at_budget, budget_is_firm }, ratings: { ...good.ratings, commercial } }, policy);
  assert.deepEqual([fixed(25, 2).disposition, fixed(25, 2).score], ['apply', 75]);
  assert.equal(fixed(0, 1).disposition, 'apply', 'unknown pay');
  assert.match(fixed(19, 2).reason!, /pay rated below/);
  assert.equal(fixed(25, 2, true).disposition, 'apply');
  assert.match(fixed(19, 4, true).reason!, /firm budget/);
  assert.match(decide({ ...good, facts: { ...good.facts, effective_hourly_at_budget: 25 }, ratings: { ...good.ratings, commercial: 2 } }, policy).reason!, /pay rated below/, 'hourly');
  const first = countedRatings({ facts: { ...good.facts, contract_type: 'fixed', effective_hourly_at_budget: 30 }, ratings: { ...good.ratings, commercial: 1.5 } }, policy);
  assert.ok(worthFullAssessment(first, policy), 'the first pass too');
});

test('small jobs need the public rate to qualify', () => {
  assert.equal(withFacts({ expected_hours: 9 }).disposition, 'skip');
  assert.equal(withFacts({ expected_hours: 4, effective_hourly_at_budget: 100 }).disposition, 'apply');
  assert.equal(withFacts({ expected_hours: 3, effective_hourly_at_budget: 100 }).disposition, 'skip');
});

test('factor minimums and the threshold skip weak jobs (DISP-006, DISP-007)', () => {
  assert.match(withRatings({ credibility: 2, evidence: 5, commercial: 5 }).reason!, /client rated/);
  assert.equal(withRatings({ timing_competition: 1 }).disposition, 'apply');
  assert.match(withRatings({ evidence: 3, commercial: 3, credibility: 3 }).reason!, /threshold/);
});

test('the cheap first pass drops only jobs that are clearly below the full bounds (DISP-013)', () => {
  const worth = (ratings: Partial<AssessmentInput['ratings']>) => worthFullAssessment({ ...good.ratings, ...ratings }, policy);
  assert.ok(worth({}));
  assert.ok(worth({ evidence: 2, commercial: 2 }), 'below the minimum rating, but close');
  assert.ok(!worth({ commercial: 1.5 }));
  assert.ok(worth({ timing_competition: 0 }), 'timing has no minimum');
  assert.ok(!worth({ evidence: 2, commercial: 2, credibility: 2, timing_competition: 2, value_stability: 2, arrangement: 2 }), 'score too low');
});

test('one in so many jobs that just miss the full assessment gets it all the same (DISP-014)', () => {
  const near = { ...good.ratings, evidence: 1.5, commercial: 2, credibility: 2, value_stability: 2, arrangement: 2 };
  assert.ok(!worthFullAssessment(near, policy));
  assert.deepEqual(['1230', '1231'].map((id) => isSampled(id, near, policy)), [true, false]);
  assert.ok(!isSampled('1230', { ...near, commercial: 1, timing_competition: 1 }, policy), 'too far below');
});

test('on a weekend new jobs are looked for less often and have to be better (DEC-063)', () => {
  // Friday 23:30 and Saturday 00:30 in New York.
  const [friday, saturday] = [new Date('2026-01-10T04:30:00Z'), new Date('2026-01-10T05:30:00Z')];
  assert.equal(policyAt(settings, friday).apply_threshold, 70);
  assert.deepEqual([policyAt(settings, saturday).apply_threshold, policyAt(settings, saturday).full_assessment_from.score], [75, 50]);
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
