import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient'

function ResultNotifications({
  onBalanceChanged,
}) {
  const [notifications, setNotifications] =
    useState([])

  const [current, setCurrent] =
    useState(null)

  const [details, setDetails] =
    useState(null)


  useEffect(() => {
    loadNotifications()
  }, [])


  async function loadNotifications() {
    const {
      data,
      error,
    } = await supabase
      .from('result_notifications')
      .select(`
        id,
        event_id,
        created_at,
        events (
          id,
          title
        )
      `)
      .is('seen_at', null)
      .order('created_at', {
        ascending: true,
      })


    if (error) {
      console.error(error)
      return
    }


    setNotifications(data ?? [])


    if (data?.length > 0) {
      await openNotification(data[0])
    }
  }


  async function openNotification(notification) {
    const { data: bets, error } =
      await supabase
        .from('bets')
        .select(`
          id,
          stake,
          locked_odds,
          potential_payout,
          payout,
          status,
          selection_type,
          range_min,
          range_max,
          market_id,
          outcome_id,
          markets (
            title,
            type
          ),
          outcomes (
            label
          )
        `)
        .eq(
          'event_id',
          notification.event_id
        )


    if (error) {
      console.error(error)
      return
    }


    const userBets = bets ?? []

    const won =
      userBets.filter(
        (bet) => bet.status === 'won'
      )

    const lost =
      userBets.filter(
        (bet) => bet.status === 'lost'
      )


    const payout =
      won.reduce(
        (sum, bet) =>
          sum + Number(bet.payout),
        0
      )


    setCurrent(notification)

    setDetails({
      bets: userBets,
      wonCount: won.length,
      lostCount: lost.length,
      payout,
    })
  }


  function describeBet(bet) {
    const marketTitle =
      bet.markets?.title ?? 'Ставка'


    if (bet.selection_type === 'range') {
      return `${marketTitle}: ${bet.range_min}–${bet.range_max}`
    }


    const label =
      bet.outcomes?.label ?? 'исход'


    return `${marketTitle}: ${label}`
  }


  async function closeNotification() {
    if (!current) {
      return
    }


    const { error } = await supabase
      .from('result_notifications')
      .update({
        seen_at:
          new Date().toISOString(),
      })
      .eq('id', current.id)


    if (error) {
      console.error(error)
      return
    }


    const remaining =
      notifications.filter(
        (notification) =>
          notification.id !== current.id
      )


    setNotifications(remaining)


    if (remaining.length > 0) {
      await openNotification(remaining[0])
    } else {
      setCurrent(null)
      setDetails(null)
    }


    if (onBalanceChanged) {
      await onBalanceChanged()
    }
  }


  if (!current || !details) {
    return null
  }


  return (
    <div className="result-popup-overlay">

      <div className="result-popup">

        <div className="result-popup-icon">
          {details.wonCount > 0
            ? '🦉'
            : '💀'}
        </div>


        <h2>
          {current.events?.title}
        </h2>

        <p className="result-popup-subtitle">
          Результаты ваших ставок
        </p>


        <div className="result-summary">

          <div className="result-summary-item won">
            <strong>
              {details.wonCount}
            </strong>

            <span>
              сыграло
            </span>
          </div>


          <div className="result-summary-item lost">
            <strong>
              {details.lostCount}
            </strong>

            <span>
              не сыграло
            </span>
          </div>


          <div className="result-summary-item payout">
            <strong>
              +{details.payout.toFixed(2)}
            </strong>

            <span>
              🦉 выплачено
            </span>
          </div>

        </div>


        <div className="settled-bets">

          {details.bets.map((bet) => (

            <div
              className={
                `settled-bet ${bet.status}`
              }
              key={bet.id}
            >

              <span>
                {bet.status === 'won'
                  ? '✓'
                  : '✕'}
              </span>


              <div>
                <strong>
                  {describeBet(bet)}
                </strong>

                <small>
                  {Number(
                    bet.stake
                  ).toFixed(2)}
                  {' 🦉 × '}
                  {Number(
                    bet.locked_odds
                  ).toFixed(2)}
                </small>
              </div>


              <strong>
                {bet.status === 'won'
                  ? `+${Number(
                      bet.payout
                    ).toFixed(2)}`
                  : '0'}
              </strong>

            </div>

          ))}

        </div>


        <button
          type="button"
          className="primary-button"
          onClick={closeNotification}
        >
          Понятно
        </button>

      </div>

    </div>
  )
}

export default ResultNotifications