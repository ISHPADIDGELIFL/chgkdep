import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import OddsEditor from './OddsEditor'
import ResultEditor from './ResultEditor'
import EventTeamManager from './EventTeamManager'

function DraftSchedule({ event, onSaved }) {
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  async function save(e) {
    e.preventDefault()
    const start = new Date(e.currentTarget.elements.start.value)
    const close = new Date(start.getTime() - 300000)
    if (!Number.isFinite(close.getTime()) || close <= new Date()) {
      setMessage('До старта должно оставаться больше пяти минут.')
      return
    }
    setBusy(true)
    const { error } = await supabase.from('events').update({
      starts_at: start.toISOString(),
      betting_closes_at: close.toISOString(),
      odds_change_closes_at: close.toISOString(),
    }).eq('id', event.id).eq('status', 'draft').select('id').single()
    setBusy(false)
    if (error) setMessage(error.message)
    else await onSaved()
  }

  return (
    <form onSubmit={save} className="draft-schedule">
      <label>Начало игры · {Intl.DateTimeFormat().resolvedOptions().timeZone}
        <input type="datetime-local" name="start" required />
      </label>
      <span>Фиксация и закрытие ставок за 5 минут до старта</span>
      <button className="small-button" disabled={busy}>Сохранить время</button>
      {message && <span role="alert">{message}</span>}
    </form>
  )
}

