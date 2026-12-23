-- Weekdays and weekends each have their own match threshold, so one that Chris set in Slack is kept by the part of the week it is for.
-- One from before was for the weekdays, and the weekend followed it.
update app_value
set name = 'threshold_overrides', value = case when value ? 'until' then jsonb_build_object('weekday', value) else '{}'::jsonb end
where name = 'threshold_override';
