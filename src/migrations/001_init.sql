create table settings_version (
  id int generated always as identity primary key,
  values jsonb not null,
  changed_by text not null,
  note text,
  changed_at timestamptz not null default now()
);

create table job (
  id text primary key,
  url text not null,
  title text not null,
  published_at timestamptz,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  sources text[] not null default '{}',
  contract_type text,
  client_id text,
  applied boolean,
  summary jsonb not null,
  detail jsonb,
  detail_at timestamptz,
  stage text not null default 'new',
  disposition text,
  score double precision,
  closed_reason text,
  priority int not null default 0,
  interest_level int not null default 3,
  invitation_uid text,
  facts jsonb not null default '[]',
  fixed_strategy_id text,
  -- Chris's choice for this job; null means the strategy decides.
  boost_timing text,
  attempts int not null default 0,
  retry_at timestamptz,
  last_error text,
  slack_channel text,
  slack_ts text,
  notified_at timestamptz,
  updated_at timestamptz not null default now()
);
create index job_stage on job (stage, priority desc, published_at desc);

create table observation (
  id int generated always as identity primary key,
  job_id text not null references job(id),
  type text not null,
  source text not null,
  payload jsonb not null,
  payload_hash text not null,
  observed_at timestamptz not null default now(),
  unique (job_id, type, payload_hash)
);

create table triage (
  job_id text primary key references job(id),
  verdict text not null,
  reason_code text not null,
  reason text not null,
  created_at timestamptz not null default now()
);

create table assessment (
  job_id text not null references job(id),
  version int not null,
  output jsonb not null,
  score double precision not null,
  disposition text not null,
  reason text,
  settings_version int not null,
  created_at timestamptz not null default now(),
  primary key (job_id, version)
);

create table draft (
  job_id text not null references job(id),
  version int not null,
  author text not null,
  assessment_version int not null,
  settings_version int not null,
  strategy_id text not null,
  strategy_revision int not null,
  strategy_hash text not null,
  strategy_snapshot jsonb not null,
  strategy_chosen_by text not null,
  applicable_strategy_ids text[] not null,
  output jsonb not null,
  problems text[] not null default '{}',
  review jsonb,
  created_at timestamptz not null default now(),
  primary key (job_id, version)
);

create table preview (
  preview_id text primary key,
  type text not null,
  job_id text not null references job(id),
  proposal_id text,
  draft_version int,
  terms_hash text not null,
  connects_base int,
  connects_boost int not null default 0,
  status text not null,
  expires_at timestamptz not null,
  response jsonb not null,
  result jsonb,
  created_at timestamptz not null default now(),
  confirmed_at timestamptz
);
create unique index preview_one_ready on preview (job_id) where status = 'ready';

create table user_action (
  id int generated always as identity primary key,
  job_id text references job(id),
  type text not null,
  payload jsonb not null default '{}',
  slack_user_id text not null,
  acted_at timestamptz not null default now()
);

create table thread_message (
  id int generated always as identity primary key,
  job_id text not null references job(id),
  author text not null,
  text text not null,
  created_at timestamptz not null default now()
);

create table exclusion (
  id int generated always as identity primary key,
  type text not null,
  value text not null,
  reason text,
  created_at timestamptz not null default now(),
  unique (type, value)
);

create table application (
  proposal_id text primary key,
  job_id text not null,
  job_title text,
  status text not null,
  submitted_at timestamptz,
  client_viewed boolean,
  boosted boolean not null default false,
  connects_bid int,
  payload jsonb not null,
  strategy jsonb,
  watch_at timestamptz,
  updated_at timestamptz not null default now()
);
create index application_job on application (job_id);

-- What Upwork showed about a live proposal and its job, one row per look.
create table proposal_snapshot (
  id int generated always as identity primary key,
  proposal_id text not null references application(proposal_id),
  state jsonb not null,
  observed_at timestamptz not null default now()
);
create index proposal_snapshot_latest on proposal_snapshot (proposal_id, id desc);

-- Changes between two looks. Unhandled ones wait for advice.
create table proposal_event (
  id int generated always as identity primary key,
  proposal_id text not null references application(proposal_id),
  type text not null,
  detail text not null,
  created_at timestamptz not null default now(),
  handled_at timestamptz
);
create index proposal_event_open on proposal_event (proposal_id) where handled_at is null;

-- What Chris typed in Slack, and what was done about it.
create table command (
  id int generated always as identity primary key,
  text text not null,
  thread_ts text,
  job_id text references job(id),
  status text not null default 'queued',
  actions jsonb not null default '[]',
  reply text,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);
create index command_thread on command (thread_ts);

create table source_state (
  source text primary key,
  high_water_mark timestamptz,
  last_run_at timestamptz,
  last_success_at timestamptz,
  last_error text
);

create table account_snapshot (
  id int generated always as identity primary key,
  connects_balance int,
  can_submit boolean,
  observed_at timestamptz not null default now()
);

create table upwork_call (
  id int generated always as identity primary key,
  lane text not null,
  tool text not null,
  action text not null,
  duration_ms int not null,
  status text not null,
  error text,
  trace_id text,
  started_at timestamptz not null default now()
);

create table llm_call (
  id int generated always as identity primary key,
  step text not null,
  job_id text,
  model text not null,
  input_tokens int not null,
  output_tokens int not null,
  cache_read_tokens int not null,
  cache_write_tokens int not null,
  cost_usd double precision not null,
  latency_ms int not null,
  stop_reason text,
  created_at timestamptz not null default now()
);

-- System prompts by hash, so an issue can be replayed with the exact policy text that produced it.
create table ai_prompt (
  hash text primary key,
  text text not null,
  created_at timestamptz not null default now()
);

-- Everything that went wrong in a step that uses Claude, with enough context to fix it later.
create table ai_issue (
  id int generated always as identity primary key,
  type text not null,
  step text not null,
  job_id text,
  message text not null,
  context jsonb not null,
  fingerprint text not null,
  occurrences int not null default 1,
  status text not null default 'open',
  resolution text,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  resolved_at timestamptz
);
create unique index ai_issue_open on ai_issue (fingerprint) where status = 'open';

-- Small named values: pause switch, cached Upwork highlights, alert de-duplication.
create table app_value (
  name text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
