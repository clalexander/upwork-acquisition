// TST-002: boost limits, price checks and strategy applicability.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { boostCeiling, grossRevenue, recommendedBoost, termProblems, type Terms } from '../src/policy/money.ts';
import { applicable, type Strategy } from '../src/policy/strategy.ts';
import { settings } from './fixtures.ts';

const { boost, policy } = settings;
const PLENTY = 1000;

test('boost follows the score bands and interest (BOOST-001 to BOOST-007)', () => {
  assert.equal(boostCeiling(79.9, 3, PLENTY, 10, boost), 0);
  assert.equal(boostCeiling(80, 3, PLENTY, 10, boost), 20);
  assert.equal(boostCeiling(85, 3, PLENTY, 10, boost), 40);
  assert.equal(boostCeiling(95, 3, PLENTY, 10, boost), 80);
  assert.equal(boostCeiling(85, 1, PLENTY, 10, boost), 20);
  assert.equal(boostCeiling(85, 5, PLENTY, 10, boost), 80);
});

test('boost never touches the reserve for base applications (BOOST-010, OR-011)', () => {
  assert.equal(boostCeiling(95, 3, 130, 10, boost), 20);
  assert.equal(boostCeiling(95, 3, 110, 10, boost), 0);
  assert.equal(boostCeiling(95, 5, 40, 10, boost), 0);
  assert.equal(boostCeiling(95, 3, null, 10, boost), 0);
});

test('a configured budget limits the boost further (BOOST-005)', () => {
  const budget = { ...boost, budget: { remaining_connects: 100, planned_applications: 10 } };
  assert.equal(boostCeiling(85, 3, PLENTY, 10, budget), 15);
  assert.equal(boostCeiling(95, 5, PLENTY, 10, { ...budget, budget: { remaining_connects: 30, planned_applications: 1 } }), 30);
});

test('live bids decide the amount, or no boost at all (BOOST-008)', () => {
  assert.equal(recommendedBoost(40, { available: true, recommended_connects: 25, max_boost_connects: 200 }), 25);
  assert.equal(recommendedBoost(24, { available: true, recommended_connects: 25, max_boost_connects: 200 }), 0);
  assert.equal(recommendedBoost(40, { available: true, recommended_connects: 25, max_boost_connects: 20 }), 0);
  assert.equal(recommendedBoost(40, { available: true, recommended_connects: 25, recommendation: 'skip' }), 0);
  assert.equal(recommendedBoost(40, { available: false, recommended_connects: 25 }), 0);
  assert.equal(recommendedBoost(40, null), 0);
});

const hourly: Terms = { contract_type: 'hourly', amount: 80, expected_hours: 40, milestones: [] };
const fixed: Terms = { contract_type: 'fixed', amount: 2000, expected_hours: 25, milestones: [{ description: 'a', amount: 500 }, { description: 'b', amount: 1500 }] };

test('terms respect the floor, the minimum engagement and the strategy bounds (STRAT-004)', () => {
  assert.deepEqual(termProblems(hourly, policy), []);
  assert.deepEqual(termProblems(fixed, policy, { min_rate: 80, max_rate: 80 }), []);
  assert.equal(termProblems({ ...hourly, amount: 49 }, policy).length, 1);
  assert.equal(termProblems({ ...fixed, expected_hours: 41 }, policy).length, 1);
  assert.equal(termProblems({ ...hourly, expected_hours: 9 }, policy).length, 1);
  assert.equal(termProblems(hourly, policy, { min_rate: 81 }).length, 1);
  assert.equal(termProblems(hourly, policy, { max_rate: 79 }).length, 1);
  assert.equal(termProblems({ ...hourly, amount: 0 }, policy).length, 1);
  assert.equal(termProblems({ ...fixed, expected_hours: 0 }, policy).length, 1);
});

test('milestones must add up to the price', () => {
  assert.match(termProblems({ ...fixed, amount: 2100 }, policy)[0], /add up/);
});

test('gross revenue is a range for hourly work and one number for fixed price', () => {
  assert.deepEqual(grossRevenue(hourly, { low: 10, base: 40, high: 100 }), { low: 800, base: 3200, high: 8000 });
  assert.deepEqual(grossRevenue(fixed, { low: 10, base: 25, high: 40 }), { low: 2000, base: 2000, high: 2000 });
});

const strategy = (id: string, when: Partial<Strategy['applies_when']>, isDefault = false): Strategy => ({
  type: 'strategy', id, name: id, status: 'active', revision: 1, default: isDefault,
  applies_when: { contract_types: ['hourly', 'fixed'], categories: 'any', proposals_tiers: 'any', invitation: 'any', ...when },
  pricing: { model: 'hourly', min_rate: 50, max_rate: 200 }, bidding: { boost: 'never', share_of_ceiling: 0 }, body: '', hash: '',
});
const ids = (s: Strategy[]) => s.map((x) => x.id);

test('only matching strategies apply, and the default covers the rest (STRAT-001, STRAT-002)', () => {
  const catalog = [
    strategy('audits', { categories: ['assessment'] }),
    strategy('early', { proposals_tiers: ['fewer_than_5'], contract_types: ['hourly'] }),
    strategy('invited', { invitation: 'only' }),
    strategy('cold', { invitation: 'never', categories: ['payments'] }),
    strategy('general', { categories: ['other'] }, true),
  ];
  const job = { contract_type: 'hourly', categories: ['assessment', 'aws'], proposals_tier: 'fewer_than_5', invited: false } as const;
  assert.deepEqual(ids(applicable(catalog, job)), ['audits', 'early']);
  assert.deepEqual(ids(applicable(catalog, { ...job, contract_type: 'fixed' })), ['audits']);
  assert.deepEqual(ids(applicable(catalog, { ...job, categories: ['payments'], proposals_tier: '50_plus', invited: true })), ['invited']);
  assert.deepEqual(ids(applicable(catalog, { ...job, categories: ['saas_engineering'], proposals_tier: '50_plus' })), ['general']);
});
