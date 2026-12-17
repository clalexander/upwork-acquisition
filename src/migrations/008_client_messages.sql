-- Messages of clients on Upwork that wait for an answer. One row for each newest message of a client that was seen unanswered.
-- The conversation is only kept as long as it is needed, and 30 days at most.
create table client_message (
  id bigint generated always as identity primary key,
  room_id text not null,
  story_id text not null unique,
  room_type text,
  client text not null,
  job_id text,
  topic text,
  received_at timestamptz not null,
  -- The last messages of the room, oldest first.
  thread jsonb not null,
  -- new, waiting, later, chris_answers, sending, answered, no_reply_needed, replaced
  status text not null default 'new',
  -- What Claude made of it. Null when Claude could not be asked.
  analysis jsonb,
  -- What may go out without Chris.
  automatic jsonb,
  -- Chris reacted in Slack, so nothing goes out on its own any more.
  held boolean not null default false,
  alerted_at timestamptz,
  reply text,
  reply_type text,
  replied_at timestamptz,
  result text,
  attempts int not null default 0,
  retry_at timestamptz,
  updated_at timestamptz not null default now()
);
create index client_message_room on client_message (room_id, id);
create index client_message_status on client_message (status) where status in ('new', 'waiting', 'later', 'chris_answers', 'sending');
