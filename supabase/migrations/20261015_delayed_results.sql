begin;
-- Additive migration: existing games and the old finalize_event keep working.
create table private.event_result_releases (
  event_id bigint primary key references public.events(id) on delete cascade,
  winner_team_id bigint not null references public.teams(id),
  reveal_at timestamptz not null
);
create table private.event_result_scores (
  event_id bigint not null references private.event_result_releases(event_id) on delete cascade,
  team_id bigint not null references public.teams(id),
  score integer not null check (score >= 0),
  place integer not null check (place >= 1),
  primary key (event_id, team_id)
);
alter table private.event_result_releases enable row level security;
alter table private.event_result_scores enable row level security;
revoke all on private.event_result_releases, private.event_result_scores from public, anon, authenticated;
CREATE OR REPLACE FUNCTION public.finalize_event_with_visibility(p_event_id bigint, p_winner_team_id bigint, p_results jsonb, p_results_reveal_at timestamptz)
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

  if not coalesce((select private.is_admin()), false) then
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

  if p_results_reveal_at is null or not isfinite(p_results_reveal_at) or p_results_reveal_at <= now() then
    raise exception 'Choose a future results reveal date';
  end if;

  if p_results is null or jsonb_typeof(p_results) <> 'array' then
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

  insert into private.event_result_releases(event_id, winner_team_id, reveal_at)
  values (p_event_id, p_winner_team_id, p_results_reveal_at);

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


    insert into private.event_result_scores(event_id, team_id, score, place)
    values (p_event_id, v_team_id, v_score, v_place);

  end loop;


  -- =========================================================
  -- 6. Записываем официального победителя отдельно
  -- =========================================================

  -- Results stay exclusively in private tables, including during settlement.
  update public.events set winner_team_id = null where id = p_event_id;
  update public.event_teams set score = null, place = null where event_id = p_event_id;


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
      from private.event_result_scores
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
      from private.event_result_scores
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

create or replace function public.get_game_results()
returns table(event_id bigint, reveal_at timestamptz, results_hidden boolean, winner_team_id bigint, results jsonb)
language sql stable security definer set search_path = ''
as $read$
  select e.id, r.reveal_at,
    (r.reveal_at > now() and not coalesce(private.is_admin(), false)),
    case when r.reveal_at > now() and not coalesce(private.is_admin(), false) then null
      else coalesce(r.winner_team_id, e.winner_team_id) end,
    case when r.reveal_at > now() and not coalesce(private.is_admin(), false) then '[]'::jsonb
      when r.event_id is not null then
        (select coalesce(jsonb_agg(jsonb_build_object('team_id', s.team_id, 'score', s.score, 'place', s.place)), '[]'::jsonb)
         from private.event_result_scores s where s.event_id=e.id)
      else (select coalesce(jsonb_agg(jsonb_build_object('team_id', t.team_id, 'score', t.score, 'place', t.place)), '[]'::jsonb)
         from public.event_teams t where t.event_id=e.id)
    end
  from public.events e left join private.event_result_releases r on r.event_id=e.id
  where e.status='finished';
$read$;
revoke all on function public.finalize_event_with_visibility(bigint,bigint,jsonb,timestamptz) from public, anon;
grant execute on function public.finalize_event_with_visibility(bigint,bigint,jsonb,timestamptz) to authenticated;
revoke all on function public.get_game_results() from public;
grant execute on function public.get_game_results() to anon, authenticated;
notify pgrst, 'reload schema';
commit;
