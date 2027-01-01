# Claude Usage Tracker

A desktop app that runs on every laptop in your team and shows **who is using your shared Claude plan, with which model, when, and how much**. It tracks both Claude Code in the terminal and the Claude Desktop app.

- Every laptop sends new usage to the server **every 10 seconds** (quietly, from the system tray).
- The owner gets a **dashboard**: who used the most, on which day, which model (Fable / Opus / Sonnet / Haiku), each person's share of the total, and whether a session was local or in the cloud.
- **The backend is free:** it runs on Supabase's free plan (Postgres). Setup takes about 10 minutes.
- **Works with any Claude account:** usage is recorded under whichever account is signed in on the laptop. If someone switches accounts, the tracker picks up the new one automatically, with no extra setup. You can also filter the dashboard by account.

---

## 1. What is tracked, and what is not (read this first)

| Source | What you get |
|---|---|
| **Claude Desktop → Code tab (local sessions)** | Model, tokens, time and project folder for every API call (not the chat name or title) |
| **Claude Code in the terminal (`claude`)** | Everything above |
| **Claude Desktop → Code tab (cloud sessions)** | Which laptop had the session open, and when. The use itself is an **estimate (≈)**: see "Cloud sessions" below |
| **Every prompt** | The exact time, and the time and tokens of every model response after it. The **text** is saved only after you turn on *Settings → Prompt text* (off by default) |
| **Limit hits** | Every time someone got "limit reached": who, when, and which limit |
| **Plan limits %** | The 5-hour and weekly %. If `claude` is signed in in the terminal on any tracked laptop, you get a **live reading every minute**. Otherwise the app uses Claude Desktop's own reading, which only updates when someone opens *Settings → Usage*. Between two readings the dashboard keeps an **estimate (≈)** based on usage |
| **Normal Chat tab / mobile** | ❌ Nothing about it is saved on the laptop. It only shows up in the plan-limit % as "Not tracked" |
| **claude.ai in a browser** (Windows) | Only that it was in front, and for how long. Never the page title or content |

**Claude's answers, chat names, files and other websites are never uploaded.** Sent are: the model, the project folder name, times, token counts, and, only if you turn it on, what people type in Claude Code.

**Cloud sessions.** They run on Anthropic's servers: no tokens and no text are available to anyone but Anthropic. The Claude desktop app does note in its own log which session is in front, so the tracker knows who had a cloud session open. When an account's % rises by more than the tracked work explains, the difference goes to whoever had one open at that time, marked **cloud ≈**. With two people at the same time it is split by how long each had it open, so treat it as a strong hint, not as proof. A cloud session on a phone or a private computer stays "Not tracked".

**What is "Limit used"?** The plan is fixed-price, so the dashboard shows no dollar amounts. Each response is weighted by its model (Fable is roughly 2× heavier than Opus, so an hour of Fable uses the limit about twice as fast) and shown as a **% of one weekly limit**. This weighting reflects how much of the limit was used far better than raw tokens. You can switch the dashboard between "Limit used" and "Tokens". The weights come from the `model_prices` table in Supabase.

---

## 2. Backend setup (one time, done by the owner)

1. Create a free account at <https://supabase.com> → **New project**. Pick a region close to you (for example Mumbai or Singapore) and choose a strong database password.
2. Open the **SQL Editor** → paste the whole of [`supabase/schema.sql`](supabase/schema.sql) → **Run**. (It is safe to run again later when you update the app.)
3. Under **Authentication → Sign In / Providers**, turn **"Allow new users to sign up" OFF**.
4. Under **Authentication → Users → Add user → Create new user**, enter your email and a strong password, and tick "Auto Confirm User".
5. In the SQL Editor, run this (with your own email):
   ```sql
   insert into public.admins (user_id) select id from auth.users where email = 'you@example.com';
   ```
6. From **Project Settings → API Keys**, copy two things: the **Project URL** and the **Publishable key** (older projects call it the `anon` key).

> The publishable key is public and safe to share. **Never give anyone the `service_role` / secret key, and never put it in the app.**

---

## 3. Installing the app

Installer: `dist\Claude Usage Tracker Setup 1.7.4.exe` (section 7 explains how to build it).

- The installer installs **for the whole computer** (Program Files), so it asks **once for an admin password / UAC "Yes"**. Do this step yourself.
- Publisher: **Wixpa Products** (this name appears in the installer properties, in "Apps & features" and inside the app).
- The installer is not code-signed yet, so Windows SmartScreen and UAC may say "Unknown publisher". Click **More info → Run anyway**. To show "Verified publisher: Wixpa Products" on UAC you need a code-signing certificate (OV/EV). Once you have one, adding it to the build takes about 5 minutes.

### On the owner's laptop
1. Install → in the **Owner / admin** section, enter the Project URL, Publishable key, email and password → **Sign in**.
2. If you use Claude yourself too: **This computer → Track this computer too**.

