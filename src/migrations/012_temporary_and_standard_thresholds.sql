-- One temporary match threshold for the whole week, and standard ones for weekdays and weekends that stay (DEC-084).
-- Where weekdays and weekends each had a temporary one, the one set last is kept, and now holds on every day.
update app_value
set name = 'threshold_changes', value = jsonb_build_object(
  'standard', '{}'::jsonb,
  'temporary', (select o - 'base' from jsonb_each(value) as e(part, o) order by o->>'set_at' desc limit 1)
)
where name = 'threshold_overrides';
