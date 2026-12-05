# Site Manager

Construction site management app with an Apple-style translucent interface in light pastel colours.
Hebrew (RTL), English and Russian; desktop and phone; installable and usable offline.

## How it is organised

1. **Sign in.** The app recognises the person's role — project manager, foreman or worker — and shows only what that role may use.
2. **Home desktop.** App icons, like a phone home screen: one icon per project, plus New project, All projects (side-by-side comparison), Accounts, Positions and Settings.
3. **Project desktop.** Each project has its own wallpaper and accent colour, its own data, and its own set of sub-apps, grouped into Work, People, Money and resources, and Control. Icons carry a count of things needing attention, and each person can reorder them and hide the ones they do not use.

### Project sub-apps

| App | What it does |
| --- | --- |
| Dashboard | Printable status report for the client (money optional); what changed since yesterday, progress vs plan, handover forecast at the current pace, budget, crew, alerts, spend chart, next 7 days |
| Team | Workers with full details, daily attendance, chat with each worker |
| Schedule | Task list and Gantt, priorities, dependencies with one-tap shifting, built-in and your own task templates; lost days (weather, late delivery) that push unfinished work later |
| Week plan | The next seven days by day, with the crew plan, planned time off, and double bookings flagged; printable |
| Calendar | Every dated item of the project on a month grid |
| Daily Log | Site diary pre-drafted from the day's tasks; photos; printable daily report |
| Budget | Budget vs actual by category, expenses, change orders, forecast; progress statements for the client |
| Issues | Punch list and RFIs on a drag-and-drop board; issues can be pinned to a drawing |
| Safety | Inspections with checklist, toolbox talks, hazards, incidents |
| Materials | On-site stock, minimum levels, deliveries; material requests with manager approval |
| Equipment | Machinery on site, rentals with running cost, return dates, inspections |
| Photos | Every photo from daily logs, issues and task chats, by date |
| Drawings | Library of drawings (images, PDF), zooming viewer, issue pins |
| Task journal | Start/finish marks, labour cost from hourly rates and clocked hours, attached drawing, voice and video notes, a chat per task |
| Time clock | Workers clock in and out; managers see today, the weekly table and a monthly payroll estimate |
| Receipts | Photograph a receipt and save it as a project expense (AI reading when connected) |
| To-do | The manager's private checklist: lists, priorities, due dates, sub-steps, pinning |
| Contacts | Contractors, engineers, architects, suppliers; call, WhatsApp or in-app chat |
| AI analyst | Day / week / month statistics from tasks, chats and shifts; written conclusions when AI is connected |
| Quality | Acceptance checklists by stage — five built-in plus your own — sign-off, failed items turned into issues |
| Subcontractors | Contracts with completion, retention, payments and what is owed now; payments can go straight into expenses |
| Meetings | Minutes with attendees and decisions; actions with assignee and due date that can be tracked as issues; printable |
| Documents | Permits, insurance, certificates and licences with attached files, expiry warnings and renewal |
| History | Who changed what: tasks, issues, money, crew, equipment — with old and new values |
| Project settings | Look (wallpaper, accent), details, delete project |

### Across the app

- **Search** (magnifier or Ctrl/Cmd+K) finds projects, apps, tasks, people, drawings, issues and materials.
- **Notifications** (bell) for clock-ins, tasks started or finished, and new messages; each kind can be switched off.
- **My day** on the project desktop: clock in/out and your own tasks.
- **Chats** — per task, per worker, per contact — with text, voice notes, photos, video, files, replies and reactions.
- **Undo** for a few seconds after any delete. Lists export to CSV; workers and tasks can be imported from CSV.
- **Archive** a finished project from its settings; it leaves the home desktop and the comparison but keeps its data.
- **Working calendar** per project (rest days, standard shift) in Project settings; all date and cost maths follows it.

### Roles

