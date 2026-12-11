/**
 * Mt Zion House of Prayer - leadership agenda helper
 *
 * Lives in the church Google account (mtzhop@gmail.com) at script.google.com, as its own
 * project next to the bulletin script. A copy is kept in the website repo (apps-script/Agenda.gs).
 *
 * The website's agenda app (mtzionhouseofprayer.org/agenda) calls this to:
 *   - send email from the church account: invites, to-do notices, meeting reminders, minutes
 *   - write the Message and Moderator names into the year tab of the
 *     "Master Information Lists" spreadsheet after a leadership meeting
 * It never reads or changes anything else in the spreadsheet: only the Message and
 * Moderator cells of rows whose date matches a Sunday it was sent, and never a blank over a name.
 *
 * The admin page's Documents section also goes through here. It can only see what's inside the
 * "Mt Zion House of Prayer" Drive folder (DOCS_ROOT_ID): list folders, open a file (Google files
 * as PDF), upload a file into a folder, and email a file as a PDF attachment. Meeting minutes saved
 * in the app are copied as Google Docs into Meeting Minutes > Saved from the app > <year>, and old
 * minutes Docs in the Meeting Minutes folder can be read so the app can import them. Nothing is
 * ever deleted or re-shared from here.
 *
 * AFTER UPDATING THIS FILE: Deploy -> Manage deployments -> edit (pencil) -> Version: New version
 * -> Deploy. The web app URL stays the same. Google asks once to allow Drive and Docs access.
 *
 * ONE-TIME SETUP (about 5 minutes):
 *  1. script.google.com -> New project, name it "Mt Zion Agenda". Paste this whole file.
 *  2. Project Settings -> Script properties -> Add:
 *       AGENDA_SECRET = a long random password (the same value goes in Netlify, step 5)
 *  3. Run "testSetup" once (Run button). Google asks for permission: allow it.
 *     It emails mtzhop@gmail.com a test message and checks it can open the spreadsheet.
 *  4. Deploy -> New deployment -> type "Web app". Execute as: Me. Who has access: Anyone.
 *     Copy the Web app URL.
 *  5. In Netlify (Project configuration -> Environment variables) add:
 *       AGENDA_SCRIPT_URL    = the Web app URL from step 4
 *       AGENDA_SCRIPT_SECRET = the same AGENDA_SECRET from step 2
 *     then redeploy the site. "Anyone" can reach the URL, but it does nothing without the secret.
 */

const SHEET_ID_DEFAULT = '1ldaIZcdiW0gOlv33Tzvx0VTb-rgQmhUkp8-y_6wCwII';   // Master Information Lists
const FROM_NAME = 'Mt. Zion House of Prayer';