### For each employee (no token to send)
1. Install the app on the employee's laptop and open it.
2. The employee types **their name** → **Request access**. The screen shows "Waiting for approval".
3. The request appears on your dashboard under **Team & devices → Join requests** (the sidebar also shows a red badge). Fix the name there if needed → **Approve**.
4. As soon as you approve, the employee's laptop **connects by itself** (within 10 seconds) and starts uploading its past history.

- The installer already contains your server address (`build/team.json`: Project URL + publishable key), so employees don't have to paste anything. It holds no secrets, and every laptop still needs your approval.
- If someone ran an installer without `team.json`: copy **Team & devices → Team code** and send it to them. They paste it once, then type their name and send the request.
- To stop new requests, untick **Allow new requests**.
- The older way (setup code) still works: **Add & get setup code**, and on the employee's screen, "I have a setup code from the admin".

Right after install, the laptop also **uploads its past history**. Claude Code keeps its transcripts for about 30 days by default, so you get the previous weeks too. Whoever was using Fable this week shows up right away.

---

## 4. Dashboard

- **Weekly limit · (account)** card, one per Claude account. For example, if 50% of an account's limit is used, each person's part shows as *Oliver ≈ 12% of 50%*, with a **cloud ≈** mark for the part from cloud sessions. Any part that doesn't come from a tracked laptop appears in the **"Not tracked"** row: laptops without the tracker, or the Chat tab / claude.ai / phone. It always covers the time from that account's own weekly reset until now.
  - How this is worked out: every response is weighted by its model. How many % that weight costs is learned from the last 3 weeks of all accounts on the same plan, so hidden use on one account is no longer pushed onto the people who are tracked. A reset in the middle of the week restarts the count.
- **Plan week** counts every Claude account from its own last reset.
- **Who used the most:** with several accounts, each account gets its own group, and shares add up to 100% within that account (different accounts have separate limits, so mixing them into one % would be wrong).
- **When people use Claude:** an hour-by-hour heat map for each person. Hours outside office time are shaded, and the last column shows how much use happened outside office hours.
- **Usage by day**, **Model mix** and **Models per person** charts.
- **Sessions** tab: each session's project, type (Desktop Local / Cloud / Terminal), models, limit used, start and last time, number of prompts, and a small 24-hour strip where night hours are red. Tick "Off-hours only" to see only night and weekend sessions.
- **Click a session** to open that chat's full timeline: the day and time of every prompt (to the second), how many model responses followed, which model, how many tokens and what % of the weekly limit. Click a row to see each response separately. Prompts outside office hours are marked "off-hours".
- **Prompts** tab: everything people typed, newest first, with person, project, model and what it cost. Filter by person or search in the text.
- **Claude accounts seen → Remove:** removes an old Claude account. Its saved limit readings and all of that account's usage, sessions and prompt times are deleted (this cannot be undone). If a laptop is still using that account, it appears again at the next sync.
- **Settings → Colours:** 6 color schemes: Sunset (default), Teal & green, Ocean blue, Royal purple & gold, Crimson olive & white, Graphite & lime. Click a year and month at the bottom of the sidebar to see that whole month.
- **Settings → Office hours:** set your office hours and days off (Sat/Sun).
- **Limit hits:** who hit a limit, and when.
- **Team & devices:** which laptops are online or offline, which account each is signed in with, how much data is still waiting to upload, and **Live limit %** (whether this laptop reads the exact limit every minute). From here you can create a new code, rename, revoke or delete.

### Getting an exact limit reading every minute for each account
The exact live % only comes in when the **terminal (Claude Code)** on at least one tracked laptop is signed in to that account. On that laptop, once:
```powershell
claude
```
then type `/login` and choose the same account that is used in Claude Desktop. In the Team tab, that laptop's **Live limit %** changes to "live". If it says "sign-in expired", run `claude` in the terminal once more.

Until a live reading arrives, the card shows an **≈** estimate: the last real reading plus the usage since then, updated every 10 seconds.

While the dashboard is open, it refreshes every 10 seconds.

### Always on (employees can't close it or sign out)

Once a laptop is connected, it is "locked". These protections stay in place until the app is **uninstalled**:

| If the employee… | What happens |
|---|---|
| Closes the window | The app keeps running in the tray |
| Tries to quit from the tray menu | There is no Quit option |
| Enters a different setup code / disconnects | Blocked. Only an admin sign-in can do this |
| Turns off "Start with Windows" (Task Manager → Startup apps) | The app turns it back on every 10 minutes |
| Kills the process in Task Manager | The watchdog task restarts the app **within 2 minutes** |
| Deletes the app's settings folder | The app reconnects by itself from an encrypted Windows backup |
| Restarts the laptop / signs in | The app starts by itself at sign-in |
| Goes offline | Usage keeps collecting on the laptop and uploads **as soon as the internet is back** (and right after waking from sleep) |

