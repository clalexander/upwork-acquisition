-- Which step rated the job: the cheap first pass or the full assessment.
alter table assessment add column step text not null default 'assess';
-- Who leads the work is judged per job from now on; older assessments never looked at it.
update assessment set output = output || '{"delivery": {"lead_with": "chris", "why": "Assessed before teams were considered."}}';
