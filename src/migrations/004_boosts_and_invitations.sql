-- A boost no longer goes out with a proposal; it is only offered later, while the client is active.
update draft set strategy_snapshot = jsonb_set(strategy_snapshot, '{bidding,boost}', '"when_client_active"') where strategy_snapshot->'bidding'->>'boost' = 'when_eligible';
update application set strategy = jsonb_set(strategy, '{bidding,boost}', '"when_client_active"') where strategy->'bidding'->>'boost' = 'when_eligible';
update job set boost_timing = 'when_client_active' where boost_timing = 'when_eligible';
update draft set output = output - 'boost_connects';

-- Upwork could not read the job when Chris wanted to apply, which means that only invited freelancers can.
alter table job add column is_private boolean not null default false;
