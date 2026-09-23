import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient'


function Leaderboard() {
  const [players, setPlayers] = useState([])
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')


  useEffect(() => {
    loadLeaderboard()
  }, [])


  async function loadLeaderboard() {
    setLoading(true)
    setMessage('')

    const { data, error } = await supabase.rpc(
      'get_leaderboard'
    )

    if (error) {
      console.error(error)

      setMessage(
        `Не удалось загрузить рейтинг: ${error.message}`
      )

      setLoading(false)
      return
    }

    setPlayers(data ?? [])
    setLoading(false)
  }


  if (loading) {
    return (
      <section className="content-card">

        <h2>
          Рейтинг игроков
        </h2>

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

          <h2>
            Рейтинг игроков
          </h2>

          <p className="muted">
            Сортировка по количеству сов
          </p>

        </div>


        <button
          type="button"
          className="small-button"
          onClick={loadLeaderboard}
        >
          Обновить
        </button>

      </div>


      {players.length === 0 && (
        <p className="muted">
          Пока в рейтинге нет игроков.
        </p>
      )}


      {players.length > 0 && (
        <div className="leaderboard-table">

          <div className="leaderboard-header">

            <span>
              #
            </span>

            <span>
              Игрок
            </span>

            <span>
              Совы
            </span>

            <span>
              Ставки
            </span>

            <span>
              Победы
            </span>

          </div>


          {players.map((player) => (

            <div
              className="leaderboard-row"
              key={
                `${player.rank_position}-${player.username}`
              }
            >

              <strong>
                {player.rank_position}
              </strong>


              <span>
                {player.username}
              </span>


              <strong>
                {Number(
                  player.balance
                ).toFixed(2)}
                {' 🦉'}
              </strong>


              <span>
                {player.bets_count}
              </span>


              <span>
                {player.won_count}
              </span>

            </div>

          ))}

        </div>
      )}


      {message && (
        <div className="admin-message">
          {message}
        </div>
      )}

    </section>
  )
}


export default Leaderboard