// Leadership agenda app (/agenda/): storage, sign-in, and the meeting calendar.
// No npm dependencies, like the rest of netlify/.
//
// Storage: the PRIVATE R2 bucket (R2_PRIVATE_BUCKET), under a prefix:
//   agenda/            production site
//   agenda-test/       deploy previews and branch deploys (so testing never touches real data)
//   AGENDA_PREFIX      overrides both;  AGENDA_LOCAL_DIR stores files on disk instead (local dev)
// Which one is decided per request from Netlify's context.deploy.context (see setDeployContext);
// process.env.CONTEXT is a build-time variable and is NOT set when a function runs.
// Data saved before Dec 2026 lives under agenda-preview/ (the first launch used that prefix by
// mistake); production reads it from there until each file is saved again under agenda/.
// Two objects:
//   state.json   {rev, docs: {"items/abc": {...}, "config/meeting": {...}, ...}}  what the app shows
//   users.json   {users: [...]}  team members, PIN hashes, invite tokens. Never sent to the browser.
//
// Optional settings (Netlify environment variables):
//   AGENDA_SCRIPT_URL, AGENDA_SCRIPT_SECRET   the church Google Apps Script (apps-script/Agenda.gs)
//                                             that sends email and writes the schedule sheet.
//                                             Without them, invites are copy-a-link and no email goes out.
//   AGENDA_SECRET                             signs sign-in cookies (falls back to a key derived
//                                             from R2_SECRET_ACCESS_KEY)