function doPost(e) {
  try {
    const req = JSON.parse(e.postData.contents || '{}');
    const secret = PropertiesService.getScriptProperties().getProperty('AGENDA_SECRET');
    if (!secret || req.secret !== secret) return out_({ ok: false, error: 'not allowed' });
    if (req.kind === 'email') return out_(sendEmail_(req));
    if (req.kind === 'schedule') return out_(writeSchedule_(req.rows || []));
    if (req.kind === 'drive-list') return out_(driveList_(req));
    if (req.kind === 'drive-search') return out_(driveSearch_(req));
    if (req.kind === 'drive-file') return out_(driveFile_(req));
    if (req.kind === 'drive-upload') return out_(driveUpload_(req));
    if (req.kind === 'drive-send') return out_(driveSend_(req));
    if (req.kind === 'minutes-doc') return out_(minutesDoc_(req));
    if (req.kind === 'minutes-scan') return out_(minutesScan_());
    if (req.kind === 'minutes-read') return out_(minutesRead_(req.ids || []));
    return out_({ ok: false, error: 'unknown kind' });
  } catch (err) {
    return out_({ ok: false, error: String(err && err.message || err) });
  }
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function sendEmail_(req) {
  const to = String(req.to || '').trim();
  if (!to) return { ok: false, error: 'no address' };
  MailApp.sendEmail({ to: to, subject: String(req.subject || '').slice(0, 200), body: String(req.body || ''), name: FROM_NAME });
  return { ok: true };
}

// rows: [{date: 'yyyy-mm-dd', message: 'Name', moderator: 'Name'}]
function writeSchedule_(rows) {
  const id = PropertiesService.getScriptProperties().getProperty('SCHEDULE_SHEET_ID') || SHEET_ID_DEFAULT;
  const ss = SpreadsheetApp.openById(id);
  const written = [], missing = [];
  const byYear = {};
  rows.forEach(function (r) { if (/^\d{4}-\d{2}-\d{2}$/.test(r.date)) (byYear[r.date.slice(0, 4)] = byYear[r.date.slice(0, 4)] || []).push(r); });
  Object.keys(byYear).forEach(function (year) {
    const sh = ss.getSheetByName(year);
    if (!sh) { byYear[year].forEach(function (r) { missing.push(r.date + ' (no "' + year + '" tab)'); }); return; }
    const range = sh.getDataRange();
    const shown = range.getDisplayValues(), raw = range.getValues();
    const head = shown[0].map(function (h) { return h.trim().toLowerCase(); });
    const cMsg = head.indexOf('message'), cMod = head.indexOf('moderator');
    if (cMsg < 0 || cMod < 0) throw new Error('The "' + year + '" tab has no Message or Moderator column.');
    byYear[year].forEach(function (r) {
      const want = new Date(r.date + 'T12:00:00');
      let row = -1;
      for (let i = 1; i < shown.length; i++) {
        const d = raw[i][0] instanceof Date ? new Date(raw[i][0]) : new Date(shown[i][0] + ' ' + year);
        if (!isNaN(d) && d.getMonth() === want.getMonth() && d.getDate() === want.getDate()) { row = i; break; }
      }
      if (row < 0) { missing.push(r.date); return; }
      if (r.message) sh.getRange(row + 1, cMsg + 1).setValue(r.message);      // never blank out a name
      if (r.moderator) sh.getRange(row + 1, cMod + 1).setValue(r.moderator);
      written.push(r.date);
    });
  });
  if (missing.length) {
    MailApp.sendEmail('mtzhop@gmail.com', 'Agenda: some Sundays are missing from the schedule sheet',
      'The leadership meeting planned these Sundays, but the spreadsheet has no row for them, so nothing was written:\n\n  ' +
      missing.join('\n  ') + '\n\nAdd the rows and type the names in by hand, or adjourn the next meeting again.');
  }
  return { ok: true, written: written, missing: missing };
}

// Run once by hand after pasting (step 3).
function testSetup() {
  const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SCHEDULE_SHEET_ID') || SHEET_ID_DEFAULT);
  const tabs = ss.getSheets().map(function (s) { return s.getName(); });
  MailApp.sendEmail('mtzhop@gmail.com', 'Agenda helper is set up',
    'The agenda helper can send email and open the schedule spreadsheet (tabs: ' + tabs.join(', ') + ').\n\nNext: Deploy -> New deployment -> Web app.');
  Logger.log('OK. Tabs: ' + tabs.join(', '));
}


// ---------------------------------------------------------------- Documents (Drive)
const ROOTS_ = { docs: '15RSkMWJtvYZupuAaY_6-6Lb3xzgmWtbj',      // "Mt Zion House of Prayer"
                 minutes: '1hWOdxlWYsq9odybPn0hlGIby1qraPSCF' };  // "Meeting Minutes" (inside it)
const SAVED_FOLDER_ = 'Saved from the app';
const MAX_BYTES_ = 4 * 1024 * 1024; // the website can pass about this much in one go

function rootId_(which) {
  const props = PropertiesService.getScriptProperties();
  return (which === 'minutes' ? props.getProperty('MINUTES_FOLDER_ID') : props.getProperty('DOCS_ROOT_ID')) || ROOTS_[which === 'minutes' ? 'minutes' : 'docs'];
}

// Is this file or folder inside the root folder? Walks up the parent folders.
function inside_(item, rootId) {
  if (item.getId() === rootId) return true;
  const seen = {};
  let level = [item];
  for (let depth = 0; depth < 12 && level.length; depth++) {
    const next = [];
    for (const x of level) {
      const ps = x.getParents();
      while (ps.hasNext()) {
        const p = ps.next(), id = p.getId();
        if (id === rootId) return true;
        if (!seen[id]) { seen[id] = true; next.push(p); }
      }
    }
    level = next;
  }
  return false;
}
// Folder names from the root down to this item (not including the root).
function pathOf_(item, rootId) {
  const out = [];
  let cur = item;
  for (let i = 0; i < 12; i++) {
    const ps = cur.getParents();
    if (!ps.hasNext()) break;
    const p = ps.next();
    if (p.getId() === rootId) return out.reverse();
    out.push({ id: p.getId(), name: p.getName() });
    cur = p;
  }
  return out.reverse();
}
function fileInfo_(f) {
  return { id: f.getId(), name: f.getName(), mime: f.getMimeType(), size: f.getSize(), modified: f.getLastUpdated().getTime() };
}
function folderIn_(id, which) {
  const root = rootId_(which);
  const folder = DriveApp.getFolderById(id || root);
  if (!inside_(folder, root)) throw new Error('That folder is outside the church documents.');
  return folder;
}
function fileIn_(id, which) {
  const f = DriveApp.getFileById(id);
  if (!inside_(f, rootId_(which))) throw new Error('That file is outside the church documents.');
  return f;
}
// Google files come out as PDF; anything else as it is.
function blobOf_(f) {
  const mime = f.getMimeType();
  if (mime === MimeType.GOOGLE_FORMS || mime === MimeType.FOLDER) throw new Error('This kind of file can only be opened in Google Drive.');
  if (mime.indexOf('application/vnd.google-apps.') === 0) return f.getAs('application/pdf').setName(f.getName() + '.pdf');
  return f.getBlob();
}

function driveList_(req) {
  const root = rootId_('docs');
  const folder = folderIn_(req.folderId, 'docs');
  const folders = [], files = [];
  const fi = folder.getFolders();
  while (fi.hasNext()) { const x = fi.next(); if (!x.isTrashed()) folders.push({ id: x.getId(), name: x.getName() }); }
  const it = folder.getFiles();
  while (it.hasNext()) { const x = it.next(); if (!x.isTrashed()) files.push(fileInfo_(x)); }
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true });
  return { ok: true, folder: { id: folder.getId(), name: folder.getName(), isRoot: folder.getId() === root },
    path: folder.getId() === root ? [] : pathOf_(folder, root), folders: folders.sort(byName), files: files.sort(byName) };
}

