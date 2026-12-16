-- Upwork took a confirmation and then did not submit the proposal.
alter table job add column submit_failure jsonb;
update job set
  submit_failure = jsonb_build_object('at', to_char(p.confirmed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'error', p.error->>'reason', 'trace_id', p.error->>'trace_id', 'verified', true),
  last_result = null
from (
  select distinct on (job_id) job_id, confirmed_at, (result->>'error')::jsonb as error from preview
  where type = 'proposal' and status = 'failed' and result->>'error' like '{%' order by job_id, confirmed_at desc
) p
where job.id = p.job_id and job.stage = 'awaiting_user';

-- The daily limits of Upwork are counted from this table before each background call.
create index upwork_call_started_at on upwork_call (started_at);

-- What was suggested at the moment Chris did something, next to what they did.
alter table user_action add column advice jsonb;
update user_action u set advice = jsonb_strip_nulls(jsonb_build_object(
  'type', 'job', 'backfilled', true, 'disposition', a.disposition, 'score', a.score, 'reason', a.reason, 'assessment_version', a.version,
  'draft_version', d.version, 'strategy_id', d.strategy_id, 'contract_type', d.output->'terms'->>'contract_type', 'amount', d.output->'terms'->'amount'))
from user_action x
  join lateral (select * from assessment where job_id = coalesce(x.payload->>'job_id', x.job_id) and created_at <= x.acted_at order by version desc limit 1) a on true
  left join lateral (select * from draft where job_id = a.job_id and created_at <= x.acted_at order by version desc limit 1) d on true
where u.id = x.id and x.payload->>'proposal_id' is null;
update user_action u set advice = jsonb_build_object(
  'type', 'proposal', 'backfilled', true, 'proposal_id', m.proposal_id, 'purpose', m.purpose, 'headline', m.content->>'headline')
from user_action x
  join lateral (select * from slack_message where proposal_id = x.payload->>'proposal_id' and purpose is not null and created_at <= x.acted_at order by created_at desc limit 1) m on true
where u.id = x.id;

-- Every piece of advice about a submitted proposal. The message in Slack only keeps the newest.
create table proposal_advice (
  id bigint generated always as identity primary key,
  proposal_id text not null,
  purpose text not null,
  headline text not null,
  reason text not null,
  connects int,
  -- new, update, reply, or none when Chris had already answered the same advice.
  shown text not null,
  created_at timestamptz not null default now()
);
create index proposal_advice_proposal on proposal_advice (proposal_id, id);
insert into proposal_advice (proposal_id, purpose, headline, reason, shown, created_at)
select proposal_id, purpose, coalesce(content->>'headline', text), coalesce(content->>'reason', ''), 'new', created_at
from slack_message where type = 'proposal_news' and proposal_id is not null and purpose is not null order by created_at;

-- For the analysis: suggestion, decision and outcome in one row. `followed` is null where an action says neither yes nor no.
create view decision_log as
with decision as (
  select u.id as action_id, u.acted_at as at, u.type as action, coalesce(u.payload->>'job_id', u.job_id) as job_id, u.advice, u.payload
  from user_action u where coalesce(u.payload->>'job_id', u.job_id) is not null
  union all
  -- A suggestion that ran out without an answer is an outcome too.
  select null, j.updated_at, 'no_answer', j.id,
    jsonb_build_object('type', 'job', 'disposition', a.disposition, 'score', a.score, 'reason', a.reason, 'assessment_version', a.version), '{}'
  from job j join lateral (select * from assessment where job_id = j.id order by version desc limit 1) a on true
  where j.disposition = 'expired' and j.notified_at is not null
)
select d.action_id, d.at, d.action, d.job_id, j.title, d.advice->>'step' as step, coalesce(d.advice->>'disposition', d.advice->>'purpose') as suggested,
  (d.advice->>'score')::numeric as score, d.advice->>'strategy_id' as strategy_id, (d.advice->>'amount')::numeric as amount,
  case
    when d.action = 'set_aside' then d.advice->>'step' = 'set_aside'
    when d.action in ('skip', 'prepare_preview') and d.advice ? 'disposition' then (d.action = 'prepare_preview') = (d.advice->>'disposition' <> 'skip')
    when d.action in ('write_anyway', 'keep_draft') then d.advice->>'disposition' is distinct from 'skip'
    when d.action = 'no_answer' then false
    when d.action in ('prepare_boost', 'news_dismiss') and d.advice ? 'purpose' then (d.action = 'prepare_boost') = (d.advice->>'purpose' = 'boost')
    when d.action = 'news_done' then true
  end as followed,
  d.payload, d.advice, p.proposal_id, p.status as proposal_status, p.client_viewed, p.boosted, p.submitted_at
from decision d
  left join job j on j.id = d.job_id
  left join lateral (select * from application where job_id = d.job_id order by submitted_at desc nulls last limit 1) p on true;
