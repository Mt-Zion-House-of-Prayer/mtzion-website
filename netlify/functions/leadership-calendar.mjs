// The private leadership calendar feed that leaders' phones subscribe to:
//   GET /api/leadership-calendar?u=<person id>&k=<their key>
// Each leader's link comes from the app (Calendar > Leadership). It stops working when the person is
// removed, moved off the leadership team, or their sign-ins are reset.
import { readUsers, readState, isLeader, calTokenOk, setDeployContext, todayET } from "../lib/agenda.mjs";
import { leadershipIcs } from "../lib/leadership-ics.mjs";

export const config = { path: "/api/leadership-calendar" };

export default async (req, context) => {
  setDeployContext(context?.deploy?.context);
  const url = new URL(req.url);
  const users = (await readUsers()).users;
  const u = users.find(x => x.id === url.searchParams.get("u"));
  if (!u || !isLeader(u) || !calTokenOk(u, url.searchParams.get("k")))
    return new Response("This calendar link isn't valid any more. Get a new one from the Mt Zion admin page.", { status: 404, headers: { "content-type": "text/plain; charset=utf-8" } });
  const m = (await readState()).docs["config/meeting"] || {};
  const ym = todayET().slice(0, 7), [y, mo] = ym.split("-").map(Number);
  const from = `${mo <= 2 ? y - 1 : y}-${String(((mo - 3 + 12) % 12) + 1).padStart(2, "0")}`; // two months back, so recent meetings stay
  return new Response(leadershipIcs(m, from, 15, url.hostname), {
    headers: { "content-type": "text/calendar; charset=utf-8", "cache-control": "private, max-age=300", "content-disposition": 'inline; filename="mt-zion-leadership.ics"' } });
};
