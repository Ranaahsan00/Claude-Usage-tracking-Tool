# Claude Usage Tracker

Ye ek desktop app hai jo team ke har laptop par chalti hai aur batati hai ke shared Claude plan **kaun, kis model se, kab aur kitna** use kar raha hai. Ye Claude Code ke terminal aur Claude Desktop app, dono ka usage track karti hai.

- Har laptop har **10 second** baad naya usage server par bhejta hai (system tray se, chupchaap).
- Owner ko ek **dashboard** milta hai: kis ne sab se zyada use kiya, kis din, kaun sa model (Fable / Opus / Sonnet / Haiku), total ka kitna %, chats ke naam, aur ye ke session local tha ya cloud.
- **Backend free hai:** Supabase ka free plan (Postgres). Isay setup karne mein lagbhag 10 minute lagte hain.
- **Kisi bhi Claude account ke saath chalti hai:** jo account laptop par login ho, usage usi ke naam par record hota hai. Agar account badal dein to tracker khud naya account pakar leta hai, kuch dobara setup nahi karna parta. Dashboard par account ke hisaab se filter bhi kar sakte hain.

---

## 1. Kya track hota hai aur kya nahi (pehle ye parh lein)

| Source | Kya milta hai |
|---|---|
| **Claude Desktop → Code tab (local sessions)** | Har API call ka model, tokens, time aur project folder (chat ka naam/title nahi) |
| **Claude Code terminal (`claude`)** | Upar wala sab kuch |
| **Desktop → Code tab (cloud sessions)** | Title, model aur time (agar desktop app ne list kiya ho). Tokens local nahi hote, is liye "n/a" dikhega |
| **Har prompt ka waqt** | Har message bhejne ka exact time (sirf time, text nahi), aur us ke baad har model response ka time aur tokens |
| **Limit hits** | Jab bhi kisi ko "limit reached" aaya: kaun, kab, kaun si limit |
| **Plan limits %** | 5-hour aur weekly %. Agar kisi laptop par terminal mein `claude` login ho to **har minute live reading** aati hai. Warna Claude Desktop ki apni reading use hoti hai, jo sirf tab update hoti hai jab koi *Settings → Usage* kholta hai. Do readings ke darmiyan dashboard usage se **andaza (≈)** lagata rehta hai |
| **Normal Chat tab / claude.ai website / mobile** | ❌ Ye data laptop par save hi nahi hota. Ye sirf plan-limit % mein nazar aata hai |

**Chat ka content aur chat ke naam (titles) kabhi upload nahi hote.** Sirf model, project folder ka naam, time (har prompt ka bhi) aur token counts jaate hain.

**"Limit used" kya hai?** Plan fixed hai, is liye dashboard par koi $ amount nahi dikhta. Har response ko model ke hisaab se wazan diya jata hai (Fable, Opus se taqreeban 2× bhaari hai, to Fable ki ek ghanta ki chat limit ko 2× tez khaati hai), aur phir use **ek weekly limit ke %** mein dikhaya jata hai. Ye wazan raw tokens se kahin behtar batata hai ke limit kitni khatam hui. Dashboard par "Limit used" aur "Tokens" ke darmiyan switch kar sakte hain. Wazan Supabase ki `model_prices` table se aata hai.

---

## 2. Backend setup (sirf ek dafa, owner kare)

1. <https://supabase.com> par free account banayein → **New project**. Region apne qareeb wala chunein (masalan Mumbai ya Singapore) aur database password mazboot rakhein.
2. **SQL Editor** kholein → [`supabase/schema.sql`](supabase/schema.sql) ka poora text paste karein → **Run**. (Baad mein app update karein to isay dobara chalana bhi safe hai.)
3. **Authentication → Sign In / Providers** mein **"Allow new users to sign up" OFF** kar dein.
4. **Authentication → Users → Add user → Create new user**: apna email aur mazboot password dein, aur "Auto Confirm User" tick karein.
5. SQL Editor mein ye chalayein (apna email daal kar):
   ```sql
   insert into public.admins (user_id) select id from auth.users where email = 'aapka@email.com';
   ```
