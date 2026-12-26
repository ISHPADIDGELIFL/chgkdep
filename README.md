# CHGKdep · ЧГКдэп

CHGKdep is a Russian-language prediction game for Riga’s school *What? Where? When?* quiz league. Players use virtual points called «совы» (owls) to predict team scores, placements and winners. No real money is involved.

## How a round works

1. An organizer creates an event, adds teams and sets the prediction deadline and odds.
2. Players choose an outcome or a numerical range. The app records the odds at the time of each prediction.
3. Organizers enter scores and mark teams eligible for the junior division. A team can compete in both the overall and junior standings.
4. Organizers can delay the results reveal. Players can review their predictions, notifications and leaderboard positions.

## Run the frontend locally

Use Node.js 24 and npm. From the repository root, run `npm ci`. Create an untracked `.env.local` file with values from your own development environment.

~~~dotenv
VITE_SUPABASE_URL=
VITE_SUPABASE_PUBLISHABLE_KEY=
VITE_TURNSTILE_SITE_KEY=
~~~

Run `npm run dev` and open the local URL printed by Vite. Use `npm run lint` for static checks and `npm run build` for a production build.

All `VITE_` variables are visible in the browser. Use only a Supabase publishable key and a Cloudflare Turnstile site key. Keep privileged keys and Turnstile secrets on the server.

## Backend requirements

The React client expects an existing Supabase project with Auth, the league schema, database functions and row-level security policies. The SQL migrations in this repository extend that schema. They cannot bootstrap an empty database. Configure Turnstile in Supabase Auth and register your development hostname in Cloudflare.

Before deploying, verify that database permissions enforce organizer roles, protect balances and restrict players to their own private records. Use a disposable test database for SQL checks.

## Where to start

- `src/components/PlayerGames.jsx` handles prediction entry and game results.
- `src/components/ResultEditor.jsx` handles score entry and junior eligibility.
- `supabase/migrations/` contains changes to settlement, score ranges and delayed results.
- `supabase/tests/` contains SQL regression checks. Review each script’s prerequisites before running it.

## License

[MIT](LICENSE)
