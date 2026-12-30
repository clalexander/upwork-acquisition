-- What the client wrote with an invitation, so that the assessment and the letter answer it too (DEC-088).
alter table job add column invitation_letter text;
update job set invitation_letter = nullif(btrim(regexp_replace(o.payload->>'invitationLetter', '</?untrusted_participant_content>', '', 'g'), E' \n\r\t'), '')
from observation o where o.job_id = job.id and o.source = 'invitation' and job.invitation_uid is not null;