6. **Project Settings → API Keys** se do cheezein copy karein: **Project URL** aur **Publishable key** (purane projects mein ise `anon` key kehte hain).

> Publishable key public hoti hai, isay share karna safe hai. **`service_role` / secret key kabhi kisi ko na dein aur app mein bhi na daalein.**

---

## 3. App install karna

Installer: `dist\Claude Usage Tracker Setup 1.6.0.exe` (isay kaise banana hai, neeche section 7 mein hai).

- Installer **poore computer ke liye** install hota hai (Program Files). Is liye install karte waqt **ek dafa admin password / UAC "Yes"** maanga jata hai. Ye step aap khud karein.
- Publisher: **Wixpa Products** (installer ki properties, "Apps & features" aur app ke andar yahi naam aata hai).
- Installer abhi code-signing certificate ke baghair hai, is liye Windows "SmartScreen" aur UAC par "Unknown publisher" likha aa sakta hai. Wahan **More info → Run anyway** dabayein. UAC par bhi "Verified publisher: Wixpa Products" dikhwane ke liye ek code-signing certificate (OV/EV) lena hoga. Wo mil jaye to build mein laga dena 5 minute ka kaam hai.

### Owner ke laptop par
1. Install karein → **Owner / admin** wale hisse mein Project URL, Publishable key, email aur password daalein → **Sign in**.
2. Agar aap khud bhi Claude use karte hain: **This computer → Track this computer too**.

### Har employee ke liye (token bhejne ki zaroorat nahi)
1. Employee ke laptop par app install karein aur kholein.
2. Employee **apna naam** likhe → **Request access**. Screen par "Waiting for approval" aa jayega.
3. Aap ke dashboard mein **Team & devices → Join requests** mein request aa jati hai (sidebar mein laal badge bhi dikhta hai). Naam theek karna ho to wahin badal dein → **Approve**.
4. Approve karte hi employee ka laptop **khud connect** ho jata hai (10 second ke andar) aur purani history upload hona shuru ho jati hai.

- Installer mein aap ke server ka address (`build/team.json`: Project URL + publishable key) pehle se shamil hai, is liye employee ko kuch paste nahi karna parta. Isme koi secret nahi hai, aur har laptop ko phir bhi aap ka approval chahiye.
- Agar kisi ne baghair `team.json` wala installer chalaya ho: **Team & devices → Team code** copy karke de dein. Wo ek dafa paste karega, phir naam likh kar request bhejega.
- Nayi requests band karni hon to **Allow new requests** ka tick hata dein.
- Purana tareeqa (setup code) bhi chalta hai: **Add & get setup code**, aur employee screen par "I have a setup code from the admin".

Install hote hi laptop ki **purani history bhi upload** ho jati hai. Claude Code apne transcripts default taur par ~30 din tak rakhta hai, is liye pichle hafton ka data bhi aa jata hai. Yani jo is hafte Fable use kar raha tha, wo foran nazar aa jayega.

---

## 4. Dashboard

- **Weekly limit · (account)** card: har Claude account ka alag. Misal: account ka 50% use hua hai to har banday ka hissa is tarah dikhta hai: *Umair ≈ 12% of 50%*. Jo hissa kisi tracked laptop ka nahi, wo **"Not tracked"** row mein aata hai: aise laptops jin par tracker install nahi, ya Chat tab / claude.ai / phone. Ye hamesha us account ke apne weekly reset se ab tak ka hisaab hai.
  - Ye kaise pata chalta hai: jis account ka saara use track ho raha ho, us se maloom hota hai ke kitna use = 1% limit. Same plan ki limit same hoti hai, is liye baqi accounts par bhi wahi hisaab lagta hai. Jitna % is se zyada hai, wo "Not tracked" hai.
