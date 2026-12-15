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
  job_id text not null references job(id),
  draft_version int not null,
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
  payload jsonb not null,
  strategy jsonb,
  updated_at timestamptz not null default now()
);
create index application_job on application (job_id);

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

-- Small named values: pause switch, cached Upwork highlights, alert de-duplication.
create table app_value (
  name text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
