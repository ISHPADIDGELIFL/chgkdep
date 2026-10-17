begin;
create or replace function public.set_event_team_junior(
  p_event_id bigint, p_team_id bigint, p_is_junior boolean
) returns void
language plpgsql security definer set search_path = ''
as $function$
declare
  v_event public.events%rowtype;
begin
  if not coalesce((select private.is_admin()), false) then
    raise exception 'Administrator access required';
  end if;
  select * into v_event from public.events where id = p_event_id for update;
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
  update public.event_teams
  set is_junior = p_is_junior
  where event_id = p_event_id and team_id = p_team_id;
  if not found then
    raise exception 'Team is not participating in this event';
  end if;
end;
$function$;
commit;