- **Who used the most:** agar kai accounts hain to har account ka alag group banta hai, aur share usi account ke andar 100% mein se hota hai (alag accounts ki limits alag hoti hain, is liye unhein mila kar % nikalna ghalat hota).
- **When people use Claude:** har banday ka ghante-wise heat map. Office hours ke bahar wale ghante shaded hain, aur aakhri column batata hai ke kitna use office hours ke bahar hua.
- **Usage by day**, **Model mix**, **Models per person** charts.
- **Sessions** tab: har session ka project, type (Desktop Local / Cloud / Terminal), models, limit used, shuru aur aakhri waqt, prompts ki ginti, aur ek chhoti 24-ghante ki patti jis mein raat wale ghante laal hote hain. "Off-hours only" tick karke sirf raat/chhutti wale sessions dekhein.
- **Session par click karein:** us chat ka poora timeline khulta hai. Har prompt ka din aur time (seconds tak), us ke baad kitne model responses aaye, kaun sa model, kitne tokens aur weekly limit ka kitna %. Row par click karein to har response alag alag dikhta hai. Office hours ke bahar wale prompts "off-hours" se mark hote hain.
- **Claude accounts seen → Remove:** kisi purane Claude account ko hata dein. Us ki saved limit readings aur us account ka saara usage, sessions aur prompt times delete ho jaate hain (wapas nahi aate). Agar koi laptop abhi bhi wohi account use kar raha ho to agli sync par wo dobara nazar aa jayega.
- **Settings → Colours:** 6 color schemes: Teal & green (default), Ocean blue, Sunset, Royal purple & gold, Crimson olive & white, Graphite & lime. Sidebar ke neeche saal aur mahine par click karke poore mahine ka data dekhein.
- **Settings → Office hours:** apne office ka waqt aur chhutti ke din (Sat/Sun) set karein.
- **Limit hits:** kis ko kab limit lagi.
- **Team & devices:** laptops online/offline, kis ka account login hai, kitna data abhi upload hona baqi hai, aur **Live limit %** (kya ye laptop har minute exact limit parh raha hai). Yahan se naya code bana sakte hain, rename, revoke ya delete kar sakte hain.

### Har account ki limit har minute exact kaise aaye
Exact live % sirf tab aata hai jab us account par kisi ek tracked laptop ka **terminal (Claude Code)** login ho. Us laptop par ek dafa:
```powershell
claude
```
phir `/login` likh kar wahi account chunein jo Claude Desktop mein hai. Team tab mein us laptop ka **Live limit %** "live" ho jayega. Agar "sign-in expired" aaye to terminal mein `claude` ek dafa dobara chala dein.

Jab tak live reading nahi hoti, card par **≈** wala andaza dikhta hai: aakhri asli reading + us ke baad ka usage, aur ye har 10 second mein update hota hai.

Dashboard khula ho to har 10 second mein refresh hota hai.

### Hamesha on (employee isay band ya logout nahi kar sakta)

Setup code lagne ke baad laptop "locked" ho jata hai. Ye protections us waqt tak rehti hain jab tak app **uninstall** na ki jaye:

| Employee kya kare | Kya hota hai |
|---|---|
| Window band kare | App tray mein chalti rehti hai |
| Tray menu se band karna chahe | Quit ka option hi nahi hai |
| Dusra setup code lagaye / disconnect kare | Block. Ye sirf admin login se ho sakta hai |
| "Start with Windows" off kare (Task Manager → Startup apps) | App har 10 minute mein isay khud wapas on kar deti hai |
| Task Manager se process kill kare | Watchdog task **2 minute ke andar** app dobara chala deta hai |
| App ka settings folder delete kare | App Windows-encrypted backup se khud dobara connect ho jati hai |
| Laptop restart kare / sign in kare | App sign-in par khud chal jati hai |
| Internet band ho | Usage laptop par jama hota rehta hai. **Internet aate hi** (aur sleep se uthte hi) foran upload hota hai |

- **Watchdog** Windows Task Scheduler mein *"Claude Usage Tracker"* naam ka task hai. Installer isay **sab users ke liye admin rights ke saath** banata hai. Agar employee ka Windows account **standard (non-admin)** hai to wo na isay delete kar sakta hai na disable, aur na hi app uninstall kar sakta hai.
- Uninstall karne par task aur app dono khud hat jaate hain.
- Dashboard ke **Team & devices** tab mein har laptop ki **Protection** dikhti hai: `protected` (sab theek), `user-level` (admin ke baghair install hua tha), `weak` (kuch band kiya gaya hai).

