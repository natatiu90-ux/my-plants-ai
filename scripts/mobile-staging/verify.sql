-- Read-only. Only schema metadata and bucket settings, never user rows.
with expected(rel,cols) as (values
  ('care_events',array['id','user_id','plant_id','type','event_date','metadata','created_at']::text[]),
  ('homes',array['id','user_id','name','city','country_code','latitude','longitude','timezone','created_at','updated_at','country','home_type','humidity_level','has_air_conditioning','notes']::text[]),
  ('plant_analyses',array['id','user_id','plant_id','source_photo_ids','detected_species','confidence','condition','status','next_action','summary_key','summary_en','summary_ru','recommendations','raw_result','model','created_at','resolved_at','resolution_action','resolution_result','replacement_recommendation_id']::text[]),
  ('plant_follow_ups',array['id','user_id','plant_id','reason','task_type','due_at','status','source_event_id','source_milestone_id','required_inputs','completed_photo_ids','completed_input_ids','result','summary','timeline_entry','comparison','next_follow_up_at','last_notified_at','created_at','updated_at']::text[]),
  ('plant_hypothesis_resolutions',array['id','user_id','plant_id','hypothesis','status','user_result','evidence_source','resolved_at','created_at']::text[]),
  ('plant_milestones',array['id','user_id','plant_id','type','event_date','note','photo_id','created_at','updated_at']::text[]),
  ('plant_photos',array['id','user_id','plant_id','storage_path','photo_type','is_cover','captured_at','created_at']::text[]),
  ('plants',array['id','user_id','home_id','room_id','home_name','species_name','scientific_name','notes','status','next_action','last_watered_at','next_check_at','created_at','updated_at','room_key','last_soil_checked_at','last_soil_result','care_schedule_status','notification_enabled','last_notification_sent_at','notification_due_cycle_key','position_in_room']::text[]),
  ('rooms',array['id','user_id','home_id','name','is_custom','created_at','updated_at','light_level','direct_sun','temperature_relative','has_air_conditioning','notes']::text[]),
  ('user_settings',array['id','user_id','locale','notifications_enabled','created_at','updated_at','care_notifications_enabled','preferred_notification_time','quiet_hours_start','quiet_hours_end','timezone','notification_locale']::text[])
), checks as (
 select rel,
   array(select unnest(cols) except select column_name::text from information_schema.columns
           where table_schema='public' and table_name=rel) missing,
   coalesce(c.relrowsecurity,false) rls,
   coalesce(has_table_privilege('authenticated',c.oid,'select'),false) readable,
   exists(select 1 from pg_policies where schemaname='public' and tablename=rel and cmd in ('ALL','SELECT')
          and qual like '%auth.uid()%') owner_policy
 from expected e left join pg_class c on c.oid=to_regclass('public.'||e.rel)
)
select rel as resource,(cardinality(missing)=0 and rls and readable and owner_policy) as ok,
  jsonb_build_object('missing',missing,'rls',rls,'authenticated_select',readable,'owner_policy_hint',owner_policy) as details
from checks
union all
select b.name,coalesce(not s.public and (s.file_size_limit is null or s.file_size_limit>=1048576),false),
  jsonb_build_object('private',not s.public,'limit',s.file_size_limit)
from (values ('plant-photos'),('my-plants-preview-ai-v1')) b(name)
left join storage.buckets s on s.id=b.name
order by 1;