| | Manager | Foreman | Worker |
| --- | --- | --- | --- |
| Create projects, accounts, positions | yes | no | no |
| Budget, subcontractors, receipts, to-do, AI analyst, project settings | yes | no | no |
| See money: costs, pay rates, payroll, labour cost, rental prices, spend | yes | no | no |
| Team, materials, equipment, contacts, documents, meetings, quality, dashboard | yes | yes | no |
| Edit the schedule | yes | yes | no |
| Write the daily log, keep safety records, edit or delete any issue | yes | yes | no |
| Own tasks, time clock, drawings, calendar; raise issues, report hazards, read the daily log | yes | yes | yes |

## Run

```bash
npm install
npm run dev
```

With no configuration the app runs in **local mode**: data is stored in this browser and starts with demo
content in the language chosen at first launch. Demo accounts are listed on the sign-in screen (password `demo`).
Local mode is a single-browser demo: its sign-in and role limits are not real security.

`npm run build` produces the production build, which registers a service worker so the app can be installed
and opened offline.

## Tests

```bash
npm test          # calculations: payroll, lost days, forecast, subcontracts, roles
tests/db/run.sh   # database access rules (needs DATABASE_URL of an EMPTY test database)
npm run test:e2e  # every screen in Russian and Hebrew, desktop and phone: accessibility (axe, WCAG 2 AA),
                  # text direction, no sideways scrolling; and that only the manager sees money
```

The end-to-end tests build the app and run it in local mode. The first time, run `npx playwright install chromium`
(or set `CHROME_PATH` to an installed Chrome). GitHub Actions runs both on every pull request.

## Cloud sync (optional, not yet tested against a live project)

1. Create a Supabase project and run `supabase/schema.sql` in the SQL editor.
2. Copy `.env.example` to `.env.local` and fill in the project URL and anon key.
3. Create a Supabase Auth user for each row in the `users` table (same email).
4. Restart the app; Settings → "Load demo data" adds sample content.

Access rules live in the database (row level security), not only in the app: nothing is readable with the anon
key alone; foremen and workers see only the projects they are on; budget, expenses, change orders, client
statements and subcontracts are manager-only; workers write only what they do on site. The header of
`supabase/schema.sql` lists the rules and one known gap (rate and cost columns inside shared tables).
`tests/db/run.sh` checks them against an empty PostgreSQL database; CI runs it on every pull request.

## AI features (optional)

Receipt reading and the AI analyst's written conclusions call Claude through the Supabase Edge Function in
`supabase/functions/ai`, so the API key never reaches the browser:

```bash
supabase secrets set ANTHROPIC_API_KEY=...
supabase functions deploy ai
```

Without it the app still works: receipts are typed in by hand and the analyst page shows computed statistics only.

## Working without a connection (cloud mode)

The app keeps a copy of the last data it loaded in this browser. With no signal it opens from that copy, and
changes (clock-ins, task progress, issues, anything else) are saved on the device and sent in order once the
connection is back; a cloud icon in the top bar shows how many are waiting (tap it to send now). If the server
refuses a change sent later (for example the person lost access meanwhile), a message says so. Signing out
clears the copy and anything unsent, after a warning. Photos, drawings and voice notes still need a connection.

## Files

Drawings, recordings and photos are stored in the browser (IndexedDB) in local mode and in the Supabase Storage
bucket `files` in cloud mode. JSON backups contain data only, not these files.

## Estimates to check against your own rules

- **Labour cost of a task:** hours between start and finish × each worker's hourly rate, using the time clock, or the project's standard shift when there is no entry.
- **Payroll:** hours above the project's standard shift in a day count as overtime — the first 2 at 125%, the rest at 150%.
- **Handover forecast:** project length ÷ (actual progress ÷ planned progress).
- **Lost day:** tasks not finished and ending on or after that date end later by the lost working days; tasks not yet started also start later. The handover date itself is not changed.
- **Subcontract, due now:** contract sum × completion − retention − payments made. Retention stays held until you release it.
- **Client statement:** task value = planned cost (working days × daily cost) + the markup you enter; each statement bills only progress not billed before.
