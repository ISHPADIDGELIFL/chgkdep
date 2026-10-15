begin;
CREATE OR REPLACE FUNCTION public.place_bet(p_market_id bigint, p_selection_type bet_selection_type, p_outcome_id bigint DEFAULT NULL::bigint, p_range_min integer DEFAULT NULL::integer, p_range_max integer DEFAULT NULL::integer, p_stake numeric DEFAULT NULL::numeric)
 RETURNS TABLE(bet_id bigint, locked_odds numeric, potential_payout numeric, balance_after numeric)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_user_id uuid;

  v_market public.markets%rowtype;
  v_event public.events%rowtype;

  v_outcome public.outcomes%rowtype;

  v_balance numeric(14,2);

  v_locked_odds numeric(10,3);
  v_potential_payout numeric(14,2);
  v_balance_after numeric(14,2);

  v_total_weight numeric;
  v_range_weight numeric;

  v_new_bet_id bigint;

  v_min_allowed integer;
  v_max_allowed integer;
begin

  -- =========================================================
  -- 1. Кто делает ставку
  -- =========================================================

  v_user_id := (select auth.uid());

  if v_user_id is null then
    raise exception 'Authentication required';
  end if;


  -- =========================================================
  -- 2. Проверяем размер ставки
  -- =========================================================

  if p_stake is null or p_stake <= 0 then
    raise exception 'Stake must be greater than zero';
  end if;


  -- =========================================================
  -- 3. Получаем рынок
  -- =========================================================

  select *
  into v_market
  from public.markets
  where id = p_market_id
    and active = true;

  if not found then
    raise exception 'Market not found or inactive';
  end if;


  -- =========================================================
  -- 4. Получаем игру
  -- =========================================================

  select *
  into v_event
  from public.events
  where id = v_market.event_id;

  if not found then
    raise exception 'Event not found';
  end if;


  -- Ставить можно только на открытую игру

  if v_event.status <> 'open' then
    raise exception 'Event is not open for betting';
  end if;


  -- И только до betting_closes_at

  if now() >= v_event.betting_closes_at then
    raise exception 'Betting period has ended';
  end if;


  -- =========================================================
  -- 5. ТОЧНАЯ СТАВКА
  -- =========================================================

  if p_selection_type = 'exact' then

    if p_outcome_id is null then
      raise exception 'Outcome is required for exact bet';
    end if;

    if p_range_min is not null
       or p_range_max is not null
    then
      raise exception 'Exact bet cannot contain a range';
    end if;


    select *
    into v_outcome
    from public.outcomes
    where id = p_outcome_id
      and market_id = p_market_id
      and active = true;

    if not found then
      raise exception 'Outcome not found';
    end if;


    if v_outcome.odds is null then
      raise exception 'Outcome has no odds';
    end if;


    v_locked_odds := v_outcome.odds;

  -- =========================================================
  -- 6. ДИАПАЗОН
  -- =========================================================

  elsif p_selection_type = 'range' then

    if p_outcome_id is not null then
      raise exception 'Range bet cannot contain outcome_id';
    end if;


    if p_range_min is null
       or p_range_max is null
    then
      raise exception 'Range boundaries are required';
    end if;


    if p_range_min > p_range_max then
      raise exception 'Invalid range';
    end if;


    -- Диапазоны допустимы только для:
    -- точного числа вопросов
    -- или точного места

    if v_market.type not in (
      'team_score_exact',
      'winner_score_exact',
      'team_place_exact'
    ) then
      raise exception
        'Range bets are not allowed for this market';
    end if;


    -- -------------------------------------------------------
    -- Допустимые границы
    -- -------------------------------------------------------

    if v_market.type in ('team_score_exact', 'winner_score_exact') then

      v_min_allowed := 0;
      v_max_allowed := v_event.questions_count;

    else

      v_min_allowed := 1;

      select count(*)
      into v_max_allowed
      from public.event_teams
      where event_id = v_event.id;

    end if;


    if p_range_min < v_min_allowed
       or p_range_max > v_max_allowed
    then
      raise exception
        'Range must be between % and %',
        v_min_allowed,
        v_max_allowed;
    end if;


    -- =======================================================
    -- Рассчитываем коэффициент диапазона
    --
    -- Вес исхода = 1 / коэффициент
    --
    -- Затем нормализуем распределение:
    --
    -- P(range) =
    --   сумма весов внутри диапазона
    --   /
    --   сумма весов всех исходов
    --
    -- odds = 1 / P(range)
    -- =======================================================


    select
      sum(1.0 / o.odds)
    into v_total_weight
    from public.outcomes o
    where o.market_id = p_market_id
      and o.active = true
      and o.odds is not null;


    if v_total_weight is null
       or v_total_weight <= 0
    then
      raise exception 'Market odds are invalid';
    end if;


    select
      sum(1.0 / o.odds)
    into v_range_weight
    from public.outcomes o
    where o.market_id = p_market_id
      and o.active = true
      and o.odds is not null
      and (
        split_part(
          o.outcome_key,
          ':',
          2
        )::integer
        between p_range_min and p_range_max
      );


    if v_range_weight is null
       or v_range_weight <= 0
    then
      raise exception 'Range contains no valid outcomes';
    end if;


    v_locked_odds :=
      round(
        (v_total_weight / v_range_weight)::numeric,
        3
      );


    -- Полный диапазон должен дать минимум 1.000

    if v_locked_odds < 1 then
      v_locked_odds := 1;
    end if;


  else

    raise exception 'Unknown selection type';

  end if;


  -- =========================================================
  -- 7. Блокируем баланс пользователя
  --
  -- Это защищает от одновременной отправки двух ставок.
  -- =========================================================

  select balance
  into v_balance
  from public.profiles
  where id = v_user_id
  for update;


  if not found then
    raise exception 'User profile not found';
  end if;


  if v_balance < p_stake then
    raise exception 'Insufficient balance';
  end if;


  -- =========================================================
  -- 8. Рассчитываем выплату
  -- =========================================================

  v_potential_payout :=
    round(
      p_stake * v_locked_odds,
      2
    );


  -- =========================================================
  -- 9. Списываем совы
  -- =========================================================

  update public.profiles
  set balance = balance - p_stake
  where id = v_user_id
  returning balance
  into v_balance_after;


  -- =========================================================
  -- 10. Создаём ставку
  -- =========================================================

  insert into public.bets (
    user_id,
    event_id,
    market_id,

    selection_type,

    outcome_id,
    range_min,
    range_max,

    stake,
    locked_odds,
    potential_payout,

    status,
    payout
  )
  values (
    v_user_id,
    v_event.id,
    p_market_id,

    p_selection_type,

    case
      when p_selection_type = 'exact'
      then p_outcome_id
      else null
    end,

    case
      when p_selection_type = 'range'
      then p_range_min
      else null
    end,

    case
      when p_selection_type = 'range'
      then p_range_max
      else null
    end,

    p_stake,
    v_locked_odds,
    v_potential_payout,

    'pending',
    0
  )
  returning id
  into v_new_bet_id;


  -- =========================================================
  -- 11. Записываем движение сов
  -- =========================================================

  insert into public.wallet_transactions (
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
    v_user_id,
    'bet_stake',
    -p_stake,
    v_balance_after,
    v_event.id,
    v_new_bet_id,
    'Ставка',
    v_user_id
  );


  -- =========================================================
  -- 12. Возвращаем результат сайту
  -- =========================================================

  return query
  select
    v_new_bet_id,
    v_locked_odds,
    v_potential_payout,
    v_balance_after;