- The **watchdog** is a task called *"Claude Usage Tracker"* in Windows Task Scheduler. The installer creates it **for all users with admin rights**. If the employee's Windows account is **standard (non-admin)**, they can't delete or disable it, and they can't uninstall the app either.
- Uninstalling removes both the task and the app.
- In the dashboard's **Team & devices** tab, each laptop shows its **Protection**: `protected` (all good), `user-level` (installed without admin), `weak` (something has been turned off).

> ⚠️ **Important:** if the employee's Windows account is an **administrator**, they can turn anything off, because an admin can do anything on Windows. To fully lock it down, give employees a **standard user** account and keep the admin password to yourself.

If a laptop still ends up switched off somehow, the dashboard shows it as **offline**. When the app runs again, all usage from the gap uploads by itself, because the data is read from the laptop's Claude transcript files. The only way to hide usage is to delete Claude's transcript files, and even then the difference shows up in the plan-limit %.

> Tell employees that use of the company's Claude accounts is tracked, and what is recorded. Each employee also sees their own share of the weekly limit in their panel.

---

## 4b. Mac and Linux

All installers can be built on this Windows computer:
```powershell
npm run dist:all
```
These files are created in `dist\`:

| File | For |
|---|---|
| `Claude Usage Tracker Setup 1.7.4.exe` | Windows 10/11 |
| `Claude-Usage-Tracker-1.7.4-mac-arm64.zip` | Mac with Apple Silicon (M1, M2, M3, M4…) |
| `Claude-Usage-Tracker-1.7.4-mac-x64.zip` | Mac with Intel |
| `claude-usage-tracker_1.7.4_amd64.deb` | Ubuntu, Debian, Linux Mint, Pop!_OS, Zorin… |
| `claude-usage-tracker-1.7.4-linux-x64.tar.gz` | Other Linux (Fedora, Arch, openSUSE…) |

### Mac (macOS 13 Ventura and newer: 14 Sonoma, 15 Sequoia, 26 Tahoe)
To pick the right zip: **Apple menu → About This Mac**. "Chip: Apple M…" means `arm64`; "Processor: Intel" means `x64`.

1. Copy the zip to the Mac and double-click it to unpack it (a folder appears).
2. Double-click **Install Claude Usage Tracker.command**.
   - macOS will say the file can't be verified (the app isn't from the App Store):
     - macOS 15 Sequoia / 26: **System Settings → Privacy & Security** → scroll down to **Open Anyway** → confirm.
     - macOS 13–14: **right-click the file → Open → Open**.
3. Terminal opens and asks once for the Mac's password. The script puts the app in `/Applications`, signs it on the Mac itself, and turns on "always on" for all users.
4. The app appears in the menu bar (top, next to the clock). The employee types their name → **Request access** → you approve.

Uninstall: `/Applications/Claude Usage Tracker.app/Contents/Resources/Uninstall Claude Usage Tracker.command`.

On Mac, Claude Code keeps its login in the Keychain, and this app doesn't read the Keychain. So on Mac the limit % comes from the "≈ estimate". Usage, prompts and sessions are fully tracked.

> If you get an Apple Developer ID ($99/year), `npm run dist:mac` (on a Mac) builds a signed and notarized `.pkg/.dmg`, and the "Open Anyway" step goes away. It can also be built without a Mac using GitHub Actions (`.github/workflows/build.yml`).

### Linux
- **Ubuntu / Debian:** double-click the `.deb` (installs through Software Center), or in a terminal:
  ```bash
  sudo apt install ./claude-usage-tracker_1.7.4_amd64.deb
  ```
- **Other distributions:**
  ```bash
  tar xzf claude-usage-tracker-1.7.4-linux-x64.tar.gz
  cd claude-usage-tracker-1.7.4-linux-x64
  sudo ./install.sh
  ```
- After install, "Claude Usage Tracker" appears in the app menu. It starts by itself at every user's login (`/etc/xdg/autostart`), and if it gets closed, a systemd timer restarts it within 2 minutes.
- Uninstall: `sudo apt remove claude-usage-tracker`, or `sudo ./uninstall.sh` in the tar.gz folder.
- There is no official Claude Desktop for Linux, so on Linux it mostly tracks **Claude Code** in the terminal. If a Linux build of Claude Desktop is present (`~/.config/Claude`), that is tracked too.

---

## 4c. Phone app (Android, for the owner)

`Claude-Usage-Admin-<version>.apk` is a native Android app (Kotlin) with the same admin dashboard: limits and the weekly split, sessions with their timelines, prompts, join requests (approve / reject), laptops and accounts, and settings (colours, office hours, prompt text, automatic updates). It notifies you about new join requests about every 15 minutes, also when it is closed.

- Install: copy the APK to the phone, open it, allow "install unknown apps", then sign in with the owner email and password. The server is filled in from `build/team.json`.
- The password is not stored; the sign-in is kept encrypted with the phone's keystore until you sign out.
- Build: `node scripts/build-apk.mjs` (JDK 17, Android SDK, Gradle 9). The APK is signed with `build/mobile-release.jks`; keep a copy of it and `build/mobile-release.pass` — a new version installs over the old one only when it is signed with the same key.
- The phone app does not update itself: install a new APK over the old one.
- Test it without your real data: `node scripts/serve-mobile-test.mjs` starts a local test server with a made-up team (emulator address `http://10.0.2.2:54330`, owner@test.local / pw, key `eyJ-test-anon-key`).

