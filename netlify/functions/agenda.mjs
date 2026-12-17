// API for the leadership agenda app at /agenda/. One endpoint, POST {action, ...}.
//
// Signed out:  me · login {name, pin} · invite-info {token} · set-pin {token, pin}
//              admin-setup {password, name, pin}  (first sign-in, using the site's Admin password)
// Signed in:   state · write {ops} · logout                                    (Meetings page; services/* docs: Special services page)
//              docs-list · docs-search · docs-open · docs-upload · docs-send    (Documents page)
//              minutes-original {fileId}                                         (Meetings page)
// Admins:      team-add · team-update · team-remove · team-invite · minutes-scan · minutes-import
// Each person can open only the pages ticked for them on the Team tab; admins can open everything.
//
// The page keeps its data as small documents ("items/abc", "todos/xyz", "config/meeting"...),
// and `write` applies set/update/delete operations to them. Rules live in checkWrite().
import { createHash, timingSafeEqual } from "node:crypto";
import { json, HttpError, text, readJsonFile, commit, toJson } from "../lib/shared.mjs";
import {
  readUsers, changeUsers, publicTeam, checkPinFormat, setPin, pinMatches, newInvite, findByInvite,
  sessionCookie, clearCookie, readSession, readState, changeState, scriptReady, callScript, sendEmail,
  setDeployContext, PAGES, pagesOf, can, canRec, anyRec, isLeader, leaderNames, firstWednesday, calToken,
  gidOf, myGroups, groupName, migrateGroups, seedOrg, linkOrgSheet, orgSheet, setOrgDuties, logSchedule, scheduleLog, reorgData, changeReorg, bulletinData, changeBulletin, ssData, changeSS, ssClasses, WEB_FIELDS, webFields, filterBulletin,
} from "../lib/agenda.mjs";

export const config = { path: "/api/agenda" };

const SITE = "https://mtzionhouseofprayer.org";
const MAX_DOC = 64 * 1024, MAX_STATE = 3 * 1024 * 1024;

