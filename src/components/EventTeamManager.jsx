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


  // =========================================================
  // ВРЕМЕННЫЕ РЕЖИМЫ
  // =========================================================

  const now = new Date()


  const isDraft =
    event.status === 'draft'


  const isOpen =
    event.status === 'open'


  const isLocked =
    event.status === 'locked'


  // Линия ещё может изменяться.
  const lineEditingOpen =
    isOpen &&
    event.odds_change_closes_at &&
    now <
      new Date(
        event.odds_change_closes_at
      )


  // Ставки уже закрыты.
  //
  // В этом режиме команду можно добавить,
  // но только в результаты.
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


  // Добавлять можно:
  //
  // 1. В draft
  // 2. Пока редактируется линия
  // 3. После закрытия ставок как позднего участника
  const canAddTeam =
    isDraft ||
    lineEditingOpen ||
    lateParticipantMode


  // =========================================================
  // КОМАНДЫ, КОТОРЫЕ ЕЩЁ НЕ УЧАСТВУЮТ
  // =========================================================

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


  // Если сейчас нельзя менять состав,
  // блок вообще не показываем.
  if (!canAddTeam) {
    return null
  }


  // =========================================================
  // ДОБАВЛЕНИЕ КОМАНДЫ
  // =========================================================

  async function addTeam() {
    setMessage('')


    if (!selectedTeamId) {

      setMessage(
        'Сначала выберите команду.'
      )

      return
    }


    // -------------------------------------------------------
    // ПОЗДНИЙ УЧАСТНИК
    // -------------------------------------------------------

    if (lateParticipantMode) {

      const confirmed = window.confirm(
        'Ставки на эту игру уже закрыты.\n\n' +
        'Команда будет добавлена только как участник результатов.\n\n' +
        'Для неё НЕ будут созданы коэффициенты и рынки, и поставить на неё уже нельзя.\n\n' +
        'Продолжить?'
      )


      if (!confirmed) {
        return
      }


    // -------------------------------------------------------
    // OPEN, НО ЛИНИЯ ЕЩЁ РЕДАКТИРУЕТСЯ
    // -------------------------------------------------------

    } else if (isOpen) {

      const confirmed = window.confirm(
        'Игра уже опубликована.\n\n' +
        'После добавления команды рынок победителя, все рынки мест и рынки новой команды временно закроются.\n\n' +
        'После этого нужно будет заполнить новые коэффициенты и нажать «Возобновить рынки».\n\n' +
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


    // -------------------------------------------------------
    // СООБЩЕНИЕ ПОСЛЕ УСПЕШНОГО ДОБАВЛЕНИЯ
    // -------------------------------------------------------

    if (lateParticipantMode) {

      setMessage(
        'Поздний участник добавлен. Команда появится в форме результатов, но рынки и коэффициенты для неё созданы не были.'
      )


    } else if (isOpen) {

      setMessage(
        'Команда добавлена. Заполните новые коэффициенты в редакторе ниже, сохраните их, затем нажмите «Возобновить рынки».'
      )


    } else {

      setMessage(
        'Команда добавлена.'
      )

    }


    // Перезагружаем данные AdminPanel.
    if (onChanged) {
      await onChanged()
    }
  }


  // =========================================================
  // ВОЗОБНОВЛЕНИЕ РЫНКОВ
  //
  // Используется ТОЛЬКО когда команда добавлена
  // во время ещё редактируемой линии.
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


  // =========================================================
  // ИНТЕРФЕЙС
  // =========================================================

  return (
    <div className="event-team-manager">

      <h4>
        {lateParticipantMode
          ? 'Поздний участник'
          : 'Управление участниками'}
      </h4>


      {/* =========================================
          ПОЯСНЕНИЕ ДЛЯ ПОЗДНЕГО УЧАСТНИКА
      ========================================= */}

      {lateParticipantMode && (

        <div className="late-participant-warning">

          <strong>
            Ставки уже закрыты.
          </strong>

          <p>
            Добавленная сейчас команда будет
            участвовать только в результатах игры.
            Для неё не будут создаваться рынки
            и коэффициенты.
          </p>

        </div>

      )}


      {/* =========================================
          ВЫБОР КОМАНДЫ
      ========================================= */}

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


      {availableTeams.length === 0 && (

        <p className="muted small-text">
          Все активные команды уже участвуют
          в игре.
        </p>

      )}


      {/* =========================================
          ВОЗОБНОВЛЕНИЕ ЛИНИИ

          Показываем ТОЛЬКО:
          OPEN + линия ещё редактируется.

          Для позднего участника эта кнопка
          совершенно не нужна.
      ========================================= */}

      {isOpen &&
        lineEditingOpen &&
        !lateParticipantMode && (

        <div className="published-team-controls">

          <p className="muted small-text">
            Если вы добавили новую команду,
            заполните все появившиеся пустые
            коэффициенты перед возобновлением
            рынков.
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


      {/* =========================================
          СООБЩЕНИЯ
      ========================================= */}

      {message && (

        <div className="admin-message">
          {message}
        </div>

      )}

    </div>
  )
}


export default EventTeamManager