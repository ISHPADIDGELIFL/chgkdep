import { useMemo, useState } from 'react'
import { supabase } from '../lib/supabaseClient'


function EventTeamManager({
  event,
  allTeams,
  participants,
  onChanged,
}) {
  const [selectedTeamId, setSelectedTeamId] =
    useState('')

  const [message, setMessage] =
    useState('')

  const [working, setWorking] =
    useState(false)


  const canAddTeam =
    event.status === 'draft' ||
    (
      event.status === 'open' &&
      event.odds_change_closes_at &&
      new Date() <
        new Date(event.odds_change_closes_at)
    )


  const availableTeams = useMemo(() => {

    const participantIds =
      new Set(
        participants.map(
          (participant) =>
            Number(participant.team_id)
        )
      )


    return allTeams.filter(
      (team) =>
        team.active &&
        !participantIds.has(
          Number(team.id)
        )
    )

  }, [allTeams, participants])


  if (!canAddTeam) {
    return null
  }


  async function addTeam() {
    setMessage('')


    if (!selectedTeamId) {
      setMessage(
        'Сначала выберите команду.'
      )

      return
    }


    if (event.status === 'open') {

      const confirmed = window.confirm(
        'Игра уже опубликована. После добавления команды рынок победителя, все рынки мест и рынки новой команды временно закроются до ввода новых коэффициентов. Продолжить?'
      )

      if (!confirmed) {
        return
      }

    }


    setWorking(true)


    const { error } = await supabase.rpc(
      'add_team_to_event',
      {
        p_event_id: event.id,
        p_team_id:
          Number(selectedTeamId),
      }
    )


    setWorking(false)


    if (error) {
      console.error(error)

      setMessage(
        `Не удалось добавить команду: ${error.message}`
      )

      return
    }


    setSelectedTeamId('')


    if (event.status === 'open') {

      setMessage(
        'Команда добавлена. Заполните новые коэффициенты в редакторе ниже, сохраните их, затем нажмите «Возобновить рынки».'
      )

    } else {

      setMessage(
        'Команда добавлена.'
      )

    }


    if (onChanged) {
      await onChanged()
    }
  }


  async function resumeMarkets() {
    setMessage('')
    setWorking(true)


    const { data, error } = await supabase.rpc(
      'resume_event_markets',
      {
        p_event_id: event.id,
      }
    )


    setWorking(false)


    if (error) {
      console.error(error)

      if (
        error.message?.includes(
          'without odds'
        )
      ) {

        setMessage(
          'Не все новые коэффициенты заполнены. Сначала заполните все пустые поля и нажмите «Сохранить коэффициенты».'
        )

      } else {

        setMessage(
          `Не удалось возобновить рынки: ${error.message}`
        )

      }

      return
    }


    setMessage(
      `Рынки снова открыты. Активировано: ${data}.`
    )


    if (onChanged) {
      await onChanged()
    }
  }


  return (
    <div className="event-team-manager">

      <h4>
        Управление участниками
      </h4>


      <div className="event-team-manager-controls">

        <select
          value={selectedTeamId}
          onChange={(e) =>
            setSelectedTeamId(
              e.target.value
            )
          }
          disabled={
            working ||
            availableTeams.length === 0
          }
        >

          <option value="">
            Выберите команду
          </option>


          {availableTeams.map(
            (team) => (

              <option
                key={team.id}
                value={team.id}
              >
                {team.name}
              </option>

            )
          )}

        </select>


        <button
          type="button"
          className="small-button"
          onClick={addTeam}
          disabled={
            working ||
            !selectedTeamId
          }
        >
          + Добавить команду
        </button>

      </div>


      {availableTeams.length === 0 && (
        <p className="muted small-text">
          Все активные команды уже участвуют в игре.
        </p>
      )}


      {event.status === 'open' && (

        <div className="published-team-controls">

          <p className="muted small-text">
            После добавления команды сначала заполните
            все появившиеся пустые коэффициенты.
          </p>


          <button
            type="button"
            className="secondary-button"
            onClick={resumeMarkets}
            disabled={working}
          >
            Возобновить рынки
          </button>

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


export default EventTeamManager