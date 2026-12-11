// Every morning: if a leadership meeting is 2 days away (Monday for a Wednesday meeting),
// email each person their open to-dos, once per meeting. Needs the church Apps Script
// (AGENDA_SCRIPT_URL / AGENDA_SCRIPT_SECRET); without it this does nothing.
import { readUsers, readState, changeState, leadershipMeetings, todayET, scriptReady, sendEmail, setDeployContext } from "../lib/agenda.mjs";

export const config = { schedule: "0 12 * * *" }; // 12:00 UTC = 7 or 8 AM Eastern

const SITE = "https://mtzionhouseofprayer.org";
const DAYS_BEFORE = 2;

export default async (req, context) => {
  setDeployContext(context?.deploy?.context || "production"); // scheduled runs only happen on the live site
  if (!scriptReady()) return new Response("email not set up");
  const today = todayET();
  const state = await readState();
  const meeting = state.docs["config/meeting"] || {};
  const target = new Date(today + "T12:00:00Z"); target.setUTCDate(target.getUTCDate() + DAYS_BEFORE);
  const targetIso = target.toISOString().slice(0, 10);
  const held = Object.entries(state.docs).filter(([p, v]) => p.startsWith("past/") && (v.type || "leadership") === "leadership").map(([, v]) => v);
  const next = leadershipMeetings(meeting, today, 2).find(m => m.date === targetIso && !held.some(p => p.ym ? p.ym === m.ym : p.date === m.date)); // not if it already met early
  if (!next) return new Response("no meeting in " + DAYS_BEFORE + " days");
  if ((state.docs["config/reminders"] || {}).sentFor === next.date) return new Response("already sent");

  const todos = Object.entries(state.docs)
    .filter(([p, t]) => p.startsWith("todos/") && !t.done && !t.archived && t.owner && (t.meeting || "leadership") === "leadership").map(([, t]) => t);
  const users = (await readUsers()).users;
  const [h, mi] = (next.time || "19:00").split(":").map(Number);
  const when = `${new Date(next.date + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", month: "long", day: "numeric", timeZone: "UTC" })} at ${(h % 12) || 12}:${String(mi).padStart(2, "0")} ${h >= 12 ? "pm" : "am"}${next.location && next.location !== "Church" ? `, at ${next.location}` : ""}`;
  let sent = 0;
  for (const u of users) {
    const mine = todos.filter(t => t.owner === u.name);
    if (!mine.length || !u.email) continue;
    const r = await sendEmail(u.email, `Reminder: your to-dos before ${new Date(next.date + "T12:00:00Z").toLocaleDateString("en-US", { weekday: "long", timeZone: "UTC" })}'s meeting`,
      `Hi ${u.name.split(" ")[0]},\n\nThe leadership meeting is ${when}. Here's what you're following up on:\n\n${mine.map(t => `  - ${t.text}${t.due ? ` (due ${t.due})` : ""}`).join("\n")}\n\nCheck them off here when they're done: ${SITE}/agenda/#todos\n\nMt. Zion House of Prayer`);
    if (r.ok) sent++;
  }
  // a small marker so a rerun the same day doesn't send twice (config/* is never shown in the app)
  await changeState(s => { s.docs["config/reminders"] = { sentFor: next.date, sent, at: Date.now() }; });
  return new Response(`sent ${sent}`);
};