function AdminPanel() {
  const [teams, setTeams] = useState([])
  const [events, setEvents] = useState([])
  const [eventTeams, setEventTeams] = useState([])

  const [teamName, setTeamName] = useState('')

  const [title, setTitle] = useState('')
  const [questionsCount, setQuestionsCount] = useState(36)
  const [startsAt, setStartsAt] = useState('')
  const [bettingClosesAt, setBettingClosesAt] = useState('')
  const [oddsChangeClosesAt, setOddsChangeClosesAt] = useState('')

  const [selectedTeams, setSelectedTeams] = useState([])

  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    loadData()
  }, [])

  async function loadData() {
    setLoading(true)

    const { data: teamsData, error: teamsError } = await supabase
      .from('teams')
      .select('id, name, active')
      .order('name')

    if (teamsError) {
      console.error(teamsError)
      setMessage(`Ошибка загрузки команд: ${teamsError.message}`)
      setLoading(false)
      return
    }

    const { data: eventsData, error: eventsError } = await supabase
      .from('events')
      .select(`
        id,
        title,
        questions_count,
        starts_at,
        odds_change_closes_at,
        betting_closes_at,
        status,
        created_at
      `)
      .order('starts_at', { ascending: false })

    if (eventsError) {
      console.error(eventsError)
      setMessage(`Ошибка загрузки игр: ${eventsError.message}`)
      setLoading(false)
      return
    }

    const { data: eventTeamsData, error: eventTeamsError } =
      await supabase
        .from('event_teams')
        .select(
          'event_id, team_id, score, place, is_junior, city, is_estonian'
        )

    if (eventTeamsError) {
      console.error(eventTeamsError)
      setMessage(
        `Ошибка загрузки участников: ${eventTeamsError.message}`
      )
      setLoading(false)
      return
    }

    setTeams(teamsData ?? [])
    setEvents(eventsData ?? [])
    setEventTeams(eventTeamsData ?? [])

    setLoading(false)
  }

  function getTeamName(teamId) {
    return (
      teams.find((team) => team.id === teamId)?.name ??
      'Неизвестная команда'
    )
  }

  function getTeamsForEvent(eventId) {
    return eventTeams
      .filter((item) => item.event_id === eventId)
      .map((item) => ({
        ...item,
        name: getTeamName(item.team_id),
      }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  async function createTeam(e) {
    e.preventDefault()
    setMessage('')

    const name = teamName.trim()

    if (!name) {
      setMessage('Введите название команды.')
      return
    }

    const { error } = await supabase
      .from('teams')
      .insert({
        name,
      })

    if (error) {
      console.error(error)

      if (error.code === '23505') {
        setMessage('Команда с таким названием уже существует.')
      } else {
        setMessage(
          `Не удалось создать команду: ${error.message}`
        )
      }

      return
    }

    setTeamName('')
    setMessage('Команда создана.')

    await loadData()
  }

  async function deleteTeam(teamId) {
    const team = teams.find((item) => item.id === teamId)

    const confirmed = window.confirm(
      `Удалить команду «${team?.name}»?`
    )

    if (!confirmed) {
      return
    }

    const { error } = await supabase
      .from('teams')
      .delete()
      .eq('id', teamId)

    if (error) {
      console.error(error)

      if (error.code === '23503') {
        setMessage(
          'Эту команду нельзя удалить, потому что она уже участвует в игре.'
        )
      } else {
        setMessage(`Ошибка удаления: ${error.message}`)
      }

      return
    }

    setMessage('Команда удалена.')

    await loadData()
  }

  function toggleTeam(teamId) {
    setSelectedTeams((current) => {
      if (current.includes(teamId)) {
        return current.filter((id) => id !== teamId)
      }

      return [...current, teamId]
    })
  }

  function selectAllTeams() {
    setSelectedTeams(
      teams
        .filter((team) => team.active)
        .map((team) => team.id)
    )
  }

  function clearTeams() {
    setSelectedTeams([])
  }

  async function createEvent(e) {
    e.preventDefault()
    setMessage('')

    if (selectedTeams.length < 2) {
      setMessage(
        'Для игры нужно выбрать минимум две команды.'
      )
      return
    }

    if (!startsAt || !bettingClosesAt) {
      setMessage(
        'Укажите начало игры и время закрытия ставок.'
      )
      return
    }

    const startDate = new Date(startsAt)
    const closeDate = new Date(bettingClosesAt)
    const oddsCloseDate = new Date(oddsChangeClosesAt)

    if (oddsCloseDate > closeDate) {
        setMessage(
            'Коэффициенты должны фиксироваться не позже закрытия ставок.'
        )
        return
    }

    if (closeDate > startDate) {
      setMessage(
        'Ставки должны закрываться до начала игры или ровно в момент начала.'
      )
      return
    }

    const questions = Number(questionsCount)

    if (!Number.isInteger(questions) || questions < 1) {
      setMessage(
        'Количество вопросов должно быть целым числом больше нуля.'
      )
      return
    }

    const {
      data: { user },
      error: userError,
    } = await supabase.auth.getUser()

    if (userError || !user) {
      setMessage(
        'Не удалось определить администратора.'
      )
      return
    }

    const {
      data: newEvent,
      error: eventError,
    } = await supabase
      .from('events')
      .insert({
        title: title.trim(),
        questions_count: questions,
        starts_at: startDate.toISOString(),
        odds_change_closes_at: oddsCloseDate.toISOString(),
        betting_closes_at: closeDate.toISOString(),
        status: 'draft',
        created_by: user.id,
      })
      .select('id')
      .single()

    if (eventError) {
      console.error(eventError)
      setMessage(
        `Не удалось создать игру: ${eventError.message}`
      )
      return
    }

    const participantRows = selectedTeams.map(
      (teamId) => ({
        event_id: newEvent.id,
        team_id: teamId,
      })
    )

    const { error: participantsError } =
      await supabase
        .from('event_teams')
        .insert(participantRows)

    if (participantsError) {
      console.error(participantsError)

      await supabase
        .from('events')
        .delete()
        .eq('id', newEvent.id)

      setMessage(
        `Не удалось добавить команды: ${participantsError.message}`
      )

      return
    }

    setTitle('')
    setQuestionsCount(36)
    setStartsAt('')
    setOddsChangeClosesAt('')
    setBettingClosesAt('')
    setSelectedTeams([])

    setMessage(
      `Игра создана. Участвует команд: ${selectedTeams.length}.`
    )

    await loadData()
  }

  async function deleteEvent(eventId) {
    const event = events.find(
      (item) => item.id === eventId
    )

    const confirmed = window.confirm(
      `Удалить игру «${event?.title}»?`
    )

    if (!confirmed) {
      return
    }

    const { error } = await supabase
      .from('events')
      .delete()
      .eq('id', eventId)

    if (error) {
      console.error(error)

      setMessage(
        `Не удалось удалить игру: ${error.message}`
      )

      return
    }

    setMessage('Игра удалена.')

    await loadData()
  }

  if (loading) {
    return (
      <section className="admin-card">
        <h2>Панель администратора</h2>
        <p>Загрузка...</p>
      </section>
    )
  }

  return (
    <div className="admin-panel">

      {/* =================================================== */}
      {/* КОМАНДЫ */}
      {/* =================================================== */}

      <section className="admin-card">
        <h2>Команды</h2>

        <form
          onSubmit={createTeam}
          className="admin-form"
        >
          <label>
            Название команды

            <input
              value={teamName}
              onChange={(e) =>
                setTeamName(e.target.value)
              }
              placeholder="Например: Лямбда"
              maxLength={100}
            />
          </label>

          <button
            className="primary-button"
            type="submit"
          >
            Добавить команду
          </button>
        </form>

        <div className="admin-list">

          {teams.length === 0 && (
            <p className="muted">
              Пока нет ни одной команды.
            </p>
          )}

          {teams.map((team) => (
            <div
              className="admin-list-row"
              key={team.id}
            >
              <strong>
                {team.name}
              </strong>

              <button
                className="danger-button"
                onClick={() =>
                  deleteTeam(team.id)
                }
              >
                Удалить
              </button>
            </div>
          ))}

        </div>
      </section>


      {/* =================================================== */}
      {/* СОЗДАТЬ ИГРУ */}
      {/* =================================================== */}

      <section className="admin-card">

        <h2>Создать игру</h2>

        {teams.length < 2 ? (

          <p className="muted">
            Сначала создай минимум две команды.
          </p>

        ) : (

          <form
            onSubmit={createEvent}
            className="admin-form"
          >

            <label>
              Название игры

              <input
                value={title}
                onChange={(e) =>
                  setTitle(e.target.value)
                }
                placeholder="Например: ШЛЕ — Тур I"
                required
              />
            </label>


            <label>
              Количество вопросов

              <input
                type="number"
                min="1"
                max="200"
                value={questionsCount}
                onChange={(e) =>
                  setQuestionsCount(
                    e.target.value
                  )
                }
                required
              />
            </label>


            <label>
              Начало игры

              <input
                type="datetime-local"
                value={startsAt}
                onChange={(e) =>
                  setStartsAt(e.target.value)
                }
                required
              />
            </label>

            <label>
              Коэффициенты можно менять до

              <input
                type="datetime-local"
                value={oddsChangeClosesAt}
                onChange={(e) =>
                  setOddsChangeClosesAt(e.target.value)
                }
                required
              />
            </label>


            <label>
              Приём ставок закрывается

              <input
                type="datetime-local"
                value={bettingClosesAt}
                onChange={(e) =>
                  setBettingClosesAt(
                    e.target.value
                  )
                }
                required
              />
            </label>


            <div className="team-selector-header">

              <div>
                <strong>
                  Участвующие команды
                </strong>

                <p className="muted small-text">
                  Выбрано: {selectedTeams.length}
                </p>
              </div>

              <div className="team-selector-actions">

                <button
                  type="button"
                  className="small-button"
                  onClick={selectAllTeams}
                >
                  Выбрать всех
                </button>

                <button
                  type="button"
                  className="small-button"
                  onClick={clearTeams}
                >
                  Снять выбор
                </button>

              </div>

            </div>


            <div className="team-selector">

              {teams.map((team) => (

                <label
                  className="team-checkbox"
                  key={team.id}
                >

                  <input
                    type="checkbox"
                    checked={selectedTeams.includes(
                      team.id
                    )}
                    onChange={() =>
                      toggleTeam(team.id)
                    }
                  />

                  <span>
                    {team.name}
                  </span>

                </label>

              ))}

            </div>


            <button
              className="primary-button"
              type="submit"
            >
              Создать черновик игры
            </button>

          </form>

        )}

      </section>


      {/* =================================================== */}
      {/* СПИСОК ИГР */}
      {/* =================================================== */}

      <section className="admin-card">

        <h2>Игры</h2>

        {events.length === 0 && (
          <p className="muted">
            Пока нет созданных игр.
          </p>
        )}

        <div className="events-list">

          {events.map((event) => {

            const participants =
              getTeamsForEvent(event.id)

            return (

              <article
                className="event-admin-item"
                key={event.id}
              >

                <div className="event-admin-top">

                  <div>

                    <span
                      className={
                        `status-badge ${event.status}`
                      }
                    >
                      {event.status}
                    </span>

                    <h3>
                      {event.title}
                    </h3>

                  </div>


                  {event.status === 'draft' && (

                    <button
                      className="danger-button"
                      onClick={() =>
                        deleteEvent(event.id)
                      }
                    >
                      Удалить
                    </button>

                  )}

                </div>


                <p className="muted">
                  {event.questions_count} вопросов
                </p>

                {Number.isFinite(Date.parse(event.starts_at)) ? (
                  <p className="muted">
                    Начало {new Date(event.starts_at).toLocaleString()} · Фиксация {new Date(event.odds_change_closes_at).toLocaleString()} · Ставки до {new Date(event.betting_closes_at).toLocaleString()}
                  </p>
                ) : <p className="line-warning">Укажите время игры перед публикацией</p>}
                {event.status === 'draft' && (
                  <details open={!Number.isFinite(Date.parse(event.starts_at))}>
                    <summary>Настроить расписание</summary>
                    <DraftSchedule event={event} onSaved={loadData} />
                  </details>
                )}

                <div className="participants">

                  <strong>
                    Участники ({participants.length})
                  </strong>

                  <div className="participants-list">

                    {participants.map(
                      (participant) => (

                        <span
                          className="participant-chip"
                          key={participant.team_id}
                        >
                          {[participant.name, participant.city, participant.is_junior && '5–9', participant.is_estonian && 'Эстония'].filter(Boolean).join(' · ')}
                        </span>

                      )
                    )}

                  </div>

                </div>

                {!participants.some(p => p.is_estonian) && <EventTeamManager
                  event={event}
                  allTeams={teams}
                  participants={participants}
                  onChanged={loadData}
                />}

                {(
                    event.status === 'draft' ||
                    (
                        event.status === 'open' &&
                        event.odds_change_closes_at &&
                        new Date() < new Date(event.odds_change_closes_at)
                    )
                ) && (
                    <OddsEditor
                        key={`odds-${event.id}-${participants.length}`}
                        event={event}
                        onPublished={loadData}
                    />
                )}

                {(
                    event.status === 'open' ||
                    event.status === 'locked'
                ) &&
                  new Date() >=
                    new Date(event.betting_closes_at) && (
                    <ResultEditor
                      event={event}
                      participants={participants}
                      onFinished={loadData}
                      onParticipantsChanged={loadData}
                    />
                )}

              </article>

            )
          })}

        </div>

      </section>


      {message && (

        <div className="admin-message">
          {message}
        </div>

      )}

    </div>
  )
}

export default AdminPanel