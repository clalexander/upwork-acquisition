-- Messages of clients are followed on their own, so news about a proposal only asks Chris to answer an offer (DEC-087).
-- Tasks of the old kind end by themselves within a minute, because nothing about them is open on Upwork.
update slack_message set purpose = 'answer_offer' where purpose = 'answer_client';
