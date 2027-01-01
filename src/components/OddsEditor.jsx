import MarketBrowser from './MarketBrowser'
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient'

function fetchMarkets(eventId) {
  return supabase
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
      .eq('event_id', eventId)
      .order('id')
}

function OddsEditor({ event, onPublished }) {
  const [loaded, setLoaded] = useState(false)
  const [markets, setMarkets] = useState([])
  const [edits, setEdits] = useState({})
  const [openMarketId, setOpenMarketId] = useState(null)

  const [message, setMessage] = useState('')
  const [working, setWorking] = useState(false)
  
  const isDraft = event.status === 'draft'
  const isOpen = event.status === 'open'

  const oddsEditingOpen =
    isDraft ||
    (
      isOpen &&
      event.odds_change_closes_at &&
      new Date() < new Date(event.odds_change_closes_at)
    )

  async function loadMarkets() {
    applyMarkets(await fetchMarkets(event.id))
  }

  function applyMarkets({data, error}) {
    if (error) {
      console.error(error)
      setMessage(
        `Ошибка загрузки коэффициентов: ${error.message}`
      )
      return
    }

    setMarkets(data ?? [])
    setLoaded(true)
    setEdits({})
  }

  useEffect(() => {
    const controller = new AbortController()
    fetchMarkets(event.id).then(result => {
      if (!controller.signal.aborted) applyMarkets(result)
    })
    return () => controller.abort()
  }, [event.id])

  function sortOutcomes(outcomes) {
    return [...(outcomes ?? [])].sort((a, b) => {
      const numberA = Number(a.label)
      const numberB = Number(b.label)

      if (
        !Number.isNaN(numberA) &&
        !Number.isNaN(numberB)
      ) {
        return numberA - numberB
      }

      return a.label.localeCompare(
        b.label,
        'ru'
      )
    })
  }

  function getCurrentOdds(outcome) {
    if (
      Object.prototype.hasOwnProperty.call(
        edits,
        outcome.id
      )
    ) {
      return edits[outcome.id]
    }

    return outcome.odds ?? ''
  }

  function changeOdds(outcomeId, value) {
    setEdits((current) => ({
      ...current,
      [outcomeId]: value,
    }))
  }

  async function generateMarkets() {
    setMessage('')

    if (markets.length > 0) {
      const confirmed = window.confirm(
        'Рынки уже существуют. Пересоздание удалит все введённые коэффициенты. Продолжить?'
      )

      if (!confirmed) {
        return
      }
    }

    setWorking(true)

    const { error } = await supabase.rpc(
      'regenerate_event_markets',
      {
        p_event_id: event.id,
      }
    )

    setWorking(false)

    if (error) {
      console.error(error)
      setMessage(
        `Не удалось создать рынки: ${error.message}`
      )
      return
    }

    setMessage('Рынки созданы.')
    setOpenMarketId(null)

    await loadMarkets()
  }

  async function saveOdds(silent = false) {
    setMessage('')

    const updates = []

    for (
      const [outcomeId, rawValue]
      of Object.entries(edits)
    ) {
      const value = String(rawValue).trim()

      if (value === '') {
        updates.push({
          outcome_id: Number(outcomeId),
          odds: null,
        })

        continue
      }

      const number = Number(
        value.replace(',', '.')
      )

      if (
        !Number.isFinite(number) ||
        number < 1
      ) {
        setMessage(
          'Все коэффициенты должны быть числами не меньше 1.'
        )

        return false
      }

      updates.push({
        outcome_id: Number(outcomeId),
        odds: number,
      })
    }

    if (updates.length === 0) {
      if (!silent) {
        setMessage('Нет изменений для сохранения.')
      }

      return true
    }

    setWorking(true)

    const { error } = await supabase.rpc(
      'save_event_odds',
      {
        p_event_id: event.id,
        p_updates: updates,
      }
    )

    setWorking(false)

    if (error) {
      console.error(error)

      setMessage(
        `Не удалось сохранить коэффициенты: ${error.message}`
      )

      return false
    }

    setEdits({})

    await loadMarkets()

    if (!silent) {
      setMessage('Коэффициенты сохранены.')
    }

    return true
  }

  async function publishEvent() {
    const saved = await saveOdds(true)

    if (!saved) {
      return
    }

    const confirmed = window.confirm(
      'Опубликовать игру? Всем существующим пользователям будет начислено по 100 сов. После публикации коэффициенты этой версии больше нельзя будет редактировать.'
    )

    if (!confirmed) {
      return
    }

    setWorking(true)
    setMessage('')

    const { error } = await supabase.rpc(
      'publish_event',
      {
        p_event_id: event.id,
      }
    )

    setWorking(false)

    if (error) {
      console.error(error)

      if (
        error.message.includes(
          'active outcomes without odds'
        )
      ) {
        setMessage(
          `Нельзя опубликовать игру: не всем активным исходам назначены коэффициенты. ${error.message}`
        )
      } else {
        setMessage(
          `Ошибка публикации: ${error.message}`
        )
      }

      return
    }

    setMessage(
      'Игра опубликована. Пользователям начислено по 100 сов.'
    )

    if (onPublished) {
      await onPublished()
    }
  }

  function getStatistics() {
    let total = 0
    let filled = 0

    for (const market of markets) {
      if (!market.active) {
        continue
      }

      for (const outcome of market.outcomes ?? []) {
        if (!outcome.active) {
          continue
        }

        total += 1

        const value = getCurrentOdds(outcome)

        if (
          value !== '' &&
          value !== null &&
          Number(value) >= 1
        ) {
          filled += 1
        }
      }
    }

    return {
      total,
      filled,
      missing: total - filled,
    }
  }
  const statistics = getStatistics()

  return (
    <div className="odds-editor">

      <div className="odds-editor-header">
        <div>
          <h4>Коэффициенты</h4>

          {markets.length > 0 && (
            <p className="muted small-text">
              Заполнено: {statistics.filled}
              {' / '}
              {statistics.total}
              {' · '}
              Не заполнено: {statistics.missing}
            </p>
          )}
        </div>
        {isDraft && loaded && !markets.some(m => m.type === 'estonia_winner') && (
            <button
            type="button"
            className="small-button"
            onClick={generateMarkets}
            disabled={working}
            >
            {markets.length === 0
                ? 'Создать рынки'
                : 'Пересоздать рынки'}
            </button>
        )}
      </div>


      {markets.length === 0 && (
        <p className="muted">
          Рынки ставок ещё не созданы.
        </p>
      )}


      {markets.length > 0 && <MarketBrowser markets={markets}>
        {(market) => {

          const outcomes =
            sortOutcomes(market.outcomes)

          const filledCount =
            outcomes.filter((outcome) => {
              const value =
                getCurrentOdds(outcome)

              return (
                value !== '' &&
                value !== null &&
                Number(value) >= 1
              )
            }).length

          const isOpen =
            openMarketId === market.id

          return (
            <div
              className="market-editor"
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

                <span className="market-progress">
                  {filledCount}
                  /
                  {outcomes.length}
                </span>

              </button>


              {isOpen && (
                <div className="outcomes-grid">

                  {outcomes.map((outcome) => (

                    <label
                      className="outcome-row"
                      key={outcome.id}
                    >

                      <span>
                        {outcome.label}
                      </span>

                      <input
                        type="number"
                        min="1"
                        step="0.01"
                        placeholder="—"
                        value={
                          getCurrentOdds(
                            outcome
                          )
                        }
                        onChange={(e) =>
                          changeOdds(
                            outcome.id,
                            e.target.value
                          )
                        }
                      />

                    </label>

                  ))}

                </div>
              )}

            </div>
          )
        }}
      </MarketBrowser>}

      {markets.length > 0 && (
        <div className="odds-actions">
         {oddsEditingOpen && (
          <button
            type="button"
            className="primary-button"
            onClick={() => saveOdds(false)}
            disabled={working}
          >
            Сохранить коэффициенты
          </button>
         )}

         {isDraft && (
          <button
            type="button"
            className="publish-button"
            onClick={publishEvent}
            disabled={working || !Number.isFinite(Date.parse(event.starts_at))}
          >
            Опубликовать игру
          </button>
        )}

        </div>
      )}


      {message && (
        <div className="admin-message">
          {message}
        </div>
      )}

    </div>
  )
}

export default OddsEditor