// LOCAL DEVELOPMENT ONLY: stands in for the church Apps Script (apps-script/Agenda.gs) so the
// admin page can be tried without touching the real Google Drive. Turned on by AGENDA_FAKE_DRIVE,
// a folder on disk laid out like the church Drive:  <dir>/Mt Zion House of Prayer/...
// A "*.gdoc.txt" file stands for a Google Doc (its text). Emails are only printed to the console.
import { promises as fs } from "node:fs";
import path from "node:path";

const ROOT = "Mt Zion House of Prayer", MINUTES = "Meeting Minutes", SAVED = "Saved from the app";
const base = () => process.env.AGENDA_FAKE_DRIVE;
const idOf = rel => Buffer.from(rel).toString("base64url");
const relOf = id => Buffer.from(id, "base64url").toString("utf8");
const abs = rel => {
  const p = path.join(base(), rel);
  if (!p.startsWith(path.join(base(), ROOT))) throw new Error("outside the church documents");
  return p;
};
const mimeOf = n => n.endsWith(".gdoc.txt") ? "application/vnd.google-apps.document" : n.endsWith(".pdf") ? "application/pdf"
  : /\.(jpe?g)$/i.test(n) ? "image/jpeg" : n.endsWith(".png") ? "image/png" : n.endsWith(".docx") ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document" : "text/plain";
const shown = n => n.replace(/\.gdoc\.txt$/, "");
const within = (rel, which) => rel === (which === "minutes" ? `${ROOT}/${MINUTES}` : ROOT) || rel.startsWith((which === "minutes" ? `${ROOT}/${MINUTES}` : ROOT) + "/");

async function info(rel) {
  const st = await fs.stat(abs(rel));
  return { id: idOf(rel), name: shown(path.basename(rel)), mime: mimeOf(rel), size: st.size, modified: st.mtimeMs };
}

// Calendars: <dir>/calendars.json = {events:[{id,title,date,time,endDate,endTime,allDay,location,description,recurring}],
// birthdays:[{id,title,date}]} (a birthday's date is the first one; it repeats every year).
const calFile = () => path.join(base(), "calendars.json");
const calRead = async () => { try { return JSON.parse(await fs.readFile(calFile(), "utf8")); } catch { return { events: [], birthdays: [] }; } };
const calWrite = (c) => fs.writeFile(calFile(), JSON.stringify(c, null, 1));
const newId = () => Math.random().toString(36).slice(2, 12) + "@google.com";
function nextOcc(date, from) { // this year's (or next year's) date for a yearly event
  const md = date.slice(5); let y = +from.slice(0, 4);
  if (`${y}-${md}` < from) y++;
  return `${y}-${md}`;
}
async function fakeCal(req) {
  const k = req.kind, c = await calRead();
  const today = new Date().toISOString().slice(0, 10);
  const weekAgo = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10);
  if (k === "cal-list") {
    const evs = [];
    for (const e of c.events) {
      if (e.recurring) { // weekly, for the stand-in
        for (let d = new Date(e.date + "T12:00:00"); d.toISOString().slice(0, 10) <= req.to; d.setDate(d.getDate() + 7)) {
          const ds = d.toISOString().slice(0, 10); if (ds >= req.from) evs.push({ ...e, date: ds, endDate: ds });
        }
      } else if (e.date <= req.to && (e.endDate || e.date) >= req.from) evs.push(e);
      for (const x of evs) x.link = x.link || "https://calendar.google.com/calendar/r?authuser=mtzhop@gmail.com";
    }
    return { ok: true, events: evs.sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time)) };
  }
  if (k === "cal-save") {
    const e = { id: req.id || newId(), title: req.title, date: req.date, time: req.allDay ? "" : req.time, endDate: req.endDate || req.date,
      endTime: req.allDay ? "" : (req.endTime || req.time), allDay: !!req.allDay, location: req.location || "", description: req.description || "", recurring: false };
    const i = c.events.findIndex(x => x.id === req.id);
    if (req.id && i < 0) throw new Error("That event is gone. It may have been deleted.");
    if (i >= 0 && c.events[i].recurring) throw new Error("This event repeats. Change it in Google Calendar.");
    if (i >= 0) c.events[i] = e; else c.events.push(e);
    await calWrite(c); return { ok: true, event: e };
  }
  if (k === "cal-delete") { c.events = c.events.filter(x => x.id !== req.id); await calWrite(c); return { ok: true }; }
  if (k === "bday-list") {
    const looks = /^.+?\s*[-|,\\]\s*(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+\d{1,2}(st|nd|rd|th)?,?\s*(19|20)\d\d\s*$/i;
    return { ok: true, birthdays: c.birthdays.map(b => ({ id: b.id, title: b.title, date: nextOcc(b.date, weekAgo), recurring: true })),
      misfiled: c.events.filter(e => e.allDay && looks.test(e.title)).map(e => ({ id: e.id, title: e.title, date: e.date, recurring: !!e.recurring })) };
  }
  if (k === "bday-save") {
    const i = c.birthdays.findIndex(x => x.id === req.id);
    if (req.id && i < 0) throw new Error("That entry is gone. It may have been deleted.");
    const b = { id: i >= 0 && c.birthdays[i].date.slice(5) === req.date.slice(5) ? req.id : newId(), title: req.title, date: req.date };
    if (i >= 0) c.birthdays.splice(i, 1);
    c.birthdays.push(b); await calWrite(c); return { ok: true, id: b.id };
  }
  if (k === "bday-delete") { c.birthdays = c.birthdays.filter(x => x.id !== req.id); await calWrite(c); return { ok: true }; }
  if (k === "bday-move") {
    const e = c.events.find(x => x.id === req.id); if (!e) throw new Error("That event is gone. It may have been moved already.");
    const b = { id: newId(), title: req.title || e.title, date: req.date || e.date };
    c.events = c.events.filter(x => x.id !== req.id); c.birthdays.push(b); await calWrite(c); return { ok: true, id: b.id };
  }
  void today;
  throw new Error("unknown kind");
}