end;
$function$;
CREATE OR REPLACE FUNCTION public.finalize_event(p_event_id bigint, p_winner_team_id bigint, p_results jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare
  v_event public.events%rowtype;

  v_participant_count integer;
  v_result_count integer;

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

  if not (select private.is_admin()) then
    raise exception 'Administrator access required';
  end if;


  -- =========================================================
  -- 2. Получаем и блокируем игру
  -- =========================================================

  select *
  into v_event
  from public.events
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
    from public.event_teams
    where event_id = p_event_id
      and team_id = p_winner_team_id
  ) then
    raise exception
      'Winner is not a participant of this event';
  end if;


  -- =========================================================
  -- 4. Проверяем массив результатов
  -- =========================================================

  if jsonb_typeof(p_results) <> 'array' then
    raise exception 'Results must be a JSON array';
  end if;


  select count(*)
  into v_participant_count
  from public.event_teams
  where event_id = p_event_id;


  select count(*)
  into v_result_count
  from jsonb_array_elements(p_results);


  if v_result_count <> v_participant_count then
    raise exception
      'Results count does not match participant count';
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
      from public.event_teams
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


    update public.event_teams
    set
      score = v_score,
      place = v_place
    where event_id = p_event_id
      and team_id = v_team_id;

  end loop;


  -- =========================================================
  -- 6. Записываем официального победителя отдельно
  -- =========================================================

  update public.events
  set winner_team_id = p_winner_team_id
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
    from public.bets b

    join public.markets m
      on m.id = b.market_id

    left join public.outcomes o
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

    elsif v_bet.market_type in ('team_score_exact', 'winner_score_exact') then

      select score
      into v_actual_value
      from public.event_teams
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
      from public.event_teams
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

      update public.profiles
      set balance =
        balance + v_bet.potential_payout
      where id = v_bet.user_id
      returning balance
      into v_new_balance;


      update public.bets
      set
        status = 'won',
        payout = v_bet.potential_payout,
        settled_at = now()
      where id = v_bet.id;


      insert into public.wallet_transactions (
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
        (select auth.uid())
      );


    -- =======================================================
    -- 9. Проигрыш
    -- =======================================================

    else

      update public.bets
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

  insert into public.result_notifications (
    user_id,
    event_id
  )
  select distinct
    b.user_id,
    p_event_id
  from public.bets b
  where b.event_id = p_event_id
    and b.user_id is not null

  on conflict (user_id, event_id)
  do nothing;


  -- =========================================================
  -- 11. Завершаем игру
  -- =========================================================

  update public.events
  set status = 'finished'
  where id = p_event_id;

end;
$function$;
commit;
