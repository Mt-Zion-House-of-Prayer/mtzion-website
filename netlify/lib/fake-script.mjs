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

export async function fakeScript(req) {
  const k = req.kind;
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
  return { ok: false, error: "unknown kind" };
}