## 5. Installing a new version (update)

1. First, in **Supabase → SQL Editor**, paste the whole new [`supabase/schema.sql`](supabase/schema.sql) and click **Run**. Existing data stays safe. (The join-requests feature depends on this step.)
2. Then run the new installer on every laptop (needs the admin password). You don't need to enter the setup code again; the laptop reconnects by itself.
3. After the update, each laptop also uploads prompt times from its past history once, automatically.

---

### Automatic updates (from 1.7)

1.7 has to be installed by hand one last time. After that, new versions arrive by themselves, without an admin password:

- Laptops look for a new version every 5 minutes and install it as soon as Claude has not been used there for 3 minutes (after 6 hours at the latest). The restart takes a few seconds and loses nothing. In **Settings → Automatic updates** you can set a waiting time for employees, pause it, or take a version back.
- Only files signed with your key (`build/update-key.pem`) are accepted. A version that fails to start three times is dropped and the laptop returns to the last good one.
- To send one: raise `version` in `package.json`, then `npm test`, `npm run dist`, `node scripts/publish-update.mjs "what is new" --push`. Files go to the `updates` branch of this repository, which must stay public.
- **Back up `build/update-key.pem` and never share it.** Without it you cannot send updates; anyone who has it could. It is not in git.
- A new Electron version still needs the full installer.

---

## 6. Staying within the free tier

- 6 laptops × every 10 seconds ≈ 52,000 small requests a day. Supabase's free plan has no request limit.
- Database: one API call takes about 400 bytes. Six months of data from 6 heavy users stays well under the 500 MB free limit. To clear old data (for example older than 180 days), run this in the SQL Editor:
  ```sql
  select public.prune_old_data(180);
  ```
  Or turn on `pg_cron` under **Database → Extensions** and schedule it to run daily:
  ```sql
  select cron.schedule('cut-prune', '17 3 * * *', $$select public.prune_old_data(180)$$);
  ```
- Free projects pause after 7 days with no activity. Laptops send data every 10 seconds, so this won't happen.

---

## 7. Developer notes

```powershell
npm install
npm start            # run the app (dev mode)
npm test             # database tests: real Postgres (PGlite) + mock Supabase + this laptop's data
node scripts/e2e-app.mjs   # the whole packed app: prompts, cloud sessions, automatic and broken updates
npm run dry-run      # read this laptop's data and print a summary, without uploading
npm run demo         # preview the dashboard with demo data in a browser (http://localhost:5179)
npm run dist         # build the Windows installer into dist\
```

Structure:

```
supabase/schema.sql      tables, security (RLS + hashed device tokens), ingest + admin functions
src/agent/collector.js   reads ~/.claude/projects/**.jsonl + Claude Desktop metadata incrementally
src/agent/desktoplog.js  finds when a cloud session was open (Claude desktop's own log)
src/agent/redact.js      blanks passwords and keys in prompts before upload
src/boot.js              starts the newest good version; src/main/updater.js fetches signed updates
src/agent/worker.js      background process: scan every 10 s → outbox (crash-safe) → upload
src/main/                Electron main: tray, encrypted settings (Windows DPAPI), admin API
src/main/guard.js        always-on: auto-start, watchdog task, encrypted setup backup
build/watchdog.ps1       registers the scheduled task; build/installer.nsh: installer/uninstaller steps
src/renderer/            dashboard UI (Chart.js)
scripts/                 tests, mock server, demo server, icon generator, build and promo-video scripts
```

### Security
- Row Level Security is on for every table, with no policies. So nobody can read or write any table directly with the public key.
- Each laptop has its own 256-bit token. The server stores only its SHA-256 hash. Revoking a laptop cuts off its access immediately.
- A laptop can only write its own rows. It can't overwrite another laptop's data.
- Every dashboard function checks that the signed-in user is in the `admins` table.
- On the laptop, the setup code and the admin login are both stored encrypted with Windows DPAPI (Electron `safeStorage`).
- Claude's login token is never uploaded anywhere. For the live limit reading only, the terminal's token is sent to Anthropic itself, and it is never refreshed.
