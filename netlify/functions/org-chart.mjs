// The church org chart for the public website (leadership.html), read only:
//   GET /api/org-chart
// Leaders edit it in the admin app (Org chart page). Only the structure and the names in each
// office go out: no ids of people, no other app data.
import { readState, seedOrg, linkOrgSheet, applyOrgSheet, orgSheet, setDeployContext } from "../lib/agenda.mjs";

export const config = { path: "/api/org-chart" };

export default async (req, context) => {
  setDeployContext(context?.deploy?.context);
  const s = await readState();
  if (!s.docs["config/org"]) seedOrg(s);
  linkOrgSheet(s);                                  // (in memory only, like the seed)            // not opened in the app yet: show the starting chart (nothing is saved)
  const levels = (s.docs["config/org"]?.levels || []).map(l => ({ id: l.id, name: l.name }));
  const raw = Object.entries(s.docs).filter(([k]) => k.startsWith("org/")).map(([k, o]) => ({ ...o, id: k.slice(4) }));
  // names and duties of linked offices come from the church spreadsheet (Current Offices, Job Descriptions)
  const sheet = await orgSheet(false).catch(() => null);
  const offices = applyOrgSheet(raw, sheet && sheet.offices ? sheet : null).map((o) => ({
    id: o.id, title: String(o.title || ""), level: o.level || "", parent: o.parent || "",
    color: o.color || "cream", seats: Math.max(1, Math.min(24, +o.seats || 1)), people: (o.people || []).map(String),
    labels: Array.isArray(o.labels) ? o.labels.map(String) : undefined,
    terms: Array.isArray(o.terms) ? o.terms.map(String) : undefined,
    duties: (Array.isArray(o.duties) ? o.duties : []).map(d => String(d).slice(0, 300)).filter(Boolean).slice(0, 40), order: +o.order || 0 }));
  return new Response(JSON.stringify({ levels, offices }), {
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "public, max-age=120" } });
};
