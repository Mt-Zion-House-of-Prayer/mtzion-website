# Mt Zion House of Prayer website — instructions for Claude

Static site for Mt Zion House of Prayer, a Mennonite church at 20875 Clutter Rd,
Utica, OH 43080. Plain HTML/CSS/JS, no build step, hosted on Netlify from GitHub.
The people updating it are NOT coders. Explain changes in plain words, keep edits
small, and always show the result in the preview before committing.

## Hosting

- Code: https://github.com/Mt-Zion-House-of-Prayer/mtzion-website (public — Netlify's
  free plan can't deploy private org repos). Anything committed here is public.
- Live: https://mtzionhouseofprayer.org (since Oct 21, 2026; also mtzionhouseofprayer.netlify.app). Netlify project `mtzionhouseofprayer`,
  in Austin's personal Netlify team). Every push to `main` deploys automatically in
  about a minute — so preview locally first; there is no staging step.
- DNS (Cloudflare): `@` CNAME apex-loadbalancer.netlify.com and `www` CNAME
  mtzionhouseofprayer.netlify.app, both DNS-only (gray cloud) so Netlify's cert works.

## Domain & email

- `mtzionhouseofprayer.org` is registered at **Cloudflare** in the church's name
  (moved from IONOS Oct 2026; auto-renews each Sept; owner contact mtzhop@gmail.com).
  Cloudflare login = "Sign in with GitHub" as the church `mtzhop` GitHub account.
- DNS is in the same Cloudflare account. The website records point at Netlify (see Hosting).
- **Email:** Cloudflare Email Routing (forward-only, free). `admin@` and a catch-all
  (every other address, incl. `donations@`) forward to `mtzhop@gmail.com`. No one
  can *send* as @mtzionhouseofprayer.org — that would need a mailbox service.
  The leftover IONOS DKIM/DMARC/autodiscover CNAMEs are harmless; remove when tidying.
- Cash App uses a separate Gmail (info.mzhop@gmail.com), not the domain.

## Design

The page *format* is modeled on our mother church's site, Gospel Haven
(gospelhavenchurch.com): photo hero, three big tiles (Listen / Bulletin / Visit),
photo + text rows, gray footer. The *identity* is Mt Zion's own: brick red taken
from our building, Marcellus headings that echo the MtZion logo, and our own photos
and wording. Never copy Gospel Haven's text, photos, or logo.

Photos: `images/church.jpg` (hero) and `images/church-building.jpg` (crop) are the
only real Mt Zion photos so far. More photos of people and services would help most.

## Layout

| File | What it is |
|---|---|
| `index.html` | Home: welcome, service times, latest sermon + bulletin, map |
| `visit.html` | Plan a visit / who we are |
| `sermons.html` | Searchable sermon list (filled from `data/sermons.json`) |
| `bulletins.html` | Bulletins by year (filled from `data/bulletins.json`) |
| `beliefs.html` | Statement of Faith (13 points), verbatim from the church's 2023 constitution PDF |
| `constitution.html` | Constitution (Preamble, Articles I–VIII), verbatim, revised 2023 |
| `css/style.css` | All styling. Colors are variables at the top |
| `js/site.js` | Renders the lists. Rarely needs editing |
| `scripts/prune_bulletins.py` | Weekly cleanup of bulletins older than 3 months |

The header and footer are copied into all six public HTML pages. A change to the nav,
address, or service times must be made in **every** page (and the hero/visit text
where times appear). Grep for the old text to find every copy.

## Admin page (sermon + bulletin uploads)

