// API for the leadership agenda app at /agenda/. One endpoint, POST {action, ...}.
//
// Signed out:  me · login {name, pin} · invite-info {token} · set-pin {token, pin}
//              admin-setup {password, name, pin}  (first sign-in, using the site's Admin password)
// Signed in:   state · write {ops} · logout
// Admins:      team-add · team-update · team-remove · team-invite
//
// The page keeps its data as small documents ("items/abc", "todos/xyz", "config/meeting"...),
// and `write` applies set/update/delete operations to them. Rules live in checkWrite().
import { createHash, timingSafeEqual } from "node:crypto";
import { json, HttpError, text } from "../lib/shared.mjs";
import {
  readUsers, changeUsers, publicTeam, checkPinFormat, setPin, pinMatches, newInvite, findByInvite,
  sessionCookie, clearCookie, readSession, readState, changeState, scriptReady, callScript, sendEmail,
  setDeployContext,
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
      return reply({ user: session ? { id: session.user.id, name: session.user.name, admin: !!session.user.admin } : null,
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
    const view = (state, list = users) => ({ rev: state.rev, docs: state.docs, team: publicTeam(list, !!me.admin),
      me: { id: me.id, name: me.name, admin: !!me.admin }, emailReady: scriptReady() });

    if (action === "logout") { cookies.push(clearCookie(secure)); return reply({ ok: true }); }

    if (action === "state") return reply(view(await readState()));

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
    let extra = {};
    const { data: ud } = await changeUsers(async d => {
      if (action === "team-add") {
        const name = text(body.name, "Name", { max: 60 });
        if (d.users.some(u => u.name.toLowerCase() === name.toLowerCase())) throw new HttpError(400, `${name} is already on the team.`);
        d.users.push({ id: "u" + Math.random().toString(16).slice(2, 14), name, email: email(body.email), admin: !!body.admin, ver: 1 });
      } else if (action === "team-update") {
        const u = d.users.find(x => x.id === body.id); if (!u) throw new HttpError(404, "That person wasn't found.");
        const name = text(body.name, "Name", { max: 60 });
        if (d.users.some(x => x.id !== u.id && x.name.toLowerCase() === name.toLowerCase())) throw new HttpError(400, `${name} is already on the team.`);
        if (u.id === me.id && !body.admin) throw new HttpError(400, "You can't remove your own admin access.");
        extra.renamed = u.name !== name ? [u.name, name] : null;
        u.name = name; u.email = email(body.email); u.admin = !!body.admin;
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
      m.leaders = ud.users.map(u => u.name);
      if (extra.renamed) for (const k of ["chairman", "minutes"]) if (m[k] === extra.renamed[0]) m[k] = extra.renamed[1];
    });
    if (action === "team-invite") {
      let emailed = false;
      if (extra.email && scriptReady()) {
        const r = await sendEmail(extra.email, "Your invite to the Mt. Zion meeting agenda",
          `Hi ${extra.name.split(" ")[0]},\n\nYou've been added to the Mt. Zion leadership meeting agenda. Tap this link on your phone to choose your PIN:\n\n${extra.link}\n\nThe link works for 14 days. After you set your PIN, add the page to your home screen so it opens like an app.\n\nMt. Zion House of Prayer`);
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

const origin = req => { const u = new URL(req.url); return u.hostname === "localhost" || u.hostname.endsWith(".netlify.app") ? u.origin : SITE; };
function email(v) {
  const s = String(v || "").trim();
  if (s && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw new HttpError(400, "That email address doesn't look right.");
  return s.slice(0, 120);
}

// ---------- document writes ----------
const PATH = /^(items|todos|past|live|config)\/[A-Za-z0-9_.-]{1,80}$/;
function applyOp(s, op, me, users, effects) {
  const p = String(op?.path || "");
  if (!PATH.test(p)) throw new HttpError(400, "That change couldn't be saved (bad path).");
  const [coll, id] = p.split("/");
  if (coll === "config") {
    if (!["meeting", "schedule"].includes(id)) throw new HttpError(400, "That change couldn't be saved.");
    if (!me.admin) throw new HttpError(403, "Only team admins can change meeting settings.");
  }
  if (coll === "live" && id !== "current") throw new HttpError(400, "That change couldn't be saved.");
  if (coll === "live" || coll === "past") {
    // only the chairman / minutes taker (or an admin) runs the meeting; everyone else follows along
    const m = s.docs["config/meeting"] || {}, L = s.docs["live/current"] || {};
    const runners = [m.chairman, m.minutes, L.chairman, L.minutes, ...Object.values(m.overrides || {}).flatMap(o => [o.chairman, o.minutes])];
    const was = s.docs[p];
    if (coll === "past" && was) runners.push(was.chairman, was.minutes); // whoever ran that meeting can fix its minutes later
    if (!me.admin && !runners.includes(me.name)) throw new HttpError(403, "Only the chairman or the minutes taker can change the meeting.");
  }
  const before = s.docs[p];
  if (op.op === "delete") { delete s.docs[p]; return; }
  if (!op.data || typeof op.data !== "object" || Array.isArray(op.data)) throw new HttpError(400, "That change couldn't be saved.");
  let next;
  if (op.op === "set") next = { ...op.data };
  else if (op.op === "update") { if (!before) throw new HttpError(409, "That item was removed by someone else."); next = { ...before, ...op.data }; }
  else throw new HttpError(400, "That change couldn't be saved.");
  if (p === "config/meeting") next.leaders = users.map(u => u.name); // the team list is managed on the Team tab
  if (JSON.stringify(next).length > MAX_DOC) throw new HttpError(413, "That's too long to save.");
  s.docs[p] = next;
  // side effects, sent after the save succeeds
  if (coll === "todos" && next.owner && !next.done && (!before || before.owner !== next.owner)) effects.push({ kind: "todo-assigned", todo: next, by: me.name });
  if (coll === "past" && !before) effects.push({ kind: "minutes", past: next, meeting: s.docs["config/meeting"] || {} });
}

async function runEffects(effects, users) {
  const byName = n => users.find(u => u.name === n);
  for (const e of effects) {
    try {
      if (e.kind === "todo-assigned") {
        const u = byName(e.todo.owner);
        if (u?.email) await sendEmail(u.email, `To-do: ${e.todo.text}`,
          `Hi ${u.name.split(" ")[0]},\n\nYou have a new to-do from the leadership meeting:\n\n  ${e.todo.text}${e.todo.issueText ? `\n  (from: ${e.todo.issueText})` : ""}${e.todo.due ? `\n  Due: ${e.todo.due}` : ""}\n\nCheck it off when it's done: ${SITE}/agenda/#todos\n\nMt. Zion House of Prayer`);
      }
      if (e.kind === "minutes" && e.past.type === "leadership" && e.past.schedule?.length) {
        // Message + Moderator go into the year tab of the Master Information Lists sheet
        await callScript({ kind: "schedule", rows: e.past.schedule.map(r => ({ date: r.date, message: r.message || "", moderator: r.moderator || "" })) });
      }
      if (e.kind === "minutes" && e.meeting.emailMinutes) {
        const to = users.map(u => u.email).filter(Boolean).join(",");
        if (to) await sendEmail(to, `Minutes: ${e.past.title || "Leadership meeting"} ${e.past.date}`, minutesText(e.past));
      }
    } catch (err) { console.error("Agenda follow-up failed:", e.kind, err); }
  }
}

function minutesText(p) {
  const L = [];
  L.push(`${p.title || (p.type === "leadership" ? "Pastor Leadership Meeting" : "Meeting")} — ${p.date}`, "");
  if (p.present?.length) L.push(`Present: ${p.present.join(", ")}`);
  if (p.absent?.length) L.push(`Absent: ${p.absent.join(", ")}`);
  if (p.headcount != null) L.push(`Attendance: ${p.headcount}`);
  if (p.chairman) L.push(`Chairman: ${p.chairman}   Minutes: ${p.minutes || ""}`);
  L.push("");
  if (p.resolved?.length) { L.push("RESOLVED"); p.resolved.forEach(r => L.push(`- ${r.text}${r.resolution ? `\n    Decision: ${r.resolution}` : ""}${r.notes ? `\n    ${r.notes}` : ""}`)); L.push(""); }
  if (p.handedOff?.length) { L.push("HANDED OFF TO A TO-DO"); p.handedOff.forEach(r => L.push(`- ${r.text}`)); L.push(""); }
  if (p.discussed?.length) { L.push("DISCUSSED, STILL OPEN"); p.discussed.forEach(r => L.push(`- ${r.text}\n    ${r.notes}`)); L.push(""); }
  if (p.newTodos?.length) { L.push("TO-DOS ASSIGNED"); p.newTodos.forEach(t => L.push(`- ${t.text} (${t.owner || "unassigned"}${t.due ? `, due ${t.due}` : ""})`)); L.push(""); }
  if (p.notes) { L.push("OTHER NOTES", p.notes, ""); }
  L.push(`Full minutes: ${SITE}/agenda/#minutes`);
  return L.join("\n");
}
