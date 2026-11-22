// Private (share-by-link) sermons, managed from the Admin page. Audio and the list of
// private sermons live in the PRIVATE R2 bucket (no public access) — never in GitHub,
// never on the Sermons page or in the podcast feed.
//
// body.action:
//   "upload-url"  -> one-hour link to upload the MP3 straight to the private bucket
//   "add"         -> save the sermon and create its share link
//   "list"        -> all private sermons (for the Admin page)
//   "disable" / "enable"  -> turn a share link off / back on
//   "new-link"    -> replace the share link (the old one stops working)
//   "remove"      -> delete the recording and its link for good
import { adminHandler, isoDate, text, slugify, presign, privateBucket, readPrivateIndex,
         writePrivateIndex, newToken, HttpError } from "../lib/shared.mjs";

const SITE = "https://mtzionhouseofprayer.org";
const shareUrl = token => `${SITE}/listen?t=${token}`;
const view = s => ({ ...s, link: shareUrl(s.token) });

export default adminHandler(async body => {
  const action = body.action;

  if (action === "upload-url") {
    const date = isoDate(body.date, "Date");
    const title = text(body.title, "Title");
    if (!/\.mp3$/i.test(body.filename || "")) throw new HttpError(400, "Please choose an MP3 file.");
    // Random part keeps file names unguessable even inside the private bucket.
    const key = `private/${date.slice(0, 4)}/${date}-${slugify(title)}-${newToken().slice(0, 8)}.mp3`;
    return { key, uploadUrl: presign("PUT", key, { bucket: privateBucket() }) };
  }

  const list = await readPrivateIndex();

  if (action === "list") {
    return { sermons: list.sort((a, b) => b.date.localeCompare(a.date)).map(view) };
  }

  if (action === "add") {
    const key = String(body.key || "");
    if (!/^private\/\d{4}\/[\w.-]+\.mp3$/.test(key)) throw new HttpError(400, "Upload the audio file first.");
    const head = await fetch(presign("HEAD", key, { bucket: privateBucket(), expires: 60 }), { method: "HEAD" });
    if (!head.ok) throw new HttpError(400, "The audio file didn't finish uploading. Please try again.");
    const secs = Math.round(Number(body.duration) || 0);
    const entry = {
      token: newToken(),
      key,
      date: isoDate(body.date, "Date"),
      title: text(body.title, "Title"),
      speaker: text(body.speaker, "Speaker", { max: 80 }),
      passage: text(body.passage, "Scripture", { required: false, max: 120 }),
      note: text(body.note, "Note", { required: false, max: 300 }),
      length: secs ? new Date(secs * 1000).toISOString().slice(11, 19) : "",
      size: Number(head.headers.get("content-length")) || 0,
      by: text(body.by, "Your name", { max: 60 }),
      created: new Date().toISOString(),
      enabled: true,
    };
    list.push(entry);
    await writePrivateIndex(list);
    return { ok: true, sermon: view(entry) };
  }

  const i = list.findIndex(s => s.token === body.token);
  if (i < 0) throw new HttpError(404, "That private sermon wasn't found.");

  if (action === "disable" || action === "enable") {
    list[i].enabled = action === "enable";
  } else if (action === "new-link") {
    list[i].token = newToken();
    list[i].enabled = true;
  } else if (action === "remove") {
    // Take the link out first, so it's dead even if deleting the audio hiccups.
    const [gone] = list.splice(i, 1);
    await writePrivateIndex(list);
    const del = await fetch(presign("DELETE", gone.key, { bucket: privateBucket(), expires: 60 }), { method: "DELETE" });
    if (!del.ok && del.status !== 404) console.error("Private audio delete failed", del.status, gone.key);
    return { ok: true, sermon: null };
  } else {
    throw new HttpError(400, "Unknown action.");
  }
  await writePrivateIndex(list);
  return { ok: true, sermon: view(list[i]) };
});
