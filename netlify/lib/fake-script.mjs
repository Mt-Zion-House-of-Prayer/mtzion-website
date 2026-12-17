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
      endTime: req.allDay ? "" : (req.endTime || req.time), allDay: !!req.allDay, location: req.location || "", description: req.description || "", recurring: false,
      remember: req.remember != null ? req.remember : ((c.events.find(x => x.id === req.id) || {}).remember || "") };
    const i = c.events.findIndex(x => x.id === req.id);
    if (req.id && i < 0) throw new Error("That event is gone. It may have been deleted.");
    if (i >= 0 && c.events[i].recurring) throw new Error("This event repeats. Change it in Google Calendar.");
    if (i >= 0) c.events[i] = e; else c.events.push(e);
    await calWrite(c); return { ok: true, event: e };
  }
  if (k === "cal-remember") { const e = c.events.find(x => x.id === req.id); if (!e) throw new Error("That event is gone. It may have been deleted."); e.remember = req.remember || ""; await calWrite(c); return { ok: true }; }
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

let FAKE_OFFICES = null;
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
  if (k === "org-sheet" || k === "offices-set") {
    // Current Offices, kept in memory so writes can be tried (term lengths are guesses for testing)
    const offFile = path.join(base(), "offices.json");
    FAKE_OFFICES = await fs.readFile(offFile, "utf8").then(JSON.parse).catch(() => null) || [["Lead Pastor","Brendan Miller"],["Associate Pastor","Austin Miller"],["Licensed Pastor","Brandon Yoder"],["Licensed Pastor","Cris Geiser"],
      ["Deacon/Treasurer","Matt Miller"],["Worship Leader","Jonny Yoder"],["Sunday School Superintendent","Empty till Needed"],["Elder","Larry Troyer"],["Elder","Empty till Needed"],
      ["Mission Board","Emtpy till Needed"],["Mission Board","Kenlyn Miller"],["Trustee","Derek Schrock"],["Trustee","Ben Miller"],["Head Usher","Jensen Troyer"],["Sound Tech","Kenlyn Miller"],
      ["Youth Sponsor","Empty till Needed"],["Youth Sponsor",""],["Greeter","Joe & Elsie Miller"],["Song Leader","Collin Miller"],["Food Committee","Kenlyn & Marysue"],["Food Committee","LaVerne & Sara Eash"],
      ["Social Events Committee","Logan & Aliesha Beachy"],["Social Events Committee","Matt & Londa"],["Funeral Coordinator","LaVerne Eash"],["Funeral Coordinator","Larry Troyer"],["Bulletin Editor","Rebecca Otto"],
      ["Men's Adult SS","Larry Troyer"],["Ladies Adult SS","Marlene Troyer"],["Youth (16+)",""],["Intermediate SS ages 11-15","Logan Beachy"],["Junior SS ages 7-10","Sara Eash"],["Primary SS ages 5-6","Yalonda Miller"],["Preschool SS ages 3-4","Becky Otto"]]
      .map(([office, occupant]) => ({ office, term: "", expires: { "Matt Miller": "June 2031", "Larry Troyer": "June 2027", "Collin Miller": "December 2026", "Brendan Miller": "-", "Brandon Yoder": "Oct 2027", "Cris Geiser": "Oct 2027",
        "Logan Beachy": "December 2026", "Sara Eash": "December 2026", "Yalonda Miller": "December 2026", "Becky Otto": "December 2026", "Jensen Troyer": "June 2027", "Joe & Elsie Miller": "June 2027",
        "Derek Schrock": "June 2027", "Jonny Yoder": "June 2028", "Logan & Aliesha Beachy": "December 2026", "Kenlyn & Marysue": "December 2027" }[occupant] || "", occupant })).map(o => ({ ...o, term: /SS/.test(o.office) ? "6 Month" : { Elder: "4 Year", Trustee: "4 Year", Greeter: "1 Year", "Song Leader": "1 Year", "Head Usher": "2 Year", "Food Committee": "2 Year", "Social Events Committee": "1 Year" }[o.office] || "" }));
    if (k === "org-sheet") return { ok: true, offices: FAKE_OFFICES.map(o => ({ ...o })), jobs: FAKE_JOBS };
    const n = t => String(t || "").replace(/\s+/g, " ").trim();
    const row = FAKE_OFFICES.find(o => n(o.office) === n(req.office) && n(o.occupant) === n(req.occupant && req.occupant.from));
    if (!row) return { ok: false, conflict: true };
    if (req.expires && n(row.expires) !== n(req.expires.from)) return { ok: false, conflict: true };
    if (req.term && n(row.term) !== n(req.term.from)) return { ok: false, conflict: true };
    if (req.term) row.term = n(req.term.to);
    if (req.occupant) row.occupant = n(req.occupant.to);
    if (req.expires) row.expires = n(req.expires.to);
    await fs.writeFile(offFile, JSON.stringify(FAKE_OFFICES, null, 1));
    return { ok: true };
  }
  if (k.startsWith("sched-")) return fakeSched(req);
  if (k.startsWith("dir-")) return fakeDir(req);
  if (k === "recs-read" || k === "recs-save") return fakeRecs(req);
  if (k === "reorg-form") {   // keep what would have gone into the form, for checking
    await fs.writeFile(path.join(base(), "reorg-form.json"), JSON.stringify(req, null, 2));
    return { ok: true, url: "https://docs.google.com/forms/d/FAKE-DRAFT/edit", id: "FAKE-DRAFT" };
  }
  // Bulletin page stand-ins: a pretend bulletin, list in fake-drive/bulletin-subs.json, emails printed to the console
  if (k.startsWith("bul-")) {
    const fp = path.join(base(), "bulletin-subs.json");
    let subs; try { subs = JSON.parse(await fs.readFile(fp, "utf8")); } catch { subs = [{ id: "people/c1", name: "Test Subscriber One", email: "one@example.com" }, { id: "people/c2", name: "Test Subscriber Two", email: "two@example.com" }, { id: "people/c3", name: "", email: "three@example.com" }]; }
    const saveSubs = () => fs.writeFile(fp, JSON.stringify(subs, null, 2));
    // a pretend bulletin Doc, laid out like the real one
    const dp = path.join(base(), "bulletin-doc.json");
    let D; try { D = JSON.parse(await fs.readFile(dp, "utf8")); } catch { D = {
      left: [["today", "Moderator", "Test Person A"], ["today", "Sunday School", ""], ["today", "Offering", "Pastor's Offering"], ["today", "Prayer & Praise", "Worship Team (Test)"],
        ["today", "Kingdom Family Prayer Focus", "Test Family One"], ["today", "Message", "Test Person B"], ["today", "Host Family", "Test Family Two"],
        ["next", "Moderator", "Test Person C"], ["next", "Sunday School", ""], ["next", "Offering", "General Fund"], ["next", "Prayer & Praise", "Worship Team"],
        ["next", "Kingdom Family Prayer Focus", "Test Family Three"], ["next", "Message", "Test Person D"], ["next", "Host Family", "Potluck"], ["offering", "Last Sunday offering", "$1000"]]
        .map(([section, label, value], i) => label === "Sunday School" ? { i: i + 1, kind: "classes", section, label, classes: [{ label: "Men's", value: section === "today" ? "Test Teacher M" : "Test Teacher N" }, { label: "Women's", value: section === "today" ? "Test Teacher W" : "Test Teacher X" }] }
          : section === "offering" ? { i: i + 1, kind: "offering", section, label, value } : { i: i + 1, kind: "bar", section, label, value }),
      dates: [{ what: "Prayer Meeting", when: "Wednesday, December 23rd @ 7pm" }, { what: "Christmas Caroling", when: "December 16th" }], announce: [], birthdays: ["Test Person E | December 15, 1990", "Test Person F | December 17, 2024"], date: "2026-12-13" }; }
    D.date = D.date || "2026-12-20";
    const addDays = (iso, n) => { const d = new Date(iso + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const saveD = () => fs.writeFile(dp, JSON.stringify(D, null, 2));
    const esc = (t) => String(t).replace(/&/g, "&amp;").replace(/</g, "&lt;");
    const fv = (f) => f.kind === "classes" ? f.classes.map(c => `${c.label.replace("'s", "")} - ${c.value}`).join(" | ") : f.value;
    const html = () => `<html><head><link href="https://fonts.googleapis.com/css2?family=Alegreya+Sans+SC&family=Alegreya+Sans:ital@0;1&family=Cinzel:wght@500&display=swap" rel="stylesheet"><style>body{font-family:'Alegreya Sans SC';width:720pt;padding:24pt 36pt;margin:0;background:#fff;font-size:12pt;line-height:1.15}table{border-collapse:collapse}td{vertical-align:top;text-align:center}p{margin:0}.box{border:1px solid #000;padding:8pt 6pt;margin:10pt 0}.box p{margin:0 0 3pt}.dates{border:1px solid #000;width:150pt;height:250pt}.dates h4{background:#999;color:#fff;margin:0;padding:4pt;font-weight:400;font-size:13pt}.dates p{margin:10pt 0 4pt;font-size:11pt}u{text-decoration:underline}.logo{font-family:Cinzel;font-size:30pt;line-height:1}.logo small{display:block;font-size:17pt}.sm{font-family:'Alegreya Sans';font-size:10pt}</style></head><body><table style="width:100%"><tr><td style="width:47%;padding-right:22pt"><div class="logo">MtZion<small>HOUSE of PRAYER</small></div><p class="sm" style="font-style:italic">(pretend bulletin for testing)</p><p class="sm">20875 Clutter Rd Utica, OH 43080 | MtZionHouseofPrayer.org</p><div class="box"><p style="font-family:'Alegreya Sans';font-size:13pt;margin-bottom:8pt"><u>TODAY'S SERVICE | ${D.date}</u></p>${D.left.filter(f => f.section === "today").map(f => `<p>${esc(f.label)} | ${esc(fv(f))}</p>`).join("")}</div><p style="font-family:'Alegreya Sans';font-size:13pt;margin:16pt 0 6pt"><u>NEXT SUNDAY</u></p>${D.left.filter(f => f.section === "next").map(f => `<p style="font-size:11.5pt">${esc(f.label)} | ${esc(fv(f))}</p>`).join("")}${D.left.filter(f => f.section === "offering").map(f => `<p style="margin-top:16pt;font-family:'Alegreya Sans';font-size:11.5pt">LAST SUNDAY OFFERING - ${esc(f.value)}</p>`).join("")}</td><td style="padding-left:22pt"><table style="width:100%"><tr><td style="width:160pt"><div class="dates"><h4>Dates to Remember</h4>${D.dates.map(d => `<p>${esc(d.what)}<br><i style="font-family:'Alegreya Sans';font-size:10.5pt">${esc(d.when)}</i></p>`).join("")}</div></td><td style="padding-left:10pt"><p style="margin:8pt 0">Announcements</p>${D.announce.map(a => `<p class="sm" style="text-align:left;font-size:10.5pt;margin-bottom:6pt">${esc(a)}</p>`).join("")}</td></tr></table><p style="font-family:'Alegreya Sans';font-size:14pt;margin:24pt 0 10pt"><u>BIRTHDAYS &amp; ANNIVERSARIES</u></p>${D.birthdays.map(b => `<p>${esc(b)}</p>`).join("")}<p class="sm" style="text-align:left;font-style:italic;margin-top:60pt">To have announcements added to the bulletin, send them to (contact) by Friday evening.</p></td></tr></table></body></html>`;
    const edit = () => ({ left: D.left, dates: D.dates, announce: D.announce, birthdays: D.birthdays });
    const parsedNow = () => ({ bulletin: { date: D.date, service: D.left.filter(f => f.section === "today" && f.kind === "bar").map(f => [f.label, f.value]), sunday_school: (D.left.find(f => f.section === "today" && f.kind === "classes")?.classes || []).map(c => [c.label, c.value]), next: { date: addDays(D.date, 7), service: D.left.filter(f => f.section === "next" && f.kind === "bar").map(f => [f.label, f.value]), sunday_school: [] } }, warnings: [] });
    if (k === "bul-save") {
      const E = req.edits || {}, same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
      for (const e of E.left || []) { const f = D.left.find(x => x.i === e.i); if (!f || f.label !== e.label || !same(f.kind === "classes" ? f.classes.map(c => c.value) : f.value, e.was)) return { ok: false, stale: true, error: `${e.label} was changed in the Doc since you opened this page.` }; }
      for (const k2 of ["dates", "announce", "birthdays"]) if (E[k2] && !same(D[k2], E[k2].was)) return { ok: false, stale: true, error: `${k2} was changed in the Doc since you opened this page.` };
      // like the real script: names also go into that Sunday's row of the (test) schedule
      const sync = [];
      for (const e of E.left || []) {
        const f = D.left.find(x => x.i === e.i); if (!["today", "next"].includes(f.section)) continue;
        const date = f.section === "today" ? D.date : addDays(D.date, 7), year = date.slice(0, 4);
        const cols = f.kind === "classes" ? f.classes.map((c, j) => [{ "Men's": "Mens SS", "Women's": "Ladies SS" }[c.label], e.value[j]]) : [[f.label, e.value]];
        const rd = await fakeSched({ kind: "sched-read", year }), row = rd.rows.find(r => r.date === date); if (!row) continue;
        const changes = cols.filter(([c]) => c).map(([col, to]) => ({ col, from: row.cells[rd.head.findIndex(h => h.toLowerCase() === col.toLowerCase())] || "", to: String(to).trim() })).filter(ch => ch.from !== ch.to);
        if (changes.length) { const r = await fakeSched({ kind: "sched-set", year, date, changes }); if (r.ok) sync.push(...r.changed.map(c => ({ year, date, col: c.col, before: c.before, after: c.after }))); }
      }
      for (const e of E.left || []) { const f = D.left.find(x => x.i === e.i); if (f.kind === "classes") f.classes.forEach((c, j) => { c.value = String(e.value[j] ?? c.value).trim(); }); else f.value = String(e.value).trim(); }
      if (E.dates) D.dates = E.dates.value.map(d => ({ what: d.what.trim(), when: d.when.trim() }));
      if (E.announce) D.announce = E.announce.value.map(t => t.trim()).filter(Boolean);
      if (E.birthdays) D.birthdays = E.birthdays.value.map(t => t.trim()).filter(Boolean);
      await saveD(); console.log("[fake bulletin] saved edits:", Object.keys(E).join(", "));
      return { ok: true, edit: edit(), parsed: parsedNow(), html: html(), sync, updated: Date.now() };
    }
    if (k === "bul-read") return { ok: true, edit: edit(), editError: "", html: html(), doc: { url: "https://docs.google.com/document/d/FAKE-BULLETIN/edit", name: "Mt Zion Bulletin (Master)", updated: Date.now() - 3600e3 }, parsed: parsedNow(), parseError: "", subs, printer: "test-printer@hpeprint.com", quota: 96 };
    if (k === "bul-pdf") return { ok: true, name: "Mt Zion Bulletin 12.20.26.pdf", data: Buffer.from("%PDF-1.1\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj 2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj 3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 612 792]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF").toString("base64") };
    if (k === "bul-start") {
      const t = new Date(new Date().toLocaleString("en-US", { timeZone: "America/New_York" })), today = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
      t.setDate(t.getDate() + ((7 - t.getDay()) % 7 || 7));
      const date = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`;
      if (D.date >= today || D.date === date) return { ok: true, started: false, date: D.date };
      D.date = date; await saveD(); console.log("[fake bulletin] started for", date); return { ok: true, started: true, date };
    }
    if (k === "bul-fill") {
      const t = new Date(new Date().toLocaleString("en-US", { timeZone: "America/New_York" })); t.setDate(t.getDate() + ((7 - t.getDay()) % 7 || 7));
      D.date = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`; await saveD();
      console.log("[fake bulletin] filled from the schedule for", D.date); return { ok: true };
    }
    if (k === "bul-send") {
      if (req.subscribers) console.log(`[fake email] to mtzhop@gmail.com, bcc ${subs.map(s => s.email).join(", ")}: Mt Zion Bulletin - ${req.date} (PDF attached)`);
      if (req.printer) console.log(`[fake email] to test-printer@hpeprint.com: Mt Zion Bulletin (PDF attached)`);
      if (req.website) console.log(`[fake bulletin] order of service posted to the website (not really)`);
      return { ok: true, subscribers: req.subscribers ? subs.length : 0, printer: !!req.printer, website: req.website ? { ok: true, changed: true } : undefined };
    }
    if (k === "bul-sub") {
      if (req.op === "remove") { subs = subs.filter(s => s.id !== req.id); await saveSubs(); return { ok: true }; }
      if (subs.some(s => s.email.toLowerCase() === String(req.email).toLowerCase())) return { ok: true, already: true };
      subs.push({ id: "people/c" + Date.now(), name: req.name || "", email: String(req.email).toLowerCase() }); await saveSubs(); return { ok: true };
    }
  }
  if (k === "reorg-tally") {   // pretend votes, built from the positions on the last draft
    let f = {}; try { f = JSON.parse(await fs.readFile(path.join(base(), "reorg-form.json"), "utf8")); } catch {}
    const pool = ["Larry Troyer", "Test Father Adams", "Brendan Miller", "Test Single Brown", "Joe & Elsie Miller", "Someone Not Listed"];
    let offs = []; try { const o = JSON.parse(await fs.readFile(path.join(base(), "offices.json"), "utf8")); offs = (Array.isArray(o) ? o : o.offices || []).map(x => ({ title: x.office })); } catch {}
    const seen = new Set(), all = [...(f.positions || []), ...offs].filter(p => !seen.has(p.title.replace(/ \*$/, "")) && seen.add(p.title.replace(/ \*$/, "")));
    const items = all.map((p, i) => ({ title: p.title, votes: pool.map((name, j) => ({ name, n: Math.max(0, 9 - ((i + j * 3) % 9) - j) })).filter(v => v.n).sort((a, b) => b.n - a.n) }));
    return { ok: true, title: f.title || "Test form", url: "https://docs.google.com/forms/d/FAKE-DRAFT/edit", id: "FAKE-DRAFT", responses: 14, raw: 15, accepting: true, items };
  }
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


// People directory: <dir>/directory.json = {former: [...], people: [{joined,name,cell,home,email,address,birth,anniv,end}]}
// (people[i] is sheet row 5 + i: rows 1-3 are notes, row 4 the heading). Same rules as the real script.
const dirFile = () => path.join(base(), "directory.json");
async function fakeDir(req) {
  let db; try { db = JSON.parse(await fs.readFile(dirFile(), "utf8")); } catch { db = null; }
  if (!db) {
    const P = (name, o = {}) => ({ joined: "", name, cell: "", home: "", email: "", address: "", birth: "", anniv: "", end: false, ...o });
    db = { former: [], people: [
      P("Test Father Adams", { joined: "12-18-2005", cell: "330-555-0101", email: "adams@example.com", address: "1 Test Rd Utica OH 43080", birth: "11-12-87", anniv: "6-6-09" }),
      P("Test Mother Adams", { joined: "12-18-2005", cell: "330-555-0102", birth: "4-2-89" }), P("Test Kid Adams", { birth: "3-5-15" }), P("Test Baby Adams", { birth: "1-9-22", end: true }),
      P("Test Single Brown", { cell: "330-555-0200", address: "2 Test Ln Utica OH 43080", end: true }),
      P("Test Father Carter", { joined: "2-2010", cell: "330-555-0301", address: "3 Test Ave Utica OH 43080", anniv: "8-8-08" }), P("Test Mother Carter", { joined: "2-2010" }),
      P("Test Grown Son Carter", { address: "4 Other St Utica OH 43080" }), P("Test Kid Carter", { end: true }),
      P("Test Visitor Diaz", { email: "diaz@example.com", end: true }),
    ] };
  }
  const save = () => fs.writeFile(dirFile(), JSON.stringify(db));
  const ppl = db.people, rowOf = i => 5 + i, idx = row => row - 5;
  const KEYS = ["joined", "name", "cell", "home", "email", "address", "birth", "anniv"];
  if (req.kind === "dir-read") { await save(); return { ok: true, people: ppl.map((p, i) => ({ row: rowOf(i), ...p })), families: "borders", cols: KEYS }; }
  const check = (row, name) => { const p = ppl[idx(row)]; return p && p.name === String(name || "").trim(); };
  const clean = v => String(v == null ? "" : v).replace(/\s+/g, " ").trim();
  if (req.op === "edit") {
    if (!check(req.row, req.name)) return { ok: false, conflict: true };
    const p = ppl[idx(req.row)], ch = req.changes || {};
    if (Object.keys(ch).some(k => KEYS.includes(k) && p[k] !== clean(ch[k].from))) return { ok: false, conflict: true };
    const changed = [];
    for (const k of Object.keys(ch)) if (KEYS.includes(k) && clean(ch[k].to) !== p[k]) { changed.push({ key: k, before: p[k], after: clean(ch[k].to) }); p[k] = clean(ch[k].to); }
    await save(); return { ok: true, changed };
  }
  if (req.op === "add") {
    const v = Object.fromEntries(KEYS.map(k => [k, clean((req.values || {})[k])]));
    if (!v.name) return { ok: false, error: "Type their name." };
    let at; // insert after index at (-1 = first)
    if (req.after) { if (!check(req.after.row, req.after.name)) return { ok: false, conflict: true }; at = idx(req.after.row); ppl[at].end = false; }
    else {
      const last = n => (n.split(" ").pop() || "").toLowerCase(), mine = last(v.name);
      at = -1; let start = true;
      for (let i = 0; i < ppl.length; i++) { if (start) { if (last(ppl[i].name) > mine) break; start = false; } if (ppl[i].end) { at = i; start = true; } }
    }
    ppl.splice(at + 1, 0, { ...v, end: true });
    await save(); return { ok: true, row: rowOf(at + 1) };
  }
  if (req.op === "remove") {
    if (!check(req.row, req.name)) return { ok: false, conflict: true };
    const i = idx(req.row), p = ppl[i];
    if (p.end && i > 0 && !ppl[i - 1].end) ppl[i - 1].end = true;
    db.former.push({ removed: new Date().toISOString().slice(0, 10), ...p }); ppl.splice(i, 1);
    await save(); return { ok: true };
  }
  if (req.op === "remove-family") {
    const ps = (req.people || []).slice().sort((a, b) => a.row - b.row);
    for (let k = 0; k < ps.length; k++) if (!check(ps[k].row, ps[k].name) || (k && ps[k].row !== ps[k - 1].row + 1)) return { ok: false, conflict: true };
    const i = idx(ps[0].row);
    for (const p of ppl.splice(i, ps.length)) db.former.push({ removed: new Date().toISOString().slice(0, 10), ...p });
    await save(); return { ok: true, removed: ps.length };
  }
  return { ok: false, error: "unknown" };
}

// Baptism / Baby Dedication Records: runs the REAL functions from apps-script/Agenda.gs on a fake sheet
// (a grid kept in fake-drive/recs-<which>.json), so what's tested here is the code that runs in Google.
let RECS_FNS = null;
async function recsFns() {
  if (RECS_FNS) return RECS_FNS;
  const src = await fs.readFile(new URL("../../apps-script/Agenda.gs", import.meta.url), "utf8");
  RECS_FNS = new Function(src + "\nreturn { recsRead_, recsSave_ };")();
  return RECS_FNS;
}
function fakeSheet(grid) {
  const W = 6, pad = r => { while (r.length < W) r.push(""); return r; };
  grid.forEach(pad);
  return {
    grid,
    getDataRange: () => ({ getDisplayValues: () => grid.map(r => r.slice()) }),
    getRange: (r, c) => ({ setValue: v => { while (grid.length < r) grid.push(pad([])); grid[r - 1][c - 1] = String(v).replace(/^'/, ""); }, setFontWeight: () => {} }),
    insertRowAfter: r => grid.splice(r, 0, pad([])),
    insertRowBefore: r => grid.splice(r - 1, 0, pad([])),
    deleteRow: r => grid.splice(r - 1, 1),
  };
}
async function fakeRecs(req) {
  const which = req.which === "dedication" ? "dedication" : "baptism", file = path.join(base(), `recs-${which}.json`);
  let grid; try { grid = JSON.parse(await fs.readFile(file, "utf8")); } catch { grid = null; }
  if (!grid) grid = which === "baptism"
    ? [["Baptism Date", "Name", "Became Member?"], ["8-2003", "Test Baptized One", "Yes"], ["8-2003", "Test Baptized Two", "Yes"], ["", "", ""],
       ["9-2014", "Test Baptized Three", ""], ["8/18/2019", "Test Baptized Four", "No"], ["7-9-2023", "Test Baptized Five", ""], ["7-9-2023", "Test Baptized Six", ""]]
    : [["", ""], ["2023 Babies", "Parents"], ["Test Baby Ann", "Test & Parent", "February 20, 2023", "March 19, 2023"], ["Test Baby Ben", "Test & Parent", "March 26, 2023", ""],
       ["2025 Babies", "Parents"], ["Test Baby Cal", "Test & Parent", "January 9, 2025", "March 23, 2025"],
       ["2026 Babies", "Parents"], ["Test Baby Dee", "Test & Parent", "3/2/2026", ""], ["Test Baby Eve", "Test and Parent", "11/27/26", ""]];
  const f = await recsFns(), sh = fakeSheet(grid);
  const r = req.kind === "recs-read" ? f.recsRead_(sh, which) : f.recsSave_(sh, req);
  if (req.kind === "recs-save") await fs.writeFile(file, JSON.stringify(sh.grid));
  return r;
}
