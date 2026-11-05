begin;
create temp table event_result_releases(event_id bigint primary key,winner_team_id bigint,reveal_at timestamptz, junior_winner_team_id bigint);
create temp table event_result_scores(event_id bigint,team_id bigint,score integer,place integer,primary key(event_id,team_id));
create temp table events(id bigint, status text, questions_count integer, betting_closes_at timestamptz, winner_team_id bigint, junior_winner_team_id bigint);
create temp table markets(id bigint, event_id bigint, type text, team_id bigint, active boolean);
create temp table outcomes(id bigint, market_id bigint, outcome_key text, odds numeric, active boolean);
create temp table event_teams(event_id bigint, team_id bigint, score integer, place integer, is_junior boolean);
create temp table profiles(id uuid, balance numeric(14,2));
create temp table bets(id bigint generated always as identity, user_id uuid, event_id bigint, market_id bigint, selection_type public.bet_selection_type, outcome_id bigint, range_min integer, range_max integer, stake numeric, locked_odds numeric, potential_payout numeric, status text, payout numeric, settled_at timestamptz);
create temp table wallet_transactions(user_id uuid, type text, amount numeric, balance_after numeric, event_id bigint, bet_id bigint, note text, created_by uuid);
create temp table result_notifications(user_id uuid, event_id bigint, unique(user_id,event_id));
create temp table admin_context (allowed boolean); insert into admin_context values(true);
create function pg_temp.is_admin() returns boolean language sql as 'select allowed from pg_temp.admin_context';
CREATE OR REPLACE FUNCTION pg_temp.finalize_event(p_event_id bigint, p_winner_team_id bigint, p_results jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_event pg_temp.events%rowtype;

  v_participant_count integer;
  v_result_count integer;
  v_junior_winner_team_id bigint;
  v_junior_winner_count integer;

  v_result jsonb;

  v_team_id bigint;
  v_score integer;
  v_place integer;

  v_bet record;

  v_actual_value integer;
  v_is_win boolean;

  v_new_balance numeric(14,2);
begin

  -- =========================================================
  -- 1. Только администратор
  -- =========================================================

  if not coalesce((select pg_temp.is_admin()), false) then
    raise exception 'Administrator access required';
  end if;


  -- =========================================================
  -- 2. Получаем и блокируем игру
  -- =========================================================

  select *
  into v_event
  from pg_temp.events
  where id = p_event_id
  for update;

  if not found then
    raise exception 'Event not found';
  end if;


  if v_event.status in ('draft', 'finished', 'cancelled') then
    raise exception
      'Event cannot be finalized in status %',
      v_event.status;
  end if;


  if now() < v_event.betting_closes_at then
    raise exception
      'Betting is still open';
  end if;


  -- =========================================================
  -- 3. Проверяем победителя
  -- =========================================================

  if not exists (
    select 1
    from pg_temp.event_teams
    where event_id = p_event_id
      and team_id = p_winner_team_id
  ) then
    raise exception
      'Winner is not a participant of this event';
  end if;


  -- =========================================================
  -- 4. Проверяем массив результатов
  -- =========================================================

  if p_results is null or jsonb_typeof(p_results) <> 'array' then
    raise exception 'Results must be a JSON array';
  end if;


  select count(*)
  into v_participant_count
  from pg_temp.event_teams
  where event_id = p_event_id;


  select count(*)
  into v_result_count
  from jsonb_array_elements(p_results);


  if v_result_count <> v_participant_count then
    raise exception
      'Results count does not match participant count';
  end if;

  -- Require one explicit official junior winner; do not guess tied places.
  if (select count(distinct (r->>'team_id')::bigint)
      from jsonb_array_elements(p_results) r) <> v_participant_count then
    raise exception 'Duplicate or missing result teams';
  end if;
  select count(*), min((r->>'team_id')::bigint)
  into v_junior_winner_count, v_junior_winner_team_id
  from jsonb_array_elements(p_results) r
  where r->'is_junior_winner' = 'true'::jsonb;
  if v_junior_winner_count > 1 then
    raise exception 'Select exactly one junior winner';
  end if;
  if v_junior_winner_team_id is not null and not exists (
    select 1 from pg_temp.event_teams
    where event_id=p_event_id and team_id=v_junior_winner_team_id and is_junior
  ) then
    raise exception 'Junior winner must be a junior participant';
  end if;
  if v_junior_winner_team_id is null and (
    exists (select 1 from pg_temp.event_teams where event_id=p_event_id and is_junior)
    or exists (select 1 from pg_temp.bets b join pg_temp.markets m on m.id=b.market_id
               where b.event_id=p_event_id and b.status='pending' and m.type='junior_winner')
  ) then
    raise exception 'Select the official junior winner before finalizing';
  end if;



  -- =========================================================
  -- 5. Сохраняем результаты команд
  --
  -- Одинаковые места РАЗРЕШЕНЫ.
  -- =========================================================

  for v_result in
    select value
    from jsonb_array_elements(p_results)
  loop

    v_team_id :=
      (v_result ->> 'team_id')::bigint;

    v_score :=
      (v_result ->> 'score')::integer;

    v_place :=
      (v_result ->> 'place')::integer;


    if not exists (
      select 1
      from pg_temp.event_teams
      where event_id = p_event_id
        and team_id = v_team_id
    ) then
      raise exception
        'Team % is not part of event',
        v_team_id;
    end if;


    if v_score < 0
       or v_score > v_event.questions_count
    then
      raise exception
        'Invalid score for team %',
        v_team_id;
    end if;


    if v_place < 1 then
      raise exception
        'Invalid place for team %',
        v_team_id;
    end if;


    update pg_temp.event_teams
    set
      score = v_score,
      place = v_place
    where event_id = p_event_id
      and team_id = v_team_id;

  end loop;


  -- =========================================================
  -- 6. Записываем официального победителя отдельно
  -- =========================================================

  update pg_temp.events
  set winner_team_id = p_winner_team_id,
      junior_winner_team_id = v_junior_winner_team_id
  where id = p_event_id;


  -- =========================================================
  -- 7. Рассчитываем все pending-ставки
  -- =========================================================

  for v_bet in

    select
      b.*,
      m.type as market_type,
      m.team_id as market_team_id,
      o.outcome_key
    from pg_temp.bets b

    join pg_temp.markets m
      on m.id = b.market_id

    left join pg_temp.outcomes o
      on o.id = b.outcome_id

    where b.event_id = p_event_id
      and b.status = 'pending'

    for update of b

  loop

    v_is_win := false;
    v_actual_value := null;


    -- =======================================================
    -- ПОБЕДИТЕЛЬ
    -- =======================================================

    if v_bet.market_type = 'winner' then

      if v_bet.selection_type <> 'exact' then
        raise exception
          'Winner market contains invalid range bet';
      end if;


      v_is_win :=
        split_part(
          v_bet.outcome_key,
          ':',
          2
        )::bigint
        = p_winner_team_id;


    -- =======================================================
    -- СКОЛЬКО ВОПРОСОВ
    -- =======================================================

    elsif v_bet.market_type = 'junior_winner' then
      if v_bet.selection_type <> 'exact' then
        raise exception 'Junior winner market contains invalid range bet';
      end if;
      v_is_win := split_part(v_bet.outcome_key, ':', 2)::bigint
        = v_junior_winner_team_id;

    elsif v_bet.market_type in ('team_score_exact', 'winner_score_exact') then

      select score
      into v_actual_value
      from pg_temp.event_teams
      where event_id = p_event_id
        and team_id = case
          when v_bet.market_type = 'winner_score_exact' then p_winner_team_id
          else v_bet.market_team_id
        end;


      if v_bet.selection_type = 'exact' then

        v_is_win :=
          v_actual_value =
          split_part(
            v_bet.outcome_key,
            ':',
            2
          )::integer;

      else

        v_is_win :=
          v_actual_value
          between v_bet.range_min
          and v_bet.range_max;

      end if;


    -- =======================================================
    -- МЕСТО
    -- =======================================================

    elsif v_bet.market_type = 'team_place_exact' then

      select place
      into v_actual_value
      from pg_temp.event_teams
      where event_id = p_event_id
        and team_id = v_bet.market_team_id;


      if v_bet.selection_type = 'exact' then

        v_is_win :=
          v_actual_value =
          split_part(
            v_bet.outcome_key,
            ':',
            2
          )::integer;

      else

        v_is_win :=
          v_actual_value
          between v_bet.range_min
          and v_bet.range_max;

      end if;

    end if;


    -- =======================================================
    -- 8. Выигрыш
    -- =======================================================

    if v_is_win then

      update pg_temp.profiles
      set balance =
        balance + v_bet.potential_payout
      where id = v_bet.user_id
      returning balance
      into v_new_balance;


      update pg_temp.bets
      set
        status = 'won',
        payout = v_bet.potential_payout,
        settled_at = now()
      where id = v_bet.id;


      insert into pg_temp.wallet_transactions (
        user_id,
        type,
        amount,
        balance_after,
        event_id,
        bet_id,
        note,
        created_by
      )
      values (
        v_bet.user_id,
        'bet_win',
        v_bet.potential_payout,
        v_new_balance,
        p_event_id,
        v_bet.id,
        'Выигрыш ставки',
        '00000000-0000-0000-0000-000000000001'::uuid
      );


    -- =======================================================
    -- 9. Проигрыш
    -- =======================================================

    else

      update pg_temp.bets
      set
        status = 'lost',
        payout = 0,
        settled_at = now()
      where id = v_bet.id;

    end if;

  end loop;


  -- =========================================================
  -- 10. Создаём уведомления пользователям,
  -- которые ставили на эту игру
  -- =========================================================

  insert into pg_temp.result_notifications (
    user_id,
    event_id
  )
  select distinct
    b.user_id,
    p_event_id
  from pg_temp.bets b
  where b.event_id = p_event_id
    and b.user_id is not null

  on conflict (user_id, event_id)
  do nothing;


  -- =========================================================
  -- 11. Завершаем игру
  -- =========================================================

  update pg_temp.events
  set status = 'finished'
  where id = p_event_id;

end;
$function$;
CREATE OR REPLACE FUNCTION pg_temp.finalize_event_with_visibility(p_event_id bigint, p_winner_team_id bigint, p_results jsonb, p_results_reveal_at timestamp with time zone)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_event pg_temp.events%rowtype;

  v_participant_count integer;
  v_result_count integer;
  v_junior_winner_team_id bigint;
  v_junior_winner_count integer;

  v_result jsonb;

  v_team_id bigint;
  v_score integer;
  v_place integer;

  v_bet record;

  v_actual_value integer;
  v_is_win boolean;

  v_new_balance numeric(14,2);
begin

  -- =========================================================
  -- 1. Только администратор
  -- =========================================================

  if not coalesce((select pg_temp.is_admin()), false) then
    raise exception 'Administrator access required';
  end if;


  -- =========================================================
  -- 2. Получаем и блокируем игру
  -- =========================================================

  select *
  into v_event
  from pg_temp.events
  where id = p_event_id
  for update;

  if not found then
    raise exception 'Event not found';
  end if;


  if v_event.status in ('draft', 'finished', 'cancelled') then
    raise exception
      'Event cannot be finalized in status %',
      v_event.status;
  end if;


  if now() < v_event.betting_closes_at then
    raise exception
      'Betting is still open';
  end if;


  -- =========================================================
  -- 3. Проверяем победителя
  -- =========================================================

  if not exists (
    select 1
    from pg_temp.event_teams
    where event_id = p_event_id
      and team_id = p_winner_team_id
  ) then
    raise exception
      'Winner is not a participant of this event';
  end if;


  -- =========================================================
  -- 4. Проверяем массив результатов
  -- =========================================================

  if p_results_reveal_at is null or not isfinite(p_results_reveal_at) or p_results_reveal_at <= now() then
    raise exception 'Choose a future results reveal date';
  end if;

  if p_results is null or jsonb_typeof(p_results) <> 'array' then
    raise exception 'Results must be a JSON array';
  end if;


  select count(*)
  into v_participant_count
  from pg_temp.event_teams
  where event_id = p_event_id;


  select count(*)
  into v_result_count
  from jsonb_array_elements(p_results);


  if v_result_count <> v_participant_count then
    raise exception
      'Results count does not match participant count';
  end if;

  -- Require one explicit official junior winner; do not guess tied places.
  if (select count(distinct (r->>'team_id')::bigint)
      from jsonb_array_elements(p_results) r) <> v_participant_count then
    raise exception 'Duplicate or missing result teams';
  end if;
  select count(*), min((r->>'team_id')::bigint)
  into v_junior_winner_count, v_junior_winner_team_id
  from jsonb_array_elements(p_results) r
  where r->'is_junior_winner' = 'true'::jsonb;
  if v_junior_winner_count > 1 then
    raise exception 'Select exactly one junior winner';
  end if;
  if v_junior_winner_team_id is not null and not exists (
    select 1 from pg_temp.event_teams
    where event_id=p_event_id and team_id=v_junior_winner_team_id and is_junior
  ) then
    raise exception 'Junior winner must be a junior participant';
  end if;
  if v_junior_winner_team_id is null and (
    exists (select 1 from pg_temp.event_teams where event_id=p_event_id and is_junior)
    or exists (select 1 from pg_temp.bets b join pg_temp.markets m on m.id=b.market_id
               where b.event_id=p_event_id and b.status='pending' and m.type='junior_winner')
  ) then
    raise exception 'Select the official junior winner before finalizing';
  end if;



  -- =========================================================
  -- 5. Сохраняем результаты команд
  --
  -- Одинаковые места РАЗРЕШЕНЫ.
  -- =========================================================

  insert into pg_temp.event_result_releases(event_id, winner_team_id, reveal_at, junior_winner_team_id)
  values (p_event_id, p_winner_team_id, p_results_reveal_at, v_junior_winner_team_id);

  for v_result in
    select value
    from jsonb_array_elements(p_results)
  loop

    v_team_id :=
      (v_result ->> 'team_id')::bigint;

    v_score :=
      (v_result ->> 'score')::integer;

    v_place :=
      (v_result ->> 'place')::integer;


    if not exists (
      select 1
      from pg_temp.event_teams
      where event_id = p_event_id
        and team_id = v_team_id
    ) then
      raise exception
        'Team % is not part of event',
        v_team_id;
    end if;


    if v_score is null or v_score < 0
       or v_score > v_event.questions_count
    then
      raise exception
        'Invalid score for team %',
        v_team_id;
    end if;


    if v_place is null or v_place < 1 then
      raise exception
        'Invalid place for team %',
        v_team_id;
    end if;


    insert into pg_temp.event_result_scores(event_id, team_id, score, place)
    values (p_event_id, v_team_id, v_score, v_place);

  end loop;


  -- =========================================================
  -- 6. Записываем официального победителя отдельно
  -- =========================================================

  -- Results stay exclusively in private tables, including during settlement.
  update pg_temp.events set winner_team_id = null, junior_winner_team_id = null where id = p_event_id;
  update pg_temp.event_teams set score = null, place = null where event_id = p_event_id;


  -- =========================================================
  -- 7. Рассчитываем все pending-ставки
  -- =========================================================

  for v_bet in

    select
      b.*,
      m.type as market_type,
      m.team_id as market_team_id,
      o.outcome_key
    from pg_temp.bets b

    join pg_temp.markets m
      on m.id = b.market_id

    left join pg_temp.outcomes o
      on o.id = b.outcome_id

    where b.event_id = p_event_id
      and b.status = 'pending'

    for update of b

  loop

    v_is_win := false;
    v_actual_value := null;


    -- =======================================================
    -- ПОБЕДИТЕЛЬ
    -- =======================================================

    if v_bet.market_type = 'winner' then

      if v_bet.selection_type <> 'exact' then
        raise exception
          'Winner market contains invalid range bet';
      end if;


      v_is_win :=
        split_part(
          v_bet.outcome_key,
          ':',
          2
        )::bigint
        = p_winner_team_id;


    -- =======================================================
    -- СКОЛЬКО ВОПРОСОВ
    -- =======================================================

    elsif v_bet.market_type = 'junior_winner' then
      if v_bet.selection_type <> 'exact' then
        raise exception 'Junior winner market contains invalid range bet';
      end if;
      v_is_win := split_part(v_bet.outcome_key, ':', 2)::bigint
        = v_junior_winner_team_id;

    elsif v_bet.market_type in ('team_score_exact', 'winner_score_exact') then

      select score
      into v_actual_value
      from pg_temp.event_result_scores
      where event_id = p_event_id
        and team_id = case
          when v_bet.market_type = 'winner_score_exact' then p_winner_team_id
          else v_bet.market_team_id
        end;


      if v_bet.selection_type = 'exact' then

        v_is_win :=
          v_actual_value =
          split_part(
            v_bet.outcome_key,
            ':',
            2
          )::integer;

      else

        v_is_win :=
          v_actual_value
          between v_bet.range_min
          and v_bet.range_max;

      end if;


    -- =======================================================
    -- МЕСТО
    -- =======================================================

    elsif v_bet.market_type = 'team_place_exact' then

      select place
      into v_actual_value
      from pg_temp.event_result_scores
      where event_id = p_event_id
        and team_id = v_bet.market_team_id;


      if v_bet.selection_type = 'exact' then

        v_is_win :=
          v_actual_value =
          split_part(
            v_bet.outcome_key,
            ':',
            2
          )::integer;

      else

        v_is_win :=
          v_actual_value
          between v_bet.range_min
          and v_bet.range_max;

      end if;

    end if;


    -- =======================================================
    -- 8. Выигрыш
    -- =======================================================

    if v_is_win then

      update pg_temp.profiles
      set balance =
        balance + v_bet.potential_payout
      where id = v_bet.user_id
      returning balance
      into v_new_balance;


      update pg_temp.bets
      set
        status = 'won',
        payout = v_bet.potential_payout,
        settled_at = now()
      where id = v_bet.id;


      insert into pg_temp.wallet_transactions (
        user_id,
        type,
        amount,
        balance_after,
        event_id,
        bet_id,
        note,
        created_by
      )
      values (
        v_bet.user_id,
        'bet_win',
        v_bet.potential_payout,
        v_new_balance,
        p_event_id,
        v_bet.id,
        'Выигрыш ставки',
        '00000000-0000-0000-0000-000000000001'::uuid
      );


    -- =======================================================
    -- 9. Проигрыш
    -- =======================================================

    else

      update pg_temp.bets
      set
        status = 'lost',
        payout = 0,
        settled_at = now()
      where id = v_bet.id;

    end if;

  end loop;


  -- =========================================================
  -- 10. Создаём уведомления пользователям,
  -- которые ставили на эту игру
  -- =========================================================

  insert into pg_temp.result_notifications (
    user_id,
    event_id
  )
  select distinct
    b.user_id,
    p_event_id
  from pg_temp.bets b
  where b.event_id = p_event_id
    and b.user_id is not null

  on conflict (user_id, event_id)
  do nothing;


  -- =========================================================
  -- 11. Завершаем игру
  -- =========================================================

  update pg_temp.events
  set status = 'finished'
  where id = p_event_id;

end;
$function$;
do $test$
declare
  delayed boolean;
  payload jsonb;
  invalid jsonb;
  rejected boolean;
  pass integer;
begin
  foreach delayed in array array[false,true] loop
    delete from pg_temp.events;
    delete from pg_temp.event_teams;
    delete from pg_temp.markets;
    delete from pg_temp.outcomes;
    delete from pg_temp.bets;
    delete from pg_temp.profiles;
    delete from pg_temp.wallet_transactions;
    delete from pg_temp.result_notifications;
    delete from pg_temp.event_result_scores;
    delete from pg_temp.event_result_releases;
    insert into pg_temp.events(id,status,questions_count,betting_closes_at) values(1,'locked',36,now()-interval '1 day');
    insert into pg_temp.event_teams(event_id,team_id,is_junior) values(1,1,false),(1,2,true),(1,3,true);
    insert into pg_temp.profiles values('00000000-0000-0000-0000-000000000002',100);
    insert into pg_temp.markets values(1,1,'winner',null,true),(2,1,'junior_winner',null,true),(3,1,'team_score_exact',2,true),(4,1,'team_place_exact',2,true);
    insert into pg_temp.outcomes values(1,1,'team:1',2,true),(2,2,'team:2',2,true),(3,2,'team:3',2,true),(4,3,'score:20',2,true);
    insert into pg_temp.bets(user_id,event_id,market_id,selection_type,outcome_id,range_min,range_max,stake,locked_odds,potential_payout,status)
    values
    ('00000000-0000-0000-0000-000000000002',1,1,'exact',1,null,null,10,2,20,'pending'),
    ('00000000-0000-0000-0000-000000000002',1,2,'exact',2,null,null,10,3,30,'pending'),
    ('00000000-0000-0000-0000-000000000002',1,2,'exact',3,null,null,10,4,40,'pending'),
    ('00000000-0000-0000-0000-000000000002',1,3,'range',null,19,21,10,2,20,'pending'),
    ('00000000-0000-0000-0000-000000000002',1,4,'range',null,2,3,10,2,20,'pending'),
    ('00000000-0000-0000-0000-000000000002',1,3,'exact',4,null,null,10,2,20,'pending');
    payload='[{"team_id":1,"score":30,"place":1},{"team_id":2,"score":20,"place":2,"is_junior_winner":true},{"team_id":3,"score":20,"place":2}]';
    -- Missing winner, non-junior winner, multiple winners, duplicate results and non-admin.
    for pass in 1..5 loop
      invalid=payload;
      if pass=1 then invalid=jsonb_set(payload,'{1,is_junior_winner}','false'); end if;
      if pass=2 then invalid=jsonb_set(jsonb_set(payload,'{1,is_junior_winner}','false'),'{0,is_junior_winner}','true'); end if;
      if pass=3 then invalid=jsonb_set(payload,'{2,is_junior_winner}','true'); end if;
      if pass=4 then invalid=jsonb_set(payload,'{2,team_id}','2'); end if;
      if pass=5 then update pg_temp.admin_context set allowed=false; end if;
      rejected=false;
      begin
        if delayed then perform pg_temp.finalize_event_with_visibility(1,1,invalid,now()+interval '1 day');
        else perform pg_temp.finalize_event(1,1,invalid); end if;
      exception when raise_exception then rejected=true; end;
      if not rejected then raise exception 'Invalid request accepted: %',pass; end if;
      if (select balance from pg_temp.profiles) <> 100 then raise exception 'Invalid request changed balance'; end if;
      update pg_temp.admin_context set allowed=true;
    end loop;
    if delayed then perform pg_temp.finalize_event_with_visibility(1,1,payload,now()+interval '1 day');
    else perform pg_temp.finalize_event(1,1,payload); end if;
    if (select balance from pg_temp.profiles) <> 210 then raise exception 'Wrong total balance'; end if;
    if (select count(*) from pg_temp.bets where status='won') <> 5 then raise exception 'Wrong winners'; end if;
    if not exists(select 1 from pg_temp.bets where outcome_id=3 and status='lost' and payout=0) then raise exception 'Losing junior bet wrong'; end if;
    if (select count(*) from pg_temp.wallet_transactions) <> 5 then raise exception 'Wrong ledger entries'; end if;
    if delayed then
      if (select junior_winner_team_id from pg_temp.events) is not null then raise exception 'Hidden winner leaked'; end if;
      if (select junior_winner_team_id from pg_temp.event_result_releases) <> 2 then raise exception 'Private winner missing'; end if;
    else
      if (select junior_winner_team_id from pg_temp.events) <> 2 then raise exception 'Winner not saved'; end if;
    end if;
    rejected=false;
    begin
      if delayed then perform pg_temp.finalize_event_with_visibility(1,1,payload,now()+interval '1 day');
      else perform pg_temp.finalize_event(1,1,payload); end if;
    exception when raise_exception then rejected=true; end;
    if not rejected or (select balance from pg_temp.profiles) <> 210 then raise exception 'Repeated payout allowed'; end if;
    -- Existing games with no junior participants remain supported.
    insert into pg_temp.events(id,status,questions_count,betting_closes_at) values(2,'locked',36,now()-interval '1 day');
    insert into pg_temp.event_teams(event_id,team_id,is_junior) values(2,1,false);
    if delayed then perform pg_temp.finalize_event_with_visibility(2,1,'[{"team_id":1,"score":10,"place":1}]',now()+interval '1 day');
    else perform pg_temp.finalize_event(2,1,'[{"team_id":1,"score":10,"place":1}]'); end if;
  end loop;
end;
$test$;
select 'PASS: both settlement paths; explicit junior winner including tied places; winning/losing junior bets; exact legacy and range bets; no-junior games; privacy; permissions; validation; duplicate settlement blocked. Production data untouched.' as result;
rollback;