const FAKE_JOBS = [["Lead Pastor - Brendan Miller", ["Preaching & Spiritual Guidance", "Baby Dedication"]], ["Senior Elder - Larry", ["Record Keeping - Baptism, Baby Dedication"]],
      ["Deacon - Matt", ["Chair Finance Committee (Elders, Trustees, Mission Board)"]], ["Sunday School Superintendent - Cris Geiser", ["Implement Sunday School Vision and Curriculum"]],
      ["Trustee - Ben Miller", ["Administer/delegate maintenance to the building"]]]
      .map(([heading, duties]) => ({ heading, office: heading.split(" - ")[0], holder: heading.split(" - ").slice(1).join(" - "), duties }));

export async function fakeScript(req) {
  const k = req.kind;
  if (k.startsWith("cal-") || k.startsWith("bday-")) return fakeCal(req);
  if (k === "email") { console.log(`[fake email] to ${req.to}: ${req.subject}\n${req.body}`); return { ok: true }; }
  if (k === "schedule") { console.log("[fake schedule]", req.rows?.length, "rows"); return { ok: true, written: [], missing: [] }; }
  if (k === "drive-list") {
    const rel = req.folderId ? relOf(req.folderId) : ROOT;
    if (!within(rel, "docs")) throw new Error("outside");
    const ents = await fs.readdir(abs(rel), { withFileTypes: true });
    const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
    const folders = ents.filter(e => e.isDirectory()).map(e => ({ id: idOf(`${rel}/${e.name}`), name: e.name })).sort(byName);
    const files = (await Promise.all(ents.filter(e => e.isFile() && !e.name.startsWith(".")).map(e => info(`${rel}/${e.name}`)))).sort(byName);
    const parts = rel.split("/");
    const pathList = parts.slice(1, -1).map((n, i) => ({ id: idOf(parts.slice(0, i + 2).join("/")), name: n }));
    return { ok: true, folder: { id: idOf(rel), name: parts.at(-1), isRoot: rel === ROOT }, path: rel === ROOT ? [] : pathList, folders, files };
  }
  if (k === "drive-search") {
    const q = String(req.q || "").toLowerCase(), out = [];
    async function walk(rel) {
      for (const e of await fs.readdir(abs(rel), { withFileTypes: true })) {
        const r = `${rel}/${e.name}`;
        if (e.isDirectory()) await walk(r);
        else if (shown(e.name).toLowerCase().includes(q)) out.push({ ...(await info(r)), path: rel.split("/").slice(1) });
      }
    }
    if (q) await walk(ROOT);
    return { ok: true, files: out.slice(0, 30) };
  }
  if (k === "drive-file") {
    const rel = relOf(req.fileId);
    if (!within(rel, req.root)) throw new Error("outside");
    const buf = await fs.readFile(abs(rel));
    const gdoc = rel.endsWith(".gdoc.txt");
    return { ok: true, name: shown(path.basename(rel)) + (gdoc ? ".txt" : ""), mime: gdoc ? "text/plain" : mimeOf(rel), data: buf.toString("base64") };
  }
  if (k === "drive-upload") {
    const rel = req.folderId ? relOf(req.folderId) : ROOT;
    const name = String(req.name).replace(/[\\/]/g, "-");
    await fs.writeFile(abs(`${rel}/${name}`), Buffer.from(req.data, "base64"));
    return { ok: true, file: await info(`${rel}/${name}`) };
  }
  if (k === "drive-send") { console.log(`[fake email] ${relOf(req.fileId)} sent to ${req.to} by ${req.by}: ${req.note || ""}`); return { ok: true }; }
  if (k === "minutes-doc") {
    const dir = `${ROOT}/${MINUTES}/${SAVED}/${req.year}`;
    await fs.mkdir(abs(dir), { recursive: true });
    const rel = req.docId ? relOf(req.docId) : `${dir}/${String(req.title).replace(/[\\/]/g, "-")}.gdoc.txt`;
    await fs.writeFile(abs(rel), `${req.title}\n\n${req.text}`);
    return { ok: true, docId: idOf(rel) };
  }
  if (k === "minutes-scan") {
    const out = [];
    async function walk(rel, p) {
      for (const e of await fs.readdir(abs(rel), { withFileTypes: true })) {
        const r = `${rel}/${e.name}`;
        if (e.isDirectory()) { if (e.name !== SAVED) await walk(r, [...p, e.name]); }
        else if (e.name.endsWith(".gdoc.txt") && !/^\s*template\b/i.test(e.name)) out.push({ id: idOf(r), name: shown(e.name), path: p, modified: (await fs.stat(abs(r))).mtimeMs });
      }
    }
    await walk(`${ROOT}/${MINUTES}`, []);
    return { ok: true, docs: out };
  }
  if (k === "minutes-read") {
    return { ok: true, docs: await Promise.all(req.ids.slice(0, 4).map(async id => {
      const rel = relOf(id);
      return { id, name: shown(path.basename(rel)), path: rel.split("/").slice(2, -1), modified: (await fs.stat(abs(rel))).mtimeMs,
        url: "https://docs.google.com/document/d/fake", text: await fs.readFile(abs(rel), "utf8") };
    })) };
  }
  if (k === "org-duties-set") {   // like the real script: only that office's column
    const n = t => String(t || "").toLowerCase().trim();
    let j = FAKE_JOBS.find(x => n(x.office) === n(req.office));
    if (!j) { if (!req.create) return { ok: false, error: `No "${req.office}" column in Job Descriptions.` }; j = { heading: req.title || req.office, office: req.title || req.office, holder: "", duties: [] }; FAKE_JOBS.push(j); }
    const before = j.duties; j.duties = (req.duties || []).map(String);
    return { ok: true, heading: j.heading, office: j.office, before, duties: j.duties };
  }
  if (k === "org-sheet") return { ok: true,   // the real tabs' layout, with test names
    offices: [["Lead Pastor","Brendan Miller"],["Associate Pastor","Austin Miller"],["Licensed Pastor","Brandon Yoder"],["Licensed Pastor","Cris Geiser"],
      ["Deacon/Treasurer","Matt Miller"],["Worship Leader","Jonny Yoder"],["Sunday School Superintendent","Empty till Needed"],["Elder","Larry Troyer"],["Elder","Empty till Needed"],
      ["Mission Board","Emtpy till Needed"],["Mission Board","Kenlyn Miller"],["Trustee","Derek Schrock"],["Trustee","Ben Miller"],["Head Usher","Jensen Troyer"],["Sound Tech","Kenlyn Miller"],
      ["Youth Sponsor","Empty till Needed"],["Youth Sponsor",""],["Greeter","Joe & Elsie Miller"],["Song Leader","Collin Miller"],["Food Committee","Kenlyn & Marysue"],["Food Committee","LaVerne & Sara Eash"],
      ["Social Events Committee","Logan & Aliesha Beachy"],["Social Events Committee","Matt & Londa"],["Funeral Coordinator","LaVerne Eash"],["Funeral Coordinator","Larry Troyer"],["Bulletin Editor","Rebecca Otto"],
      ["Men's Adult SS","Larry Troyer"],["Ladies Adult SS","Marlene Troyer"],["Youth (16+)",""],["Intermediate SS ages 11-15","Logan Beachy"],["Junior SS ages 7-10","Sara Eash"],["Primary SS ages 5-6","Yalonda Miller"],["Preschool SS ages 3-4","Becky Otto"]]
      .map(([office, occupant]) => ({ office, term: "", expires: { "Matt Miller": "June 2031", "Larry Troyer": "June 2027", "Collin Miller": "December 2026", "Brendan Miller": "-" }[occupant] || "", occupant })),
    jobs: FAKE_JOBS };
  if (k.startsWith("sched-") || k.startsWith("tab-")) return fakeSched(req);
  if (k === "people-list") return { ok: true, names: ["Test Attendee One", "Test Attendee Two", "Austin Miller", "Brendan Miller", "Larry Troyer"] };
  return { ok: false, error: "unknown kind" };
}


