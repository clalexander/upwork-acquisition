-- Chris asked for a proposal for this job. Until then a suggestion comes without a letter, because most suggested jobs are never applied to.
alter table job add column wants_letter boolean not null default false;
