// Public endpoint behind share links: /listen?t=TOKEN asks this for the sermon.
// Returns the details plus a SHORT-LIVED audio link (6 hours), so a copied audio
// address stops working; only the share link (which admins can turn off) lasts.
import { json, presign, privateBucket, readPrivateIndex } from "../lib/shared.mjs";

export default async req => {
  try {
    const token = new URL(req.url).searchParams.get("t") || "";
    if (!/^[\w-]{16,40}$/.test(token)) return json({ error: "This link isn't valid." }, 404);
    const s = (await readPrivateIndex()).find(x => x.token === token);
    if (!s || !s.enabled) return json({ error: "This link isn't active. Ask the church for a current link." }, 404);
    return json({
      title: s.title, speaker: s.speaker, date: s.date, passage: s.passage, note: s.note, length: s.length,
      audio: presign("GET", s.key, { bucket: privateBucket(), expires: 6 * 3600 }),
    });
  } catch (err) {
    console.error(err);
    return json({ error: "Something went wrong. Please try again later." }, 500);
  }
};