function driveSearch_(req) {
  const q = String(req.q || '').trim().slice(0, 80);
  if (!q) return { ok: true, files: [] };
  const root = rootId_('docs');
  const it = DriveApp.searchFiles("title contains '" + q.replace(/['\\]/g, '\\$&') + "' and trashed = false");
  const files = [];
  for (let n = 0; it.hasNext() && n < 150 && files.length < 30; n++) {
    const f = it.next();
    if (inside_(f, root)) { const info = fileInfo_(f); info.path = pathOf_(f, root).map(p => p.name); files.push(info); }
  }
  return { ok: true, files: files };
}

function driveFile_(req) {
  const f = fileIn_(req.fileId, req.root);
  const blob = blobOf_(f);
  const bytes = blob.getBytes();
  if (bytes.length > MAX_BYTES_) return { ok: false, error: 'too big', url: f.getUrl() };
  return { ok: true, name: blob.getName(), mime: blob.getContentType(), data: Utilities.base64Encode(bytes) };
}

function driveUpload_(req) {
  const folder = folderIn_(req.folderId, 'docs');
  const name = String(req.name || 'Upload').replace(/[\\/]/g, '-').slice(0, 200);
  const blob = Utilities.newBlob(Utilities.base64Decode(String(req.data || '')), String(req.mime || 'application/octet-stream'), name);
  const f = folder.createFile(blob);
  f.setDescription('Uploaded from the admin page' + (req.by ? ' by ' + req.by : '') + ' on ' + new Date().toDateString());
  return { ok: true, file: fileInfo_(f) };
}

// Emails one document to someone (e.g. a visitor) as an attachment. The address isn't kept.
function driveSend_(req) {
  const to = String(req.to || '').trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(to)) return { ok: false, error: 'bad address' };
  const f = fileIn_(req.fileId, 'docs');
  const blob = blobOf_(f);
  if (blob.getBytes().length > 20 * 1024 * 1024) return { ok: false, error: 'too big' };
  const name = f.getName();
  MailApp.sendEmail({ to: to, name: FROM_NAME, subject: String(req.subject || name).slice(0, 200), attachments: [blob],
    body: (req.note ? String(req.note).slice(0, 2000) + '\n\n' : '') + 'Attached: ' + blob.getName() +
      (req.by ? '\n\nSent by ' + req.by : '') + '\n\nMt. Zion House of Prayer\nhttps://mtzionhouseofprayer.org' });
  return { ok: true };
}

// ---------------------------------------------------------------- Meeting minutes
function childFolder_(parent, name) {
  const it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

// Saves (or updates) a Google Doc copy of one meeting's minutes, as a backup.
function minutesDoc_(req) {
  const title = String(req.title || 'Meeting minutes').slice(0, 200);
  let doc = null;
  if (req.docId) { try { doc = DocumentApp.openById(req.docId); } catch (e) { doc = null; } }
  if (!doc) {
    const folder = childFolder_(childFolder_(DriveApp.getFolderById(rootId_('minutes')), SAVED_FOLDER_), String(req.year || new Date().getFullYear()));
    doc = DocumentApp.create(title);
    DriveApp.getFileById(doc.getId()).moveTo(folder);
  } else doc.setName(title);
  const body = doc.getBody();
  body.clear();
  body.appendParagraph(title).setHeading(DocumentApp.ParagraphHeading.HEADING1);
  String(req.text || '').split('\n').forEach(line => {
    const p = body.appendParagraph(line);
    if (/^[A-Z][A-Z ,'&-]{3,}$/.test(line.trim())) p.setHeading(DocumentApp.ParagraphHeading.HEADING3);
  });
  const first = body.getChild(0);
  if (first.getType() === DocumentApp.ElementType.PARAGRAPH && !first.asParagraph().getText()) first.removeFromParent();
  doc.saveAndClose();
  return { ok: true, docId: doc.getId() };
}

// Lists the old minutes Docs (everything under Meeting Minutes except templates and the app's own copies).
function minutesScan_() {
  const root = DriveApp.getFolderById(rootId_('minutes'));
  const out = [];
  (function walk(folder, path) {
    const files = folder.getFilesByType(MimeType.GOOGLE_DOCS);
    while (files.hasNext()) {
      const f = files.next();
      if (f.isTrashed() || /^\s*template\b/i.test(f.getName())) continue;
      out.push({ id: f.getId(), name: f.getName(), path: path, modified: f.getLastUpdated().getTime() });
    }
    const subs = folder.getFolders();
    while (subs.hasNext()) {
      const s = subs.next();
      if (!s.isTrashed() && s.getName() !== SAVED_FOLDER_) walk(s, path.concat(s.getName()));
    }
  })(root, []);
  return { ok: true, docs: out };
}

// The text of a few minutes Docs, for importing.
function minutesRead_(ids) {
  const root = rootId_('minutes');
  const docs = ids.slice(0, 4).map(id => {
    const f = fileIn_(id, 'minutes');
    return { id: id, name: f.getName(), path: pathOf_(f, root).map(p => p.name), modified: f.getLastUpdated().getTime(),
      url: f.getUrl(), text: DocumentApp.openById(id).getBody().getText().slice(0, 60000) };
  });
  return { ok: true, docs: docs };
}
