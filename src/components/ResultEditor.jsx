import { useState } from 'react'
import { supabase } from '../lib/supabaseClient'


function ResultEditor({
  event,
  participants,
  onFinished,
  onParticipantsChanged,
}) {
  const [estoniaWinner, setEstoniaWinner] = useState('')
  const [rigaCount, setRigaCount] = useState('')
  const estonians = participants.filter(p => p.is_estonian)
  const [juniorWinnerTeamId, setJuniorWinnerTeamId] = useState('')

  const [winnerTeamId, setWinnerTeamId] =
    useState('')


  const [results, setResults] =
    useState(() => {

      const initial = {}

      for (const participant of participants) {

        initial[participant.team_id] = {
          score: '',
          place: '',
        }

      }

      return initial

    })


  const [revealAt, setRevealAt] = useState('')

  const [message, setMessage] =
    useState('')

  const [working, setWorking] =
    useState(false)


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


  // =========================================================
  // УБРАТЬ КОМАНДУ ПРИ ВВОДЕ РЕЗУЛЬТАТОВ
  // =========================================================

  async function toggleJunior(participant) {
    setMessage('')
    setWorking(true)
    try {
      const { error } = await supabase.rpc('set_event_team_junior', {
        p_event_id: event.id,
        p_team_id: participant.team_id,
        p_is_junior: !participant.is_junior,
      })
      if (error) throw error
      await onParticipantsChanged()
      setMessage('Отметка младшего зачёта сохранена.')
    } catch (error) {
      setMessage(`Не удалось сохранить младший зачёт: ${error.message}`)
    } finally {
      setWorking(false)
    }
  }

  async function removeParticipant(
    participant
  ) {
    setMessage('')


    const confirmed = window.confirm(
      `Убрать команду «${participant.name}» из игры?\n\n` +
      'Она считается не участвовавшей.\n\n' +
      'Старые ставки на неё НЕ возвращаются и после завершения игры будут рассчитаны как проигравшие.\n\n' +
      'Продолжить?'
    )


    if (!confirmed) {
      return
    }


    setWorking(true)


    const { error } = await supabase.rpc(
      'remove_team_from_event',
      {
        p_event_id: event.id,

        p_team_id:
          Number(
            participant.team_id
          ),
      }
    )


    setWorking(false)


    if (error) {
      console.error(error)

      setMessage(
        `Не удалось убрать команду: ${error.message}`
      )

      return
    }


    // Если удаляемая команда уже была выбрана
    // официальным победителем —
    // выбор автоматически сбрасывается.

    if (
      Number(winnerTeamId) ===
      Number(participant.team_id)
    ) {

      setWinnerTeamId('')

    }


    // Убираем её из локальных результатов.

    setResults((current) => {

      const next = {
        ...current,
      }


      delete next[
        participant.team_id
      ]


      return next
    })


    setMessage(
      `Команда «${participant.name}» убрана из игры.`
    )


    // AdminPanel заново загружает event_teams.
    // После этого команда исчезнет и из:
    // - таблицы результатов
    // - списка официального победителя

    if (onParticipantsChanged) {
      await onParticipantsChanged()
    }
  }


  // =========================================================
  // ЗАВЕРШЕНИЕ ИГРЫ
  // =========================================================

  async function finishEvent() {
    setMessage('')


    if (!winnerTeamId) {

      setMessage(
        'Выберите официального победителя.'
      )

      return
    }


    const juniorParticipants = participants.filter((p) => p.is_junior)
    if (juniorParticipants.length > 0 && !juniorParticipants.some(
      (p) => Number(p.team_id) === Number(juniorWinnerTeamId)
    )) {
      setMessage('Выберите официального победителя младшего зачёта.')
      return
    }

    const revealDate = new Date(revealAt)
    if (!revealAt || !Number.isFinite(revealDate.getTime()) || revealDate <= new Date()) {
      setMessage('Укажите будущую дату и время раскрытия результатов.')
      return
    }

    const resultArray = []


    for (const participant of participants) {

      const result =
        results[
          participant.team_id
        ]


      const score =
        Number(
          result?.score
        )


      const place =
        Number(
          result?.place
        )


      if (
        result?.score === '' ||
        !Number.isInteger(score) ||
        score < 0 ||
        score >
          event.questions_count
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
        team_id:
          participant.team_id,

        score,

        place,
        is_estonia_winner: participant.is_estonian && String(participant.team_id) === estoniaWinner,
        is_junior_winner: Boolean(participant.is_junior) &&
          Number(participant.team_id) === Number(juniorWinnerTeamId),
      })
    }


    if (estonians.length) {
      const champion = resultArray.find(r => r.is_estonia_winner)
      if (!champion || estonians.some(p => Number(results[p.team_id].place) < champion.place ||
          Number(results[p.team_id].score) > champion.score)) {
        setMessage('Выберите лучшую эстонскую команду по итогам игры.')
        return
      }
      const ranked = [...resultArray].sort((a, b) => a.place - b.place)
      const boundary = ranked[2]?.place
      const tied = ranked.filter(r => r.place === boundary)
      const ahead = ranked.filter(r => r.place < boundary)
      const fromRiga = r => participants.find(p => p.team_id === r.team_id)?.city === 'Рига'
      const base = ahead.filter(fromRiga).length
      const slots = 3 - ahead.length
      const riga = tied.filter(fromRiga).length
      const min = base + Math.max(0, slots - (tied.length - riga))
      const max = base + Math.min(slots, riga)
      if (min !== max && (rigaCount === '' || Number(rigaCount) < min || Number(rigaCount) > max)) {
        setMessage(`Ничья на границе тройки. Укажите число рижских призёров от ${min} до ${max}.`)
        return
      }
      resultArray[0].riga_top3 = min === max ? min : Number(rigaCount)
    }

    const confirmed = window.confirm(
      'Завершить игру и рассчитать все ставки? Это действие нельзя просто отменить.'
    )


    if (!confirmed) {
      return
    }


    setWorking(true)


    const { error } = await supabase.rpc(
      'finalize_event_with_visibility',
      {
        p_event_id:
          event.id,

        p_winner_team_id:
          Number(
            winnerTeamId
          ),

        p_results:
          resultArray,
        p_results_reveal_at: revealDate.toISOString(),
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
      'Игра завершена. Ставки рассчитаны. Результаты откроются в указанное время.'
    )


    if (onFinished) {
      await onFinished()
    }
  }


  return (
    <div className="result-editor">

      <h4>
        Результаты игры
      </h4>


      {/* =========================================
          ОФИЦИАЛЬНЫЙ ПОБЕДИТЕЛЬ
      ========================================= */}

      <label>

        Официальный победитель

        <select
          value={winnerTeamId}
          onChange={(e) =>
            setWinnerTeamId(
              e.target.value
            )
          }
          disabled={working}
        >

          <option value="">
            Выбрать команду
          </option>


          {participants.map(
            (participant) => (

              <option
                key={
                  participant.team_id
                }
                value={
                  participant.team_id
                }
              >
                {participant.name}
              </option>

            )
          )}

        </select>

      </label>


      {/* =========================================
          РЕЗУЛЬТАТЫ
      ========================================= */}

      {participants.some((p) => p.is_junior) && (
        <label>
          Официальный победитель младшего зачёта
          <select
            value={participants.some((p) => p.is_junior &&
              Number(p.team_id) === Number(juniorWinnerTeamId)) ? juniorWinnerTeamId : ''}
            onChange={(e) => setJuniorWinnerTeamId(e.target.value)}
            disabled={working}
          >
            <option value="">Выбрать команду младшего зачёта</option>
            {participants.filter((p) => p.is_junior).map((p) => (
              <option key={p.team_id} value={p.team_id}>{p.name}</option>
            ))}
          </select>
        </label>
      )}

      {estonians.length > 0 && (
        <>
          <label>Чемпион Эстонии
            <select value={estoniaWinner} disabled={working} onChange={e => setEstoniaWinner(e.target.value)}>
              <option value="">Выберите команду</option>
              {estonians.map(p => <option key={p.team_id} value={p.team_id}>{p.name}</option>)}
            </select>
          </label>
          <label>Рижские команды в тройке при спорном третьем месте
            <select value={rigaCount} disabled={working} onChange={e => setRigaCount(e.target.value)}>
              <option value="">Определить по местам</option>
              {[0, 1, 2, 3].map(n => <option key={n} value={n}>{n}</option>)}
            </select>
          </label>
        </>
      )}

      <div className="result-table">

        <div className="result-table-header">

          <span>
            Команда
          </span>

          <span>
            Вопросов
          </span>

          <span>
            Место
          </span>

        </div>


        {participants.map(
          (participant) => {

            const result =
              results[
                participant.team_id
              ] ?? {}


            return (
              <div
                className="result-row"
                key={
                  participant.team_id
                }
              >

                {/* ===============================
                    НАЗВАНИЕ + УДАЛЕНИЕ
                =============================== */}

                <div className="result-team-cell">

                  <strong>
                    {participant.name} {participant.city && ' · ' + participant.city}
                  </strong>


                  <label className="junior-checkbox">
                    <input
                      type="checkbox"
                      aria-label={`Младший зачёт: ${participant.name}`}
                      checked={Boolean(participant.is_junior)}
                      disabled={working}
                      onChange={() => toggleJunior(participant)}
                    />
                    <span>Младший зачёт</span>
                  </label>

                  <button
                    type="button"
                    className="result-remove-team"
                    disabled={working}
                    onClick={() =>
                      removeParticipant(
                        participant
                      )
                    }
                  >
                    Не пришла — убрать
                  </button>

                </div>


                {/* ===============================
                    ВОПРОСЫ
                =============================== */}

                <input
                  type="number"
                  min="0"
                  max={
                    event.questions_count
                  }
                  value={
                    result.score ?? ''
                  }
                  disabled={working}
                  onChange={(e) =>
                    changeResult(
                      participant.team_id,
                      'score',
                      e.target.value
                    )
                  }
                />


                {/* ===============================
                    МЕСТО
                =============================== */}

                <input
                  type="number"
                  min="1"
                  value={
                    result.place ?? ''
                  }
                  disabled={working}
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
        Отметки младшего зачёта сохраняются сразу.
        Одинаковые места разрешены.
        Победитель выбирается отдельно.
      </p>


      <label>
        Показать результаты пользователям
        <input type="datetime-local" value={revealAt}
          onChange={(e) => setRevealAt(e.target.value)} disabled={working} required />
      </label>
      <p className="muted small-text">
        Время в вашем часовом поясе ({Intl.DateTimeFormat().resolvedOptions().timeZone}).
        До этой даты результаты видят только администраторы.
        Баланс, итоги ставок и уведомления обновятся сразу после завершения игры.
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