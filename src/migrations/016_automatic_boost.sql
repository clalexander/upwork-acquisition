-- Chris sets the most Connects for a boost, and submitting approves one automatic boost up to that (DEC-089).
-- The number takes the place of the choice when to boost, which no job had set.
alter table job drop column boost_timing;
alter table job add column boost_max integer check (boost_max >= 0);
alter table job add column auto_boost jsonb;
