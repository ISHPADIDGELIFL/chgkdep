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


  const now = new Date()


  const isDraft =
    event.status === 'draft'


  const isOpen =
    event.status === 'open'


  const isLocked =
    event.status === 'locked'


  const lineEditingOpen =
    isOpen &&
    event.odds_change_closes_at &&
    now <
      new Date(
        event.odds_change_closes_at
      )


  const lateParticipantMode =
    (
      isOpen ||
      isLocked
    ) &&
    event.betting_closes_at &&
    now >=
      new Date(
        event.betting_closes_at
      )


  // Добавление:
  // draft
  // open до закрытия изменения коэффициентов
  // после закрытия ставок как поздний участник

  const canAddTeam =
    isDraft ||
    lineEditingOpen ||
    lateParticipantMode


  // Удаление:
  // вся опубликованная, но ещё не завершённая игра.
  //
  // То есть в том числе ПОСЛЕ закрытия ставок.

  const canRemoveTeam =
    isOpen ||
    isLocked


  const canManageTeams =
    canAddTeam ||
    canRemoveTeam


  const availableTeams = useMemo(() => {

    const participantIds =
      new Set(
        participants.map(
          (participant) =>
            Number(
              participant.team_id
            )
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


  if (!canManageTeams) {
    return null
  }


  // =========================================================
  // ДОБАВИТЬ КОМАНДУ
  // =========================================================

  async function addTeam() {
    setMessage('')


    if (!selectedTeamId) {
      setMessage(
        'Сначала выберите команду.'
      )

      return
    }


    if (lateParticipantMode) {

      const confirmed = window.confirm(
        'Ставки на эту игру уже закрыты.\n\n' +
        'Команда будет добавлена только как участник результатов.\n\n' +
        'Для неё НЕ будут созданы коэффициенты и рынки.\n\n' +
        'Продолжить?'
      )


      if (!confirmed) {
        return
      }


    } else if (isOpen) {

      const confirmed = window.confirm(
        'Игра уже опубликована.\n\n' +
        'После добавления команды потребуется заполнить новые коэффициенты для изменившихся рынков.\n\n' +
        'Продолжить?'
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


      if (
        error.message?.includes(
          'while betting is still open'
        )
      ) {

        setMessage(
          'Сейчас команду добавить нельзя: изменение коэффициентов уже закрыто, но приём ставок ещё продолжается.'
        )

      } else {

        setMessage(
          `Не удалось добавить команду: ${error.message}`
        )

      }


      return
    }


    setSelectedTeamId('')


    if (lateParticipantMode) {

      setMessage(
        'Поздний участник добавлен. Команда появится в результатах, но рынки для неё не создавались.'
      )

    } else if (isOpen) {

      setMessage(
        'Команда добавлена. Заполните новые коэффициенты, сохраните их и затем нажмите «Возобновить рынки».'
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

  async function toggleJunior(
    participant
  ) {

    setMessage('')


    const newValue =
      !participant.is_junior


    const {
      error,
    } = await supabase.rpc(
      'set_event_team_junior',
      {
        p_event_id:
          event.id,

        p_team_id:
          participant.team_id,

        p_is_junior:
          newValue,
      }
    )


    if (error) {

      console.error(error)

      setMessage(
        `Не удалось изменить младший зачёт: ${error.message}`
      )

      return
    }


    await onChanged()
  }

  // =========================================================
  // УБРАТЬ НЕ ПРИШЕДШУЮ КОМАНДУ
  // =========================================================

  async function removeTeam(participant) {
    setMessage('')


    const confirmed = window.confirm(
      `Убрать команду «${participant.name}» из игры?\n\n` +
      'Старые ставки на эту команду НЕ возвращаются.\n\n' +
      'После завершения игры они будут рассчитаны как проигравшие.\n\n' +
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


    setMessage(
      `Команда «${participant.name}» убрана. Старые ставки на неё останутся до расчёта игры.`
    )


    if (onChanged) {
      await onChanged()
    }
  }


  // =========================================================
  // ВОЗОБНОВИТЬ РЫНКИ
  // =========================================================

  async function resumeMarkets() {
    setMessage('')
    setWorking(true)


    const { data, error } =
      await supabase.rpc(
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
          'Не все необходимые коэффициенты заполнены.'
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


      {/* =========================================
          ТЕКУЩИЕ УЧАСТНИКИ
      ========================================= */}

  {participants.length > 0 && (

    <div className="manager-participants">

      <span className="manager-participants-title">
        Текущие участники
      </span>


      <div className="manager-participants-list">

        {participants.map(
          (participant) => (

            <div
              className="manager-participant"
              key={
                participant.team_id
              }
            >

              <div className="manager-participant-info">

                <span className="manager-participant-name">
                  {participant.name}
                </span>


                {isDraft && (

                  <label className="junior-checkbox">

                    <input
                      type="checkbox"
                      checked={
                        Boolean(
                          participant.is_junior
                        )
                      }
                      disabled={working}
                      onChange={() =>
                        toggleJunior(
                          participant
                        )
                      }
                    />

                    <span>
                      Младший зачёт
                    </span>

                  </label>

                )}


                {!isDraft &&
                  participant.is_junior && (

                    <span className="junior-badge">
                      Младший зачёт
                    </span>

                  )}

              </div>


              {canRemoveTeam && (
              <button
                type="button"
                className="remove-team-button"
                disabled={working}
                onClick={() =>
                  removeTeam(
                    participant
                  )
                }
              >
                Убрать
              </button>
              )}

            </div>

          )
        )}

      </div>

    </div>

  )}


      {/* =========================================
          ПОЗДНИЙ УЧАСТНИК
      ========================================= */}

      {lateParticipantMode && (

        <div className="late-participant-warning">

          <strong>
            Ставки уже закрыты.
          </strong>

          <p>
            Новую команду можно добавить
            только в фактический состав игры.
            Рынки для неё создаваться не будут.
          </p>

        </div>

      )}


      {/* =========================================
          ДОБАВЛЕНИЕ
      ========================================= */}

      {canAddTeam && (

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

            {lateParticipantMode
              ? '+ Добавить в результаты'
              : '+ Добавить команду'}

          </button>

        </div>

      )}


      {!canAddTeam &&
        canRemoveTeam && (

          <p className="muted small-text">
            Добавлять новые команды сейчас нельзя,
            но не пришедшую команду можно убрать.
          </p>

        )}


      {canAddTeam &&
        availableTeams.length === 0 && (

          <p className="muted small-text">
            Все активные команды уже участвуют
            в игре.
          </p>

        )}


      {/* =========================================
          ВОЗОБНОВЛЕНИЕ РЫНКОВ
      ========================================= */}

      {isOpen &&
        lineEditingOpen &&
        !lateParticipantMode && (

          <div className="published-team-controls">

            <p className="muted small-text">
              После изменения состава при необходимости
              обновите коэффициенты и возобновите рынки.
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