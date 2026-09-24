import { useEffect, useState } from 'react'
import { Turnstile } from '@marsidev/react-turnstile'

import { supabase } from './lib/supabaseClient'

import AdminPanel from './components/AdminPanel'
import PlayerGames from './components/PlayerGames'
import MyBets from './components/MyBets'
import Leaderboard from './components/Leaderboard'
import ResultNotifications from './components/ResultNotifications'

import './App.css'


function App() {
  const [session, setSession] = useState(null)
  const [profile, setProfile] = useState(null)

  const [mode, setMode] = useState('login')

  const [username, setUsername] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')

  const [captchaToken, setCaptchaToken] =
  useState(null)

  const [turnstileKey, setTurnstileKey] =
    useState(0)

  const turnstileSiteKey =
    import.meta.env.VITE_TURNSTILE_SITE_KEY

  const [message, setMessage] = useState('')
  const [loading, setLoading] = useState(true)

  const [activeTab, setActiveTab] =
    useState('games')


  useEffect(() => {
    async function loadSession() {
      const {
        data: { session },
      } = await supabase.auth.getSession()

      setSession(session)

      if (session?.user) {
        await loadProfile(session.user.id)
      }

      setLoading(false)
    }


    loadSession()


    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange(
      async (_event, session) => {

        setSession(session)

        if (session?.user) {
          await loadProfile(session.user.id)
        } else {
          setProfile(null)
        }

      }
    )


    return () => {
      subscription.unsubscribe()
    }
  }, [])


  async function loadProfile(userId) {
    const { data, error } = await supabase
      .from('profiles')
      .select(`
        id,
        username,
        role,
        balance,
        created_at
      `)
      .eq('id', userId)
      .single()


    if (error) {
      console.error(error)

      setMessage(
        'Не удалось загрузить профиль.'
      )

      return
    }


    setProfile(data)
  }


  async function handleRegister(e) {
    e.preventDefault()

    setMessage('')


    if (username.trim().length < 2) {
      setMessage(
        'Ник должен содержать минимум 2 символа.'
      )

      return
    }


    if (password.length < 6) {
      setMessage(
        'Пароль должен содержать минимум 6 символов.'
      )

      return
    }


    if (!captchaToken) {
      setMessage(
        'Проверка браузера ещё не завершена. Подождите секунду и попробуйте снова.'
      )

      return
    }


    // =========================================================
    // РЕГИСТРАЦИЯ ТЕПЕРЬ ИДЁТ НЕ ЧЕРЕЗ auth.signUp,
    // А ЧЕРЕЗ НАШУ ЗАЩИЩЁННУЮ EDGE FUNCTION
    // =========================================================

    const {
      data,
      error,
    } = await supabase.functions.invoke(
      'register-user',
      {
        body: {

          username:
            username.trim(),

          email:
            email.trim(),

          password,

          captchaToken,

        },
      }
    )


    // Turnstile token одноразовый.
    // После попытки выдаём новый challenge.

    setCaptchaToken(null)

    setTurnstileKey(
      (current) =>
        current + 1
    )


    if (error) {

      console.error(
        'REGISTER FUNCTION ERROR:',
        error
      )

      console.error(
        'REGISTER FUNCTION DATA:',
        data
      )


      let errorMessage =
        'Не удалось связаться с сервером регистрации.'


      // Если Edge Function запустилась,
      // но вернула ошибку 400 / 401 / 403 / 500,
      // попробуем прочитать настоящий ответ.

      if (error.context) {

        try {

          const functionError =
            await error.context.clone().json()


          console.error(
            'EDGE FUNCTION RESPONSE:',
            functionError
          )


          if (functionError?.message) {

            errorMessage =
              functionError.message

          }

        } catch {

          try {

            const functionText =
              await error.context.clone().text()


            console.error(
              'EDGE FUNCTION TEXT:',
              functionText
            )

          } catch {
            // ничего
          }

        }

      }


      setMessage(errorMessage)

      return
    }


    if (!data?.ok) {

      setMessage(
        data?.message ??
        'Не удалось создать аккаунт.'
      )

      return
    }


    // =========================================================
    // АККАУНТ СОЗДАН.
    // СРАЗУ ВХОДИМ КАК РАНЬШЕ.
    // =========================================================

    const {
      error: loginError,
    } =
      await supabase.auth
        .signInWithPassword({
          email:
            email.trim(),

          password,
        })


    if (loginError) {
      console.error(loginError)

      setMessage(
        'Аккаунт создан, но автоматически войти не удалось. Попробуйте войти вручную.'
      )

      setMode('login')

      return
    }


    setMessage('')
  }


  async function handleLogin(e) {
    e.preventDefault()

    setMessage('')


    const { error } =
      await supabase.auth.signInWithPassword({
        email: email.trim(),
        password,
      })


    if (error) {
      console.error(error)

      setMessage(
        'Неверный email или пароль.'
      )

      return
    }


    setMessage('')
  }


  async function handleLogout() {
    await supabase.auth.signOut()

    setProfile(null)
    setMessage('')
    setActiveTab('games')
  }


  if (loading) {
    return (
      <main className="page">
        <div className="card">
          <h1>CHGKdep</h1>

          <p>
            Загрузка...
          </p>
        </div>
      </main>
    )
  }


  // =========================================================
  // АВТОРИЗОВАННЫЙ ПОЛЬЗОВАТЕЛЬ
  // =========================================================

  if (session && profile) {
    return (
      <main className="page">

        <section className="dashboard">


          <ResultNotifications
            onBalanceChanged={() =>
              loadProfile(session.user.id)
            }
          />


          <header className="topbar">

            <div>
              <h1>CHGKdep</h1>

              <p className="muted">
                Тотализатор школьной лиги ЧГК
              </p>
            </div>


            <div className="topbar-user">

              <div className="topbar-balance">
                {Number(
                  profile.balance
                ).toFixed(2)}
                {' 🦉'}
              </div>


              <button
                className="secondary-button"
                onClick={handleLogout}
              >
                Выйти
              </button>

            </div>

          </header>


          {/* ===============================
              НАВИГАЦИЯ
          =============================== */}

          <nav className="main-nav">

            <button
              className={
                activeTab === 'games'
                  ? 'nav-button active'
                  : 'nav-button'
              }
              onClick={() =>
                setActiveTab('games')
              }
            >
              Игры
            </button>


            <button
              className={
                activeTab === 'bets'
                  ? 'nav-button active'
                  : 'nav-button'
              }
              onClick={() =>
                setActiveTab('bets')
              }
            >
              Мои ставки
            </button>


            <button
              className={
                activeTab === 'leaderboard'
                  ? 'nav-button active'
                  : 'nav-button'
              }
              onClick={() =>
                setActiveTab('leaderboard')
              }
            >
              Рейтинг
            </button>


            <button
              className={
                activeTab === 'profile'
                  ? 'nav-button active'
                  : 'nav-button'
              }
              onClick={() =>
                setActiveTab('profile')
              }
            >
              Профиль
            </button>


            {profile.role === 'admin' && (

              <button
                className={
                  activeTab === 'admin'
                    ? 'nav-button active admin'
                    : 'nav-button admin'
                }
                onClick={() =>
                  setActiveTab('admin')
                }
              >
                Админка
              </button>

            )}

          </nav>


          {/* ===============================
              ИГРЫ
          =============================== */}

          {activeTab === 'games' && (

            <PlayerGames
              onBalanceChanged={() =>
                loadProfile(
                  session.user.id
                )
              }
            />

          )}


          {/* ===============================
              МОИ СТАВКИ
          =============================== */}

          {activeTab === 'bets' && (
            <MyBets />
          )}


          {/* ===============================
              РЕЙТИНГ
          =============================== */}

          {activeTab === 'leaderboard' && (
            <Leaderboard />
          )}


          {/* ===============================
              ПРОФИЛЬ
          =============================== */}

          {activeTab === 'profile' && (

            <>
              <section className="balance-card">

                <span className="balance-label">
                  Ваш баланс
                </span>

                <div className="balance">
                  {Number(
                    profile.balance
                  ).toFixed(2)}
                  {' 🦉'}
                </div>

              </section>


              <section className="profile-card">

                <h2>
                  Профиль
                </h2>


                <div className="profile-row">

                  <span>
                    Ник
                  </span>

                  <strong>
                    {profile.username}
                  </strong>

                </div>


                <div className="profile-row">

                  <span>
                    Email
                  </span>

                  <strong>
                    {session.user.email}
                  </strong>

                </div>


                <div className="profile-row">

                  <span>
                    Роль
                  </span>

                  <strong>

                    {profile.role === 'admin'
                      ? 'Администратор'
                      : 'Пользователь'}

                  </strong>

                </div>

              </section>
            </>

          )}


          {/* ===============================
              АДМИНКА
          =============================== */}

          {activeTab === 'admin' &&
            profile.role === 'admin' && (

              <AdminPanel />

            )}


        </section>

      </main>
    )
  }


  // =========================================================
  // ВХОД / РЕГИСТРАЦИЯ
  // =========================================================

  return (
    <main className="page">

      <section className="auth-card">

        <div className="owl">
          🦉
        </div>


        <h1>
          CHGKdep
        </h1>


        <p className="muted">
          Тотализатор школьной лиги ЧГК
        </p>


        <div className="tabs">

          <button
            className={
              mode === 'login'
                ? 'tab active'
                : 'tab'
            }
            onClick={() => {
              setMode('login')
              setMessage('')
            }}
          >
            Войти
          </button>


          <button
            className={
              mode === 'register'
                ? 'tab active'
                : 'tab'
            }
            onClick={() => {
              setMode('register')
              setMessage('')
            }}
          >
            Регистрация
          </button>

        </div>


        <form
          onSubmit={
            mode === 'login'
              ? handleLogin
              : handleRegister
          }
        >

          {mode === 'register' && (

            <label>
              Ник

              <input
                type="text"
                value={username}
                onChange={(e) =>
                  setUsername(
                    e.target.value
                  )
                }
                placeholder="Ваш ник"
                required
              />

            </label>

          )}


          <label>
            Email

            <input
              type="email"
              value={email}
              onChange={(e) =>
                setEmail(
                  e.target.value
                )
              }
              placeholder="example@email.com"
              required
            />
          </label>


          <label>
            Пароль

            <input
              type="password"
              value={password}
              onChange={(e) =>
                setPassword(
                  e.target.value
                )
              }
              placeholder="Минимум 6 символов"
              required
            />

          </label>

          {mode === 'register' && (

            <div className="turnstile-container">

              <Turnstile
                key={turnstileKey}

                siteKey={
                  turnstileSiteKey
                }

                onSuccess={(token) => {
                  setCaptchaToken(token)
                }}

                onExpire={() => {
                  setCaptchaToken(null)
                }}

                onError={() => {
                  setCaptchaToken(null)
                }}

                options={{
                  theme: 'dark',
                  size: 'flexible',
                  appearance: 'interaction-only',
                }}
              />

            </div>

          )}


          <button
            className="primary-button"
            type="submit"
          >

            {mode === 'login'
              ? 'Войти'
              : 'Создать аккаунт'}

          </button>

        </form>


        {message && (
          <div className="message">
            {message}
          </div>
        )}

      </section>

    </main>
  )
}


export default App