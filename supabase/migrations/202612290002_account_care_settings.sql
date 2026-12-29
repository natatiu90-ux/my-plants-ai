-- Keep the existing scheduler interface. No changes to delivery or cron.
-- Existing subscriptions are expanded only on an explicit settings write.
create function public.inherit_account_care_setting()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.notification_enabled := coalesce((
    select care_notifications_enabled from public.user_settings where user_id = new.user_id
  ), false);
  return new;
end;
$$;
revoke all on function public.inherit_account_care_setting() from public, anon, authenticated;
create trigger inherit_account_care_setting before insert on public.plants
for each row execute function public.inherit_account_care_setting();

create function public.apply_account_care_setting()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.plants set notification_enabled = coalesce(new.care_notifications_enabled,false)
  where user_id = new.user_id and notification_enabled is distinct from coalesce(new.care_notifications_enabled,false);

  if new.care_notifications_enabled then
    -- Soil tasks already have a plant-schedule fallback. Rebuild only missing photo cycles.
    insert into public.care_reminders(user_id,plant_id,reminder_type,action_key,due_at,timezone,due_cycle_key,status)
    select f.user_id,f.plant_id,'follow_up_task','follow_up:'||f.reason||':add_photo',
      f.due_at,coalesce(new.timezone,'UTC'),f.cycle,'scheduled'
    from (
      select distinct on (u.plant_id) u.*,
        u.plant_id::text||':follow_up_task:'||u.id::text||':'||to_char(u.due_at at time zone 'UTC','YYYY-MM-DD') as cycle
      from public.plant_follow_ups u join public.plants p on p.id=u.plant_id and p.user_id=u.user_id
      where u.user_id=new.user_id and u.task_type='add_photo' and u.status in ('scheduled','due')
        and p.care_schedule_status is distinct from 'paused'
      order by u.plant_id,u.due_at,u.id
    ) f where not exists (
      select 1 from public.care_reminders r where r.user_id=new.user_id and r.plant_id=f.plant_id
        and ((r.reminder_type in ('follow_up_photo','follow_up_task') and r.status='scheduled') or
             (r.due_cycle_key=f.cycle and r.status='sent'))
    ) on conflict do nothing;
  end if;
  return new;
end;
$$;
revoke all on function public.apply_account_care_setting() from public, anon, authenticated;
create trigger apply_account_care_setting after insert or update of care_notifications_enabled on public.user_settings
for each row execute function public.apply_account_care_setting();
