import { useState } from 'react'
import { supabase } from '../lib/supabaseClient'

function ResultEditor({
  event,
  participants,
  onFinished,
}) {
  const [winnerTeamId, setWinnerTeamId] =
    useState('')

  const [results, setResults] = useState(() => {
    const initial = {}

    for (const participant of participants) {
      initial[participant.team_id] = {
        score: '',
        place: '',
      }
    }

    return initial
  })

  const [message, setMessage] = useState('')
  const [working, setWorking] = useState(false)


  function changeResult(
    teamId,
    field,
    value
  ) {
    setResults((current) => ({
      ...current,

      [teamId]: {
        ...current[teamId],
        [field]: value,
      },
    }))
  }


  async function finishEvent() {
    setMessage('')


    if (!winnerTeamId) {
      setMessage(
        'Выберите официального победителя.'
      )
      return
    }


    const resultArray = []


    for (const participant of participants) {
      const result =
        results[participant.team_id]

      const score = Number(result?.score)
      const place = Number(result?.place)


      if (
        !Number.isInteger(score) ||
        score < 0 ||
        score > event.questions_count
      ) {
        setMessage(
          `Некорректный результат команды «${participant.name}».`
        )
        return
      }


      if (
        !Number.isInteger(place) ||
        place < 1
      ) {
        setMessage(
          `Некорректное место команды «${participant.name}».`
        )
        return
      }


      resultArray.push({
        team_id: participant.team_id,
        score,
        place,
      })
    }


    const confirmed = window.confirm(
      'Завершить игру и рассчитать все ставки? Это действие нельзя просто отменить.'
    )

    if (!confirmed) {
      return
    }


    setWorking(true)


    const { error } = await supabase.rpc(
      'finalize_event',
      {
        p_event_id: event.id,
        p_winner_team_id:
          Number(winnerTeamId),
        p_results: resultArray,
      }
    )


    setWorking(false)


    if (error) {
      console.error(error)

      setMessage(
        `Не удалось завершить игру: ${error.message}`
      )

      return
    }


    setMessage(
      'Игра завершена. Ставки рассчитаны.'
    )


    if (onFinished) {
      await onFinished()
    }
  }


  return (
    <div className="result-editor">

      <h4>Результаты игры</h4>


      <label>
        Официальный победитель

        <select
          value={winnerTeamId}
          onChange={(e) =>
            setWinnerTeamId(e.target.value)
          }
        >

          <option value="">
            Выбрать команду
          </option>

          {participants.map(
            (participant) => (
              <option
                key={participant.team_id}
                value={participant.team_id}
              >
                {participant.name}
              </option>
            )
          )}

        </select>
      </label>


      <div className="result-table">

        <div className="result-table-header">
          <span>Команда</span>
          <span>Вопросов</span>
          <span>Место</span>
        </div>


        {participants.map(
          (participant) => {

            const result =
              results[participant.team_id] ?? {}

            return (
              <div
                className="result-row"
                key={participant.team_id}
              >

                <strong>
                  {participant.name}
                </strong>


                <input
                  type="number"
                  min="0"
                  max={event.questions_count}
                  value={result.score ?? ''}
                  onChange={(e) =>
                    changeResult(
                      participant.team_id,
                      'score',
                      e.target.value
                    )
                  }
                />


                <input
                  type="number"
                  min="1"
                  value={result.place ?? ''}
                  onChange={(e) =>
                    changeResult(
                      participant.team_id,
                      'place',
                      e.target.value
                    )
                  }
                />

              </div>
            )
          }
        )}

      </div>


      <p className="muted small-text">
        Одинаковые места разрешены.
        Победитель выбирается отдельно.
      </p>


      <button
        type="button"
        className="publish-button"
        disabled={working}
        onClick={finishEvent}
      >
        Завершить игру и рассчитать ставки
      </button>


      {message && (
        <div className="admin-message">
          {message}
        </div>
      )}

    </div>
  )
}

export default ResultEditor