`/admin/` (linked as "Sound" in the footer; `/sound` redirects here) lets volunteers post without Claude:
one shared password (kept in the church's 1Password vault) plus their name, which
is recorded in each commit message.

- `admin/index.html` — the page. Sermon flow: `admin-upload-url` returns a presigned
  link → the browser PUTs the MP3 straight to Cloudflare R2 → `admin-add-sermon`
  adds the entry to `data/sermons.json`. Bulletin PDF upload is retired (`admin-add-bulletin` returns 410). `admin-remove` takes either back off.
- `netlify/functions/*.mjs` + `netlify/lib/shared.mjs` — no npm dependencies.
  Each function commits to GitHub through the API, which triggers a redeploy.
- Settings live in Netlify environment variables (listed at the top of
  `netlify/lib/shared.mjs`), never in the repo. `GITHUB_BRANCH` can point the
  functions at a test branch.
- Test locally: `ADMIN_PASSWORD=x GITHUB_BRANCH=<test-branch> GITHUB_TOKEN=... netlify dev --offline`
  — never test against `main`, every commit there goes live.

## Private sermons (share by link)

Admin page → "Private sermons". Audio AND the list of private sermons live in the
R2 bucket `mtzion-private` (env `R2_PRIVATE_BUCKET`), which has NO public access —
never in GitHub, never on the Sermons page or podcast. The list is
`private/index.json` in that bucket (titles may be sensitive, so not in the repo).
- `admin-private` (password): upload-url, add, list, disable/enable, new-link, remove.
- `private-sermon?t=TOKEN` (public): returns details + a 6-hour presigned audio URL.
- `listen.html?t=TOKEN` is the share page (noindex, no-referrer, robots.txt disallow).
Tokens are 128-bit random. Turning a link off or issuing a new link kills old links
immediately; copied raw audio URLs expire within 6 hours.

## Leadership agenda app (/agenda/)

Linked as "Admin" in the footer (Austin may add more leadership tools here later).

A private app for the leadership team's monthly meeting (also members' and men's meetings):
a running agenda list anyone on the team can add to, to-dos with owners, a step-by-step live
meeting that takes minutes, saved minutes, and a printable handout. Team only: noindex,
robots-disallowed, no-store.

- `agenda/index.html` — the whole app (one file). Talks only to `/api/agenda`.
- `netlify/functions/agenda.mjs` — the API (`config.path = "/api/agenda"`). Sign-in, team admin,
  and `write` (set/update/delete on small documents like `items/<id>`, `todos/<id>`,
  `past/<id>`, `live/current`, `config/meeting`, `config/schedule`). Only admins may write `config/*`.
- `netlify/lib/agenda.mjs` — storage, PINs, invite links, sign-in cookie, meeting calendar.
- `netlify/functions/agenda-reminders.mjs` — daily; 2 days before a leadership meeting it emails
  each person their open to-dos (once per meeting).
- `apps-script/Agenda.gs` — runs in the church Google account; sends email and writes the
  Message/Moderator names into the year tab of Master Information Lists after a leadership
  meeting is adjourned. Setup steps are at the top of the file.

**Data** lives in the PRIVATE R2 bucket: `agenda/` on production, `agenda-test/` on deploy
previews/branch deploys (so testing never touches real data). The prefix comes from
`context.deploy.context` at request time — `process.env.CONTEXT` is build-time only and is unset
in functions. The first launch (Nov 30 2026) saved under `agenda-preview/` by mistake; production
falls back to reading that until each file is re-saved under `agenda/`, then it can be deleted. `state.json` = everything the app
shows; `users.json` = team, PIN hashes (scrypt), invite-token hashes — never sent to the browser.

**Sign-in:** an admin taps Invite on the Team tab → a 14-day link (emailed if the Apps Script is set
up, otherwise copy and text it) → the person chooses a 4–6 digit PIN → a 30-day HttpOnly cookie that
renews whenever they use the app. 5 wrong PINs locks that name for 15 minutes. Removing someone
or sending a new invite ends their sessions at once. First admin sign-in: "Team admin first-time
setup" with the site's ADMIN_PASSWORD. Admins are flagged in users.json (Austin to start).

**Settings (Netlify env):** `AGENDA_SCRIPT_URL` + `AGENDA_SCRIPT_SECRET` turn on email and the
sheet. Optional `AGENDA_SECRET` signs cookies (else derived from `R2_SECRET_ACCESS_KEY`).
Test locally without R2: `AGENDA_LOCAL_DIR=/tmp/agenda ADMIN_PASSWORD=x netlify dev --offline`.

### Admin portal (round 1, Dec 2026)
- `/agenda/` is now the admin portal: a home screen with tiles (`#home`), Meetings (the agenda tabs), Documents (`#docs`), and People & access (`#team`). Calendar, Records, Special services and Org chart show as "coming soon".
- Records (`#records`, page key `records`): the Master Information Lists spreadsheet stays the record. "Sunday schedule" reads a year tab (`sched-read`), writes only changed cells with a from/to conflict check (`sched-set`; a new name un-crosses a crossed-out cell), and starts next year (`sched-new-year`: copy of the year before, every Sunday, offering rotation with Pastor's Retreat on the last Sunday of Mar/Jun/Aug/Nov, potluck + alternating food groups on 3rd Sundays, DST notes). The other tabs (RECORD_TABS: Baptism Records, Baby Dedication Records, Attendee/Member List, Current Offices, Job Descriptions; never Pastor Care or Master Lists) show as a grid: `tab-read`/`tab-set`, one cell at a time, date-like text stored as typed. Every write is logged in `sched-log.json` with Undo. Editing Current Offices by hand here is allowed (Austin chose it); the org chart itself still never writes names.
- **Access (Dec 2026 rule):** everyone on the leadership team (`leader`, default true) is a full admin; `admin` is forced to match `leader` whenever users.json is read or saved (`withRoles` in netlify/lib/agenda.mjs). Staff/helpers (`leader: false`) get only their ticked `pages` (`meetings`, `docs`, `calendar`, `birthdays`). The server enforces it per action. Only leaders fill name dropdowns and get emailed minutes.
- **Layout:** a row of page buttons at the top (Home, Meetings, Documents, Calendar, People). Home is a wall board (needs attention, next meeting, open to-dos, coming up, this week's bulletin birthdays, latest minutes, document search), two columns on wide screens. People (`#team`, admins) is its own page; meeting roles, the Sunday rotation and the minutes email are Meetings › Setup (`#setup`).
- **Documents** go through the church Apps Script (`apps-script/Agenda.gs`): `drive-list`, `drive-search`, `drive-file` (Google files as PDF, 4 MB max), `drive-upload` (4 MB max, the Netlify body limit), `drive-send` (emails a file as an attachment; the address isn't stored). It can only reach inside the "Mt Zion House of Prayer" folder (DOCS_ROOT_ID).
- **Minutes backup:** every saved or edited set of app minutes is written as a Google Doc in Meeting Minutes › Saved from the app › <year> (`backupDocId` on the past doc). **Old minutes import** (admins, Minutes tab): `minutes-scan` lists the Docs under Meeting Minutes, and `minutes-import` reads up to 4 at a time and parses the header into a past doc with `imported: true`, `body`, `sourceDocId` and "Print original".
- **Local testing:** set `AGENDA_FAKE_DRIVE` to a folder laid out like the Drive (`<dir>/Mt Zion House of Prayer/...`, with `*.gdoc.txt` standing in for Docs). `netlify/lib/fake-script.mjs` then answers in place of the Apps Script and prints emails to the console.
- After changing Agenda.gs: paste it into the "Mt Zion Agenda" project (mtzhop), then Deploy › Manage deployments › edit › New version. The URL stays the same. **The website uses the deployment whose ID starts `AKfycbxfr8Wt`** (matching `AGENDA_SCRIPT_URL`; it is now described "Calendar page", earlier "Untitled"), not the one described "Admin portal…". Edit that one and pick New version. Version 5 (Dec 11, 2026) is the loosened birthday check.
- Copying a .gs file to paste: use `LANG=en_US.UTF-8 pbcopy < file`. Plain `pbcopy` garbles non-ASCII (the ♥ in Bulletin.gs). Compare a SHA-256 of the editor text with the file before saving.

### Org chart (Dec 2026)
- Admin page `#org` (page key `org`; staff with it can look, only leaders edit). One doc per office, `org/<id>`: title, level, parent (office id, "" = top), line `solid`|`dashed`, color (cream/green/pink/tan/blue/gray), seats, people (names), duties (list of strings, the job description), order. `config/org` = {levels:[{id,name}]}. Seeded once (`seedOrg`) from the church's 2026 "Leadership Flow Chart" image.
- DUTIES are the one exception: leaders type them on a card or in the edit screen and the app writes that office's column in "Job Descriptions" (script kind `org-duties-set`, action `org-duties`, `setOrgDuties()` in lib; no column → a new one after the last header, named after the office). Every write logs before/after in `org-duties-log.json`. Names/terms in "Current Offices" are never written.
- The spreadsheet is the record; otherwise the chart only READS it: an office's `links` [{office, seat (1-based, 0 = all rows)}] pull names + "Term Expires" from the "Current Offices" tab, and `dutiesFrom` pulls a "Job Descriptions" column (header "Office - Name"). Script kind `org-sheet`; server caches it 5 min in `org-sheet.json` (`orgSheet()`); same fill rules in `applyOrgSheet` (lib) and `MZOrg.applySheet` (js/orgchart.js) — keep them alike. Starting links: `ORG_SHEET_SEED`, applied once (`config/org.sheetLinked`).
- Seat names: dropdown from the "Attendee List" column of the "Attendee/Member List" tab (Apps Script `people-list`, read only, deployed as version 7) plus leaders/team, or typed.
- Public view-only page `org-chart.html` (menu: Beliefs › Org Chart; old /leadership links redirect) reads `GET /api/org-chart` (`netlify/functions/org-chart.mjs`): offices + names only.
- Leaders tap a level name on the chart to rename it, move it, add a role in it, add a level below, or remove it (only when empty). Bands size to their roles.
- Both draw the full chart; phones start shrunk to fit with − / + / Fit and pinch zoom (CSS `zoom`), drag to move.

### Meeting groups (Dec 2026)
- Every meeting belongs to a group. `leadership` is built in (settings stay in config/meeting). Others are `groups/<id>`: name, short, chairman, minutes, members (names), attendance `check`|`count`, schedule {on, week, weekday, time, location, from, until} ("YYYY-MM", for short-term committees), overrides {ym}, extras (one-offs), archived.
- Items and to-dos carry their group in `meeting` (missing = leadership); minutes (`past/`) in `type`. Each group has its own live meeting `live/<group id>` (it used to be one `live/current`), so groups can meet at the same time.
- Access: leaders see every group. Anyone else sees only groups they're in (chairman, minutes or member). The server filters `state` (`docsFor`) and checks every write (`applyOp`). Staff get the Meetings page automatically when they're in a group; the old "Meetings" page tick for staff is ignored.
- Leaders make groups and pick the chairman; the chairman can change members, schedule and one-off dates but not the chairman, and can't delete the group. Group meetings get no calendar feed (by request), only the app schedule.
- One-time move (`migrateGroups`, marker `config/groups`): Members and Men's became groups with the leadership team as members and "count" attendance; their one-off dates moved into the group; `live/current` moved to `live/<group>`. Runs on the first signed-in request after deploy.
- Minutes emails (when on) go to a group's own people; the Monday to-do reminder covers leadership to-dos only.

### Leadership calendar (Dec 2026)
- Not a Google calendar: the site serves its own private iCalendar feed, `/api/leadership-calendar?u=<id>&k=<key>` (netlify/functions/leadership-calendar.mjs + netlify/lib/leadership-ics.mjs). The key is an HMAC of the person's id and `ver` (`calToken` in netlify/lib/agenda.mjs), so it dies when they're removed, taken off leadership, or their sign-ins are reset. Leaders get their link in `state` (`me.calFeed`) and on Calendar › Leadership.
- Meeting days are settings, not code: `config/meeting.week`/`.weekday` (main meeting, default 1st Wednesday = 1/3) and `config/meeting.tuesday.week`/`.weekday` (second meeting, default 3rd Tuesday = 3/2). week 5 = last. `nthWeekday` exists in both netlify/lib/agenda.mjs and agenda/index.html; keep them in step.
- Built from config/meeting: the main meeting's schedule (`regularTime`, `overrides`, `extras`), plus `tuesday` {on, time, title, location} and `tueOverrides` {date, time, location, skip} for the 3rd Tuesday 6 AM meeting (no agenda), plus `levents` for one-off leadership events. Feed covers 2 months back to ~13 ahead.

### Special services (round 3, Dec 2026)
- Page key `services` (its own checkbox for staff). Docs live in state as `services/<id>`; `services/template` is the one editable template new services copy from (BASE_TEMPLATE in agenda/index.html when it doesn't exist yet). A service also has `foodContact`: who on leadership passes the food plans on. People with only `services` get just the `services/*` docs from `state` and can write only those.
- Once a service has a name and date, the server keeps a matching event on the church calendar (effect `svc-cal` in netlify/functions/agenda.mjs; `calEventId` is stored on the doc; deleting the service deletes the event). The event description starts with the line "Special service".
- Bulletin.gs `fillDates_` (run by the Saturday fill) adds those events in the next 6 weeks to the Dates to Remember box, copying the look of the last entry, and takes off the ones it added (Script Property AUTO_DATES) once they're past or changed. Hand-typed entries are never touched. `previewDates()` shows what it would do without editing.

### Calendar page (round 2, Dec 2026)
- `#calendar` screen. Two separate page keys: `calendar` (events + phone help) and `birthdays` (the private birthdays tab; the server checks it on every `bday-*` action). Events = mtzhop's main calendar "Mt Zion Events" (public; ICS `calendar.google.com/calendar/ical/mtzhop%40gmail.com/public/basic.ics`). Birthdays = "Mount Zion Birthdays and Anniversaries" (owned by mtzhop, private, also shared read-only with two members), found by name in both scripts.
- Birthday entries are all-day events repeating yearly, titled `Name | Month D, YYYY` (couples `A ♥ B Last | ...`). The app flags entries whose calendar day doesn't match the title, and all-day events on the PUBLIC events calendar that look like birthdays ("Name - Month D, YYYY"), with a Move button (`bday-move`).
- Agenda.gs kinds: `cal-list`, `cal-save`, `cal-delete` (non-repeating events only), `bday-list`, `bday-save` (a new day of the year deletes and recreates the series), `bday-delete`, `bday-move`.
- Bulletin.gs `fillBulletinFromSheet` also rewrites the lines under "BIRTHDAYS & ANNIVERSARIES" on the right side (♥ becomes &). Week = Sun-Sat BEFORE the bulletin's Sunday (Script property `BIRTHDAY_WEEK` = `after` flips it). `previewBirthdays()` shows the lines without touching the Doc.
- Public page `/calendar` (calendar.html, in the site menu after Bulletins): subscribe buttons + an embedded Google agenda.
- Local testing: the stand-in keeps calendars in `<AGENDA_FAKE_DRIVE>/calendars.json`.

## Podcast

`scripts/build_feed.py` runs on every Netlify deploy and writes `podcast.xml` from
`data/sermons.json` + `data/podcast.json` (show title, owner email, cover art).
Apple Podcasts / Spotify poll that feed. Each sermon's `guid` is its permanent
episode ID — never change or reuse one, or apps re-download/duplicate episodes.
`size` (bytes) and `length` should be set for every entry.

The show already exists on Apple Podcasts (id1484747751, created under WordPress) and
used to read `feeds.feedburner.com/MtZionHouseOfPrayer`, whose source was the old
WordPress feed. `netlify.toml` 301-redirects old feed addresses (`/?feed=...`, `/feed/*`)
to `/podcast.xml`, and the feed carries `<itunes:new-feed-url>` so apps move to it for
good. The 10 episodes Apple already had keep their old WordPress guids
(`https://mtzionhouseofprayer.org/?post_type=wpfc_sermon&p=...`) so they don't duplicate.

"Subscribe: Apple Podcasts · Spotify" links appear on the Sermons page, the home
page's Latest sermon box, and the footer — but only once `apple_url` /
`spotify_url` are filled in `data/podcast.json` (show-level links, not per sermon). Cover art:
`images/podcast-cover.jpg` (3000×3000).

## Common tasks

**Bulletins = order of service only** (church decision, Oct 2026). The website
NEVER shows the right side of the bulletin (announcements, Dates to Remember,
birthdays/anniversaries — a security risk), the "Last Sunday Offering" amount, or
the PDF itself. Each Sunday is one entry at the TOP of `data/bulletins.json`:
`{"date", "service": [[label, value], ...], "sunday_school": [[label, value], ...],
"next": {"date", "service": [...], "sunday_school": [...]}}` — labels as printed
(Moderator, Prayer & Praise, Message, Offering, Host Family, Kingdom Family Prayer
Focus); empty values are hidden. The source bulletin is a Google Doc rendered to a
PDF whose text is all images, so it must be *read*, not text-extracted. Entries
older than 3 months are pruned weekly by `.github/workflows/prune-bulletins.yml`.

**Weekly automation:** `apps-script/Bulletin.gs` runs in the church Google account
(script.google.com, signed in as mtzhop). It builds a bulletin Google Doc whose
left column is real text ("Label | Name" lines), and every Saturday ~8 PM reads
ONLY that left column and POSTs it to `admin-post-bulletin` (admin password in
the script's properties), then emails mtzhop@gmail.com what it posted. Every Saturday ~6 AM,
`fillBulletinFromSheet` fills the bulletin's LEFT side for the coming Sunday from the
"Master Information Lists" spreadsheet (the year tab only, e.g. "2026" — never the
member/baptism/etc. tabs; crossed-out names count as blank) and emails a "review it"
note. A person reviews/edits Saturday; the right side is always manual. The
function rejects unknown labels and dollar amounts. Keep the repo copy of the
script in sync with the one in Google.

**The bulletin Doc is hand-edited by Austin and is the source of truth for its layout.**
The script must never rebuild, restyle, or re-template it: `createBulletinTemplate` is
locked, and the Saturday-morning fill only swaps the names after each "Label |" (and the dates)
in place. Before any script change that depends on the Doc's wording or layout, look at
the LIVE Doc (ask Austin to open it, or read it) rather than trusting the template code
in this repo, which is out of date with his edits.

**Add a sermon:** normally done on the Admin page. By hand: add an entry to
`data/sermons.json` (newest-first) with `date`, `title`, `speaker`, `type`
("Sunday Message"), `passage` (may be ""), `length` ("00:36:23"), `audio` (direct
MP3 URL), `size` (bytes), and a new unique `guid`. Use speaker names exactly as they already appear so the filter
groups them (it's "Chris Geiser", not "Cris").

**Change service times / address:** update all four HTML pages (hero, footer,
visit cards, map links). Times appear as "9:30 AM" and "10:30 AM".

The Statement of Faith and Constitution are the church's official wording — never paraphrase or "improve" them. Source: "Mt Zion Constitution 2023.pdf" in the church Google Drive (Important Documents). If the church revises it, update both pages from the new PDF. The PDF's third part, the member **Guidelines** (dress, TV, etc.), is deliberately NOT on the website (Austin's decision, Oct 2026) — don't add it without asking.

## Rules

- Never commit audio files. Sermon MP3s (~25 MB each) live in Cloudflare R2 and
  are linked by URL.
- Keep it dependency-free: no frameworks, no npm, no build step.
- Preview locally before committing: `python3 -m http.server 8000` in this folder,
  then open http://localhost:8000 (the lists use fetch, so opening the HTML file
  directly won't load them).
- Text marked `<!-- TODO -->` is placeholder copy written before the church
  supplied its own. Replace it with the church's words, don't embellish it.

## Migration status (from the old WordPress site, Oct 2026)

- 251 sermons moved to Cloudflare R2 bucket `mtzion-sermons` (Oct 2026, 7.0 GB,
  byte-for-byte verified). Nothing on the site depends on WordPress any more.
  Audio URLs use the temporary r2.dev address; when the domain's DNS moves to
  Cloudflare, attach `media.mtzionhouseofprayer.org` to the bucket, update
  `MEDIA_BASE_URL` in Netlify, and rewrite the `audio` URLs in sermons.json
  (keep every `guid` unchanged).
- R2 free tier is 10 GB; the archive is 7 GB and grows ~1 GB/year.
- 166 bulletins were imported, then pruned to the last 3 months (see above). The
  full archive still exists on the old WordPress site until it is shut down.
- Old site's About/Watch pages were template filler; no real content to carry over.
