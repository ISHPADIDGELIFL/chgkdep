begin;
create temp table events as select * from public.events with no data;
create temp table event_teams as select * from public.event_teams with no data;
create temp table test_context (admin boolean);
insert into test_context values (true);
create function pg_temp.is_admin() returns boolean language sql as 'select admin from pg_temp.test_context';

create or replace function pg_temp.set_event_team_junior(
  p_event_id bigint, p_team_id bigint, p_is_junior boolean
) returns void
language plpgsql security definer set search_path = ''
as $function$
declare
  v_event pg_temp.events%rowtype;
begin
  if not coalesce((select pg_temp.is_admin()), false) then
    raise exception 'Administrator access required';
  end if;
  select * into v_event from pg_temp.events where id = p_event_id for update;
  if not found then
    raise exception 'Event not found';
  end if;
  -- Finished/cancelled events remain immutable. Lock matches finalization.
  if v_event.status is null or not (
    v_event.status = 'draft' or (
      v_event.status in ('open', 'locked')
      and v_event.betting_closes_at is not null
      and now() >= v_event.betting_closes_at
    )
  ) then
    raise exception 'Junior status can only be changed in a draft or during result entry after betting closes';
  end if;
  if p_is_junior is null then
    raise exception 'Junior status must be true or false';
  end if;
  update pg_temp.event_teams
  set is_junior = p_is_junior
  where event_id = p_event_id and team_id = p_team_id;
  if not found then
    raise exception 'Team is not participating in this event';
  end if;
end;
$function$;

insert into events(id,status,betting_closes_at) values (1,'draft',now()+interval '1 day');
insert into event_teams(event_id,team_id,is_junior) values (1,1,false);
do $test$
declare s text; b boolean; rejected boolean;
begin
  perform pg_temp.set_event_team_junior(1,1,true);
  if not (select is_junior from pg_temp.event_teams) then raise exception 'Draft failed'; end if;
  foreach s in array array['open','locked'] loop
    update pg_temp.events set status=(jsonb_populate_record(null::public.events, jsonb_build_object('status',s))).status, betting_closes_at=now()-interval '1 minute';
    perform pg_temp.set_event_team_junior(1,1,false);
    if (select is_junior from pg_temp.event_teams) then raise exception 'Unset failed'; end if;
    perform pg_temp.set_event_team_junior(1,1,true);
    if not (select is_junior from pg_temp.event_teams) then raise exception 'Set failed'; end if;
  end loop;
  foreach s in array array['finished','cancelled','open','locked'] loop
    update pg_temp.events set status=(jsonb_populate_record(null::public.events, jsonb_build_object('status',s))).status, betting_closes_at=now()+interval '1 day';
    rejected=false;
    begin perform pg_temp.set_event_team_junior(1,1,false);
    exception when raise_exception then rejected=true; end;
    if not rejected then raise exception 'Forbidden state accepted: %',s; end if;
  end loop;
  update pg_temp.events set status='draft';
  foreach b in array array[false,null::boolean] loop
    update pg_temp.test_context set admin=b;
    rejected=false;
    begin perform pg_temp.set_event_team_junior(1,1,false);
    exception when raise_exception then rejected=true; end;
    if not rejected then raise exception 'Non-admin accepted'; end if;
  end loop;
  update pg_temp.test_context set admin=true;
  rejected=false;
  begin perform pg_temp.set_event_team_junior(1,99,true);
  exception when raise_exception then rejected=true; end;
  if not rejected then raise exception 'Missing participant accepted'; end if;
  rejected=false;
  begin perform pg_temp.set_event_team_junior(1,1,null);
  exception when raise_exception then rejected=true; end;
  if not rejected then raise exception 'Null flag accepted'; end if;
end;
$test$;
select 'PASS: draft, open/locked after close, toggle both ways; finished/cancelled, betting open, non-admin, missing team and null rejected. Only temporary fixtures used.' as result;
rollback;
