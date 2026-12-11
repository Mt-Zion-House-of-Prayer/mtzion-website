// The leadership calendar as an iCalendar feed (what phones subscribe to).
// Built from config/meeting, the same settings the app uses:
//   main leadership meeting (week/weekday, default 1st Wednesday): regularTime, location, overrides["YYYY-MM"] {date, time, location, skip}
//   extras: one-off meetings [{id, type, date, time, location, title}]
//   tuesday: {on, week, weekday, time, title, location} (the second regular meeting, default 3rd Tuesday); tueOverrides["YYYY-MM"] {date, time, location, skip}   (3rd Tuesday, no agenda)
//   levents: other leadership events [{id, title, date, time, endTime, location, notes}]
import { mainDate, nthWeekday } from "./agenda.mjs";

const TYPE_LABEL = { leadership: "Leadership meeting", members: "Members meeting", mens: "Men's meeting" };
export const TUE_DEFAULT = { on: true, week: 3, weekday: 2, time: "06:00", title: "Tuesday morning leadership", location: "Church" };

const ymAdd = (ym, n) => { const [y, m] = ym.split("-").map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; };
const addMin = (t, mins) => { const [h, m] = t.split(":").map(Number); const x = Math.min(23 * 60 + 59, h * 60 + m + mins); return `${String(Math.floor(x / 60)).padStart(2, "0")}:${String(x % 60).padStart(2, "0")}`; };

// Every leadership-calendar entry from `fromYm` for `months` months.
export function leadershipEvents(m, fromYm, months) {
  const out = [], tue = { ...TUE_DEFAULT, ...(m.tuesday || {}) };
  for (let i = 0; i < months; i++) {
    const ym = ymAdd(fromYm, i);
    const o = (m.overrides || {})[ym] || {};
    if (!o.skip) { const time = o.time || m.regularTime || "19:00"; out.push({ uid: `wed-${ym}`, title: "Leadership meeting", date: o.date || mainDate(m, ym), time, endTime: addMin(time, 90), location: o.location || m.location || "Church" }); }
    const t = (m.tueOverrides || {})[ym] || {};
    if (tue.on !== false && !t.skip) { const time = t.time || tue.time || "06:00"; out.push({ uid: `tue-${ym}`, title: tue.title || TUE_DEFAULT.title, date: t.date || nthWeekday(ym, +tue.week || 3, tue.weekday ?? 2), time, endTime: addMin(time, 60), location: t.location || tue.location || "Church" }); }
  }
  const first = `${fromYm}-01`, last = `${ymAdd(fromYm, months)}-01`;
  for (const x of m.extras || []) if (x.date >= first && x.date < last) {
    const time = x.time || "19:00";
    out.push({ uid: `x-${x.id}`, title: x.title || TYPE_LABEL[x.type] || "Meeting", date: x.date, time, endTime: addMin(time, 90), location: x.location || "Church" });
  }
  for (const e of m.levents || []) if (e.date >= first && e.date < last)
    out.push({ uid: `le-${e.id}`, title: e.title || "Leadership event", date: e.date, time: e.time || "", endTime: e.time ? (e.endTime || addMin(e.time, 60)) : "", location: e.location || "", notes: e.notes || "" });
  return out.sort((a, b) => (a.date + (a.time || "")).localeCompare(b.date + (b.time || "")));
}

const esc = s => String(s || "").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
const fold = line => { const out = []; let s = line; while (Buffer.byteLength(s) > 74) { let n = 74; while (Buffer.byteLength(s.slice(0, n)) > 74) n--; out.push(s.slice(0, n)); s = " " + s.slice(n); } out.push(s); return out.join("\r\n"); };
const stamp = d => d.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
const local = (date, time) => date.replace(/-/g, "") + "T" + time.replace(":", "") + "00";
const nextDay = date => { const d = new Date(date + "T12:00:00Z"); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10).replace(/-/g, ""); };

export function leadershipIcs(m, fromYm, months, host) {
  const now = stamp(new Date());
  const L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Mt Zion House of Prayer//Leadership//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "X-WR-CALNAME:Mt Zion Leadership", "X-WR-TIMEZONE:America/New_York", "REFRESH-INTERVAL;VALUE=DURATION:PT2H", "X-PUBLISHED-TTL:PT2H",
    "BEGIN:VTIMEZONE", "TZID:America/New_York",
    "BEGIN:DAYLIGHT", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0400", "TZNAME:EDT", "DTSTART:19700308T020000", "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=2SU", "END:DAYLIGHT",
    "BEGIN:STANDARD", "TZOFFSETFROM:-0400", "TZOFFSETTO:-0500", "TZNAME:EST", "DTSTART:19701101T020000", "RRULE:FREQ=YEARLY;BYMONTH=11;BYDAY=1SU", "END:STANDARD",
    "END:VTIMEZONE"];
  for (const e of leadershipEvents(m, fromYm, months)) {
    L.push("BEGIN:VEVENT", `UID:${e.uid}@${host}`, `DTSTAMP:${now}`);
    if (e.time) L.push(`DTSTART;TZID=America/New_York:${local(e.date, e.time)}`, `DTEND;TZID=America/New_York:${local(e.date, e.endTime || e.time)}`);
    else L.push(`DTSTART;VALUE=DATE:${e.date.replace(/-/g, "")}`, `DTEND;VALUE=DATE:${nextDay(e.date)}`);
    L.push(`SUMMARY:${esc(e.title)}`);
    if (e.location) L.push(`LOCATION:${esc(e.location)}`);
    if (e.notes) L.push(`DESCRIPTION:${esc(e.notes)}`);
    L.push("END:VEVENT");
  }
  L.push("END:VCALENDAR");
  return L.map(fold).join("\r\n") + "\r\n";
}