import { createHash, createHmac, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { presign, privateBucket, HttpError } from "./shared.mjs";

const env = n => process.env[n] || "";

let deployContext = "";
export const setDeployContext = (c) => { deployContext = c || ""; };
const isProduction = () => (deployContext || env("CONTEXT")) === "production";
export const prefix = () => env("AGENDA_PREFIX") || (isProduction() ? "agenda/" : "agenda-test/");
const LEGACY_PREFIX = "agenda-preview/";

// ---------- object storage (R2, or local files for development) ----------

async function getObj(name) {
  const key = prefix() + name;
  if (env("AGENDA_LOCAL_DIR")) {
    try {
      const raw = await fs.readFile(path.join(env("AGENDA_LOCAL_DIR"), key), "utf8");
      return { data: JSON.parse(raw), etag: createHash("md5").update(raw).digest("hex") };
    } catch (e) { if (e.code === "ENOENT") return null; throw e; }
  }
  // identity: R2 gzips these on the fly and then returns a weak ETag (W/"…"), which If-Match
  // never accepts, so every save after the first would fail. Uncompressed reads get a strong ETag.
  const res = await fetch(presign("GET", key, { bucket: privateBucket(), expires: 60 }), { headers: { "accept-encoding": "identity" } });
  if (res.status === 404) {
    if (!isProduction() || env("AGENDA_PREFIX")) return null;
    // not yet moved: read the copy saved under the old prefix; the next save writes it under agenda/
    const old = await fetch(presign("GET", LEGACY_PREFIX + name, { bucket: privateBucket(), expires: 60 }));
    if (!old.ok) return null;
    return { data: await old.json(), etag: null };
  }
  if (!res.ok) throw new Error(`Agenda read ${key} failed: ${res.status}`);
  return { data: await res.json(), etag: res.headers.get("etag") };
}

// Returns false if someone else wrote first (etag mismatch), so the caller can retry.
async function putObj(name, data, etag) {
  const key = prefix() + name;
  const body = JSON.stringify(data);
  if (env("AGENDA_LOCAL_DIR")) {
    const file = path.join(env("AGENDA_LOCAL_DIR"), key);
    await fs.mkdir(path.dirname(file), { recursive: true });
    if (etag) {
      try { const cur = await fs.readFile(file, "utf8"); if (createHash("md5").update(cur).digest("hex") !== etag) return false; }
      catch (e) { if (e.code !== "ENOENT") throw e; }
    }
    await fs.writeFile(file, body);
    return true;
  }
  const headers = { "content-type": "application/json" };
  if (etag) headers["if-match"] = etag; else headers["if-none-match"] = "*";
  const res = await fetch(presign("PUT", key, { bucket: privateBucket(), expires: 60 }), { method: "PUT", headers, body });
  if (res.status === 412) return false;
  if (!res.ok) throw new Error(`Agenda write ${key} failed: ${res.status} ${(await res.text()).slice(0, 200)}`);
  return true;
}

// Read-modify-write with retry, so two people saving at once don't erase each other.
async function change(name, init, fn) {
  for (let i = 0; i < 6; i++) {
    const cur = await getObj(name);
    const data = cur ? cur.data : init();
    const result = await fn(data);
    if (await putObj(name, data, cur && cur.etag)) return { data, result };
    await new Promise(r => setTimeout(r, 80 + Math.random() * 200));
  }
  throw new HttpError(409, "Someone else was saving at the same moment. Please try again.");
}

// ---------- the team (users.json) ----------

const SEED_TEAM = ["Cris Geiser", "Brendan Miller", "Austin Miller", "Larry Troyer", "Matt Miller", "Brandon Yoder"];
const newId = () => "u" + randomBytes(6).toString("hex");
const initUsers = () => ({ users: SEED_TEAM.map(name => ({ id: newId(), name, email: "", admin: name === "Austin Miller", ver: 1 })) });

// Access rule: everyone on the leadership team is a full admin; anyone else (staff and helpers)
// gets only the pages an admin ticks for them. `admin` is kept in step with `leader` here.
const withRoles = d => { for (const u of d.users || []) u.admin = u.leader !== false; return d; };
export async function readUsers() { return withRoles((await getObj("users.json"))?.data || initUsers()); }
export const changeUsers = fn => change("users.json", initUsers, async d => { withRoles(d); const r = await fn(d); withRoles(d); return r; });

// Pages a person can open. Admins get every page; others get the ones ticked on the Team tab.
// People added before pages existed were all leadership-team members, so they keep Meetings.
// "records" = every Records tab; "rec-<tab>" = just that tab (for staff).
export const REC_TABS = ["sched", "people", "offices", "reorg", "baptism", "dedication", "ss"];
export const PAGES = ["meetings", "docs", "calendar", "birthdays", "services", "org", "records", "bulletin", ...REC_TABS.map(t => "rec-" + t)];
export const pagesOf = u => u.admin ? PAGES.slice() : (Array.isArray(u.pages) ? u.pages.filter(p => PAGES.includes(p)) : ["meetings"]);
export const can = (u, page) => pagesOf(u).includes(page);
export const canRec = (u, tab) => can(u, "records") || can(u, "rec-" + tab);
export const anyRec = u => can(u, "records") || REC_TABS.some(t => can(u, "rec-" + t));
// On the leadership team (shows in attendance, roles and name dropdowns). Default yes for older entries.
export const isLeader = u => u.leader !== false;
export const leaderNames = users => users.filter(isLeader).map(u => u.name);

// What the app may see about each person. Emails only for admins.
export const publicTeam = (users, forAdmin) => users.map(u => ({
  id: u.id, name: u.name, admin: !!u.admin, leader: isLeader(u), pages: pagesOf(u),
  ...(forAdmin ? { email: u.email || "", invitedAt: u.invitedAt || null, joinedAt: u.joinedAt || null, hasPin: !!u.pinHash } : {}),
}));

// ---------- PINs ----------

export function checkPinFormat(pin) {
  if (!/^\d{4,6}$/.test(String(pin || ""))) throw new HttpError(400, "Your PIN needs to be 4 to 6 digits.");
  return String(pin);
}
export function setPin(u, pin) {
  u.pinSalt = randomBytes(16).toString("hex");
  u.pinHash = scryptSync(pin, u.pinSalt, 32).toString("hex");
  u.fails = 0; u.lockedUntil = 0;
}
export function pinMatches(u, pin) {
  if (!u.pinHash) return false;
  const a = scryptSync(String(pin), u.pinSalt, 32), b = Buffer.from(u.pinHash, "hex");
  return a.length === b.length && timingSafeEqual(a, b);
}

// ---------- invite links ----------

const hashToken = t => createHash("sha256").update(t).digest("hex");
export function newInvite(u) {
  const token = randomBytes(18).toString("base64url");
  u.invite = { hash: hashToken(token), exp: Date.now() + 14 * 86400000 };
  u.invitedAt = Date.now();
  return token;
}
export const findByInvite = (users, token) => {
  const h = hashToken(String(token || ""));
  return users.find(u => u.invite && u.invite.hash === h && u.invite.exp > Date.now()) || null;
};

// ---------- sign-in cookie (stays signed in; renewed whenever the app is used) ----------

export const SESSION_DAYS = 30;
const COOKIE = "mz_agenda";
const secret = () => createHash("sha256").update("mz-agenda-session|" + (env("AGENDA_SECRET") || env("R2_SECRET_ACCESS_KEY") || (env("AGENDA_LOCAL_DIR") ? "local-dev" : ""))).digest();
const sign = s => createHmac("sha256", secret()).update(s).digest("base64url");

export function sessionCookie(u, secure) {
  if (!env("AGENDA_SECRET") && !env("R2_SECRET_ACCESS_KEY") && !env("AGENDA_LOCAL_DIR")) throw new HttpError(500, "Sign-in isn't set up yet.");
  const payload = Buffer.from(JSON.stringify({ u: u.id, v: u.ver || 1, exp: Date.now() + SESSION_DAYS * 86400000 })).toString("base64url");
  return `${COOKIE}=${payload}.${sign(payload)}; Path=/; Max-Age=${SESSION_DAYS * 86400}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
}
export const clearCookie = secure => `${COOKIE}=; Path=/; Max-Age=0; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;

// Returns {user, renew} or null. Removing someone (or bumping ver) ends their sessions at once.
export function readSession(req, users) {
  const m = /(?:^|;\s*)mz_agenda=([^;]+)/.exec(req.headers.get("cookie") || "");
  if (!m) return null;
  const [payload, sig] = m[1].split(".");
  if (!payload || !sig) return null;
  const good = Buffer.from(sign(payload)), given = Buffer.from(sig);
  if (good.length !== given.length || !timingSafeEqual(good, given)) return null;
  let s; try { s = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")); } catch { return null; }
  if (!s || s.exp < Date.now()) return null;
  const user = users.find(u => u.id === s.u && (u.ver || 1) === s.v);
  if (!user) return null;
  return { user, renew: s.exp - Date.now() < (SESSION_DAYS - 1) * 86400000 };
}

// Private leadership-calendar link: one per person, signed, and dead once they're removed,
// taken off the leadership team, or their sign-ins are reset (ver bumped).
export const calToken = u => sign(`lcal|${u.id}|${u.ver || 1}`).slice(0, 32);
export function calTokenOk(u, k) {
  const good = Buffer.from(calToken(u)), given = Buffer.from(String(k || ""));
  return good.length === given.length && timingSafeEqual(good, given);
}

// ---------- shared app data (state.json) ----------

const initState = () => ({ rev: 0, docs: {
  "config/meeting": { location: "Church", regularTime: "19:00", chairman: "Austin Miller", minutes: "Austin Miller", leaders: SEED_TEAM.slice() },
} });
// ---------- meeting groups ----------
// Every meeting belongs to a group. "leadership" is built in (its settings are config/meeting);
// the rest are groups/<id>: {name, short, chairman, minutes, members[names], attendance "check"|"count",
// schedule {on, week, weekday, time, location, from "YYYY-MM", until "YYYY-MM"}, overrides{ym:{…}},
// extras[{id,title,date,time,location}], archived}. Items and to-dos say their group in `meeting`,
// minutes (past/) in `type`, and each group has its own live meeting, live/<group id>.
// Leaders see every group; anyone else sees only the groups they're in (member, chairman or minutes).
export const gidOf = v => String(v || "leadership");
export const groupList = docs => Object.entries(docs).filter(([k]) => k.startsWith("groups/")).map(([k, g]) => ({ id: k.slice(7), ...g }));
// officeMembers: kept in step with the "Current Offices" tab when the group follows an office (g.office).
// A seat held as "Kenlyn & Marysue" gives first names only; those match anyone with that first name.
export const inGroup = (g, name) => !!g && !!name && ([g.chairman, g.minutes, ...(Array.isArray(g.members) ? g.members : []), ...(Array.isArray(g.officeMembers) ? g.officeMembers : [])].includes(name)
  || (Array.isArray(g.officeMembers) && g.officeMembers.some(m => !/\s/.test(m) && m.toLowerCase() === String(name).split(/\s+/)[0].toLowerCase())));
// "Joe & Elsie Miller" -> Joe Miller, Elsie Miller; "Kenlyn & Marysue" -> Kenlyn, Marysue; empty seats -> none
const seatVacant = n => !String(n || "").trim() || /\b(emp?ty|emtpy|vacant)\b|till needed/i.test(n);
export function seatNames(occ) {
  if (seatVacant(occ)) return [];
  const parts = String(occ).split(/\s*(?:&|\band\b|,|\/)\s*/i).map(x => x.replace(/\s+/g, " ").trim()).filter(Boolean);
  const last = parts.length > 1 && /\s/.test(parts[parts.length - 1]) ? parts[parts.length - 1].split(" ").slice(1).join(" ") : "";
  return parts.map(x => /\s/.test(x) || !last ? x : `${x} ${last}`);
}
export const officePeople = (offices, office) => [...new Set((offices || []).filter(r => normOffice(r.office) === normOffice(office)).flatMap(r => seatNames(r.occupant)))];
// After Current Offices is read fresh: groups that follow an office get that office's people.
export async function syncOfficeGroups(offices) {
  const want = {};
  for (const g of groupList((await readState()).docs)) if (g.office) {
    const people = officePeople(offices, g.office);
    if (JSON.stringify(people) !== JSON.stringify(g.officeMembers || [])) want[g.id] = people;
  }
  if (Object.keys(want).length) await changeState(s => { for (const [id, people] of Object.entries(want)) if (s.docs["groups/" + id]) s.docs["groups/" + id].officeMembers = people; });
}
export const myGroups = (me, docs) => isLeader(me) ? ["leadership", ...groupList(docs).map(g => g.id)] : groupList(docs).filter(g => inGroup(g, me.name)).map(g => g.id);
export const groupName = (docs, gid) => gid === "leadership" ? "Leadership meeting" : docs["groups/" + gid]?.name || "Meeting";

// One time: members and men's meetings (once fixed kinds) become groups the leadership team is in,
// their one-off dates move into the group, and the single live meeting moves to live/<group>.
// ---------- Org chart ----------
// The church structure, one doc per office: org/<id> = { title, level, parent, line, color, seats, people, order }.
// config/org holds the levels (bands) in order. Seeded once from the church's 2026 leadership flow chart.
export const ORG_LEVELS = [
  { id: "acc", name: "Accountability" }, { id: "lead", name: "Leadership team" },
  { id: "elected", name: "Elected offices" }, { id: "volunteer", name: "Volunteer/Delegated positions" }];
const ORG_SEED = [
  // id, title, level, parent, line, color, seats, people
  ["overseer", "Overseer", "acc", "", "solid", "tan", 1, []],
  ["lead-pastor", "Lead Pastor", "lead", "overseer", "solid", "cream", 1, ["Brendan Miller"]],
  ["assoc-cris", "Associate Pastor", "lead", "lead-pastor", "dashed", "cream", 1, ["Cris Geiser"]],
  ["assoc-brandon", "Associate Pastor", "lead", "lead-pastor", "dashed", "cream", 1, ["Brandon Yoder"]],
  ["funeral", "Funeral Coordinator", "elected", "lead-pastor", "solid", "cream", 2, []],
  ["assoc-austin", "Associate Pastor", "lead", "lead-pastor", "dashed", "cream", 1, ["Austin Miller"]],
  ["elder", "Elder", "lead", "lead-pastor", "dashed", "green", 1, ["Larry Troyer"]],
  ["deacon", "Deacon", "lead", "lead-pastor", "dashed", "pink", 1, ["Matt Miller"]],
  ["ss-super", "Sunday School Superintendent", "elected", "assoc-cris", "solid", "cream", 1, []],
  ["ss-teachers", "Sunday School Teachers", "elected", "ss-super", "solid", "cream", 1, []],
  ["youth", "Youth Sponsor", "elected", "assoc-brandon", "solid", "cream", 1, []],
  ["worship", "Worship Leader", "elected", "assoc-austin", "solid", "cream", 1, []],
  ["song", "Song Leader", "elected", "worship", "solid", "cream", 1, []],
  ["choir", "Children's Choir", "volunteer", "worship", "solid", "cream", 1, []],
  ["mission", "Mission Board", "elected", "assoc-austin", "solid", "cream", 1, []],
  ["social", "Social Events Committee", "elected", "elder", "solid", "green", 2, []],
  ["usher", "Usher", "elected", "elder", "solid", "green", 1, []],
  ["greeter", "Greeter", "elected", "usher", "solid", "green", 1, []],
  ["sound", "Sound Tech", "elected", "elder", "solid", "green", 1, []],
  ["bulletin", "Bulletin Editor", "volunteer", "elder", "solid", "green", 1, []],
  ["food", "Food Committee", "elected", "deacon", "solid", "pink", 2, []],
  ["trustees", "Trustees", "elected", "deacon", "solid", "pink", 2, []],
  ["mowing", "Mowing", "volunteer", "trustees", "solid", "pink", 1, []],
  ["cleaners", "Cleaners", "volunteer", "trustees", "solid", "pink", 1, []],
  ["treasurer", "Treasurer/Secretary", "volunteer", "deacon", "solid", "pink", 1, []],
];
export function seedOrg(s) {
  if (s.docs["config/org"]) return;
  const now = Date.now();
  ORG_SEED.forEach(([id, title, level, parent, line, color, seats, people], i) => {
    if (!s.docs["org/" + id]) s.docs["org/" + id] = { title, level, parent, line, color, seats, people, order: i, createdAt: now };
  });
  s.docs["config/org"] = { levels: ORG_LEVELS, seededAt: now };
}

// Which spreadsheet rows fill each starting office. links: rows of the "Current Offices" tab
// ([office, seat], seat 1-based, 0 = every row with that office); duties: a "Job Descriptions" column.
const ORG_SHEET_SEED = {
  "lead-pastor": [[["Lead Pastor", 0]], "Lead Pastor"],
  "assoc-austin": [[["Associate Pastor", 0]], "Associate Pastor"],
  "assoc-brandon": [[["Licensed Pastor", 1]], ""],
  "assoc-cris": [[["Licensed Pastor", 2]], ""],
  "elder": [[["Elder", 0]], "Senior Elder"],
  "deacon": [[["Deacon/Treasurer", 0]], "Deacon"],
  "treasurer": [[], "Treasure/Secretary"],
  "worship": [[["Worship Leader", 0]], "Worship Leader"],
  "ss-super": [[["Sunday School Superintendent", 0]], "Sunday School Superintendent"],
  "ss-teachers": [[["Men's Adult SS", 0], ["Ladies Adult SS", 0], ["Youth (16+)", 0], ["Intermediate SS ages 11-15", 0], ["Junior SS ages 7-10", 0], ["Primary SS ages 5-6", 0], ["Preschool SS ages 3-4", 0]], ""],
  "youth": [[["Youth Sponsor", 0]], "Youth Sponsor"],
  "mission": [[["Mission Board", 0]], "Mission Board"],
  "trustees": [[["Trustee", 0]], "Trustee"],
  "usher": [[["Head Usher", 0]], "Head Usher"],
  "greeter": [[["Greeter", 0]], "Greeter"],
  "song": [[["Song Leader", 0]], ""],
  "food": [[["Food Committee", 0]], "Food Committee"],
  "social": [[["Social Events Committee", 0]], "Social Events Committee"],
  "funeral": [[["Funeral Coordinator", 0]], "Funeral Coordinators"],
  "sound": [[["Sound Tech", 0]], ""],
  "bulletin": [[["Bulletin Editor", 0]], ""],
};
// Once: point the starting offices at their spreadsheet rows (only offices not linked yet).
export function linkOrgSheet(s) {
  const c = s.docs["config/org"];
  if (!c || c.sheetLinked) return false;
  for (const [id, [links, duties]] of Object.entries(ORG_SHEET_SEED)) {
    const o = s.docs["org/" + id];
    if (!o || o.links || o.dutiesFrom) continue;
    o.links = links.map(([office, seat]) => ({ office, seat }));
    o.dutiesFrom = duties;
  }
  c.sheetLinked = Date.now();
  return true;
}

// ---------- org chart: names and duties from the spreadsheet (read only) ----------
// The same rules are in js/orgchart.js (MZOrg.applySheet) for the admin page; keep them alike.
const normOffice = (t) => String(t || "").toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim();
const vacant = (n) => !String(n || "").trim() || /\b(emp?ty|emtpy|vacant)\b|till needed/i.test(n);
const termOf = (r) => { const e = String(r.expires || "").trim(); return e && !/^[-–—]+$/.test(e) ? "Term ends " + e : ""; };
export function applyOrgSheet(offices, sheet) {
  if (!sheet || !sheet.offices) return offices;
  return offices.map((o) => {
    const out = { ...o };
    const links = Array.isArray(o.links) ? o.links.filter((l) => l && l.office) : [];
    if (links.length) {
      const people = [], labels = [], terms = [];
      for (const l of links) {
        let rows = sheet.offices.filter((r) => normOffice(r.office) === normOffice(l.office));
        if (+l.seat > 0) rows = rows.slice(+l.seat - 1, +l.seat);
        for (const r of rows) { const open = vacant(r.occupant); people.push(open ? "" : r.occupant); labels.push(links.length > 1 ? r.office : ""); terms.push(open ? "" : termOf(r)); }
      }
      out.people = people; out.seats = Math.max(1, people.length); out.labels = labels.some(Boolean) ? labels : undefined; out.terms = terms.some(Boolean) ? terms : undefined; out.fromSheet = true;
    }
    if (o.dutiesFrom) {
      out.duties = (sheet.jobs || []).filter((j) => normOffice(j.office) === normOffice(o.dutiesFrom)).flatMap((j) => j.duties);
      out.dutiesFromSheet = true;
    }
    return out;
  });
}
// The two tabs, read through the church script and kept for 5 minutes so the website stays quick.
export async function orgSheet(force) {
  const cached = await getObj("org-sheet.json").catch(() => null);
  const c = cached?.data;
  if (c && !force && Date.now() - c.at < 5 * 60e3) return c;
  if (!scriptReady()) return c || null;
  const r = await callScript({ kind: "org-sheet" }).catch((e) => ({ ok: false, error: e.message }));
  if (!r || !r.ok) return c ? { ...c, stale: true, error: r?.error } : { error: r?.error || "Couldn't read the spreadsheet." };
  const fresh = { at: Date.now(), offices: r.offices || [], jobs: r.jobs || [] };
  await putObj("org-sheet.json", fresh).catch(() => {});
  await syncOfficeGroups(fresh.offices).catch(e => console.error("office groups:", e.message));
  return fresh;
}

// Write one office's duties to the "Job Descriptions" tab (the only org chart write to the sheet).
// Keeps a log of what the column held before, so a mistake can be put back by hand.
// Sunday schedule changes (the year tabs), newest first: {at, by, year, date, col, before, after, wasStruck}
export async function logSchedule(by, year, changed) {
  if (!changed || !changed.length) return;
  await change("sched-log.json", () => ({ entries: [] }), (log) => {
    log.entries = [...changed.map(c => ({ at: Date.now(), by: by || "", year, ...c })), ...(log.entries || [])].slice(0, 500);
  }).catch((e) => console.error("schedule log:", e.message));
}
// Reorganization (twice a year): the organizer's marks per round, kept by the app (the sheet holds the offices).
// {rounds: {"2026-12": {seats: {"<office>|<occupant>": {status: "open"|"stay"|"skip", note, include}}, form: {url, at, by}}},
//  star: {"<office>": true}  (non-members can fill it), intro: "the form's opening text"}
export const REORG_STAR = ["Trustee", "Trustees", "Usher", "Head Usher", "Greeter", "Song Leader", "Food Committee", "Sound Tech"];
export async function reorgData() { return (await getObj("reorg.json"))?.data || { rounds: {}, star: Object.fromEntries(REORG_STAR.map(o => [o, true])), intro: "" }; }
export const changeReorg = fn => change("reorg.json", () => ({ rounds: {}, star: Object.fromEntries(REORG_STAR.map(o => [o, true])), intro: "" }), fn);
// Bulletin page: what was sent each week. {sends: [{at, by, date, subscribers, printer, website}]}
// Sunday School (Records): {overrides: {"<name>": "<class office>" | "none"}, extras, flow: "quarterly"|"yearly", yearStart: "MM-DD"}
export async function ssData() { return { overrides: {}, extras: 2, flow: "quarterly", yearStart: "09-01", ...((await getObj("sunday-school.json"))?.data || {}) }; }
export const changeSS = fn => change("sunday-school.json", () => ({ overrides: {}, extras: 2, flow: "quarterly", yearStart: "09-01" }), fn);
// The age-based classes on Current Offices: an office whose name has "3-4" or "16+" (Men's/Ladies' adult classes have none).
export function ssClasses(offices) {
  const out = [];
  for (const r of offices || []) {
    const t = String(r.office || ""), m = /(\d{1,2})\s*[-–]\s*(\d{1,2})/.exec(t), plus = /(\d{1,2})\s*\+/.exec(t);
    if (!m && !plus) continue;
    let c = out.find(x => x.office === t);
    if (!c) out.push(c = { office: t, min: m ? +m[1] : +plus[1], max: m ? +m[2] : null, teachers: [] });
    for (const n of seatNames(r.occupant)) if (!c.teachers.includes(n)) c.teachers.push(n);
  }
  return out.sort((a, b) => a.min - b.min);
}
export async function bulletinData() { return (await getObj("bulletin.json"))?.data || { sends: [] }; }
// Which parts of the bulletin go on the public website (Access page). Defaults = the church's
// Oct 2026 decision: the order of service only, never the right side or the offering amount.
export const WEB_FIELDS = [
  { key: "Moderator", label: "Moderator", group: "Order of service", def: true },
  { key: "Prayer & Praise", label: "Prayer & Praise", group: "Order of service", def: true },
  { key: "Message", label: "Message", group: "Order of service", def: true },
  { key: "Offering", label: "Offering (which fund)", group: "Order of service", def: true },
  { key: "Host Family", label: "Host Family", group: "Order of service", def: true },
  { key: "Kingdom Family Prayer Focus", label: "Kingdom Family Prayer Focus", group: "Order of service", def: true },
  { key: "sunday_school", label: "Sunday School teachers", group: "Order of service", def: true },
  { key: "next", label: "Next Sunday (the same lines, for next week)", group: "Order of service", def: true },
  { key: "offering_amount", label: "Last Sunday's offering amount", group: "Other parts", def: false },
  { key: "dates", label: "Dates to Remember", group: "Other parts", def: false },
  { key: "announcements", label: "Announcements", group: "Other parts", def: false },
  { key: "birthdays", label: "Birthdays & anniversaries", group: "Other parts", def: false, warn: "Shows names with birth dates and years to anyone on the internet." },
];
export async function webFields() {
  const w = (await bulletinData()).web || {};
  return Object.fromEntries(WEB_FIELDS.map(f => [f.key, typeof w[f.key] === "boolean" ? w[f.key] : f.def]));
}
// Keeps only the ticked parts of one bulletin entry (data/bulletins.json shape).
export function filterBulletin(b, web) {
  const svc = list => (list || []).filter(([k]) => web[k] !== false || !WEB_FIELDS.some(f => f.key === k));
  const out = { date: b.date, service: svc(b.service), sunday_school: web.sunday_school ? b.sunday_school || [] : [] };
  out.next = web.next && b.next ? { date: b.next.date || "", service: svc(b.next.service), sunday_school: web.sunday_school ? b.next.sunday_school || [] : [] } : { date: "", service: [], sunday_school: [] };
  if (web.offering_amount && b.offering_amount) out.offering_amount = b.offering_amount;
  if (web.dates && b.dates?.length) out.dates = b.dates;
  if (web.announcements && b.announcements?.length) out.announcements = b.announcements;
  if (web.birthdays && b.birthdays?.length) out.birthdays = b.birthdays;
  return out;
}
export const changeBulletin = fn => change("bulletin.json", () => ({ sends: [] }), fn);
export async function scheduleLog() { return ((await getObj("sched-log.json"))?.data?.entries) || []; }

export async function setOrgDuties({ office, title, create, duties, by }) {
  const r = await callScript({ kind: "org-duties-set", office, title, create, duties });
  if (!r || !r.ok) throw new HttpError(502, "Couldn't save to the spreadsheet: " + ((r && (r.error || (r.skipped && "the church script isn't set up"))) || "no answer"));
  await change("org-duties-log.json", () => ({ entries: [] }), (log) => {
    log.entries = [{ at: Date.now(), by: by || "", heading: r.heading, before: r.before || [], after: r.duties || [] }, ...(log.entries || [])].slice(0, 300);
  }).catch((e) => console.error("duties log:", e.message));
  // update the cached copy so the chart shows it right away
  const cur = (await getObj("org-sheet.json").catch(() => null))?.data;
  if (cur && cur.jobs) {
    const n = (t) => String(t || "").toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim();
    const j = cur.jobs.find((x) => n(x.office) === n(r.office));
    if (j) j.duties = r.duties; else cur.jobs.push({ heading: r.heading, office: r.office, holder: "", duties: r.duties });
    await putObj("org-sheet.json", cur).catch(() => {});
  }
  return { office: r.office, heading: r.heading, duties: r.duties, sheet: cur || null };
}

export function migrateGroups(s, users) {
  if (s.docs["config/groups"]) return;
  const now = Date.now(), m = s.docs["config/meeting"] || {};
  for (const [id, name, short] of [["members", "Members meeting", "Members"], ["mens", "Men's meeting", "Men's"]])
    if (!s.docs["groups/" + id]) s.docs["groups/" + id] = { name, short, chairman: "", minutes: "", members: leaderNames(users), attendance: "count",
      schedule: { on: false, week: 1, weekday: 0, time: "19:00", location: "Church", from: "", until: "" }, overrides: {}, extras: [], createdAt: now };
  if (Array.isArray(m.extras)) {
    for (const x of m.extras) if (x.type && x.type !== "leadership" && s.docs["groups/" + x.type])
      s.docs["groups/" + x.type].extras.push({ id: x.id, title: x.title || "", date: x.date, time: x.time || "19:00", location: x.location || "Church" });
    m.extras = m.extras.filter(x => !x.type || x.type === "leadership");
  }
  const L = s.docs["live/current"];
  if (L) { s.docs["live/" + (L.type && s.docs["groups/" + L.type] ? L.type : "leadership")] = L; delete s.docs["live/current"]; }
  s.docs["config/groups"] = { migratedAt: now };
}

export async function readState() { return (await getObj("state.json"))?.data || initState(); }
export const changeState = fn => change("state.json", initState, async s => { const r = await fn(s); s.rev = (s.rev || 0) + 1; return r; });

// ---------- meeting calendar (same rules as the page): 1st Wednesday, plus one-month changes ----------

const iso = d => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`;
export function firstWednesday(ym) {
  const [y, m] = ym.split("-").map(Number);
  const d = new Date(Date.UTC(y, m - 1, 1));
  d.setUTCDate(1 + ((3 - d.getUTCDay() + 7) % 7));
  return iso(d);
}
// Leadership meetings from `fromIso` on, for the next few months.
export function leadershipMeetings(meeting, fromIso, months = 3) {
  const out = [];
  const [y, m] = fromIso.split("-").map(Number);
  for (let i = 0; i < months; i++) {
    const d = new Date(Date.UTC(y, m - 1 + i, 1));
    const ym = `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
    const o = (meeting.overrides || {})[ym] || {};
    const date = o.date || mainDate(meeting, ym);
    if (!o.skip && date >= fromIso) out.push({ ym, date, time: o.time || meeting.regularTime || "19:00", location: o.location || meeting.location || "Church" });
  }
  return out;
}
// The `week`-th `weekday` of a month (week 1-4, or 5 = the last one; weekday 0 = Sunday).
// The regular meetings' days are settings: config/meeting.week/.weekday (default 1st Wednesday)
// and config/meeting.tuesday.week/.weekday (default 3rd Tuesday).
export function nthWeekday(ym, week, weekday) {
  const [y, m] = ym.split("-").map(Number);
  if (week >= 5) { const d = new Date(Date.UTC(y, m, 0)); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() - weekday + 7) % 7)); return iso(d); }
  const d = new Date(Date.UTC(y, m - 1, 1));
  d.setUTCDate(1 + ((weekday - d.getUTCDay() + 7) % 7) + 7 * (week - 1));
  return iso(d);
}
export const mainDate = (meeting, ym) => nthWeekday(ym, +meeting.week || 1, meeting.weekday ?? 3);
export const todayET = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date()); // yyyy-mm-dd

// ---------- the church Google Apps Script: email + schedule sheet ----------

export const scriptReady = () => !!(env("AGENDA_SCRIPT_URL") && env("AGENDA_SCRIPT_SECRET")) || !!env("AGENDA_FAKE_DRIVE");
export async function callScript(payload) {
  if (!scriptReady()) return { skipped: true };
  if (env("AGENDA_FAKE_DRIVE") && !env("AGENDA_SCRIPT_URL")) { // local development: a stand-in Drive on disk
    const { fakeScript } = await import("./fake-script.mjs");
    try { return await fakeScript(payload); } catch (e) { return { ok: false, error: e.message }; }
  }
  const res = await fetch(env("AGENDA_SCRIPT_URL"), {
    method: "POST", headers: { "content-type": "application/json" }, redirect: "follow",
    body: JSON.stringify({ ...payload, secret: env("AGENDA_SCRIPT_SECRET") }),
  });
  const out = await res.json().catch(() => ({ ok: false, error: `Script answered ${res.status}` }));
  if (!out.ok) console.error("Agenda script error:", out.error || res.status);
  return out;
}
export const sendEmail = (to, subject, body) => to ? callScript({ kind: "email", to, subject, body }) : Promise.resolve({ skipped: true });
