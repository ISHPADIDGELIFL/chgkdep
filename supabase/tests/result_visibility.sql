-- Run after the migration. All fixture records are rolled back.
begin;
do $test$
declare
  v_event bigint;
  v_team bigint;
  v_admin uuid;
  r record;
begin
  select id into v_event from public.events where status='finished' limit 1;
  select id into v_team from public.teams limit 1;
  select id into v_admin from public.profiles where role='admin' limit 1;
  if v_event is null or v_team is null or v_admin is null then
    raise exception 'Visibility test requires a finished event, team and admin';
  end if;
  insert into private.event_result_releases values(v_event,v_team,now()+interval '1 day');
  insert into private.event_result_scores values(v_event,v_team,7,1);
  perform set_config('request.jwt.claim.sub','',true);
  perform set_config('request.jwt.claims','{}',true);
  select * into r from public.get_game_results() where event_id=v_event;
  if r.results_hidden is distinct from true or r.winner_team_id is not null or r.results <> '[]'::jsonb then
    raise exception 'Anonymous visitor can see hidden results';
  end if;
  perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
  select * into r from public.get_game_results() where event_id=v_event;
  if r.results_hidden is distinct from true or r.winner_team_id is not null or r.results <> '[]'::jsonb then
    raise exception 'Non-admin can see hidden results';
  end if;
  perform set_config('request.jwt.claim.sub',v_admin::text,true);
  select * into r from public.get_game_results() where event_id=v_event;
  if r.results_hidden is distinct from false or r.winner_team_id <> v_team or r.results->0->>'score' <> '7' then
    raise exception 'Admin cannot see hidden results';
  end if;
  perform set_config('request.jwt.claim.sub','',true);
  update private.event_result_releases set reveal_at=now() where event_id=v_event;
  select * into r from public.get_game_results() where event_id=v_event;
  if r.results_hidden is distinct from false or r.winner_team_id <> v_team or r.results->0->>'score' <> '7' then
    raise exception 'Results do not open at deadline';
  end if;
  if has_table_privilege('anon','private.event_result_scores','SELECT')
    or has_table_privilege('authenticated','private.event_result_scores','SELECT')
    or has_table_privilege('anon','private.event_result_releases','SELECT')
    or has_table_privilege('authenticated','private.event_result_releases','SELECT') then
    raise exception 'Private table permissions leak results';
  end if;
  begin
    perform public.finalize_event_with_visibility(v_event,v_team,'[]',now()+interval '1 day');
    raise exception 'Non-admin finalized an event';
  exception when others then
    if sqlerrm <> 'Administrator access required' then raise; end if;
  end;
end $test$;
rollback;
select 'PASS: anonymous and non-admin hidden; admin visible; opens at deadline; private tables denied; non-admin finalization denied; fixtures rolled back' as test_result;