export default async (req, context) => {
  setDeployContext(context?.deploy?.context);
  const secure = new URL(req.url).protocol === "https:";
  const cookies = [];
  const reply = (body, status = 200) => {
    const res = json(body, status);
    for (const c of cookies) res.headers.append("set-cookie", c);
    return res;
  };
  try {
    if (req.method !== "POST") throw new HttpError(405, "Use POST.");
    const body = await req.json().catch(() => ({}));
    const action = String(body.action || "");
    const users = (await readUsers()).users;
    const session = readSession(req, users);

    // ---------- signed out ----------
    if (action === "me") {
      if (session?.renew) cookies.push(sessionCookie(session.user, secure));
      return reply({ user: session ? { id: session.user.id, name: session.user.name, admin: !!session.user.admin, pages: pagesOf(session.user) } : null,
        names: session ? undefined : users.filter(u => u.pinHash).map(u => u.name),
        adminNames: session ? undefined : users.filter(u => u.admin).map(u => u.name) });
    }

    if (action === "login") {
      const name = String(body.name || "");
      const pin = String(body.pin || "");
      let outcome = "bad";
      let who = null;
      await changeUsers(d => {
        const u = d.users.find(x => x.name === name);
        if (!u || !u.pinHash) return;
        if ((u.lockedUntil || 0) > Date.now()) { outcome = "locked"; return; }
        if (pinMatches(u, pin)) { u.fails = 0; outcome = "ok"; who = { ...u }; return; }
        u.fails = (u.fails || 0) + 1;
        if (u.fails >= 5) { u.lockedUntil = Date.now() + 15 * 60000; u.fails = 0; outcome = "locked"; }
      });
      if (outcome === "locked") throw new HttpError(429, "Too many wrong PINs. Wait 15 minutes, or ask Austin to send you a new invite.");
      if (outcome !== "ok") { await new Promise(r => setTimeout(r, 800)); throw new HttpError(401, "That name and PIN don't match."); }
      cookies.push(sessionCookie(who, secure));
      return reply({ ok: true });
    }

    if (action === "invite-info") {
      const u = findByInvite(users, body.token);
      if (!u) throw new HttpError(404, "This invite link has expired or was replaced. Ask Austin for a new one.");
      return reply({ name: u.name });
    }

    if (action === "set-pin") {
      const pin = checkPinFormat(body.pin);
      let who = null;
      await changeUsers(d => {
        const u = findByInvite(d.users, body.token);
        if (!u) throw new HttpError(404, "This invite link has expired or was replaced. Ask Austin for a new one.");
        setPin(u, pin);
        u.invite = null; u.joinedAt = Date.now(); u.ver = (u.ver || 1) + 1; // a new PIN signs out old phones
        who = { ...u };
      });
      cookies.push(sessionCookie(who, secure));
      return reply({ ok: true, name: who.name });
    }

    if (action === "admin-setup") {
      const real = process.env.ADMIN_PASSWORD || "";
      const a = createHash("sha256").update(String(body.password || "")).digest(), b = createHash("sha256").update(real).digest();
      if (!real || !timingSafeEqual(a, b)) { await new Promise(r => setTimeout(r, 1000)); throw new HttpError(401, "Wrong admin password."); }
      const pin = checkPinFormat(body.pin);
      let who = null;
      await changeUsers(d => {
        const u = d.users.find(x => x.name === body.name);
        if (!u) throw new HttpError(404, "Pick your name from the list.");
        if (!u.admin) throw new HttpError(403, "Only team admins can sign in this way. Ask for an invite instead.");
        setPin(u, pin); u.invite = null; u.joinedAt = u.joinedAt || Date.now(); u.ver = (u.ver || 1) + 1;
        who = { ...u };
      });
      cookies.push(sessionCookie(who, secure));
      return reply({ ok: true });
    }

    // ---------- signed in ----------
    if (!session) throw new HttpError(401, "Please sign in.");
    const me = session.user;
    if (session.renew) cookies.push(sessionCookie(me, secure));
    const lead = isLeader(me);
    const services = can(me, "services"), org = can(me, "org");
    // The Meetings page: leaders always; anyone else when they're in at least one meeting group.
    const pagesFor = docs => lead ? pagesOf(me) : [...pagesOf(me).filter(p => p !== "meetings"), ...(myGroups(me, docs).length ? ["meetings"] : [])];
    // Leaders see everything. Others see the groups they're in (and those groups' items, to-dos,
    // minutes and live meeting), plus services/ if they have Special services.
    const docsFor = d => {
      if (lead) return d;
      const G = new Set(myGroups(me, d)), out = {};
      for (const [k, v] of Object.entries(d)) {
        const [c, id] = k.split("/");
        if (c === "services" ? services
          : c === "org" ? org
          : c === "items" || c === "todos" ? G.has(gidOf(v.meeting))
          : c === "past" ? G.has(gidOf(v.type))
          : c === "live" || c === "groups" ? G.has(id) : false) out[k] = v;
      }
      if (org && d["config/org"]) out["config/org"] = d["config/org"];
      if (G.size) out["config/meeting"] = { leaders: d["config/meeting"]?.leaders || [] }; // names for the dropdowns
      return out;
    };
    const view = (state, list = users) => {
      const pages = pagesFor(state.docs), docs = docsFor(state.docs);
      return { rev: Object.keys(docs).length ? state.rev : 0, docs, team: lead || pages.includes("meetings") ? publicTeam(list, !!me.admin) : [],
        me: { id: me.id, name: me.name, admin: !!me.admin, pages,
          calFeed: lead ? `${origin(req)}/api/leadership-calendar?u=${me.id}&k=${calToken(me)}` : null }, emailReady: scriptReady() };
    };
    // the shared data, with the one-time move to meeting groups done first
    const loadState = async () => { const st = await readState(); return st.docs["config/groups"] && st.docs["config/org"]?.sheetLinked ? st : (await changeState(s => { migrateGroups(s, users); seedOrg(s); linkOrgSheet(s); })).data; };
    const need = page => { if (!can(me, page)) throw new HttpError(403, "You don't have access to that page. Ask an admin to turn it on for you."); };
    const needRec = (...tabs) => { if (!tabs.some(t => canRec(me, t))) throw new HttpError(403, "You don't have access to that part of Records. Ask an admin to turn it on for you."); };
    const script = async (payload) => {
      if (!scriptReady()) throw new HttpError(503, "The church Google connection isn't set up yet.");
      const r = await callScript(payload);
      if (!r || !r.ok) throw new HttpError(r?.error === "too big" ? 413 : 502, r?.error === "too big" ? "That file is too big to open here. Open it in Google Drive instead." : `Google said: ${r?.error || "no answer"}. Try again.`);
      return r;
    };

    if (action === "logout") { cookies.push(clearCookie(secure)); return reply({ ok: true }); }

    if (action === "state") return reply(view(await loadState()));

    // ---------- Documents (the church Google Drive, through the Apps Script) ----------
    if (action === "docs-list") { need("docs"); return reply(await script({ kind: "drive-list", folderId: str(body.folderId) })); }
    if (action === "docs-search") { need("docs"); return reply(await script({ kind: "drive-search", q: String(body.q || "").slice(0, 80) })); }
    if (action === "docs-open") { need("docs"); return reply(await script({ kind: "drive-file", fileId: str(body.fileId), root: "docs" })); }
    if (action === "docs-upload") {
      need("docs");
      const data = String(body.data || "");
      if (!data || data.length > MAX_UPLOAD * 1.37) throw new HttpError(413, "That file is too big to upload here (4 MB at most). Add it in Google Drive instead.");
      return reply(await script({ kind: "drive-upload", folderId: str(body.folderId), name: text(body.name, "File name", { max: 200 }), mime: String(body.mime || "").slice(0, 120), data, by: me.name }));
    }
    // ----- Access page: which parts of the bulletin go on the public website (admins only)
    if (action === "bul-web") {
      if (!me.admin) throw new HttpError(403, "Only admins can change this.");
      return reply({ ok: true, fields: WEB_FIELDS, on: await webFields() });
    }
    if (action === "bul-web-set") {
      if (!me.admin) throw new HttpError(403, "Only admins can change this.");
      const before = await webFields(), want = body.on && typeof body.on === "object" ? body.on : {};
      const on = Object.fromEntries(WEB_FIELDS.map(f => [f.key, typeof want[f.key] === "boolean" ? want[f.key] : before[f.key]]));
      await changeBulletin(d => { d.web = on; });
      const changed = WEB_FIELDS.filter(f => on[f.key] !== before[f.key]);
      if (changed.length) await logSchedule(me.name, "Bulletin", [{ dir: true, date: "", col: "Bulletin on the website", before: "", after: changed.map(f => `${f.label} ${on[f.key] ? "shown" : "hidden"}`).join(", ") }]);
      // Anything turned off also comes off the bulletins already on the website (turned-on parts appear at the next post).
      let removed = 0, note = "";
      if (changed.some(f => !on[f.key])) {
        try {
          const strip = (list) => list.map(b => filterBulletin(b, on));
          const now = await readJsonFile("data/bulletins.json");
          const all = Object.fromEntries(WEB_FIELDS.map(f => [f.key, true]));   // same shape, nothing dropped
          removed = now.filter(b => JSON.stringify(filterBulletin(b, all)) !== JSON.stringify(filterBulletin(b, on))).length;
          if (removed) await commit("Bulletins: hide parts unticked on the Access page", async () => [{ path: "data/bulletins.json", content: toJson(strip(await readJsonFile("data/bulletins.json"))) }]);
        } catch (x) { note = "Saved. The website couldn't be updated right now; it will be at the next bulletin post."; }
      }
      return reply({ ok: true, on, removed, note });
    }
    // ----- Bulletin page: look over this week's bulletin, then email it, print it and post it -----
    if (action.startsWith("bul-")) {
      need("bulletin");
      if (action === "bul-read") { const r = await script({ kind: "bul-read" }); return reply({ ...r, sends: (await bulletinData()).sends.slice(0, 12) }); }
      if (action === "bul-pdf") return reply(await script({ kind: "bul-pdf" }));
      if (action === "bul-start") {   // opening the page after Sunday switches the Doc to the coming Sunday
        const r = await script({ kind: "bul-start" });
        if (r && r.started) await logSchedule(me.name, "Bulletin", [{ dir: true, date: "", col: "Bulletin", before: "", after: `started the bulletin for ${r.date} (filled from the Sunday schedule)` }]);
        return reply(r);
      }
      if (action === "bul-fill") {
        await script({ kind: "bul-fill" });
        await logSchedule(me.name, "Bulletin", [{ dir: true, date: "", col: "Bulletin", before: "", after: "filled again from the Sunday schedule" }]);
        return reply({ ok: true });
      }
      if (action === "bul-send") {
        const date = /^\d{4}-\d\d-\d\d$/.test(String(body.date || "")) ? String(body.date) : "";
        if (!date) throw new HttpError(400, "The bulletin has no date on it yet.");
        const want = { subscribers: !!body.subscribers, printer: !!body.printer, website: !!body.website };
        if (!want.subscribers && !want.printer && !want.website) throw new HttpError(400, "Pick at least one thing to do.");
        const r = await script({ kind: "bul-send", date, ...want });
        const rec = { at: Date.now(), by: me.name, date, subscribers: r.subscribers || 0, printer: !!r.printer, website: r.website ? (r.website.ok ? "posted" : "failed: " + r.website.error) : "" };
        await changeBulletin(d => { d.sends = [rec, ...(d.sends || [])].slice(0, 60); });
        await logSchedule(me.name, "Bulletin", [{ dir: true, date: "", col: `Bulletin for ${date}`, before: "", after: [rec.subscribers ? `emailed to ${rec.subscribers}` : "", rec.printer ? "sent to the printer" : "", rec.website ? `website ${rec.website}` : ""].filter(Boolean).join(", ") }]);
        return reply({ ok: true, result: r, sends: (await bulletinData()).sends.slice(0, 12) });
      }
      if (action === "bul-save") {
        const E = body.edits && typeof body.edits === "object" ? body.edits : {};
        const str = (v, n) => String(v ?? "").slice(0, n);
        const arr = (v, n) => (Array.isArray(v) ? v : []).slice(0, n);
        const edits = {};
        if (Array.isArray(E.left)) edits.left = arr(E.left, 40).map(x => Array.isArray(x.value)
          ? { i: +x.i, label: str(x.label, 120), was: arr(x.was, 8).map(v => str(v, 200)), value: arr(x.value, 8).map(v => str(v, 200)) }
          : { i: +x.i, label: str(x.label, 120), was: str(x.was, 300), value: str(x.value, 300) });
        if (E.dates) edits.dates = { was: arr(E.dates.was, 40).map(d => ({ what: str(d.what, 200), when: str(d.when, 200) })), value: arr(E.dates.value, 30).map(d => ({ what: str(d.what, 200), when: str(d.when, 200) })) };
        for (const k of ["announce", "birthdays"]) if (E[k]) edits[k] = { was: arr(E[k].was, 60).map(v => str(v, 2000)), value: arr(E[k].value, 40).map(v => str(v, 2000)) };
        if (!Object.keys(edits).length) throw new HttpError(400, "Nothing to save.");
        if (!scriptReady()) throw new HttpError(503, "The church Google connection isn't set up yet.");
        const r = await callScript({ kind: "bul-save", edits });
        if (!r || !r.ok) throw new HttpError(r?.stale ? 409 : 400, r?.stale ? `${r.error} Tap Re-read to get the newest copy, then make your change again.` : `Google said: ${r?.error || "no answer"}. Try again.`);
        const what = [edits.left ? "names" : "", edits.dates ? "Dates to Remember" : "", edits.announce ? "announcements" : "", edits.birthdays ? "birthdays" : ""].filter(Boolean).join(", ");
        await logSchedule(me.name, "Bulletin", [{ dir: true, date: "", col: "Bulletin", before: "", after: `changed ${what}` }]);
        // the same names were also written into the Sunday schedule: log them there like any schedule edit
        const byYear = {};
        for (const c of r.sync || []) (byYear[c.year] = byYear[c.year] || []).push({ date: c.date, col: c.col, before: c.before, after: c.after });
        for (const [y, list] of Object.entries(byYear)) await logSchedule(`${me.name} (from the bulletin)`, y, list);
        return reply(r);
      }
      if (action === "bul-sub") {
        const op = body.op === "remove" ? "remove" : "add";
        const req = op === "remove" ? { kind: "bul-sub", op, id: String(body.id || "").slice(0, 200) } : { kind: "bul-sub", op, name: String(body.name || "").trim().slice(0, 120), email: String(body.email || "").trim().slice(0, 200) };
        if (op === "remove" && !/^people\/[\w-]+$/.test(req.id)) throw new HttpError(400, "Pick who to take off.");
        if (op === "add" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(req.email)) throw new HttpError(400, "That email address doesn't look right.");
        if (!scriptReady()) throw new HttpError(503, "The church Google connection isn't set up yet.");
        const r = await callScript(req);
        if (!r || !r.ok) throw new HttpError(400, (r && r.error) || "Google didn't answer. Try again.");
        await logSchedule(me.name, "Bulletin", [{ dir: true, date: "", col: "Bulletin list", before: "", after: op === "add" ? `added ${req.name || req.email}` : `took off ${String(body.name || "someone").slice(0, 120)}` }]);
        return reply({ ok: true, already: !!r.already });
      }
      throw new HttpError(400, "Unknown action.");
    }
    // "Share an idea" (the light bulb): emails the idea to the church Gmail for whoever works on the app
    if (action === "idea-send") {
      const idea = String(body.idea || "").trim().slice(0, 4000);
      if (idea.length < 3) throw new HttpError(400, body.kind === "bug" ? "Tell us what went wrong first." : "Type your idea first.");
      const where = String(body.page || "").replace(/[^\w -]/g, "").slice(0, 40);
      const when = new Date().toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" });
      const bug = body.kind === "bug";
      const r = await sendEmail("mtzhop@gmail.com", `${bug ? "App problem" : "App idea"} from ${me.name}`,
        `${idea}\n\n—\nFrom: ${me.name}${where ? `\nPage they were on: ${where}` : ""}\nSent: ${when}\n(Sent with the light bulb in the Mt Zion admin app.)`);
      if (r && r.ok === false) throw new HttpError(502, "The idea didn't send. Try again in a minute.");
      return reply({ ok: true });
    }
    if (action === "docs-send") {
      need("docs");
      const to = email(body.to); if (!to) throw new HttpError(400, "Type the email address to send it to.");
      return reply(await script({ kind: "drive-send", fileId: str(body.fileId), to, note: String(body.note || "").slice(0, 2000), subject: String(body.subject || "").slice(0, 200), by: me.name }));
    }
    // Names for the org chart: the "Attendee List" column of Master Information Lists (read only)
    // The "Current Offices" and "Job Descriptions" tabs, for filling the org chart (read only; cached 5 minutes)
    if (action === "org-sheet") { if (!lead) need("org"); return reply({ ok: true, sheet: await orgSheet(!!body.refresh && lead) }); }
    // An office's duties, saved to its column in the "Job Descriptions" tab (leaders only). The ONLY org chart
    // write to the spreadsheet; names and terms in "Current Offices" are never written.
    if (action === "org-duties") {
      if (!me.admin) throw new HttpError(403, "Only the leadership team can change the org chart.");
      const id = String(body.id || "");
      const st = await loadState(), o = st.docs["org/" + id];
      if (!o) throw new HttpError(404, "That office isn't on the chart anymore.");
      let duties = (Array.isArray(body.duties) ? body.duties : []).map(d => String(d).replace(/\s+/g, " ").trim().slice(0, 300)).filter(Boolean).slice(0, 40);
      const office = String(o.dutiesFrom || o.title || "").trim();
      if (!office) throw new HttpError(400, "Give the office a name first.");
      if (!o.dutiesFrom) {
        // not linked yet: if the sheet already has a column by this name, keep what's in it
        const sh = await orgSheet(true).catch(() => null);
        const n = t => String(t || "").toLowerCase().replace(/[’']/g, "'").replace(/\s+/g, " ").trim();
        const have = ((sh && sh.jobs) || []).filter(j => n(j.office) === n(office)).flatMap(j => j.duties);
        duties = [...have, ...duties.filter(d => !have.some(h => n(h) === n(d)))].slice(0, 40);
      }
      const r = await setOrgDuties({ office, title: o.title, create: !o.dutiesFrom, duties, by: me.name });
      if (o.dutiesFrom !== r.office || (o.duties && o.duties.length))
        await changeState(s => { const d = s.docs["org/" + id]; if (d) { d.dutiesFrom = r.office; d.duties = []; } });
      return reply({ ok: true, duties: r.duties, office: r.office, sheet: r.sheet });
    }
    if (action === "people-list") { if (!lead && !anyRec(me)) need("org"); return reply(await script({ kind: "people-list" })); }

    // ---------- Records: the Sunday schedule (the year tabs of Master Information Lists) ----------
    // Reads a year; writes only the cells someone changed (each change logged in sched-log.json).
    // ---------- Reorganization: positions due each June / December round ----------
    if (action.startsWith("reorg-")) {
      if (action === "reorg-read") needRec("offices", "reorg"); else if (action === "reorg-office-edit") needRec("offices"); else needRec("reorg");
      const round = /^\d{4}-(06|12)$/.test(String(body.round || "")) ? String(body.round) : "";
      if (action === "reorg-read") {
        const sheet = await orgSheet(!!body.refresh);
        return reply({ ok: true, sheet, data: await reorgData() });
      }
      if (action === "reorg-save") {
        const t = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
        const { data } = await changeReorg(d => {
          if (body.intro != null) d.intro = String(body.intro).slice(0, 4000);
          if (body.star && typeof body.star === "object") { d.star = d.star || {}; const o = t(body.star.office, 120); if (o) d.star[o] = !!body.star.on; }
          if (round && body.seat) {
            const R0 = (d.rounds = d.rounds || {})[round] = d.rounds[round] || { seats: {} };
            const k = t(body.seat.key, 240); if (!k) return;
            const cur = R0.seats[k] || {};
            R0.seats[k] = { ...cur, ...(body.seat.status != null ? { status: ["open", "stay", "skip", ""].includes(body.seat.status) ? body.seat.status : "" } : {}),
              ...(body.seat.note != null ? { note: t(body.seat.note, 300) } : {}), ...(body.seat.include != null ? { include: !!body.seat.include } : {}),
              // what the seat looked like on Current Offices when it was marked (so results still show after the sheet changes)
              ...(body.seat.snap ? { snap: { office: t(body.seat.snap.office, 120), occupant: t(body.seat.snap.occupant, 200), expires: t(body.seat.snap.expires, 60), term: t(body.seat.snap.term, 60) } } : {}),
              // after the vote: who was picked, their new term end, and the answer; "no" moves the name to tried[]
              ...(body.seat.result ? { result: {
                name: t(body.seat.result.name, 200), expires: t(body.seat.result.expires, 60),
                answer: ["", "asked", "yes", "no"].includes(body.seat.result.answer) ? body.seat.result.answer : "",
                tried: (Array.isArray(body.seat.result.tried) ? body.seat.result.tried : []).slice(0, 20).map(x => t(x, 200)).filter(Boolean),
                written: cur.result && cur.result.written || null } } : {}) };
          }
        });
        return reply({ ok: true, data });
      }
      // write the confirmed person + new term end into Current Offices (and undo it)
      if (action === "reorg-write" || action === "reorg-undo") {
        if (!round) throw new HttpError(400, "Pick the round.");
        const key = String(body.key || "").slice(0, 240);
        const d0 = await reorgData(), seat = ((d0.rounds || {})[round] || { seats: {} }).seats[key];
        if (!seat || !seat.snap) throw new HttpError(400, "That position isn't marked for this round.");
        const res = seat.result || {}, w = res.written;
        let req;
        if (action === "reorg-write") {
          if (res.answer !== "yes" || !res.name || !res.expires) throw new HttpError(400, "Enter who said yes and their new term end first.");
          if (w) throw new HttpError(400, "That one is already written to Current Offices.");
          req = { kind: "offices-set", office: seat.snap.office, occupant: { from: seat.snap.occupant, to: res.name }, expires: { from: seat.snap.expires, to: res.expires } };
        } else {
          if (!w) throw new HttpError(400, "Nothing to undo.");
          req = { kind: "offices-set", office: seat.snap.office, occupant: { from: w.name, to: seat.snap.occupant }, expires: { from: w.expires, to: seat.snap.expires } };
        }
        if (!scriptReady()) throw new HttpError(503, "The church Google connection isn't set up yet.");
        const r = await callScript(req);
        if (r && r.conflict) return reply({ ok: false, conflict: true });
        if (!r || !r.ok) throw new HttpError(r?.error ? 400 : 502, r?.error || "Google didn't answer. Try again.");
        const { data } = await changeReorg(d => {
          const s2 = d.rounds[round].seats[key]; s2.result = s2.result || {};
          s2.result.written = action === "reorg-write" ? { name: res.name, expires: res.expires, at: Date.now(), by: me.name } : null;
        });
        await orgSheet(true).catch(() => {});
        await logSchedule(me.name, "Current Offices", [{ dir: true, date: "", col: seat.snap.office,
          before: "", after: action === "reorg-write" ? `${seat.snap.occupant || "(empty)"} (ends ${seat.snap.expires || "-"}) → ${res.name} (ends ${res.expires})` : `put back to ${seat.snap.occupant || "(empty)"} (ends ${seat.snap.expires || "-"})` }]);
        return reply({ ok: true, data });
      }
      // the Offices tab: change one office's person / term length / term end any time (mid-term changes, extensions)
      if (action === "reorg-office-edit") {
        const t = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
        const req = { kind: "offices-set", office: t(body.office, 120), occupant: { from: t(body.occupant && body.occupant.from, 200), to: t(body.occupant && body.occupant.to, 200) } };
        for (const k of ["expires", "term"]) if (body[k]) req[k] = { from: t(body[k].from, 60), to: t(body[k].to, 60) };
        if (!req.office) throw new HttpError(400, "Pick the office.");
        if (!scriptReady()) throw new HttpError(503, "The church Google connection isn't set up yet.");
        const r = await callScript(req);
        if (r && r.conflict) return reply({ ok: false, conflict: true });
        if (!r || !r.ok) throw new HttpError(r?.error ? 400 : 502, r?.error || "Google didn't answer. Try again.");
        const sheet = await orgSheet(true).catch(() => null);
        const bits = [req.occupant.from !== req.occupant.to ? `${req.occupant.from || "(empty)"} → ${req.occupant.to || "(empty)"}` : "",
          req.term && req.term.from !== req.term.to ? `term ${req.term.from || "-"} → ${req.term.to || "-"}` : "",
          req.expires && req.expires.from !== req.expires.to ? `ends ${req.expires.from || "-"} → ${req.expires.to || "-"}` : ""].filter(Boolean);
        await logSchedule(me.name, "Current Offices", [{ dir: true, date: "", col: req.office, before: "", after: bits.join("; ") || "no change" }]);
        return reply({ ok: true, sheet });
      }
      // count the nominations on the round's form (read only); "url" links a different form to the round first
      if (action === "reorg-tally") {
        if (!round) throw new HttpError(400, "Pick the round.");
        const R0 = ((await reorgData()).rounds || {})[round] || {};
        const url = String(body.url || "").trim().slice(0, 500);
        if (url && !/^https:\/\/docs\.google\.com\/forms\/d\/[\w-]+/.test(url)) throw new HttpError(400, "Paste the form's link from Google Forms (it starts with https://docs.google.com/forms/d/).");
        const form = url ? { url } : R0.form;
        if (!form || !(form.id || form.url)) throw new HttpError(400, "There's no form for this round yet.");
        const r = await script({ kind: "reorg-tally", id: url ? "" : form.id || "", url: form.url });
        if (!r || !r.ok) throw new HttpError(400, (r && r.error) || "Couldn't read the form.");
        if (url) {
          await changeReorg(d => { const X = (d.rounds = d.rounds || {})[round] = d.rounds[round] || { seats: {} }; X.form = { url: r.url || url, id: r.id || "", at: Date.now(), by: me.name, linked: true }; });
          await logSchedule(me.name, "Reorganization", [{ dir: true, date: "", col: r.title || "Form", before: "", after: "form linked to the round" }]);
        }
        return reply({ ok: true, tally: { ...r, at: Date.now() }, data: url ? await reorgData() : undefined });
      }
      if (action === "reorg-form") {
        if (!round) throw new HttpError(400, "Pick the round.");
        const t = (v, n) => String(v ?? "").slice(0, n);
        const positions = (Array.isArray(body.positions) ? body.positions : []).slice(0, 60).map(p => ({ title: t(p.title, 200), help: t(p.help, 3000) })).filter(p => p.title);
        if (!positions.length) throw new HttpError(400, "Mark at least one position Open first.");
        const r = await script({ kind: "reorg-form", title: t(body.title, 200), intro: t(body.intro, 8000), members: t(body.members, 8000), attendees: t(body.attendees, 8000), positions });
        await changeReorg(d => { const R0 = (d.rounds = d.rounds || {})[round] = d.rounds[round] || { seats: {} }; R0.form = { url: r.url, id: r.id || "", at: Date.now(), by: me.name }; });
        await logSchedule(me.name, "Reorganization", [{ dir: true, date: "", col: t(body.title, 200), before: "", after: "draft form made in Google Forms" }]);
        return reply(r);
      }
      throw new HttpError(400, "Unknown action.");
    }

    // Baptism Records / Baby Dedication Records tabs
    if (action === "recs-read" || action === "recs-save") {
      const which = body.which === "dedication" ? "dedication" : "baptism";
      needRec(which);
      if (action === "recs-read") return reply(await script({ kind: "recs-read", which }));
      const KEYS = which === "dedication" ? ["name", "parents", "born", "dedicated"] : ["date", "name", "member"];
      const t = v => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
      const row = v => Number.isInteger(v) && v > 0 && v < 5000 ? v : 0;
      const op = String(body.op || ""), req = { kind: "recs-save", which, op };
      if (op === "edit") {
        req.row = row(body.row); req.name = t(body.name); req.changes = {};
        for (const k of KEYS) if (body.changes && body.changes[k]) req.changes[k] = { from: t(body.changes[k].from), to: t(body.changes[k].to) };
        if (!req.row || !Object.keys(req.changes).length) return reply({ ok: true, changed: [] });
      } else if (op === "add") {
        req.values = Object.fromEntries(KEYS.map(k => [k, t(body.values && body.values[k])]));
        if (!req.values.name) throw new HttpError(400, "Type the name.");
        if (which === "dedication") { req.year = /^\d{4}$/.test(String(body.year)) ? String(body.year) : ""; if (!req.year) throw new HttpError(400, "Pick the year."); }
      } else if (op === "remove") { req.row = row(body.row); req.name = t(body.name); if (!req.row) throw new HttpError(400, "Pick the record."); }
      else throw new HttpError(400, "Unknown action.");
      if (!scriptReady()) throw new HttpError(503, "The church Google connection isn't set up yet.");
      const r = await callScript(req);
      if (r && r.conflict) return reply({ ok: false, conflict: true });
      if (!r || !r.ok) throw new HttpError(r?.error ? 400 : 502, r?.error || "Google didn't answer. Try again.");
      const who = op === "add" ? req.values.name : req.name, tab = which === "dedication" ? "Baby Dedications" : "Baptisms";
      const what = op === "add" ? "added" : op === "remove" ? "removed" : (r.changed || []).map(c => `${c.key}: ${c.before || "(blank)"} → ${c.after || "(blank)"}`).join("; ");
      if (op !== "edit" || (r.changed || []).length) await logSchedule(me.name, tab, [{ dir: true, date: "", col: who, before: "", after: what }]);
      // A baptism marked "Became a member? Yes" also marks them a member on Members & attendees (joined = baptism date)
      if (which === "baptism" && op !== "remove") {
        const ch = req.changes || {}, vals = req.values || {};
        const memberNow = op === "add" ? vals.member : ch.member ? ch.member.to : "";
        if (/^y/i.test(memberNow || "")) {
          const name = op === "add" ? vals.name : (ch.name ? ch.name.to : req.name);
          const date = op === "add" ? vals.date : (ch.date ? ch.date.to : t(body.current && body.current.date));
          r.member = await markMember(name, date).catch(x => ({ done: false, note: `They weren't marked as a member on Members & attendees (${x.message}).` }));
        }
      }
      return reply(r);
    }

    // Finds `name` on Members & attendees and fills in "Member - Joined" with `date` (as M-D-YYYY, the sheet's style)
    // if it's empty or just "-". Never overwrites a real joined date. Returns {done, note} for the toast.
    async function markMember(name, date) {
      const norm = v => String(v || "").toLowerCase().replace(/[^a-z ]/g, "").replace(/\s+/g, " ").trim();
      const d = await script({ kind: "dir-read" });
      const hits = (d.people || []).filter(p => norm(p.name) === norm(name));
      if (hits.length !== 1) return { done: false, note: hits.length ? `There's more than one ${name} on Members & attendees, so mark the right one as a member there.` : `${name} isn't on Members & attendees yet. Add them there and tick "Member of Mt Zion".` };
      const p = hits[0], was = String(p.joined || "").trim();
      if (/\d/.test(was)) return { done: false, note: `${name} was already a member (joined ${was}).` };
      const m = String(date || "").match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})$/);
      const joined = m ? `${+m[1]}-${+m[2]}-${m[3].length === 2 ? "20" + m[3] : m[3]}` : (String(date || "").trim() || "-");
      const r = await callScript({ kind: "dir-save", op: "edit", row: p.row, name: p.name, changes: { joined: { from: was, to: joined } } });
      if (!r || !r.ok) return { done: false, note: `${name} wasn't marked as a member on Members & attendees (${r?.conflict ? "the list was being changed" : r?.error || "no answer"}).` };
      await logSchedule(me.name, "Members", [{ dir: true, date: "", col: p.name, before: "", after: `joined: ${was || "(blank)"} → ${joined} (from their baptism)` }]);
      return { done: true, note: `${name} is now marked as a member on Members & attendees (joined ${joined}).` };
    }

    async function dirOffCalendar(names, family) {
      const norm = v => String(v || "").toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
      const nameOf = title => String(title || "").split(/\s*[|\-–—:,]\s*(?=(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))/i)[0].trim();
      const list = (await script({ kind: "bday-list" })).birthdays || [], notes = [], drop = [];
      for (const n of names) {
        const hit = list.filter(e => !/♥|&/.test(e.title) && norm(nameOf(e.title)) === norm(n));
        if (hit.length) drop.push(...hit); else if (!family) notes.push(`${n} had no birthday on the birthday calendar under that name, so nothing was taken off for them.`);
      }
      if (family && names.length >= 2) {
        const parts = names.slice(0, 2).map(n => norm(n).split(" ")), last = parts[0][parts[0].length - 1];
        drop.push(...list.filter(e => /♥|&/.test(e.title) && (w => w.includes(parts[0][0]) && w.includes(parts[1][0]) && w.includes(last))(norm(nameOf(e.title)).split(" "))));
      }
      const seen = new Set();
      for (const e of drop) {
        if (seen.has(e.id)) continue; seen.add(e.id);
        await script({ kind: "bday-delete", id: e.id });
        notes.unshift(`Taken off the birthday calendar: ${e.title}.`);
        await logSchedule(me.name, "Birthdays", [{ dir: true, date: "", col: nameOf(e.title), before: e.title, after: "deleted (removed from Members & attendees)" }]);
      }
      return notes;
    }
    // Members & attendees -> the birthday calendar for one person. Returns notes for the screen.
    async function dirToCalendar(name, oldName) {
      const MON = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
      const norm = v => String(v || "").toLowerCase().replace(/[^a-z ]/g, " ").replace(/\s+/g, " ").trim();
      const parse = (v) => {
        const t = String(v || "").trim(); let m, mo, d, y;
        if ((m = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t))) [y, mo, d] = [+m[1], +m[2], +m[3]];
        else if ((m = /^(\d{1,2})[\/\-.](\d{1,2})(?:[\/\-.](\d{2}|\d{4}))?$/.exec(t))) [mo, d, y] = [+m[1], +m[2], m[3] ? +m[3] : 0];
        else if ((m = /^([a-z]+)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s*(\d{4})?$/i.exec(t))) { mo = MON.findIndex(x => x.toLowerCase().startsWith(m[1].toLowerCase().slice(0, 3))) + 1; d = +m[2]; y = m[3] ? +m[3] : 0; }
        else return null;
        if (y && y < 100) y += y > new Date().getFullYear() % 100 ? 1900 : 2000;
        if (!(mo >= 1 && mo <= 12 && d >= 1 && d <= 31)) return null;
        return { mo, d, y };
      };
      const titleOf = (n, p) => `${n} | ${MON[p.mo - 1]} ${p.d}${p.y ? ", " + p.y : ""}`;
      const dateOf = p => `${p.y || new Date().getFullYear()}-${String(p.mo).padStart(2, "0")}-${String(p.d).padStart(2, "0")}`;
      const nameOf = title => String(title || "").split(/\s*[|\-–—:,]\s*(?=(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec))/i)[0].trim();
      const d = await script({ kind: "dir-read" });
      const people = d.people || [], me2 = people.find(p => norm(p.name) === norm(name));
      if (!me2) return [];
      const fam = []; { let cur = []; for (const p of people) { cur.push(p); if (p.end) { if (cur.includes(me2)) fam.push(...cur); cur = []; } } }
      const list = (await script({ kind: "bday-list" })).birthdays || [], notes = [];
      // same day of the year and a shared first or last name: already there, maybe spelled another way
      const near = (title, p, anniv) => list.find(e => /♥|&/.test(e.title) === anniv && e.date.slice(5) === dateOf(p).slice(5)
        && norm(nameOf(e.title)).split(" ").some(w => w.length > 2 && norm(title.split("|")[0]).split(" ").includes(w)));
      const put = async (have, title, p, label) => {
        if (!have) { const n = near(title, p, label === "Anniversary"); if (n) return; }
        if (have && have.date.slice(5) === dateOf(p).slice(5) && have.title === title) return;
        await script({ kind: "bday-save", id: have ? have.id : "", title, date: dateOf(p) });
        notes.push(`${label} ${have ? "changed on" : "added to"} the birthday calendar: ${title}.`);
      };
      // birthday
      if (String(me2.birth || "").trim()) {
        const p = parse(me2.birth);
        if (!p) notes.push(`The birthday "${me2.birth}" couldn't be read, so it isn't on the birthday calendar. Type it like 3/14/1985.`);
        else {
          const have = list.find(e => !/♥|&/.test(e.title) && [norm(me2.name), norm(oldName)].filter(Boolean).includes(norm(nameOf(e.title))));
          await put(have, titleOf(me2.name.trim(), p), p, "Birthday");
        }
      }
      // anniversary: the couple is the first two people of the family
      if (String(me2.anniv || "").trim()) {
        const p = parse(me2.anniv);
        if (!p) notes.push(`The anniversary "${me2.anniv}" couldn't be read, so it isn't on the birthday calendar.`);
        else {
          const couple = fam.slice(0, 2).includes(me2) ? fam.slice(0, 2) : [me2];
          const parts = couple.map(x => String(x.name).trim().split(/\s+/)), lasts = parts.map(x => x.length > 1 ? x[x.length - 1] : "");
          const label = parts.length === 2 && lasts[0] && lasts[0] === lasts[1] ? `${parts[0].slice(0, -1).join(" ")} ♥ ${parts[1].slice(0, -1).join(" ")} ${lasts[0]}` : couple.map(x => x.name.trim()).join(" ♥ ");
          const first = norm(parts[0][0]), last = norm(lasts[0] || "");
          const have = list.find(e => /♥|&/.test(e.title) && norm(nameOf(e.title)).split(" ").includes(first) && (!last || norm(nameOf(e.title)).split(" ").includes(last)));
          await put(have, titleOf(label, p), p, "Anniversary");
        }
      }
      return notes;
    }

    // ---------- Records › Sunday School: children placed in the age-based classes by birthday ----------
    // Reads Members & attendees (name, birthdate, family only) and the class offices on Current Offices
    // (teachers). The app works out ages and classes; the server keeps hand placements and the settings.
    if (action === "ss-read" || action === "ss-set") {
      needRec("ss");
      const t = (v, n) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, n);
      if (action === "ss-set") {
        let what = "";
        const { data } = await changeSS(d => {
          d.overrides = d.overrides || {};
          if (body.override) {
            const name = t(body.override.name, 80), to = t(body.override.to, 120);
            if (!name) throw new HttpError(400, "Pick the child.");
            if (to) d.overrides[name] = to; else delete d.overrides[name];
            what = `${name}: ${to === "none" ? "not in a class" : to || "back to the class for their age"}`;
          }
          if (body.extras != null) { const n = Math.round(Number(body.extras)); if (!(n >= 0 && n <= 50)) throw new HttpError(400, "Extra copies: 0 to 50."); d.extras = n; what = `extra copies per class: ${n}`; }
          if (body.flow) { d.flow = body.flow === "yearly" ? "yearly" : "quarterly"; what = `book orders: ${d.flow}`; }
          if (body.yearStart) { if (!/^(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/.test(String(body.yearStart))) throw new HttpError(400, "Pick the month and day."); d.yearStart = String(body.yearStart); what = `yearly order date: ${d.yearStart}`; }
        });
        if (what) await logSchedule(me.name, "Sunday School", [{ dir: true, date: "", col: "Sunday School", before: "", after: what }]);
        return reply({ ok: true, settings: data });
      }
      const [dir, sheet, settings] = await Promise.all([script({ kind: "dir-read" }), orgSheet(false), ssData()]);
      let fam = 0, pos = 0;
      const people = (dir.people || []).map(p => { const o = { name: String(p.name || "").trim(), birth: String(p.birth || "").trim(), fam, pos: pos++ }; if (p.end) { fam++; pos = 0; } return o; }).filter(p => p.name);
      return reply({ ok: true, people, classes: ssClasses(sheet && sheet.offices), sheetError: sheet && !sheet.offices ? sheet.error || "Current Offices couldn't be read." : "", settings });
    }

    // The people directory: the "Attendee/Member List" tab (families end at a thick border under the name).
    if (action === "dir-read" || action === "dir-save") {
      needRec("people");
      if (action === "dir-read") return reply(await script({ kind: "dir-read" }));
      const KEYS = ["joined", "name", "cell", "home", "email", "address", "birth", "anniv"];
      const t = v => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
      const row = v => Number.isInteger(v) && v > 1 && v < 5000 ? v : 0;
      const op = String(body.op || ""), req = { kind: "dir-save", op };
      if (op === "edit") {
        req.row = row(body.row); req.name = t(body.name); req.changes = {};
        for (const k of KEYS) if (body.changes && body.changes[k]) req.changes[k] = { from: t(body.changes[k].from), to: t(body.changes[k].to) };
        if (!req.row || !Object.keys(req.changes).length) return reply({ ok: true, changed: [] });
      } else if (op === "add") {
        req.values = Object.fromEntries(KEYS.map(k => [k, t(body.values && body.values[k])]));
        if (!req.values.name) throw new HttpError(400, "Type their name.");
        if (body.after) { req.after = { row: row(body.after.row), name: t(body.after.name) }; if (!req.after.row) throw new HttpError(400, "Pick the family."); }
      } else if (op === "remove") { req.row = row(body.row); req.name = t(body.name); if (!req.row) throw new HttpError(400, "Pick the person."); }
      else if (op === "remove-family") {
        req.people = (Array.isArray(body.people) ? body.people : []).slice(0, 40).map(p => ({ row: row(p && p.row), name: t(p && p.name) }));
        if (!req.people.length || req.people.some(p => !p.row)) throw new HttpError(400, "Pick the family.");
      }
      else throw new HttpError(400, "Unknown action.");
      if (!scriptReady()) throw new HttpError(503, "The church Google connection isn't set up yet.");
      const r = await callScript(req);
      if (r && r.conflict) return reply({ ok: false, conflict: true });
      if (!r || !r.ok) throw new HttpError(r?.error ? 400 : 502, r?.error || "Google didn't answer. Try again.");
      const name = op === "edit" ? req.name : op === "add" ? req.values.name : op === "remove-family" ? req.people.map(p => p.name).join(", ") : req.name;
      const what = op === "add" ? (req.after ? `added to the family of ${req.after.name}` : "added as a new family")
        : op === "remove-family" ? "family removed (moved to the Former Attendees tab)"
        : op === "remove" ? "removed (moved to the Former Attendees tab)" : (r.changed || []).map(c => `${c.key}: ${c.before || "(blank)"} → ${c.after || "(blank)"}`).join("; ");
      if (op !== "edit" || (r.changed || []).length) await logSchedule(me.name, "Members", [{ dir: true, date: "", col: name, before: "", after: what }]);
      // A birthday or anniversary typed here also goes on the birthday calendar (regular attenders only;
      // the Contact Info form never does this). Fixes the date if they're already on it; never adds twice.
      const touched = op === "add" ? !!(req.values.birth || req.values.anniv) : op === "edit" && ["birth", "anniv", "name"].some(k => req.changes[k]);
      // Removed from the list: their birthday comes off the birthday calendar (exact name only), and when a
      // whole family goes, the couple's anniversary too. Each deleted entry is logged so it can be put back.
      if ((op === "remove" || op === "remove-family") && can(me, "birthdays")) {
        const gone = op === "remove" ? [req.name] : req.people.map(p => p.name);
        r.bday = await dirOffCalendar(gone, op === "remove-family").catch(x => [`The birthday calendar wasn't updated (${x.message}).`]);
      }
      if (touched && can(me, "birthdays")) {
        const who = op === "add" ? req.values.name : (req.changes.name ? req.changes.name.to : req.name);
        r.bday = await dirToCalendar(who, op === "edit" && req.changes.name ? req.changes.name.from : "").catch(x => [`The birthday calendar wasn't updated (${x.message}).`]);
      }
      return reply(r);
    }
    if (action.startsWith("sched-")) {
      needRec("sched");
      const year = /^\d{4}$/.test(String(body.year || "")) ? String(body.year) : "";
      if (action === "sched-read") return reply(await script({ kind: "sched-read", year }));
      if (action === "sched-log") return reply({ ok: true, entries: (await scheduleLog()).slice(0, 60) });
      if (action === "sched-set") {
        const date = /^\d{4}-\d{2}-\d{2}$/.test(body.date || "") ? body.date : "";
        if (!year || !date) throw new HttpError(400, "Pick a Sunday.");
        const changes = (Array.isArray(body.changes) ? body.changes : []).slice(0, 30).map(c => ({
          col: String(c.col || "").slice(0, 80), from: String(c.from ?? "").slice(0, 300), to: String(c.to ?? "").slice(0, 300),
          ...(typeof c.strike === "boolean" ? { strike: c.strike } : {}) })).filter(c => c.col);
        if (!changes.length) return reply({ ok: true, changed: [] });
        if (!scriptReady()) throw new HttpError(503, "The church Google connection isn't set up yet.");
        const r = await callScript({ kind: "sched-set", year, date, changes });
        if (r && r.conflict) return reply({ ok: false, conflict: true, conflicts: r.conflicts });
        if (!r || !r.ok) throw new HttpError(502, `Google said: ${r?.error || "no answer"}. Try again.`);
        await logSchedule(me.name, year, (r.changed || []).map(c => ({ date, ...c })));
        return reply(r);
      }
      if (action === "sched-new-year") {
        if (!year) throw new HttpError(400, "Pick the year.");
        const r = await script({ kind: "sched-new-year", year });
        await logSchedule(me.name, year, [{ date: "", col: "(new year tab)", before: "", after: `${r.sundays} Sundays` }]);
        return reply(r);
      }
      throw new HttpError(400, "Unknown action.");
    }
    if (action === "minutes-original") { if (!pagesFor((await loadState()).docs).includes("meetings")) need("meetings"); return reply(await script({ kind: "drive-file", fileId: str(body.fileId), root: "minutes" })); }

    // ---------- Calendar (church events + the birthdays calendar, through the Apps Script) ----------
    if (action.startsWith("cal-") || action.startsWith("bday-")) {
      need(action.startsWith("bday-") ? "birthdays" : "calendar");   // birthdays are their own, private page
      const day = v => /^\d{4}-\d{2}-\d{2}$/.test(v || "") ? v : "";
      const time = v => /^\d{1,2}:\d{2}$/.test(v || "") ? v : "";
      const text = (v, n) => String(v || "").slice(0, n);
      if (action === "cal-list") {
        if (!day(body.from) || !day(body.to)) throw new HttpError(400, "Pick dates.");
        return reply(await script({ kind: "cal-list", from: body.from, to: body.to }));
      }
      // When an event goes in the bulletin's Dates to Remember (undefined = leave it as it is)
      const remember = v => v == null ? undefined : ["", "never", "now", "week", "1w", "2w", "3w", "1m", "2m", "3m", "4m", "6m"].includes(String(v)) ? String(v) : (() => { throw new HttpError(400, "Pick when it goes in Dates to Remember."); })();
      if (action === "cal-save") {
        if (!text(body.title, 200).trim()) throw new HttpError(400, "Give the event a name.");
        if (!day(body.date)) throw new HttpError(400, "Pick the date.");
        if (!body.allDay && !time(body.time)) throw new HttpError(400, "Pick a start time, or tick All day.");
        return reply(await script({ kind: "cal-save", id: calId(body.id), title: text(body.title, 200), date: body.date, endDate: day(body.endDate),
          allDay: !!body.allDay, time: time(body.time), endTime: time(body.endTime), location: text(body.location, 300),
          description: text(body.description, 2000), remember: remember(body.remember) }));
      }
      if (action === "cal-remember") return reply(await script({ kind: "cal-remember", id: calId(body.id), remember: remember(body.remember) ?? "" }));
      if (action === "cal-delete") return reply(await script({ kind: "cal-delete", id: calId(body.id) }));
      if (action === "bday-list") return reply(await script({ kind: "bday-list" }));
      if (action === "bday-save" || action === "bday-move") {
        if (action === "bday-save" && !text(body.title, 200).trim()) throw new HttpError(400, "Type a name.");
        if (action === "bday-save" && !day(body.date)) throw new HttpError(400, "Pick the date.");
        return reply(await script({ kind: action, id: calId(body.id), title: text(body.title, 200), date: day(body.date) }));
      }
      if (action === "bday-delete") return reply(await script({ kind: "bday-delete", id: calId(body.id) }));
      throw new HttpError(400, "Unknown action.");
    }

    if (action === "minutes-scan" || action === "minutes-import") need("meetings");
    if (action === "write") { // each change needs the page it belongs to
      // services/ needs that page; meeting documents are checked group by group in applyOp
      for (const op of Array.isArray(body.ops) ? body.ops.slice(0, 40) : []) if (String(op?.path || "").startsWith("services/")) need("services");
      await loadState();
    }

    if (action === "minutes-scan") {
      if (!me.admin) throw new HttpError(403, "Only team admins can import old minutes.");
      const r = await script({ kind: "minutes-scan" });
      return reply({ ...r, docs: (r.docs || []).filter(d => !/\btemplate\b/i.test(d.name)) });
    }
    if (action === "minutes-import") {
      if (!me.admin) throw new HttpError(403, "Only team admins can import old minutes.");
      const ids = (Array.isArray(body.ids) ? body.ids : []).map(str).filter(Boolean).slice(0, 4);
      const r = await script({ kind: "minutes-read", ids });
      const names = leaderNames(users);
      const { data } = await changeState(s => { for (const d of r.docs) { const p = parseOldMinutes(d, names); s.docs["past/" + p.id] = p.doc; } });
      return reply({ ...view(data), imported: r.docs.length });
    }

    if (action === "write") {
      const ops = Array.isArray(body.ops) ? body.ops.slice(0, 40) : [];
      const effects = [];
      const { data } = await changeState(s => {
        for (const op of ops) applyOp(s, op, me, users, effects);
        if (JSON.stringify(s).length > MAX_STATE) throw new HttpError(413, "The agenda is full. Remove some old items.");
      });
      const after = runEffects(effects, users);
      if (context?.waitUntil) context.waitUntil(after); else await after;
      return reply(view(data));
    }

    // ---------- admins: the team ----------
    if (!me.admin) throw new HttpError(403, "Only team admins can do that.");
    const access = () => ({ leader: body.leader !== false, pages: (Array.isArray(body.pages) ? body.pages : ["meetings"]).filter(p => PAGES.includes(p)) });
    let extra = {};
    const { data: ud } = await changeUsers(async d => {
      if (action === "team-add") {
        const name = text(body.name, "Name", { max: 60 });
        if (d.users.some(u => u.name.toLowerCase() === name.toLowerCase())) throw new HttpError(400, `${name} is already on the team.`);
        d.users.push({ id: "u" + Math.random().toString(16).slice(2, 14), name, email: email(body.email), ...access(), ver: 1 });
      } else if (action === "team-update") {
        const u = d.users.find(x => x.id === body.id); if (!u) throw new HttpError(404, "That person wasn't found.");
        const name = text(body.name, "Name", { max: 60 });
        if (d.users.some(x => x.id !== u.id && x.name.toLowerCase() === name.toLowerCase())) throw new HttpError(400, `${name} is already on the team.`);
        if (u.id === me.id && body.leader === false) throw new HttpError(400, "You can't take yourself off the leadership team (that would end your admin access).");
        extra.renamed = u.name !== name ? [u.name, name] : null;
        u.name = name; u.email = email(body.email); Object.assign(u, access());
      } else if (action === "team-remove") {
        if (body.id === me.id) throw new HttpError(400, "You can't remove yourself.");
        const i = d.users.findIndex(x => x.id === body.id); if (i < 0) throw new HttpError(404, "That person wasn't found.");
        d.users.splice(i, 1); // their sign-in stops working right away
      } else if (action === "team-invite") {
        const u = d.users.find(x => x.id === body.id); if (!u) throw new HttpError(404, "That person wasn't found.");
        const token = newInvite(u);
        extra = { name: u.name, email: u.email, link: `${origin(req)}/agenda/?invite=${token}` };
      } else throw new HttpError(400, "Unknown action.");
    });
    // keep the names list the page uses for dropdowns in step with the team
    const st = await changeState(s => {
      const m = s.docs["config/meeting"] || (s.docs["config/meeting"] = {});
      m.leaders = leaderNames(ud.users);
      if (extra.renamed) for (const k of ["chairman", "minutes"]) if (m[k] === extra.renamed[0]) m[k] = extra.renamed[1];
    });
    if (action === "team-invite") {
      let emailed = false;
      if (extra.email && scriptReady()) {
        const r = await sendEmail(extra.email, "Your invite to the Mt. Zion meeting agenda",
          `Hi ${extra.name.split(" ")[0]},\n\nYou've been added to the Mt. Zion admin page. Tap this link on your phone to choose your PIN:\n\n${extra.link}\n\nThe link works for 14 days. After you set your PIN, add the page to your home screen so it opens like an app.\n\nMt. Zion House of Prayer`);
        emailed = !!r.ok;
      }
      return reply({ ...view(st.data, ud.users), invite: { link: extra.link, emailed } });
    }
    return reply(view(st.data, ud.users));
  } catch (err) {
    if (err instanceof HttpError) return reply({ error: err.message }, err.status);
    console.error(err);
    return reply({ error: "Something went wrong on the server. Try again." }, 500);
  }
};