// Sunday schedule: <dir>/schedule.json = {"2026": {head:[...], rows:[{date, cells:[...], strike:[...]}]}}
// (made on first use with the real tabs' columns and test names). Same rules as the real script.
const schedFile = () => path.join(base(), "schedule.json");
const OFFER = ["Mission Fund", "Pastor's Offering", "General Fund", "Building Fund"], FOOD = ["Blue (1) and Red (2)", "Green (3) and Yellow (4)"];
const HEAD = ["Kingdom Family Prayer Focus", "Moderator", "Message", "Prayer & Praise", "Offering", "Host Family", "Food Groups (Potluck)", "Ladies SS", "Mens SS", "Prayer Meeting Wednesday", "Mowing", "Notes"];
function schedYear(year, prev) {
  const head = HEAD, c = n => head.indexOf(n);
  let off = 0, food = 0;
  if (prev) {
    for (let r = prev.rows.length - 1; r >= 0; r--) { const i = OFFER.indexOf(prev.rows[r].cells[c("Offering")]); if (i >= 0) { off = (i + 1) % 4; break; } }
    for (let r = prev.rows.length - 1; r >= 0; r--) { const v = prev.rows[r].cells[c("Food Groups (Potluck)")].toLowerCase(); if (v) { food = v.startsWith("blue") ? 1 : 0; break; } }
  }
  const rows = [];
  for (let d = new Date(Date.UTC(+year, 0, 1, 12)); d.getUTCFullYear() === +year; d.setUTCDate(d.getUTCDate() + 1)) {
    if (d.getUTCDay() !== 0) continue;
    const cells = head.map(() => ""), m = d.getUTCMonth(), nth = Math.ceil(d.getUTCDate() / 7), n7 = new Date(d); n7.setUTCDate(n7.getUTCDate() + 7);
    if ([2, 5, 7, 10].includes(m) && n7.getUTCMonth() !== m) cells[c("Offering")] = "Pastor's Retreat"; else { cells[c("Offering")] = OFFER[off]; off = (off + 1) % 4; }
    if (nth === 3) { cells[c("Host Family")] = "Potluck"; cells[c("Food Groups (Potluck)")] = FOOD[food]; food = 1 - food; }
    if (m === 2 && nth === 2) cells[c("Notes")] = "Daylight Savings Time begins";
    if (m === 10 && nth === 1) cells[c("Notes")] = "Daylight Savings Time ends";
    rows.push({ date: d.toISOString().slice(0, 10), cells, strike: head.map(() => false) });
  }
  return { head, rows };
}
async function fakeSched(req) {
  let db; try { db = JSON.parse(await fs.readFile(schedFile(), "utf8")); } catch { db = null; }
  if (!db) {
    db = { "2026": schedYear("2026") };
    const names = ["Test Person A", "Test Person B", "Test Person C", "Austin Miller", "Brendan Miller"];
    db["2026"].rows.forEach((r, i) => { r.cells[1] = names[i % 5]; r.cells[2] = names[(i + 2) % 5]; r.cells[0] = `Test Family ${i + 1}`; });
    db["2026"].rows[10].strike[3] = true; db["2026"].rows[10].cells[3] = "Test Person C";
    db["2027"] = schedYear("2027", db["2026"]);
  }
  const save = () => fs.writeFile(schedFile(), JSON.stringify(db));
  const years = Object.keys(db).sort().reverse();
  const TABS = ["Baptism Records", "Baby Dedication Records", "Attendee/Member List", "Current Offices", "Job Descriptions"];
  if (!db._tabs) db._tabs = {
    "Baptism Records": [["Baptism Date", "Name", "Became Member?"], ["8-2003", "Test Person A", "Yes"], ["8-2003", "Test Person B", "Yes"], ["", "", ""], ["9-2012", "Test Person C", ""], ["8/18/2019", "Test Person D", "No"]],
    "Baby Dedication Records": [["Date", "Child", "Parents"], ["5-2020", "Test Baby", "Test Parents"]],
    "Attendee/Member List": [["List is incomplete. Dates will be filled in when the information is acquired.", "", "Border indicates family units", "", "", "", "", ""],
      ["Any character in the date column will cause the member count to increase. Listed alphabetically by father's last name.", "", "", "", "", "", "", ""],
      ["35 Members", "Total Attendees", "", "", "", "", "", ""],
      ["Member - Joined", "Attendee List", "Cell Number", "Home Number", "Email Address", "Home Address", "Birthdate", "Anniversary"],
      ["12-18-2005", "Test Father A", "330-555-0101", "", "a@example.com", "1 Test Rd Utica OH 43080", "11-12-87", "6-6-09"],
      ["", "Test Child A", "", "", "", "", "3-5-15", ""],
      ["2-2010", "Test Father B", "330-555-0102", "740-555-0199", "", "2 Test Rd Utica OH 43080", "2-2-80", ""]],
    "Current Offices": [["Office", "Term", "2026", "Term Expires"], ["Deacon", "6 yrs", "Test Person A", "June 2031"]],
    "Job Descriptions": [["Lead Pastor - Test", "Deacon - Test"], ["", ""], ["- Preaching", "- Charity"]],
  };
  if (req.kind === "tab-read") {
    if (!TABS.includes(req.tab)) return { ok: false, error: "That tab is not open to the app." };
    await save(); return { ok: true, tab: req.tab, cells: db._tabs[req.tab] };
  }
  if (req.kind === "tab-set") {
    if (!TABS.includes(req.tab)) return { ok: false, error: "That tab is not open to the app." };
    const g = db._tabs[req.tab], at = (r, c) => (g[r] && g[r][c]) || "";
    if (req.insertAfter != null) {
      const here = (g[req.insertAfter] || []).join("\t").replace(/\t+$/, "");
      if (here !== String(req.anchor || "").replace(/\t+$/, "")) return { ok: false, conflict: true, conflicts: [{ r: req.insertAfter, c: 0, now: here }] };
      g.splice(req.insertAfter + 1, 0, (g[0] || []).map(() => ""));
    }
    const conflicts = (req.changes || []).filter(ch => at(ch.r, ch.c) !== String(ch.from || "").trim()).map(ch => ({ r: ch.r, c: ch.c, now: at(ch.r, ch.c) }));
    if (conflicts.length) return { ok: false, conflict: true, conflicts };
    const changed = [];
    for (const ch of req.changes || []) {
      const to = String(ch.to || "").trim(), from = at(ch.r, ch.c); if (to === from) continue;
      while (g.length <= ch.r) g.push([]); const w = Math.max(...g.map(r => r.length), ch.c + 1);
      for (const r of g) while (r.length < w) r.push("");
      g[ch.r][ch.c] = to; changed.push({ r: ch.r, c: ch.c, before: from, after: to });
    }
    await save(); return { ok: true, changed };
  }
  if (req.kind === "sched-read") {
    const year = /^\d{4}$/.test(req.year || "") ? req.year : years.includes(String(new Date().getFullYear())) ? String(new Date().getFullYear()) : years[0];
    await save();
    return db[year] ? { ok: true, years, year, head: db[year].head, rows: db[year].rows } : { ok: true, years, year, head: [], rows: [] };
  }
  if (req.kind === "sched-set") {
    const t = db[req.year]; if (!t) return { ok: false, error: `There is no "${req.year}" tab.` };
    const row = t.rows.find(r => r.date === req.date); if (!row) return { ok: false, error: "No row for that Sunday." };
    const conflicts = [], todo = [];
    for (const ch of req.changes || []) {
      const c = t.head.findIndex(h => h.toLowerCase() === String(ch.col).toLowerCase());
      if (c < 0) { conflicts.push({ col: ch.col, now: "(no such column)" }); continue; }
      if (row.cells[c] !== String(ch.from || "").trim()) conflicts.push({ col: ch.col, now: row.cells[c] });
      else todo.push({ c, from: row.cells[c], to: String(ch.to || "").replace(/\s+/g, " ").trim(), struck: row.strike[c], strike: ch.strike });
    }
    if (conflicts.length) return { ok: false, conflict: true, conflicts };
    for (const x of todo) { row.cells[x.c] = x.to; row.strike[x.c] = typeof x.strike === "boolean" ? x.strike : (x.to !== x.from ? false : x.struck); }
    await save();
    return { ok: true, date: req.date, changed: todo.map(x => ({ col: t.head[x.c], before: x.from, after: x.to, wasStruck: x.struck })) };
  }
  if (req.kind === "sched-new-year") {
    if (db[req.year]) return { ok: false, error: `There is already a "${req.year}" tab.` };
    const prev = db[String(+req.year - 1)]; if (!prev) return { ok: false, error: `There is no "${+req.year - 1}" tab to start from.` };
    db[req.year] = schedYear(req.year, prev); await save();
    return { ok: true, year: req.year, sundays: db[req.year].rows.length };
  }
  return { ok: false, error: "unknown" };
}
