import MarketBrowser from './MarketBrowser'
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient'

const plural = new Intl.PluralRules('ru')
function quantity(n, one, few, many) {
  return n + ' ' + (({ one, few })[plural.select(n)] ?? many)
}

function formatTime(date) {
  return new Date(date).toLocaleString('ru-RU', {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit',
  })
}

function PlayerGames({ onBalanceChanged }) {
  const [events, setEvents] = useState([])
  const [teams, setTeams] = useState([])
  const [eventTeams, setEventTeams] = useState([])

  const [markets, setMarkets] = useState([])
  const [gameResults, setGameResults] = useState({})

  const [openEventId, setOpenEventId] = useState(null)
  const [openMarketId, setOpenMarketId] = useState(null)

  const [stakes, setStakes] = useState({})
  const [rangeValues, setRangeValues] = useState({})

  const [message, setMessage] = useState('')
  const [working, setWorking] = useState(false)

  useEffect(() => {
    async function loadGames() {
      const { data: eventsData, error: eventsError } =
        await supabase
          .from('events')
          .select(`
            id,
            title,
            questions_count,
            starts_at,
            odds_change_closes_at,
            betting_closes_at,
            status,
            winner_team_id
          `)
          .neq('status', 'draft')
          .order('starts_at', { ascending: false })
          .order('id', { ascending: false })

      if (eventsError) {
        console.error(eventsError)
        setMessage(
          `Ошибка загрузки игр: ${eventsError.message}`
        )
        return
      }


      const { data: teamsData, error: teamsError } =
        await supabase
          .from('teams')
          .select('id, name')
          .order('name')

      if (teamsError) {
        console.error(teamsError)
        return
      }


      const {
        data: eventTeamsData,
        error: eventTeamsError,
      } = await supabase
        .from('event_teams')
        .select(`
          event_id,
          team_id,
          city, is_junior, is_estonian
        `)

      if (eventTeamsError) {
        console.error(eventTeamsError)
        return
      }


      const openIds = (eventsData ?? []).filter(e => e.status === 'open').map(e => e.id)
      const { data: marketsData, error: marketsError } = openIds.length
        ? await supabase
          .from('markets')
          .select(`
            id,
            event_id,
            type,
            team_id,
            title,
            active,
            outcomes (
              id,
              outcome_key,
              label,
              odds,
              active
            )
          `)
          .in('event_id', openIds)
          .eq('active', true)
          .order('id')
        : { data: [] }

      if (marketsError) {
        console.error(marketsError)
        return
      }


      setEvents(eventsData ?? [])
      setTeams(teamsData ?? [])
      setEventTeams(eventTeamsData ?? [])
      setMarkets(marketsData ?? [])
    }
    loadGames()
  }, [])


  useEffect(() => {
    let active = true
    async function refreshResults() {
      const { data, error } = await supabase.rpc('get_game_results')
      if (!active) return
      if (error) {
        setGameResults({})
        return
      }
      setGameResults(Object.fromEntries((data ?? []).map((r) => [r.event_id, r])))
    }
    refreshResults()
    const timer = window.setInterval(refreshResults, 10000)
    window.addEventListener('focus', refreshResults)
    return () => {
      active = false
      window.clearInterval(timer)
      window.removeEventListener('focus', refreshResults)
    }
  }, [])

  function getTeamName(teamId) {
    return (
      teams.find(
        (team) => team.id === teamId
      )?.name ?? 'Неизвестная команда'
    )
  }


  function getParticipants(eventId) {
    return eventTeams
      .filter(
        (item) => item.event_id === eventId
      )
      .map((item) => ({
        ...item,
        name: getTeamName(item.team_id),
      }))
  }

  function getResultsForEvent(eventId) {
    return (gameResults[eventId]?.results ?? [])
      .map((participant) => ({
        ...participant,

        name:
          getTeamName(
            participant.team_id
          ),
      }))
      .sort((a, b) => {

        const aPlace =
          a.place ?? Number.MAX_SAFE_INTEGER

        const bPlace =
          b.place ?? Number.MAX_SAFE_INTEGER


        // Сначала сортируем по месту
        if (aPlace !== bPlace) {
          return aPlace - bPlace
        }


        // Если место одинаковое —
        // команда с большим количеством
        // вопросов идёт выше.
        const aScore =
          a.score ?? -1

        const bScore =
          b.score ?? -1


        if (aScore !== bScore) {
          return bScore - aScore
        }


        // Если и это одинаково —
        // просто по названию.
        return a.name.localeCompare(
          b.name,
          'ru'
        )
      })
  }


  function getMarkets(eventId) {
    return markets.filter(
      (market) => market.event_id === eventId &&
      market.active
    )
  }


  function sortOutcomes(outcomes) {
    return [...(outcomes ?? [])]
      .filter((outcome) => outcome.active)
      .sort((a, b) => {
        const aNumber = Number(a.label)
        const bNumber = Number(b.label)

        if (
          !Number.isNaN(aNumber) &&
          !Number.isNaN(bNumber)
        ) {
          return aNumber - bNumber
        }

        return a.label.localeCompare(
          b.label,
          'ru'
        )
      })
  }


  function setStakeValue(key, value) {
    setStakes((current) => ({
      ...current,
      [key]: value,
    }))
  }


  function setRangeValue(
    marketId,
    field,
    value
  ) {
    setRangeValues((current) => ({
      ...current,

      [marketId]: {
        ...(current[marketId] ?? {}),
        [field]: value,
      },
    }))
  }


  function calculateRangeOdds(
    market,
    minValue,
    maxValue
  ) {
    if (
      minValue === '' || maxValue === '' ||
      !Number.isInteger(Number(minValue)) ||
      !Number.isInteger(Number(maxValue)) ||
      Number(minValue) > Number(maxValue)
    ) {
      return null
    }

    const outcomes =
      sortOutcomes(market.outcomes)
        .filter(
          (outcome) =>
            outcome.active &&
            outcome.odds !== null
        )


    if (outcomes.length === 0) {
      return null
    }


    let totalWeight = 0
    let rangeWeight = 0


    for (const outcome of outcomes) {
      const odds = Number(outcome.odds)

      if (
        !Number.isFinite(odds) ||
        odds <= 0
      ) {
        continue
      }


      const value = Number(
        outcome.outcome_key.split(':')[1]
      )

      const weight = 1 / odds

      totalWeight += weight


      if (
        value >= Number(minValue) &&
        value <= Number(maxValue)
      ) {
        rangeWeight += weight
      }
    }


    if (
      totalWeight <= 0 ||
      rangeWeight <= 0
    ) {
      return null
    }


    return totalWeight / rangeWeight
  }


  async function placeExactBet(
    market,
    outcome
  ) {
    const key = `exact-${outcome.id}`
    const stake = Number(stakes[key])


    if (
      !Number.isFinite(stake) ||
      stake <= 0
    ) {
      setMessage(
        'Введите количество сов для ставки.'
      )
      return
    }


    setWorking(true)
    setMessage('')


    const { data, error } =
      await supabase.rpc(
        'place_bet',
        {
          p_market_id: market.id,
          p_selection_type: 'exact',
          p_outcome_id: outcome.id,
          p_range_min: null,
          p_range_max: null,
          p_stake: stake,
        }
      )


    setWorking(false)


    if (error) {
      console.error(error)

      if (
        error.message.includes(
          'Insufficient balance'
        )
      ) {
        setMessage(
          'Недостаточно сов на балансе.'
        )
      } else if (
        error.message.includes(
          'Betting period has ended'
        )
      ) {
        setMessage(
          'Приём ставок на эту игру уже закрыт.'
        )
      } else {
        setMessage(
          `Не удалось поставить: ${error.message}`
        )
      }

      return
    }


    const result = data?.[0]


    setMessage(
      `Ставка принята. Коэффициент ${Number(
        result.locked_odds
      ).toFixed(3)}, потенциальная выплата ${Number(
        result.potential_payout
      ).toFixed(2)} 🦉.`
    )


    setStakeValue(key, '')


    if (onBalanceChanged) {
      await onBalanceChanged()
    }
  }


  async function placeRangeBet(market) {
    const values =
      rangeValues[market.id] ?? {}

    const minValue = Number(values.min)
    const maxValue = Number(values.max)

    const key = `range-${market.id}`

    const stake = Number(stakes[key])


    if (
      values.min === '' ||
      values.max === '' ||
      !Number.isInteger(minValue) ||
      !Number.isInteger(maxValue)
    ) {
      setMessage(
        'Выберите обе границы диапазона.'
      )
      return
    }


    if (minValue > maxValue) {
      setMessage(
        'Начало диапазона не может быть больше конца.'
      )
      return
    }


    if (
      !Number.isFinite(stake) ||
      stake <= 0
    ) {
      setMessage(
        'Введите количество сов для ставки.'
      )
      return
    }


    setWorking(true)
    setMessage('')


    const { data, error } =
      await supabase.rpc(
        'place_bet',
        {
          p_market_id: market.id,
          p_selection_type: 'range',
          p_outcome_id: null,
          p_range_min: minValue,
          p_range_max: maxValue,
          p_stake: stake,
        }
      )


    setWorking(false)


    if (error) {
      console.error(error)

      if (
        error.message.includes(
          'Insufficient balance'
        )
      ) {
        setMessage(
          'Недостаточно сов на балансе.'
        )
      } else if (
        error.message.includes(
          'Betting period has ended'
        )
      ) {
        setMessage(
          'Приём ставок на эту игру уже закрыт.'
        )
      } else {
        setMessage(
          `Не удалось поставить: ${error.message}`
        )
      }

      return
    }


    const result = data?.[0]


    setMessage(
      `Ставка на диапазон принята. Коэффициент ${Number(
        result.locked_odds
      ).toFixed(3)}, потенциальная выплата ${Number(
        result.potential_payout
      ).toFixed(2)} 🦉.`
    )


    setStakeValue(key, '')


    if (onBalanceChanged) {
      await onBalanceChanged()
    }
  }


  function renderMarket(market) {
    const outcomes =
      sortOutcomes(market.outcomes)

    const isWinner =
      ['winner', 'junior_winner', 'estonia_winner'].includes(market.type)

    const isWinnerScore =
      ['winner_score_exact', 'junior_winner_score', 'estonia_winner_score'].includes(market.type)

    const supportsRange =
      isWinnerScore ||
      market.type === 'team_score_exact' ||
      ['team_place_exact', 'estonia_place'].includes(market.type)

    const isOpen =
      openMarketId === market.id


    const range =
      rangeValues[market.id] ?? {}


    const calculatedRangeOdds =
      supportsRange &&
      range.min !== undefined &&
      range.max !== undefined
        ? calculateRangeOdds(
            market,
            range.min,
            range.max
          )
        : null


    return (
      <div
        className="player-market"
        key={market.id}
      >

        <button
          type="button"
          className="market-header"
          onClick={() =>
            setOpenMarketId(
              isOpen
                ? null
                : market.id
            )
          }
        >
          <span>
            {isOpen ? '▼' : '▶'}
            {' '}
            {market.title}
          </span>
        </button>


        {isOpen && (
          <div className="player-market-body">

            {!supportsRange && (
              <>
            <h5>
              {isWinner
                ? 'Выберите победителя'
                : market.type === 'riga_top3' ? 'Число команд на трёх призовых позициях' : 'Выберите город'}
            </h5>


            <div className="player-outcomes">

              {outcomes.map((outcome) => {

                const key =
                  `exact-${outcome.id}`

                return (
                  <div
                    className="player-outcome"
                    key={outcome.id}
                  >

                    <div>
                      <strong>
                        {outcome.label}
                      </strong>

                      <span className="odds">
                        × {Number(
                          outcome.odds
                        ).toFixed(3)}
                      </span>
                    </div>


                    <div className="bet-controls">

                      <input
                        type="number"
                        min="0.01"
                        step="0.01"
                        placeholder="Совы"
                        value={
                          stakes[key] ?? ''
                        }
                        onChange={(e) =>
                          setStakeValue(
                            key,
                            e.target.value
                          )
                        }
                      />

                      <button
                        type="button"
                        className="small-button"
                        disabled={working}
                        onClick={() =>
                          placeExactBet(
                            market,
                            outcome
                          )
                        }
                      >
                        Поставить
                      </button>

                    </div>

                  </div>
                )
              })}

            </div>


              </>
            )}

            {supportsRange && (
              <div className="range-bet">

                <h5>
                  {isWinnerScore ? 'Количество вопросов победителя' : 'Диапазон'}
                </h5>

                {isWinnerScore && (
                  <p className="muted small-text">
                    Выберите диапазон включительно. Например, 10–10 — ровно
                    10 вопросов, 10–12 — от 10 до 12 вопросов.
                  </p>
                )}


                <div className="range-selector">

                  <label>
                    От

                    <select
                      value={
                        range.min ?? ''
                      }
                      onChange={(e) =>
                        setRangeValue(
                          market.id,
                          'min',
                          e.target.value
                        )
                      }
                    >

                      <option value="">
                        —
                      </option>

                      {outcomes.map(
                        (outcome) => {

                          const value =
                            outcome.outcome_key
                              .split(':')[1]

                          return (
                            <option
                              key={
                                `min-${outcome.id}`
                              }
                              value={value}
                            >
                              {value}
                            </option>
                          )
                        }
                      )}

                    </select>

                  </label>


                  <label>
                    До

                    <select
                      value={
                        range.max ?? ''
                      }
                      onChange={(e) =>
                        setRangeValue(
                          market.id,
                          'max',
                          e.target.value
                        )
                      }
                    >

                      <option value="">
                        —
                      </option>

                      {outcomes.map(
                        (outcome) => {

                          const value =
                            outcome.outcome_key
                              .split(':')[1]

                          return (
                            <option
                              key={
                                `max-${outcome.id}`
                              }
                              value={value}
                            >
                              {value}
                            </option>
                          )
                        }
                      )}

                    </select>

                  </label>

                </div>


                <div className="range-summary">

                  Расчётный коэффициент:{' '}

                  <strong>
                    {calculatedRangeOdds
                      ? calculatedRangeOdds.toFixed(3)
                      : '—'}
                  </strong>

                </div>


                <div className="bet-controls">

                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    placeholder="Совы"
                    value={
                      stakes[
                        `range-${market.id}`
                      ] ?? ''
                    }
                    onChange={(e) =>
                      setStakeValue(
                        `range-${market.id}`,
                        e.target.value
                      )
                    }
                  />

                  <button
                    type="button"
                    className="small-button"
                    disabled={
                      working ||
                      calculatedRangeOdds === null
                    }
                    onClick={() =>
                      placeRangeBet(market)
                    }
                  >
                    Поставить на диапазон
                  </button>

                </div>

              </div>
            )}

          </div>
        )}

      </div>
    )
  }


  return (
    <section className="games-section">

      <h2>Игры</h2>


      {events.length === 0 && (
        <p className="muted">
          Пока нет опубликованных игр.
        </p>
      )}


      <div className="player-events">

        {events.map((event) => {

          const participants =
            getParticipants(event.id)

          const eventMarkets =
            getMarkets(event.id)

          const isOpen =
            openEventId === event.id

          const bettingOpen =
            event.status === 'open' &&
            new Date() <
              new Date(
                event.betting_closes_at
              )

          const results =
            getResultsForEvent(event.id)

          const winnerName =
            gameResults[event.id]?.winner_team_id
              ? getTeamName(
                  gameResults[event.id]?.winner_team_id
                )
              : null

          const isFinished =
            event.status === 'finished'

          const oddsStillChanging =
            event.status === 'open' &&
            new Date() <
              new Date(
                event.odds_change_closes_at
              )


          return (
            <article
              className="player-event"
              key={event.id}
            >

              <button
                type="button"
                className="event-player-header"
                onClick={() =>
                  setOpenEventId(
                    isOpen
                      ? null
                      : event.id
                  )
                }
              >

                <div>
                  <span
                    className={
                      `status-badge ${{ open: bettingOpen ? 'Приём ставок' : 'Ставки закрыты', locked: 'Ставки закрыты', finished: 'Завершена' }[event.status] ?? event.status}`
                    }
                  >
                    {{ open: bettingOpen ? 'Приём ставок' : 'Ставки закрыты', locked: 'Ставки закрыты', finished: 'Завершена' }[event.status] ?? event.status}
                  </span>

                  <h3>
                    {event.title}
                  </h3>
                </div>

                <span>
                  {isOpen ? '▲' : '▼'}
                </span>

              </button>


              <div className="event-times">
                <span>{formatTime(event.starts_at)}</span>
                <span>{quantity(event.questions_count, 'вопрос', 'вопроса', 'вопросов')}</span>
                <span>{quantity(participants.length, 'команда', 'команды', 'команд')}</span>
                {bettingOpen && <span>Ставки до {formatTime(event.betting_closes_at)}</span>}
              </div>

              {bettingOpen && isOpen && (
                <p className={oddsStillChanging ? 'line-warning' : 'line-fixed'}>
                  {oddsStillChanging
                    ? 'Коэффициенты могут меняться до ' + formatTime(event.odds_change_closes_at)
                    : 'Коэффициенты зафиксированы'}
                </p>
              )}

              {isOpen && (
                <div className="player-event-body">

                  <details className="participants">
                    <summary>Состав участников</summary>
                    <div className="participants-list">
                      {participants.map(p => (
                        <span className="participant-chip" key={p.team_id}>
                          {[p.name, p.city, p.is_junior && '5–9', p.is_estonian && 'Эстония'].filter(Boolean).join(' · ')}
                        </span>
                      ))}
                    </div>
                  </details>

                  {/* =========================================
                      РЕЗУЛЬТАТЫ ЗАВЕРШЁННОЙ ИГРЫ
                  ========================================= */}

                  {isFinished && (!gameResults[event.id] || gameResults[event.id].results_hidden) && (
                    <div className="finished-event-results">
                      <h3>Результаты игры</h3>
                      <p className="muted">
                        {gameResults[event.id]?.reveal_at
                          ? 'Результаты откроются ' + new Date(gameResults[event.id].reveal_at).toLocaleString('ru-RU')
                          : 'Результаты пока недоступны. Обновляем данные…'}
                      </p>
                    </div>
                  )}

                  {isFinished && gameResults[event.id] && !gameResults[event.id].results_hidden && (
                    <div className="finished-event-results">

                      <div className="finished-result-heading">

                        <div>
                          <h3>
                            Результаты
                          </h3>

                          <p className="muted">
                            Итоговые результаты игры
                          </p>
                        </div>

                      </div>


                      {winnerName && (
                        <div className="official-winner">

                          <span className="official-winner-icon">
                            🏆
                          </span>

                          <div>

                            <span>
                              Официальный победитель
                            </span>

                            <strong>
                              {winnerName}
                            </strong>

                          </div>

                        </div>
                      )}


                      <div className="results-table">

                        <div className="results-table-header">

                          <span>
                            Место
                          </span>

                          <span>
                            Команда
                          </span>

                          <span>
                            Вопросов
                          </span>

                        </div>


                        {results.map(
                          (result) => (

                            <div
                              className="results-table-row"
                              key={result.team_id}
                            >

                              <strong className="result-place">
                                {result.place ?? '—'}
                              </strong>


                              <span>
                                {result.name}
                              </span>


                              <strong className="result-score">
                                {result.score ?? '—'}
                              </strong>

                            </div>

                          )
                        )}

                      </div>

                    </div>
                  )}


                  {/* =========================================
                      СООБЩЕНИЕ О ЗАКРЫТЫХ СТАВКАХ
                  ========================================= */}

                  {!bettingOpen &&
                    !isFinished && (
                      <div className="betting-closed">
                        Приём ставок закрыт.
                      </div>
                    )}


                  {bettingOpen && (
                    <MarketBrowser markets={eventMarkets}>{renderMarket}</MarketBrowser>
                  )}

                </div>
              )}

            </article>
          )
        })}

      </div>


      {message && (
        <div className="admin-message">
          {message}
        </div>
      )}

    </section>
  )
}

export default PlayerGames