const MAX_UPLOAD = 4 * 1024 * 1024;
const calId = v => String(v || "").replace(/[^A-Za-z0-9_@.-]/g, "").slice(0, 300);
const str = v => String(v || "").replace(/[^A-Za-z0-9_-]/g, "").slice(0, 200);
const origin = req => { const u = new URL(req.url); return u.hostname === "localhost" || u.hostname.endsWith(".netlify.app") ? u.origin : SITE; };
function email(v) {
  const s = String(v || "").trim();
  if (s && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw new HttpError(400, "That email address doesn't look right.");
  return s.slice(0, 120);
}

// ---------- document writes ----------
const PATH = /^(items|todos|past|live|config|services|groups|org)\/[A-Za-z0-9_.-]{1,80}$/;
const GROUP_ID = /^[a-z0-9-]{1,40}$/;
const forbid = msg => { throw new HttpError(403, msg); };
function applyOp(s, op, me, users, effects) {
  const p = String(op?.path || "");
  if (!PATH.test(p)) throw new HttpError(400, "That change couldn't be saved (bad path).");
  const [coll, id] = p.split("/");
  if (coll === "config") {
    if (!["meeting", "schedule", "org"].includes(id)) throw new HttpError(400, "That change couldn't be saved.");
    if (!me.admin) throw new HttpError(403, id === "org" ? "Only the leadership team can change the org chart." : "Only team admins can change meeting settings.");
  }
  const lead = isLeader(me), before = s.docs[p], data = op?.data && typeof op.data === "object" ? op.data : {};
  const G = lead ? null : new Set(myGroups(me, s.docs));
  if (coll === "org" && !me.admin) forbid("Only the leadership team can change the org chart.");
  if (coll === "groups") {
    // leaders make groups and pick the chairman; the chairman manages the members and schedule
    if (!GROUP_ID.test(id) || id === "leadership") throw new HttpError(400, "That change couldn't be saved.");
    if (!lead) {
      if (!before || before.chairman !== me.name) forbid("Only the leadership team or this group's chairman can change the group.");
      if (op.op === "delete") forbid("Only the leadership team can remove a group.");
      const chair = op.op === "set" ? data.chairman : ("chairman" in data ? data.chairman : before.chairman);
      if ((chair || "") !== (before.chairman || "")) forbid("Only the leadership team can choose a group's chairman.");
    }
  }
  if (coll === "items" || coll === "todos") {
    if (!lead) {
      if (before && !G.has(gidOf(before.meeting))) forbid("That belongs to a meeting you're not part of.");
      if (op.op !== "delete" && !G.has(gidOf(op.op === "set" ? data.meeting : ("meeting" in data ? data.meeting : before?.meeting)))) forbid("You can only add to meetings you're part of.");
    }
  }
  if (coll === "live" || coll === "past") {
    // only the chairman / minutes taker of that group (or a leader) runs the meeting; everyone else follows along
    const gid = coll === "live" ? id : gidOf(before ? before.type : data.type);
    if (coll === "live" && gid !== "leadership" && !s.docs["groups/" + gid]) throw new HttpError(400, "That meeting group doesn't exist.");
    if (!lead) {
      const g = s.docs["groups/" + gid], L = s.docs["live/" + gid] || {};
      if (!g || !G.has(gid)) forbid("That belongs to a meeting you're not part of.");
      const runners = [g.chairman, g.minutes, L.chairman, L.minutes, ...Object.values(g.overrides || {}).flatMap(o => [o.chairman, o.minutes])];
      if (coll === "past" && before) runners.push(before.chairman, before.minutes); // whoever ran that meeting can fix its minutes later
      if (!runners.filter(Boolean).includes(me.name)) forbid("Only the chairman or the minutes taker can change the meeting.");
      if (coll === "past" && op.op !== "delete" && "type" in data && gidOf(data.type) !== gid) forbid("That change couldn't be saved.");
    }
  }
  if (op.op === "delete") {
    delete s.docs[p];
    if (coll === "services" && before?.calEventId) effects.push({ kind: "svc-cal-delete", eventId: before.calEventId });
    return;
  }
  if (!op.data || typeof op.data !== "object" || Array.isArray(op.data)) throw new HttpError(400, "That change couldn't be saved.");
  let next;
  if (op.op === "set") next = { ...op.data };
  else if (op.op === "update") { if (!before) throw new HttpError(409, "That item was removed by someone else."); next = { ...before, ...op.data }; }
  else throw new HttpError(400, "That change couldn't be saved.");
  if (p === "config/meeting") next.leaders = leaderNames(users); // the team list is managed on the Team tab
  if (JSON.stringify(next).length > MAX_DOC) throw new HttpError(413, "That's too long to save.");
  s.docs[p] = next;
  // side effects, sent after the save succeeds
  if (coll === "todos" && next.owner && !next.done && (!before || before.owner !== next.owner)) effects.push({ kind: "todo-assigned", todo: next, by: me.name, group: groupName(s.docs, gidOf(next.meeting)) });
  if (coll === "past" && !before) effects.push({ kind: "minutes", past: next, meeting: s.docs["config/meeting"] || {}, group: gidOf(next.type) === "leadership" ? null : s.docs["groups/" + gidOf(next.type)] || null });
  if (coll === "past" && !next.imported) effects.push({ kind: "backup", path: p, past: next, group: groupName(s.docs, gidOf(next.type)) }); // a Google Doc copy, new or edited
  // a planned special service keeps its own event on the church calendar (the bulletin reads it from there)
  if (coll === "services" && id !== "template" && next.name && /^\d{4}-\d{2}-\d{2}$/.test(next.date || "")
      && (!next.calEventId || svcCalKey(next) !== svcCalKey(before || {}))) effects.push({ kind: "svc-cal", path: p });
}

// What the calendar event shows; when this changes, the event is updated.
const svcCalKey = d => JSON.stringify([d.name, d.date, d.time, d.location, d.moderator, d.food, d.foodNote, d.foodContact, d.parts, d.remember || ""]);
const SVC_MARK = "Special service"; // first line of the event's description; Bulletin.gs looks for it
function svcCalText(d) {
  const lines = [SVC_MARK];
  if (d.moderator) lines.push(`Moderator: ${d.moderator}`);
  const parts = (d.parts || []).filter(x => x.part);
  if (parts.length) lines.push("", "Order of service:", ...parts.map((x, i) => `${i + 1}. ${x.part}${x.who ? ` - ${x.who}` : ""}`));
  if (d.food && d.food !== "None") lines.push("", `Food: ${d.food}${d.foodNote ? ` (${d.foodNote})` : ""}`, ...(d.foodContact ? [`Letting the food people know: ${d.foodContact}`] : []));
  return lines.join("\n").slice(0, 2000);
}
const addHour = (t, h) => { const m = /^(\d{2}):(\d{2})$/.exec(t || ""); if (!m) return ""; const x = Math.min(23 * 60 + 59, +m[1] * 60 + +m[2] + h * 60); return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`; };

async function runEffects(effects, users) {
  const byName = n => users.find(u => u.name === n);
  for (const e of effects) {
    try {
      if (e.kind === "backup") {
        // copy of the minutes in the church Drive, in case the website is ever down
        const p = e.past, year = String(p.date || "").slice(0, 4) || String(new Date().getFullYear());
        const title = `${p.title || ({ leadership: "Leadership Meeting" })[gidOf(p.type)] || e.group || "Meeting"} ${p.date || ""}`.trim();
        const r = await callScript({ kind: "minutes-doc", docId: p.backupDocId || "", year, title, text: minutesText(p, false, e.group) });
        if (r?.ok && r.docId && r.docId !== p.backupDocId) await changeState(s => { if (s.docs[e.path]) s.docs[e.path].backupDocId = r.docId; });
      }
      if (e.kind === "svc-cal-delete") await callScript({ kind: "cal-delete", id: e.eventId });
      if (e.kind === "svc-cal") {
        const d = (await readState()).docs[e.path]; // the latest version, in case of quick edits
        if (!d || !d.name || !d.date) continue;
        const ev = { kind: "cal-save", title: d.name.slice(0, 200), date: d.date, endDate: d.date, allDay: !d.time, time: d.time || "",
          endTime: d.time ? addHour(d.time, 2) : "", location: (d.location || "").slice(0, 300), description: svcCalText(d),
          // Dates to Remember: "" = the usual 6 weeks before (no tag); "never" = leave it out
          remember: ["never", "now", "week", "1w", "2w", "3w", "1m", "2m", "3m", "4m", "6m"].includes(d.remember) ? d.remember : "" };
        let r = await callScript({ ...ev, id: d.calEventId || "" });
        if (!r?.ok && d.calEventId) r = await callScript({ ...ev, id: "" }); // removed in Google Calendar: make a new one
        const id = r?.event?.id;
        if (r?.ok && id && id !== d.calEventId) await changeState(s => { if (s.docs[e.path]) s.docs[e.path].calEventId = id; });
      }
      if (e.kind === "todo-assigned") {
        const u = byName(e.todo.owner);
        if (u?.email) await sendEmail(u.email, `To-do: ${e.todo.text}`,
          `Hi ${u.name.split(" ")[0]},\n\nYou have a new to-do from the ${(e.group || "leadership meeting").toLowerCase()}:\n\n  ${e.todo.text}${e.todo.issueText ? `\n  (from: ${e.todo.issueText})` : ""}${e.todo.due ? `\n  Due: ${e.todo.due}` : ""}\n\nCheck it off when it's done: ${SITE}/agenda/#todos\n\nMt. Zion House of Prayer`);
      }
      if (e.kind === "minutes" && e.past.type === "leadership" && e.past.schedule?.length) {
        // Message + Moderator go into the year tab of the Master Information Lists sheet
        await callScript({ kind: "schedule", rows: e.past.schedule.map(r => ({ date: r.date, message: r.message || "", moderator: r.moderator || "" })) });
      }
      if (e.kind === "minutes" && e.meeting.emailMinutes) {
        // the leadership team gets leadership minutes; a group's minutes go to the people in that group
        const g = e.group, names = g ? [g.chairman, g.minutes, ...(g.members || [])].filter(Boolean) : null;
        const to = users.filter(u => names ? names.includes(u.name) : isLeader(u)).map(u => u.email).filter(Boolean).join(",");
        if (to) await sendEmail(to, `Minutes: ${e.past.title || g?.name || "Leadership meeting"} ${e.past.date}`, minutesText(e.past, true, g?.name));
      }
    } catch (err) { console.error("Agenda follow-up failed:", e.kind, err); }
  }
}

