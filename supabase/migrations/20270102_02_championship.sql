begin;
alter table public.event_teams
  add column city text,
  add column is_estonian boolean not null default false;

-- Infinity represents an unscheduled draft. Publishing it must fail atomically.
alter table public.events add constraint events_require_schedule
  check (status = 'draft' or isfinite(starts_at));

alter table public.markets drop constraint markets_team_requirement,
  add constraint markets_team_requirement check (
    (type in ('team_score_exact','team_place_exact') and team_id is not null)
    or (type in ('winner','junior_winner','winner_score_exact',
      'estonia_winner','winner_city','junior_winner_city','riga_top3',
      'junior_winner_score','estonia_winner_score','estonia_place') and team_id is null)
  );

-- Apply only to the reviewed versions. Keep both visibility paths in sync.
do $migration$
declare
  fn record;
  src text;
  patched integer := 0;
begin
  for fn in
    select p.oid, p.proname, md5(replace(trim(p.prosrc),chr(13),'')) version
    from pg_proc p where p.pronamespace='public'::regnamespace
      and proname in ('place_bet','finalize_event','finalize_event_with_visibility')
  loop
    src := replace(pg_get_functiondef(fn.oid),chr(13),'');
    if fn.proname='place_bet' and fn.version='5dcb245917ecb67c504bde5d61e025da' then
      src := replace(src, $q$'team_place_exact'$q$,
        $q$'team_place_exact','estonia_place','estonia_winner_score','junior_winner_score'$q$);
      src := replace(src, $q$'team_score_exact', 'winner_score_exact'$q$,
        $q$'team_score_exact', 'winner_score_exact','estonia_winner_score','junior_winner_score'$q$);
      src := replace(src,'if p_range_min < v_min_allowed', $q$if v_market.type = 'estonia_place' then
      select max(split_part(outcome_key,':',2)::integer) into v_max_allowed
      from public.outcomes where market_id=p_market_id and active;
    end if;
    if p_range_min < v_min_allowed$q$);
      if position('estonia_place' in src)=0 then raise exception 'Missing range patch'; end if;
    elsif fn.version in ('5322eb956d4cb28a05b66c1cb6d45c62','9702dd1cc4c4733e63b58f2f949fa824') then
      src := replace(src,'v_actual_value integer;', $q$v_actual_value integer;
  v_est_id bigint;
  v_est_score integer;
  v_est_place integer;
  v_junior_score integer;
  v_city text;
  v_junior_city text;
  v_riga integer;
  v_min_riga integer;
  v_max_riga integer;
  v_boundary integer;$q$);
      src := replace(src,'for v_bet in', $q$if exists (select 1 from public.markets where event_id=p_event_id and type='estonia_winner') then
    -- Read submitted scores even when the public table is intentionally blank.
    select min(r.team_id), max(r.score), min(r.place)
    into v_est_id,v_est_score,v_est_place
    from jsonb_to_recordset(p_results) r(team_id bigint, score int, place int, is_estonia_winner bool)
    join public.event_teams t on t.event_id=p_event_id and t.team_id=r.team_id
    where t.is_estonian and r.is_estonia_winner
    having count(*)=1;
    if v_est_id is null or exists (
      select 1 from jsonb_to_recordset(p_results) r(team_id bigint, place int,score int)
      join public.event_teams t on t.event_id=p_event_id and t.team_id=r.team_id
      where t.is_estonian and (r.place<v_est_place or r.score>v_est_score)
    ) then raise exception 'Проверьте победителя чемпионата Эстонии'; end if;

    select city into v_city from public.event_teams where event_id=p_event_id and team_id=p_winner_team_id;
    select city into v_junior_city from public.event_teams where event_id=p_event_id and team_id=v_junior_winner_team_id;
    select score into v_junior_score from jsonb_to_recordset(p_results) r(team_id bigint,score int)
    where team_id=v_junior_winner_team_id;
    if v_city is null or v_junior_city is null or v_junior_score is null or exists (
      select 1 from public.event_teams where event_id=p_event_id and city is null
    ) then raise exception 'Проверьте города команд и победителей'; end if;

    -- The third row determines the boundary. Resolve a mixed tie by official podium.
    select place into v_boundary from jsonb_to_recordset(p_results) r(place int)
      order by place offset 2 limit 1;
    select count(*) filter(where place<v_boundary and city='Рига') +
             greatest(0,3-count(*) filter(where place<v_boundary)-count(*) filter(where place=v_boundary and city<>'Рига')),
           count(*) filter(where place<v_boundary and city='Рига') +
             least(3-count(*) filter(where place<v_boundary),count(*) filter(where place=v_boundary and city='Рига'))
    into v_min_riga,v_max_riga
    from jsonb_to_recordset(p_results) r(team_id bigint, place int)
    join (select team_id,city from public.event_teams where event_id=p_event_id) t using(team_id);
    v_riga := case when v_min_riga=v_max_riga then v_min_riga else (p_results->0->>'riga_top3')::int end;
    if v_boundary is null or v_riga is null or v_riga not between v_min_riga and v_max_riga then
      raise exception 'Уточните число рижских команд в тройке призёров';
    end if;
  end if;

  for v_bet in$q$);
      src := replace(src, $a$elsif v_bet.market_type in ('team_score_exact', 'winner_score_exact') then$a$, $q$elsif v_bet.market_type in ('estonia_winner','winner_city','junior_winner_city','riga_top3') then
      v_is_win := v_bet.outcome_key = case v_bet.market_type
        when 'estonia_winner' then 'team:'||v_est_id
        when 'winner_city' then 'city:'||v_city
        when 'junior_winner_city' then 'city:'||v_junior_city
        when 'riga_top3' then 'count:'||v_riga end;
    elsif v_bet.market_type in ('estonia_place','estonia_winner_score','junior_winner_score') then
      v_actual_value := case v_bet.market_type
        when 'estonia_place' then v_est_place
        when 'estonia_winner_score' then v_est_score
        when 'junior_winner_score' then v_junior_score end;
      v_is_win := case when v_bet.selection_type='range'
        then v_actual_value between v_bet.range_min and v_bet.range_max
        else v_actual_value=split_part(v_bet.outcome_key,':',2)::int end;
    elsif v_bet.market_type in ('team_score_exact', 'winner_score_exact') then$q$);
      if position('v_boundary integer' in src)=0 or position('count:''||v_riga' in src)=0 or position('into v_min_riga' in src)=0 then
        raise exception 'Missing settlement patch';
      end if;
    else raise exception 'Unexpected version of %',fn.proname;
    end if;
    execute src;
    patched := patched+1;
  end loop;
  if patched<>3 then raise exception 'Missing functions'; end if;
end $migration$;
commit;
