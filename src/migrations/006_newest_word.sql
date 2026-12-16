-- Goes up when Chris says something new about a job. What a step does for an older turn no longer counts.
alter table job add column turn integer not null default 0;
-- Messages in the same lane are handled one after the other, all others at the same time.
alter table command add column lane text not null default 'main';
