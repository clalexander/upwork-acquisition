-- Scores are whole numbers, rounded down (DEC-085). Those from before follow, so that every list and message shows the same kind of number.
-- The ratings they were made of stay in assessment.output.
update job set score = floor(score) where score <> floor(score);
update assessment set score = floor(score) where score <> floor(score);
