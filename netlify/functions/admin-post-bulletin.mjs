// Receives one Sunday's bulletin and saves the parts the church has chosen to show
// (Access page › "Bulletin on the website") to data/bulletins.json. Called each week by the
// Google Apps Script in the church's Google account (apps-script/Bulletin.gs), using the admin password.
// By default only the order of service is kept: announcements, Dates to Remember, birthdays and the
// offering amount are dropped here unless they've been ticked, so they never reach the public repo.
import { adminHandler, isoDate, text, readJsonFile, commit, toJson, HttpError } from "../lib/shared.mjs";
import { setDeployContext, webFields, filterBulletin } from "../lib/agenda.mjs";

const LABELS = new Set(["Moderator", "Prayer & Praise", "Message", "Offering", "Host Family",
  "Kingdom Family Prayer Focus", "Women's", "Men's", "Children's", "Youth", ""]);

function pairs(list, label) {
  if (!Array.isArray(list)) return [];
  if (list.length > 12) throw new HttpError(400, `Too many ${label} lines.`);
  return list.map(p => {
    const [k, v] = Array.isArray(p) ? p : [];
    const key = text(k, `${label} label`, { required: false, max: 40 });
    if (!LABELS.has(key)) throw new HttpError(400, `Unexpected ${label} line "${key}".`);
    const val = text(v, `${label} value`, { required: false, max: 120 });
    if (/\$\s?\d/.test(val)) throw new HttpError(400, "Offering amounts don't go in the order of service.");
    return [key, val];
  });
}
const lines = (list, label, max, len) => (Array.isArray(list) ? list : []).slice(0, max)
  .map(v => text(v, label, { required: false, max: len })).filter(Boolean);

const handler = adminHandler(async body => {
  const date = isoDate(body.date, "Bulletin date");
  const full = {
    date,
    service: pairs(body.service, "service"),
    sunday_school: pairs(body.sunday_school, "Sunday School"),
    next: {
      date: body.next?.date ? isoDate(body.next.date, "Next Sunday date") : "",
      service: pairs(body.next?.service, "next Sunday"),
      sunday_school: pairs(body.next?.sunday_school, "next Sunday School"),
    },
    offering_amount: text(body.offering_amount, "Offering amount", { required: false, max: 40 }),
    dates: (Array.isArray(body.dates) ? body.dates : []).slice(0, 30)
      .map(d => ({ what: text(d?.what, "Date name", { required: false, max: 200 }), when: text(d?.when, "Date", { required: false, max: 200 }) }))
      .filter(d => d.what || d.when),
    announcements: lines(body.announcements, "Announcement", 30, 2000),
    birthdays: lines(body.birthdays, "Birthday", 40, 200),
  };
  if (!full.service.some(([, v]) => v)) throw new HttpError(400, "The order of service is empty.");
  const entry = filterBulletin(full, await webFields());

  // The script may run more than once for the same Sunday; only save real changes.
  const current = (await readJsonFile("data/bulletins.json")).find(b => b.date === date);
  if (current && JSON.stringify(current) === JSON.stringify(entry)) return { ok: true, date, changed: false };

  await commit(`Bulletin for ${date} — posted from the bulletin Google Doc`, async () => {
    const list = await readJsonFile("data/bulletins.json");
    const next = list.filter(b => b.date !== date).concat(entry).sort((a, b) => b.date.localeCompare(a.date));
    return [{ path: "data/bulletins.json", content: toJson(next) }];
  });
  return { ok: true, date, changed: true };
});

export default (req, context) => { setDeployContext(context?.deploy?.context); return handler(req); };