> ⚠️ **Zaroori:** agar employee ka Windows account **administrator** hai to wo kuch bhi band kar sakta hai, kyunki admin Windows par sab kuch kar sakta hai. Poori tarah lock karne ke liye employees ko **standard user** account dein aur admin password sirf aap ke paas rahe.

Agar laptop phir bhi kisi tarah band rahe to dashboard par woh **offline** dikhega. Jab app dobara chalegi to beech ka sara usage khud upload ho jayega, kyunki data laptop ki Claude transcript files se parha jata hai. Usage chhupane ka sirf ek tareeqa hai ke koi Claude ki transcript files delete kar de, lekin aisi surat mein bhi plan-limit % mein farq nazar aa jata hai.

> Achha tareeqa yahi hai ke employees ko bata dein ke company ke Claude account ka usage track hota hai (sirf waqt aur numbers track hote hain, chat ka content ya naam nahi).

---

## 4b. Mac aur Linux

Saare installers isi Windows computer par ban jate hain:
```powershell
npm run dist:all
```
`dist\` mein ye files banti hain:

| File | Kis ke liye |
|---|---|
| `Claude Usage Tracker Setup 1.6.0.exe` | Windows 10/11 |
| `Claude-Usage-Tracker-1.6.0-mac-arm64.zip` | Mac Apple Silicon (M1, M2, M3, M4…) |
| `Claude-Usage-Tracker-1.6.0-mac-x64.zip` | Mac Intel |
| `claude-usage-tracker_1.6.0_amd64.deb` | Ubuntu, Debian, Linux Mint, Pop!_OS, Zorin… |
| `claude-usage-tracker-1.6.0-linux-x64.tar.gz` | Baqi Linux (Fedora, Arch, openSUSE…) |

### Mac (macOS 13 Ventura aur naye: 14 Sonoma, 15 Sequoia, 26 Tahoe)
Mac ka kaunsa zip chahiye: **Apple menu → About This Mac**. "Chip: Apple M…" ho to `arm64`, "Processor: Intel" ho to `x64`.

1. Zip ko Mac par copy karein aur double-click se kholein (folder ban jayega).
2. **Install Claude Usage Tracker.command** par double-click karein.
   - Mac kahega ke file verify nahi ho sakti (app App Store se nahi hai):
     - macOS 15 Sequoia / 26: **System Settings → Privacy & Security** → neeche **Open Anyway** → confirm.
     - macOS 13–14: file par **right-click → Open → Open**.
3. Terminal khulega aur ek dafa Mac ka password maangega. Script app ko `/Applications` mein daalti hai, Mac par hi sign karti hai, aur "always on" sab users ke liye laga deti hai.
4. App menu bar (upar, ghari ke paas) mein aa jati hai. Employee naam likhe → **Request access** → aap approve karein.

Uninstall: `/Applications/Claude Usage Tracker.app/Contents/Resources/Uninstall Claude Usage Tracker.command`.

Mac par Claude Code apna login Keychain mein rakhta hai aur ye app Keychain nahi parhti. Is liye Mac par limit % "≈ estimate" se aata hai. Usage, prompts aur sessions poori tarah track hote hain.

> Agar kabhi Apple Developer ID ($99/saal) le lein to `npm run dist:mac` (Mac par) signed + notarized `.pkg/.dmg` bana deta hai, phir "Open Anyway" wala step khatam ho jata hai. Baghair Mac ke ye GitHub Actions (`.github/workflows/build.yml`) se bhi ban sakta hai.

### Linux
- **Ubuntu / Debian:** `.deb` par double-click (Software Center se Install), ya Terminal mein:
  ```bash
  sudo apt install ./claude-usage-tracker_1.6.0_amd64.deb
  ```
- **Baqi distros:**
  ```bash
  tar xzf claude-usage-tracker-1.6.0-linux-x64.tar.gz
  cd claude-usage-tracker-1.6.0-linux-x64
  sudo ./install.sh
  ```
- Install ke baad app menu mein "Claude Usage Tracker" aa jati hai. Har user ke login par khud chalti hai (`/etc/xdg/autostart`), aur band ho jaye to systemd timer 2 minute mein wapas chala deta hai.
- Uninstall: `sudo apt remove claude-usage-tracker`, ya tar.gz wale folder mein `sudo ./uninstall.sh`.
- Linux par Claude Desktop ka official version nahi hai, is liye wahan zyada tar terminal wala **Claude Code** track hota hai. Agar koi Linux Claude Desktop build (`~/.config/Claude`) ho to wo bhi track ho jati hai.

---

## 5. Naya version install karna (update)

1. Pehle **Supabase → SQL Editor** mein naya [`supabase/schema.sql`](supabase/schema.sql) poora paste karke **Run** karein. Purana data safe rehta hai. (Join requests wala feature isi se chalta hai.)
2. Phir har laptop par naya installer chalayein (admin password chahiye). Setup code dobara nahi daalna parta, laptop khud dobara connect ho jata hai.
3. Update ke baad har laptop apni purani history se prompts ke times bhi ek dafa khud upload kar deta hai.

---

## 6. Free tier ke hisaab

- 6 laptops × har 10 second = roz lagbhag 52 hazaar choti requests. Supabase free plan mein requests ki koi had nahi hai.
- Database: ek API call taqreeban 400 bytes leti hai. 6 heavy users ka 6 mahine ka data bhi 500 MB ki free limit se kaafi kam rehta hai. Purana data saaf karne ke liye (masalan 180 din se purana), SQL Editor mein ye chalayein:
  ```sql
  select public.prune_old_data(180);
  ```
  Ya **Database → Extensions** mein `pg_cron` ON karke isay roz khud chalne ke liye schedule kar dein:
  ```sql
  select cron.schedule('cut-prune', '17 3 * * *', $$select public.prune_old_data(180)$$);
  ```
- Free projects 7 din tak bilkul use na hon to pause ho jate hain. Laptops har 10 second mein data bhejte rehte hain, is liye ye masla nahi aayega.

---

## 7. Developer notes

```powershell
npm install
npm start            # app chalayein (dev mode)
npm test             # end-to-end test: asli Postgres (PGlite) + mock Supabase + is laptop ka data
npm run dry-run      # sirf is laptop ka data parh kar summary dikhaye, upload na kare
npm run demo         # dashboard ka demo data ke saath browser preview (http://localhost:5179)
npm run dist         # Windows installer bana kar dist\ folder mein rakhe
```

Structure:

```
supabase/schema.sql      tables, security (RLS + hashed device tokens), ingest + admin functions
src/agent/collector.js   ~/.claude/projects/**.jsonl + Claude Desktop metadata incrementally parhta hai
src/agent/worker.js      background process: har 10 s scan → outbox (crash-safe) → upload
src/main/                Electron main: tray, encrypted settings (Windows DPAPI), admin API
src/main/guard.js        always-on: auto-start, watchdog task, encrypted setup backup
build/watchdog.ps1       registers the scheduled task; build/installer.nsh: installer/uninstaller steps
src/renderer/            dashboard UI (Chart.js)
scripts/                 tests, mock server, demo server, icon generator
```

### Security
- Har table par Row Level Security ON hai aur koi policy nahi. Is liye public key se koi bhi table directly na parh sakta hai na likh sakta hai.
- Har laptop ke paas apna 256-bit token hai. Server par sirf us ka SHA-256 hash save hota hai. Revoke karte hi laptop ka access foran band ho jata hai.
- Ek laptop sirf apni rows likh sakta hai. Kisi doosre laptop ka data overwrite nahi kar sakta.
- Dashboard ke sab functions check karte hain ke login karne wala `admins` table mein hai.
- Laptop par setup code aur admin login, dono Windows DPAPI (Electron `safeStorage`) se encrypted save hote hain.
- Claude ka login token kabhi parha ya bheja nahi jata. Sirf live limit reading ke liye terminal wala token Anthropic ko hi bheja jata hai, aur use kabhi refresh nahi kiya jata.
