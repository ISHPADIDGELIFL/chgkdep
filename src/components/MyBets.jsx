import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient'

function MyBets() {
  const [bets, setBets] = useState([])
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')

  useEffect(() => {
    loadBets()
  }, [])


  async function loadBets() {
    setLoading(true)

    const { data, error } = await supabase
      .from('bets')
      .select(`
        id,
        event_id,
        market_id,
        outcome_id,
        selection_type,
        range_min,
        range_max,
        stake,
        locked_odds,
        potential_payout,
        payout,
        status,
        placed_at,
        settled_at,

        events (
          title,
          starts_at,
          status
        ),

        markets (
          title,
          type
        ),

        outcomes (
          label
        )
      `)
      .order('placed_at', {
        ascending: false,
      })

    if (error) {
      console.error(error)

      setMessage(
        `Не удалось загрузить ставки: ${error.message}`
      )

      setLoading(false)
      return
    }

    setBets(data ?? [])
    setLoading(false)
  }


  function describeBet(bet) {
    const marketTitle =
      bet.markets?.title ?? 'Ставка'

    if (bet.selection_type === 'range') {
      return `${marketTitle}: ${bet.range_min}–${bet.range_max}`
    }

    return `${marketTitle}: ${bet.outcomes?.label ?? 'исход'}`
  }


  function getStatusText(status) {
    switch (status) {
      case 'won':
        return 'Выиграла'

      case 'lost':
        return 'Проиграла'

      case 'refunded':
        return 'Возвращена'

      case 'void':
        return 'Аннулирована'

      default:
        return 'Ожидает результата'
    }
  }


  function getStatusIcon(status) {
    switch (status) {
      case 'won':
        return '✓'

      case 'lost':
        return '✕'

      case 'refunded':
        return '↩'

      case 'void':
        return '—'

      default:
        return '…'
    }
  }


  if (loading) {
    return (
      <section className="content-card">
        <h2>Мои ставки</h2>
        <p className="muted">
          Загрузка...
        </p>
      </section>
    )
  }


  return (
    <section className="content-card">

      <div className="section-heading">
        <div>
          <h2>Мои ставки</h2>

          <p className="muted">
            История всех ваших ставок
          </p>
        </div>

        <button
          type="button"
          className="small-button"
          onClick={loadBets}
        >
          Обновить
        </button>
      </div>


      {bets.length === 0 && (
        <p className="muted">
          Вы пока не сделали ни одной ставки.
        </p>
      )}


      <div className="my-bets-list">

        {bets.map((bet) => (

          <article
            className={`my-bet ${bet.status}`}
            key={bet.id}
          >

            <div className="my-bet-status">
              {getStatusIcon(bet.status)}
            </div>


            <div className="my-bet-main">

              <span className="my-bet-event">
                {bet.events?.title ?? 'Игра'}
              </span>

              <strong>
                {describeBet(bet)}
              </strong>


              <div className="my-bet-meta">

                <span>
                  {Number(
                    bet.stake
                  ).toFixed(2)}
                  {' 🦉'}
                </span>

                <span>
                  × {Number(
                    bet.locked_odds
                  ).toFixed(2)}
                </span>

                <span>
                  Потенциально:{' '}
                  {Number(
                    bet.potential_payout
                  ).toFixed(2)}
                  {' 🦉'}
                </span>

              </div>

            </div>


            <div className="my-bet-result">

              <span>
                {getStatusText(bet.status)}
              </span>

              {bet.status === 'won' && (
                <strong>
                  +{Number(
                    bet.payout
                  ).toFixed(2)}
                  {' 🦉'}
                </strong>
              )}

            </div>

          </article>

        ))}

      </div>


      {message && (
        <div className="admin-message">
          {message}
        </div>
      )}

    </section>
  )
}

export default MyBets