function minutesText(p, withLink = true, groupLabel = "") {
  const L = [];
  L.push(`${p.title || (gidOf(p.type) === "leadership" ? "Pastor Leadership Meeting" : groupLabel || "Meeting")} — ${p.date}`, "");
  if (p.present?.length) L.push(`Present: ${p.present.join(", ")}`);
  if (p.absent?.length) L.push(`Absent: ${p.absent.join(", ")}`);
  if (p.headcount != null) L.push(`Attendance: ${p.headcount}`);
  if (p.chairman) L.push(`Chairman: ${p.chairman}   Minutes: ${p.minutes || ""}`);
  L.push("");
  if (p.resolved?.length) { L.push("RESOLVED"); p.resolved.forEach(r => L.push(`- ${r.text}${r.resolution ? `\n    Decision: ${r.resolution}` : ""}${r.notes ? `\n    ${r.notes}` : ""}`)); L.push(""); }
  if (p.handedOff?.length) { L.push("HANDED OFF TO A TO-DO"); p.handedOff.forEach(r => L.push(`- ${r.text}`)); L.push(""); }
  if (p.discussed?.length) { L.push("DISCUSSED, STILL OPEN"); p.discussed.forEach(r => L.push(`- ${r.text}\n    ${r.notes}`)); L.push(""); }
  if (p.dropped?.length) { L.push("DROPPED"); p.dropped.forEach(r => L.push(`- ${r.text}${r.reason ? ` (${r.reason})` : ""}`)); L.push(""); }
  if (p.newTodos?.length) { L.push("TO-DOS ASSIGNED"); p.newTodos.forEach(t => L.push(`- ${t.text} (${t.owner || "unassigned"}${t.due ? `, due ${t.due}` : ""})`)); L.push(""); }
  if (p.doneTodos?.length) { L.push("TO-DOS COMPLETED"); p.doneTodos.forEach(t => L.push(`- ${t.text}${t.owner ? ` (${t.owner})` : ""}`)); L.push(""); }
  if (p.schedule?.length) { L.push(`SERVICE SCHEDULE${p.scheduleMonth ? " " + p.scheduleMonth : ""}`); p.schedule.forEach(r => L.push(`- ${r.date}: Message ${r.message || "-"}, Moderator ${r.moderator || "-"}`)); L.push(""); }
  if (p.notes) { L.push("OTHER NOTES", p.notes, ""); }
  if (p.editedAt) L.push(`Edited${p.editedBy ? " by " + p.editedBy : ""} ${new Date(p.editedAt).toDateString()}`);
  if (withLink) L.push(`Full minutes: ${SITE}/agenda/#minutes`);
  return L.join("\n");
}

