-- The client's questions that Chris pasted, when Upwork would not open the job page before a preview.
alter table job add column pasted_page jsonb;
-- When Upwork's own text of the job was replaced by the service's summary, 30 days after it was last seen.
alter table job add column forgotten_at timestamptz;
