-- Messages about proposals and system notices. A reply in their thread keeps its subject, a tapped button is answered in
-- place, and nothing is sent twice. Job cards are drawn from the job itself and need no row.
create table slack_message (
  channel text not null,
  ts text not null,
  type text not null,
  key text not null,
  job_id text references job(id),
  proposal_id text references application(proposal_id),
  purpose text,
  urgency text not null,
  text text not null,
  content jsonb not null default '{}'::jsonb,
  status text not null default 'open',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (channel, ts)
);
create unique index slack_message_current on slack_message (key) where status <> 'replaced';
create index slack_message_thread on slack_message (ts);

-- What Upwork last said when it refused a boost, so that the same one is not suggested again.
alter table application add column boost_refusal jsonb;
-- The result of Chris's last action on a job, shown on its card.
alter table job add column last_result text;
-- Chris has seen the questions of the assessment, so the card does not ask again.
alter table job add column answered boolean not null default false;
update job set answered = true where exists (select 1 from user_action a where a.job_id = job.id and a.type = 'respond');
-- What the official preview showed, to draw it again.
alter table preview add column details jsonb;
-- What the message says that Chris replied to, when it is not about one stored job.
alter table command add column about text;

-- Which assessment and draft each card shows, so that its thread can say what an update changed. Replaces `draft_posted`.
insert into app_value (name, value)
select 'card_versions:' || job.id, jsonb_build_object(
  'assessment', (select max(version) from assessment where job_id = job.id),
  'draft', coalesce((select max(version) from draft where job_id = job.id), 0))
from job where notified_at is not null and exists (select 1 from assessment where job_id = job.id);
delete from app_value where name like 'draft\_posted:%';