// ---------- importing old minutes (Google Docs) ----------
// The old Docs start with a loose header (Present / Absent / Date / Location / Chairman / Minutes /
// Called to order / Adjourned), then free text. The header becomes fields; the rest is kept as text.
const MONTH_NAMES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const pad = n => String(n).padStart(2, "0");
function parseOldMinutes(d, leaderList) {
  const lines = String(d.text || "").replace(/\r/g, "").split("\n").map(l => l.replace(/\t/g, " ").replace(/\s+$/, ""));
  const field = (label) => { const re = new RegExp("^\\s*" + label + "\\s*:\\s*(.*)$", "i"); for (const l of lines) { const m = re.exec(l); if (m) return m[1].trim(); } return ""; };
  // names listed under Present: / Absent: (one per line, or on the same line, comma separated)
  const block = (label, stops) => {
    const i = lines.findIndex(l => new RegExp("^\\s*" + label + "\\s*:", "i").test(l)); if (i < 0) return [];
    const out = [lines[i].replace(/^[^:]*:/, "")];
    for (let j = i + 1; j < lines.length && !stops.some(s => new RegExp("^\\s*" + s + "\\s*:", "i").test(lines[j])); j++) out.push(lines[j]);
    return out.join(",").split(/[,\n]/).map(x => x.trim()).filter(x => x && x.length < 40);
  };
  const full = n => { const hits = leaderList.filter(f => f.toLowerCase().split(" ")[0] === n.toLowerCase() || f.toLowerCase() === n.toLowerCase()); return hits.length === 1 ? hits[0] : n; };
  const stops = ["absent", "present", "date", "location", "chairman", "minutes", "called to order", "adjourned", "service schedule", "agenda"];

  // the date: "Date: 11/4/26", else a month (and year) in the name or folders
  let date = "", guessed = false;
  const dm = /(\d{1,2})\s*[\/.-]\s*(\d{1,2})\s*[\/.-]\s*(\d{2,4})/.exec(field("date"));
  if (dm) { const y = dm[3].length === 2 ? 2000 + +dm[3] : +dm[3]; date = `${y}-${pad(dm[1])}-${pad(dm[2])}`; }
  // a date written into the name ("2024-04-27 | Men's Meeting", "2025 -04-19| ...")
  if (!date) { const im = /\b(20\d\d)\s*-\s*(\d{1,2})\s*-\s*(\d{1,2})\b/.exec(d.name || ""); if (im) date = `${im[1]}-${pad(im[2])}-${pad(im[3])}`; }
  // or near the top of the text ("4-27-2024 7am at Church House")
  if (!date) { const tm = /\b(\d{1,2})[\/-](\d{1,2})[\/-](20\d\d)\b/.exec(lines.slice(0, 8).join(" ")); if (tm) date = `${tm[3]}-${pad(tm[1])}-${pad(tm[2])}`; }
  if (!date) {
    const hay = `${d.name} ${(d.path || []).join(" ")}`.toLowerCase();
    const mi = MONTH_NAMES.findIndex(m => new RegExp("\\b" + m + "[a-z]*\\b").test(hay));
    const ym = /\b(20\d\d)\b/.exec(hay) || /\b(20\d\d)\b/.exec(new Date(d.modified || Date.now()).getFullYear() + "");
    const dayM = /\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b/.exec(hay);
    if (mi >= 0 && ym) {
      if (dayM) date = `${ym[1]}-${pad(mi + 1)}-${pad(dayM[1])}`;
      else { date = firstWednesday(`${ym[1]}-${pad(mi + 1)}`); guessed = true; }
    } else { const t = new Date(d.modified || Date.now()); date = `${t.getFullYear()}-${pad(t.getMonth() + 1)}-${pad(t.getDate())}`; guessed = true; }
  }
  // the body: everything after the header lines, without empty table cells
  const headerEnd = (() => { let last = -1; lines.forEach((l, i) => { if (i < 60 && /^\s*(present|absent|date|location|chairman|minutes|called to order|adjourned)\s*:/i.test(l)) last = i; }); return last; })();
  const rest = lines.slice(headerEnd + 1);
  // drop an empty "Service Schedule" table (just its column headings)
  const si = rest.findIndex(l => /^\s*service schedule\s*:?\s*$/i.test(l));
  if (si >= 0) { let j = si + 1; while (j < rest.length && /^\s*(date|message|moderator|worship)?\s*$/i.test(rest[j])) j++; if (j > si + 1) rest.splice(si, j - si); }
  const bodyText = rest.filter((l, i, a) => l.trim() || (a[i - 1] || "").trim()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const path = d.path || [];
  const type = path.some(x => /men'?s/i.test(x)) ? "mens" : "leadership";
  const folderTitle = path.find(x => /joint|finance|other/i.test(x));
  const at = new Date(date + "T12:00:00").getTime();
  return { id: "imp-" + createHash("sha256").update(String(d.id)).digest("hex").slice(0, 24), doc: {
    imported: true, sourceDocId: d.id, sourceUrl: d.url || "", sourceName: d.name, sourcePath: path,
    type, title: folderTitle && !d.name.toLowerCase().includes(folderTitle.split(" ")[0].toLowerCase()) ? `${folderTitle}: ${d.name}` : d.name, date, dateGuessed: guessed,
    present: block("present", stops.filter(x => x !== "present")).map(full), absent: block("absent", stops.filter(x => x !== "absent")).map(full),
    location: field("location"), chairman: full(field("chairman")), minutes: full(field("minutes")),
    calledText: field("called to order"), adjournedText: field("adjourned"),
    body: bodyText.slice(0, 50000), closedAt: at, startedAt: null, importedAt: Date.now(),
  } };
}
