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
 * The Calendar page goes through here too. It reads and changes only two calendars: the church's
 * own events calendar (mtzhop's main calendar, "Mt Zion Events", or EVENTS_CAL_ID) and the
 * "Mount Zion Birthdays and Anniversaries" calendar (or BIRTHDAYS_CAL_ID). Birthdays are all-day
 * events that repeat every year, titled "Name | Month D, YYYY".
 *
 * The Org chart page reads (never writes) the "Attendee List" column of the "Attendee/Member List"
 * tab, so offices can be filled with names exactly as they're written there.
 *   org-sheet: the "Current Offices" and "Job Descriptions" tabs (read only) — who holds each office and its duties.
 *   org-duties-set: the ONE place it writes for the org chart — one office's column in "Job Descriptions"
 *     (the duties under its "Office - Name" header). Nothing else in the sheet is touched.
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
    if (req.kind === 'cal-list') return out_(calList_(req));
    if (req.kind === 'cal-save') return out_(calSave_(req));
    if (req.kind === 'cal-delete') return out_(calDelete_(req));
    if (req.kind === 'cal-remember') return out_(calRemember_(req));
    if (req.kind === 'bday-list') return out_(bdayList_());
    if (req.kind === 'bday-save') return out_(bdaySave_(req));
    if (req.kind === 'bday-delete') return out_(bdayDelete_(req));
    if (req.kind === 'bday-move') return out_(bdayMove_(req));
    if (req.kind === 'people-list') return out_(peopleList_());
    if (req.kind === 'org-sheet') return out_(orgSheet_());
    if (req.kind === 'org-duties-set') return out_(orgDutiesSet_(req));
    if (req.kind === 'sched-read') return out_(schedRead_(req));
    if (req.kind === 'sched-set') return out_(schedSet_(req));
    if (req.kind === 'sched-new-year') return out_(schedNewYear_(req));
    if (req.kind === 'dir-read') return out_(dirRead_());
    if (req.kind === 'dir-save') return out_(dirSave_(req));
    if (req.kind === 'reorg-form') return out_(reorgForm_(req));
    if (req.kind === 'reorg-tally') return out_(reorgTally_(req));
    if (req.kind === 'bul-read') return out_(bulRead_());
    if (req.kind === 'bul-pdf') return out_(bulPdf_());
    if (req.kind === 'bul-fill') { Bulletin.fillBulletinNow(); return out_({ ok: true }); }
    if (req.kind === 'bul-start') return out_(Bulletin.startBulletin());
    if (req.kind === 'bul-send') return out_(bulSend_(req));
    if (req.kind === 'bul-sub') return out_(bulSub_(req));
    if (req.kind === 'bul-save') return out_(bulSave_(req));
    if (req.kind === 'offices-set') return out_(officesSet_(req));
    if (req.kind === 'recs-read' || req.kind === 'recs-save') {
      const tab = req.which === 'dedication' ? 'Baby Dedication Records' : 'Baptism Records';
      const sh = schedBook_().getSheetByName(tab);
      if (!sh) return out_({ ok: false, error: 'There is no "' + tab + '" tab.' });
      if (req.kind === 'recs-read') return out_(recsRead_(sh, req.which));
      const lock = LockService.getScriptLock(); lock.waitLock(20000);
      try { return out_(recsSave_(sh, req)); } finally { lock.releaseLock(); }
    }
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
// Run this from the editor (pick "authorize" next to Debug, then Run) after an update that needs a new
// Google permission (e.g. Forms for the reorganization draft). It reads and changes nothing.
function authorize() {
  Logger.log('Permissions OK (Forms ' + typeof FormApp + ', Sheets ' + typeof Sheets + ')');
  return FormApp && SpreadsheetApp ? 'ok' : '';
}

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


// ---------------------------------------------------------------- Calendar page
const TZ_ = 'America/New_York';
const BDAY_CAL_NAME_ = 'Mount Zion Birthdays and Anniversaries';

function cal_(which) {
  const p = PropertiesService.getScriptProperties();
  if (which === 'birthdays') {
    const id = p.getProperty('BIRTHDAYS_CAL_ID');
    const c = id ? CalendarApp.getCalendarById(id) : CalendarApp.getCalendarsByName(BDAY_CAL_NAME_)[0];
    if (!c) throw new Error('The "' + BDAY_CAL_NAME_ + '" calendar was not found.');
    return c;
  }
  const id = p.getProperty('EVENTS_CAL_ID');
  return id ? CalendarApp.getCalendarById(id) : CalendarApp.getDefaultCalendar();
}
function ymd_(d) { return Utilities.formatDate(d, TZ_, 'yyyy-MM-dd'); }
function hm_(d) { return Utilities.formatDate(d, TZ_, 'HH:mm'); }
function day_(s) { if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) throw new Error('bad date'); return Utilities.parseDate(s, TZ_, 'yyyy-MM-dd'); }
function at_(s, t) { if (!/^\d{1,2}:\d{2}$/.test(t || '')) throw new Error('bad time'); return Utilities.parseDate(s + ' ' + t, TZ_, 'yyyy-MM-dd HH:mm'); }

function evInfo_(e) {
  const allDay = e.isAllDayEvent();
  const s = allDay ? e.getAllDayStartDate() : e.getStartTime();
  const en = allDay ? e.getAllDayEndDate() : e.getEndTime();
  return { id: e.getId(), title: e.getTitle(), allDay: allDay, date: ymd_(s), time: allDay ? '' : hm_(s),
    endDate: allDay ? ymd_(new Date(en.getTime() - 12 * 3600e3)) : ymd_(en), endTime: allDay ? '' : hm_(en),
    location: e.getLocation() || '', description: (e.getDescription() || '').slice(0, 2000), recurring: e.isRecurringEvent(),
    remember: rememberOf_(e),
    link: evLink_(e) };
}
// Opens the event in Google Calendar (the "eid" is base64 of "<event id> <calendar id>").
function evLink_(e) {
  try {
    const eid = Utilities.base64EncodeWebSafe(String(e.getId()).replace(/@google\.com$/, '') + ' ' + e.getOriginalCalendarId()).replace(/=+$/, '');
    return 'https://calendar.google.com/calendar/event?eid=' + eid;
  } catch (x) { return ''; }
}

// Events between two dates (at most about 13 months).
function calList_(req) {
  const from = day_(req.from), to = day_(req.to);
  if (to - from > 400 * 864e5 || to < from) throw new Error('bad range');
  return { ok: true, events: cal_('events').getEvents(from, new Date(to.getTime() + 864e5)).map(evInfo_) };
}

// Add (no id) or change an event. Repeating events are changed in Google Calendar itself.
function calSave_(req) {
  const c = cal_('events');
  const title = String(req.title || '').trim().slice(0, 200);
  if (!title) throw new Error('An event needs a name.');
  const opts = { location: String(req.location || '').slice(0, 300), description: String(req.description || '').slice(0, 2000) };
  const start = req.allDay ? day_(req.date) : at_(req.date, req.time);
  const endDay = req.endDate || req.date;
  const end = req.allDay ? new Date(day_(endDay).getTime() + 864e5) : at_(endDay, req.endTime || req.time);
  if (end < start) throw new Error('The event ends before it starts.');
  let e;
  if (req.id) {
    e = c.getEventById(req.id);
    if (!e) throw new Error('That event is gone. It may have been deleted.');
    if (e.isRecurringEvent()) throw new Error('This event repeats. Change it in Google Calendar.');
    e.setTitle(title).setLocation(opts.location).setDescription(opts.description);
    if (req.allDay) e.setAllDayDates(start, end); else e.setTime(start, end);
  } else {
    e = req.allDay ? c.createAllDayEvent(title, start, end, opts) : c.createEvent(title, start, end, opts);
  }
  if (req.remember != null) setRemember_(e, req.remember);
  return { ok: true, event: evInfo_(e) };
}

// When an event goes into the bulletin's Dates to Remember: a hidden tag on the event (not shown on
// phones). '' = never; 'now' = as soon as it's added; 'week' = the bulletin for that week; '1w'..'3w',
// '1m'..'6m' = that long before. The Bulletin script reads the same tag (REMEMBER_TAG_).
const REMEMBER_TAG_ = 'mzRemember';
const REMEMBER_OK_ = ['', 'never', 'now', 'week', '1w', '2w', '3w', '1m', '2m', '3m', '4m', '6m'];
function rememberOf_(e) {
  try { const v = e.getTag(REMEMBER_TAG_); if (v) return v; } catch (x) {}
  try { if (e.isRecurringEvent()) return e.getEventSeries().getTag(REMEMBER_TAG_) || ''; } catch (x) {}
  return '';
}
function setRemember_(target, v) {
  v = String(v || '');
  if (REMEMBER_OK_.indexOf(v) < 0) throw new Error('Pick when it goes in Dates to Remember.');
  if (v) target.setTag(REMEMBER_TAG_, v); else target.deleteTag(REMEMBER_TAG_);
}
// For repeating events too: just this one setting, on the whole series.
function calRemember_(req) {
  const c = cal_('events'), id = String(req.id || '');
  const ser = c.getEventSeriesById(id);
  if (!ser) throw new Error('That event is gone. It may have been deleted.');
  setRemember_(ser, req.remember);
  const ev = c.getEventById(id);
  if (ev && ev.isRecurringEvent()) { try { if (ev.getTag(REMEMBER_TAG_) !== (req.remember || null)) setRemember_(ev, req.remember); } catch (x) {} }
  return { ok: true };
}

function calDelete_(req) {
  const e = cal_('events').getEventById(String(req.id || ''));
  if (!e) return { ok: true };
  if (e.isRecurringEvent()) throw new Error('This event repeats. Delete it in Google Calendar.');
  e.deleteEvent();
  return { ok: true };
}

// One row per person/couple for the next 12 months, plus all-day events on the EVENTS calendar
// that look like birthdays, so they can be moved where they belong. Caught: "Name - Month D, YYYY"
// typed loosely ("Name - July, 10 2023", "Name: Jul 10th 2023", "Name – July 10 2023"), and any
// all-day event repeating every year whose title says birthday, bday or anniversary.
function bdayList_() {
  const now = new Date(), start = new Date(now.getTime() - 7 * 864e5), end = new Date(now.getTime() + 366 * 864e5);
  const seen = {}, out = [];
  cal_('birthdays').getEvents(start, end).forEach(function (e) {
    if (seen[e.getId()]) return; seen[e.getId()] = 1;
    out.push({ id: e.getId(), title: e.getTitle(), date: ymd_(e.isAllDayEvent() ? e.getAllDayStartDate() : e.getStartTime()), recurring: e.isRecurringEvent() });
  });
  const months = 'jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec';
  const looks = new RegExp('^.+?\\s*[-|,:\\\\\u2013\u2014]\\s*(' + months + ')[a-z]*\\.?,?\\s*\\d{1,2}(st|nd|rd|th)?,?\\s*(19|20)\\d\\d\\s*$', 'i');
  const says = /\b(birthday|bday|b-day|anniversary)\b/i;
  const misfiled = [], seen2 = {};
  cal_('events').getEvents(start, end).forEach(function (e) {
    if (!e.isAllDayEvent() || seen2[e.getId()]) return;
    const t = e.getTitle();
    if (!looks.test(t) && !(says.test(t) && e.isRecurringEvent())) return;
    seen2[e.getId()] = 1;
    misfiled.push({ id: e.getId(), title: e.getTitle(), date: ymd_(e.getAllDayStartDate()), recurring: e.isRecurringEvent() });
  });
  return { ok: true, birthdays: out, misfiled: misfiled };
}

// Add (no id) or change a birthday/anniversary: an all-day event repeating every year from `date`.
function bdaySave_(req) {
  const c = cal_('birthdays');
  const title = String(req.title || '').trim().slice(0, 200);
  if (!title) throw new Error('Type a name.');
  const date = day_(req.date);
  if (req.id) {
    const ser = c.getEventSeriesById(req.id);
    if (!ser) throw new Error('That entry is gone. It may have been deleted.');
    const ev = c.getEventById(req.id);
    const was = ev ? ymd_(ev.getAllDayStartDate()).slice(5) : '';
    if (was === req.date.slice(5)) { ser.setTitle(title); return { ok: true, id: req.id }; }
    ser.deleteEventSeries();   // a new day of the year: start the yearly series over
  }
  const s = c.createAllDayEventSeries(title, date, CalendarApp.newRecurrence().addYearlyRule());
  return { ok: true, id: s.getId() };
}

function bdayDelete_(req) {
  const ser = cal_('birthdays').getEventSeriesById(String(req.id || ''));
  if (ser) ser.deleteEventSeries();
  return { ok: true };
}

// Move a birthday that was put on the public events calendar onto the birthdays calendar.
function bdayMove_(req) {
  const e = cal_('events').getEventById(String(req.id || ''));
  if (!e) throw new Error('That event is gone. It may have been moved already.');
  if (!e.isAllDayEvent()) throw new Error('Only all-day events can be moved.');
  const made = bdaySave_({ title: req.title || e.getTitle(), date: req.date || ymd_(e.getAllDayStartDate()) });
  if (e.isRecurringEvent()) e.getEventSeries().deleteEventSeries(); else e.deleteEvent();
  return { ok: true, id: made.id };
}

// ---------- Org chart: names from the Attendee/Member List tab (read only) ----------
function peopleList_() {
  const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SCHEDULE_SHEET_ID') || SHEET_ID_DEFAULT);
  const sh = ss.getSheetByName('Attendee/Member List');
  if (!sh) return { ok: false, error: 'no "Attendee/Member List" tab' };
  const vals = sh.getDataRange().getDisplayValues();
  let hr = -1, col = -1;
  for (let r = 0; r < Math.min(12, vals.length) && hr < 0; r++)
    for (let c = 0; c < vals[r].length; c++) if (/^attendee/i.test(String(vals[r][c]).trim())) { hr = r; col = c; break; }
  if (hr < 0) return { ok: false, error: 'no "Attendee List" column' };
  const seen = {}, names = [];
  for (let r = hr + 1; r < vals.length; r++) {
    const n = String(vals[r][col] || '').replace(/\s+/g, ' ').trim();
    if (n && n.length < 80 && !seen[n.toLowerCase()]) { seen[n.toLowerCase()] = 1; names.push(n); }
  }
  return { ok: true, names: names };
}

// ---------- Org chart: who holds each office and their duties (read only) ----------
// "Current Offices": a header row with "... Offices" and "Current Occupant", then one row per seat.
// "Job Descriptions": row 1 holds "Office - Name" headers; each column below lists that office's duties.
function orgSheet_() {
  const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SCHEDULE_SHEET_ID') || SHEET_ID_DEFAULT);
  const clean = function (v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); };
  const offices = [], jobs = [];
  const sh = ss.getSheetByName('Current Offices');
  if (!sh) return { ok: false, error: 'no "Current Offices" tab' };
  const v = sh.getDataRange().getDisplayValues();
  let hr = -1, oc = -1, tc = -1, ec = -1, nc = -1;
  for (let r = 0; r < Math.min(10, v.length) && hr < 0; r++) {
    for (let c = 0; c < v[r].length; c++) {
      const t = clean(v[r][c]).toLowerCase();
      if (/offices$/.test(t) && oc < 0) oc = c;
      if (t === 'term length') tc = c;
      if (t === 'term expires') ec = c;
      if (t === 'current occupant') nc = c;
    }
    if (oc >= 0 && nc >= 0) hr = r; else { oc = tc = ec = nc = -1; }
  }
  if (hr < 0) return { ok: false, error: 'no "Current Occupant" header in Current Offices' };
  for (let r = hr + 1; r < v.length; r++) {
    const office = clean(v[r][oc]);
    if (!office || /^printed\b/i.test(office)) continue;
    offices.push({ office: office, term: tc >= 0 ? clean(v[r][tc]) : '', expires: ec >= 0 ? clean(v[r][ec]) : '', occupant: clean(v[r][nc]) });
  }
  const jd = ss.getSheetByName('Job Descriptions');
  if (jd) {
    const w = jd.getDataRange().getDisplayValues();
    let hr2 = 0;
    while (hr2 < w.length && !w[hr2].some(function (x) { return clean(x); })) hr2++;
    if (hr2 < w.length) for (let c = 0; c < w[hr2].length; c++) {
      const head = clean(w[hr2][c]);
      if (!head) continue;
      const m = head.split(/\s+-\s+/);
      const duties = [];
      for (let r = hr2 + 1; r < w.length; r++) String(w[r][c] || '').split(/\n/).forEach(function (line) {
        const d = clean(line).replace(/^[-*•]\s*/, '').replace(/^\d+[.)]\s*/, '');
        if (d) duties.push(d);
      });
      jobs.push({ heading: head, office: m[0], holder: m.slice(1).join(' - '), duties: duties });
    }
  }
  return { ok: true, offices: offices, jobs: jobs };
}

// Replace the duties under one office's header in "Job Descriptions" (one "- duty" per row).
// Only that column, below its header, is written. If the office has no column yet and req.create is
// set, a new column is added after the last one, headed with req.title. Returns the old duties.
function orgDutiesSet_(req) {
  const office = String(req.office || '').trim();
  const duties = (req.duties || []).map(function (d) { return String(d).replace(/\s+/g, ' ').trim().slice(0, 300); }).filter(String).slice(0, 40);
  if (!office) return { ok: false, error: 'no office' };
  const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SCHEDULE_SHEET_ID') || SHEET_ID_DEFAULT);
  const sh = ss.getSheetByName('Job Descriptions');
  if (!sh) return { ok: false, error: 'no "Job Descriptions" tab' };
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const clean = function (v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); };
    const norm = function (v) { return clean(v).toLowerCase().replace(/[’']/g, "'"); };
    const v = sh.getDataRange().getDisplayValues();
    let hr = 0;
    while (hr < v.length && !v[hr].some(function (x) { return clean(x); })) hr++;
    if (hr >= v.length) hr = 0;
    const head = v[hr] || [];
    let col = -1, last = -1;
    for (let c = 0; c < head.length; c++) {
      const h = clean(head[c]);
      if (!h) continue;
      last = c;
      if (col < 0 && norm(h.split(/\s+-\s+/)[0]) === norm(office)) col = c;
    }
    let heading;
    if (col < 0) {
      if (!req.create) return { ok: false, error: 'No "' + office + '" column in Job Descriptions.' };
      col = last + 1;
      // a merged header cell covers more than one column: start after the merge
      sh.getRange(hr + 1, 1, 1, sh.getMaxColumns()).getMergedRanges().forEach(function (m) {
        const a = m.getColumn() - 1, b = a + m.getNumColumns() - 1;
        if (a <= last && b >= last) col = Math.max(col, b + 1);
      });
      if (col >= sh.getMaxColumns()) sh.insertColumnsAfter(sh.getMaxColumns(), 1);
      heading = clean(req.title) || office;
      sh.getRange(hr + 1, col + 1).setValue(heading);
    } else heading = clean(head[col]);
    const before = [];
    for (let r = hr + 1; r < v.length; r++) String((v[r] || [])[col] || '').split(/\n/).forEach(function (line) {
      const d = clean(line).replace(/^[-*•]\s*/, '').replace(/^\d+[.)]\s*/, '');
      if (d) before.push(d);
    });
    // Duties start where the tab's duties start (it leaves a blank row under the headers): the first
    // row below the header with anything in it, in any column. Only rows this column uses are written.
    let start = hr + 1;
    while (start < v.length && !v[start].some(function (x) { return clean(x); })) start++;
    if (start >= v.length) start = hr + 2;   // empty tab: keep one blank row under the header
    let lastUsed = start - 1;
    for (let r = start; r < v.length; r++) if (clean((v[r] || [])[col])) lastUsed = r;
    const rows = Math.max(lastUsed - start + 1, duties.length);
    if (rows > 0) {
      const need = start + rows;
      if (sh.getMaxRows() < need) sh.insertRowsAfter(sh.getMaxRows(), need - sh.getMaxRows());
      const vals = [];
      for (let i = 0; i < rows; i++) vals.push([i < duties.length ? '- ' + duties[i] : '']);
      sh.getRange(start + 1, col + 1, rows, 1).setValues(vals);
    }
    return { ok: true, heading: heading, office: heading.split(/\s+-\s+/)[0], before: before, duties: duties };
  } finally { lock.releaseLock(); }
}


// ---------------------------------------------------------------- Sunday schedule (the year tabs)
// The "2026", "2027", ... tabs of Master Information Lists: one row per Sunday, a date in column A
// and a header row on top. The bulletin script reads these tabs too; a crossed-out cell means "not happening".
function schedBook_() { return SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SCHEDULE_SHEET_ID') || SHEET_ID_DEFAULT); }
function schedYears_(ss) { return ss.getSheets().map(function (x) { return x.getName(); }).filter(function (n) { return /^\d{4}$/.test(n); }).sort().reverse(); }
function schedClean_(v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); }
// yyyy-mm-dd for a row, from the tab's year and the cell's month and day ('' if it isn't a date)
function schedDate_(raw, shown, year) {
  const d = raw instanceof Date ? raw : new Date(String(shown || '') + ' ' + year);
  if (isNaN(d) || !String(shown || '').trim()) return '';
  return year + '-' + Utilities.formatDate(d, TZ_, 'MM-dd');
}
function schedHead_(shown) {
  const head = (shown[0] || []).map(schedClean_);
  let n = head.length; while (n > 1 && !head[n - 1]) n--;
  return head.slice(0, n);
}

function schedRead_(req) {
  const ss = schedBook_(), years = schedYears_(ss);
  const year = /^\d{4}$/.test(req.year || '') ? String(req.year) : (years.indexOf(String(new Date().getFullYear())) >= 0 ? String(new Date().getFullYear()) : years[0]);
  const sh = year && ss.getSheetByName(year);
  if (!sh) return { ok: true, years: years, year: year || '', head: [], rows: [] };
  const range = sh.getDataRange(), shown = range.getDisplayValues(), raw = range.getValues(), rich = range.getRichTextValues();
  const head = schedHead_(shown), rows = [];
  for (let r = 1; r < shown.length; r++) {
    const date = schedDate_(raw[r][0], shown[r][0], year);
    if (!date) continue;
    const cells = [], strike = [];
    for (let c = 1; c < head.length; c++) {
      cells.push(schedClean_(shown[r][c]));
      const rt = rich[r][c];
      strike.push(!!(rt && rt.getText() && rt.getTextStyle().isStrikethrough()));
    }
    rows.push({ date: date, cells: cells, strike: strike });
  }
  return { ok: true, years: years, year: year, head: head.slice(1), rows: rows };
}

// changes: [{col: header name, from: what the app showed, to: new text, strike?: true/false}]
// Writes only those cells, and only if each still holds `from` (else nothing is written: conflict).
function schedSet_(req) {
  const year = String(req.year || '');
  if (!/^\d{4}$/.test(year) || !/^\d{4}-\d{2}-\d{2}$/.test(req.date || '')) return { ok: false, error: 'bad date' };
  const sh = schedBook_().getSheetByName(year);
  if (!sh) return { ok: false, error: 'There is no "' + year + '" tab.' };
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const range = sh.getDataRange(), shown = range.getDisplayValues(), raw = range.getValues(), rich = range.getRichTextValues();
    const head = schedHead_(shown).map(function (h) { return h.toLowerCase(); });
    let row = -1;
    for (let r = 1; r < shown.length; r++) if (schedDate_(raw[r][0], shown[r][0], year) === req.date) { row = r; break; }
    if (row < 0) return { ok: false, error: 'No row for that Sunday in the "' + year + '" tab.' };
    const todo = [], conflicts = [];
    (req.changes || []).slice(0, 30).forEach(function (ch) {
      const c = head.indexOf(schedClean_(ch.col).toLowerCase());
      if (c < 1) { conflicts.push({ col: ch.col, now: '(no such column)' }); return; }
      const now = schedClean_(shown[row][c]);
      const rt = rich[row][c], struck = !!(rt && rt.getText() && rt.getTextStyle().isStrikethrough());
      if (now !== schedClean_(ch.from)) conflicts.push({ col: ch.col, now: now });
      else todo.push({ c: c, from: now, to: String(ch.to == null ? '' : ch.to).replace(/\s+/g, ' ').trim().slice(0, 300), struck: struck, strike: ch.strike });
    });
    if (conflicts.length) return { ok: false, conflict: true, conflicts: conflicts };
    todo.forEach(function (t) {
      const cell = sh.getRange(row + 1, t.c + 1);
      if (t.to !== t.from) cell.setValue(/^[=+\-@]/.test(t.to) ? "'" + t.to : t.to);
      const strike = typeof t.strike === 'boolean' ? t.strike : (t.to !== t.from ? false : t.struck);   // a new name means it's happening
      if (strike !== t.struck) cell.setFontLine(strike ? 'line-through' : 'none');
    });
    return { ok: true, date: req.date, changed: todo.map(function (t) { return { col: shown[0][t.c].trim(), before: t.from, after: t.to, wasStruck: t.struck }; }) };
  } finally { lock.releaseLock(); }
}

// Makes the next year's tab from the year before it: same columns and formatting, a row for every
// Sunday, the offering rotation and potluck food groups carried on, and daylight-saving notes.
const OFFERINGS_ = ['Mission Fund', "Pastor's Offering", 'General Fund', 'Building Fund'];
const FOOD_GROUPS_ = ['Blue (1) and Red (2)', 'Green (3) and Yellow (4)'];
function schedNewYear_(req) {
  const year = String(req.year || '');
  if (!/^\d{4}$/.test(year)) return { ok: false, error: 'bad year' };
  const ss = schedBook_();
  if (ss.getSheetByName(year)) return { ok: false, error: 'There is already a "' + year + '" tab.' };
  const prev = ss.getSheetByName(String(+year - 1));
  if (!prev) return { ok: false, error: 'There is no "' + (+year - 1) + '" tab to start from.' };
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const pv = prev.getDataRange().getDisplayValues(), head = schedHead_(pv).map(function (h) { return h.toLowerCase(); });
    const col = function (test) { for (let c = 1; c < head.length; c++) if (test(head[c])) return c; return -1; };
    const cOff = col(function (h) { return h === 'offering'; }), cHost = col(function (h) { return h === 'host family'; });
    const cFood = col(function (h) { return h.indexOf('food group') === 0; }), cNotes = col(function (h) { return h === 'notes'; });
    // where the rotations left off last year
    let off = 0, food = 0;
    for (let r = pv.length - 1; r >= 1; r--) { const i = cOff < 0 ? -1 : OFFERINGS_.indexOf(schedClean_(pv[r][cOff])); if (i >= 0) { off = (i + 1) % 4; break; } }
    for (let r = pv.length - 1; r >= 1; r--) { const v = cFood < 0 ? '' : schedClean_(pv[r][cFood]).toLowerCase(); if (v) { food = v.indexOf('blue') === 0 ? 1 : 0; break; } }
    // every Sunday of the year
    const sundays = [];
    for (let d = new Date(+year, 0, 1, 12); d.getFullYear() === +year; d.setDate(d.getDate() + 1)) if (d.getDay() === 0) sundays.push(new Date(d));
    const nth = function (d) { return Math.ceil(d.getDate() / 7); };
    const isLast = function (d) { const n = new Date(d); n.setDate(n.getDate() + 7); return n.getMonth() !== d.getMonth(); };
    const rows = sundays.map(function (d) {
      const v = head.map(function () { return ''; });
      v[0] = d;
      const m = d.getMonth();
      if (cOff >= 0) { if ([2, 5, 7, 10].indexOf(m) >= 0 && isLast(d)) v[cOff] = "Pastor's Retreat"; else { v[cOff] = OFFERINGS_[off]; off = (off + 1) % 4; } }
      if (nth(d) === 3) { if (cHost >= 0) v[cHost] = 'Potluck'; if (cFood >= 0) { v[cFood] = FOOD_GROUPS_[food]; food = 1 - food; } }
      if (cNotes >= 0 && m === 2 && nth(d) === 2) v[cNotes] = 'Daylight Savings Time begins';
      if (cNotes >= 0 && m === 10 && nth(d) === 1) v[cNotes] = 'Daylight Savings Time ends';
      return v;
    });
    const sh = prev.copyTo(ss);
    sh.setName(year);
    const last = sh.getLastRow();
    if (last > 1) { const old = sh.getRange(2, 1, last - 1, sh.getMaxColumns()); old.clearContent(); old.setFontLine('none'); }
    if (sh.getMaxRows() < rows.length + 1) sh.insertRowsAfter(sh.getMaxRows(), rows.length + 1 - sh.getMaxRows());
    sh.getRange(2, 1, rows.length, head.length).setValues(rows);
    ss.setActiveSheet(sh);
    ss.moveActiveSheet(1);
    return { ok: true, year: year, sundays: rows.length };
  } finally { lock.releaseLock(); }
}



// ---------------------------------------------------------------- people directory (Attendee/Member List)
// One row per person; a family is the rows down to a thick border under the name (the "Attendee List"
// column). Anything in "Member - Joined" makes that person a member. The border can only be READ through
// the Sheets API (Services > Google Sheets API must be turned on in this project); without it, families
// are guessed (a row with a home address starts a family).
const DIR_TAB_ = 'Attendee/Member List', FORMER_TAB_ = 'Former Attendees';
const DIR_COLS_ = { joined: 'member - joined', name: 'attendee list', cell: 'cell number', home: 'home number', email: 'email address', address: 'home address', birth: 'birthdate', anniv: 'anniversary' };
function dirSheet_() {
  const ss = schedBook_(), sh = ss.getSheetByName(DIR_TAB_);
  if (!sh) throw new Error('There is no "' + DIR_TAB_ + '" tab.');
  const v = sh.getDataRange().getDisplayValues().map(function (r) { return r.map(schedClean_); });
  let hr = -1;
  for (let r = 0; r < Math.min(10, v.length); r++) if (v[r].some(function (x) { return x.toLowerCase() === DIR_COLS_.name; })) { hr = r; break; }
  if (hr < 0) throw new Error('The "' + DIR_TAB_ + '" tab has no "Attendee List" heading.');
  const col = {};
  Object.keys(DIR_COLS_).forEach(function (k) { col[k] = v[hr].map(function (x) { return x.toLowerCase(); }).indexOf(DIR_COLS_[k]); });
  return { ss: ss, sh: sh, v: v, hr: hr, col: col };
}
function dirThick_(b) { return !!(b && b.style && b.style !== 'NONE' && (/THICK|DOUBLE/.test(b.style) || (b.width || 1) >= 2 || /MEDIUM/.test(b.style))); }
// [true/false per row from the header down]: a thick border under the name cell
function dirEnds_(d) {
  const n = d.v.length - d.hr - 1;
  if (n <= 0) return { ends: [], how: 'borders' };
  try {
    const letter = d.sh.getRange(1, d.col.name + 1).getA1Notation().replace(/\d+/g, '');
    const a1 = "'" + DIR_TAB_ + "'!" + letter + (d.hr + 2) + ':' + letter + (d.hr + 1 + n);
    // a family's line can be the BOTTOM border of its last person or the TOP border of the next row; they look the same
    const res = Sheets.Spreadsheets.get(d.ss.getId(), { ranges: [a1], fields: 'sheets.data.rowData.values.effectiveFormat.borders(bottom,top)' });
    const rd = (((res.sheets || [])[0] || {}).data || [])[0] || {};
    const rows = rd.rowData || [];
    const b = function (i) { const c = ((rows[i] || {}).values || [])[0] || {}; return (c.effectiveFormat || {}).borders || {}; };
    const ends = [];
    for (let i = 0; i < n; i++) ends.push(dirThick_(b(i).bottom) || (i + 1 < n && dirThick_(b(i + 1).top)) || i === n - 1);
    return { ends: ends, how: 'borders' };
  } catch (e) {
    const ends = [];
    for (let i = 0; i < n; i++) { const next = d.v[d.hr + 2 + i]; ends.push(!next || (d.col.address >= 0 && !!next[d.col.address])); }
    return { ends: ends, how: 'guessed', why: String(e.message || e).slice(0, 200) };
  }
}
function dirRead_() {
  const d = dirSheet_(), e = dirEnds_(d), people = [];
  for (let r = d.hr + 1; r < d.v.length; r++) {
    const row = d.v[r], p = { row: r + 1, end: !!e.ends[r - d.hr - 1] };
    Object.keys(d.col).forEach(function (k) { p[k] = d.col[k] >= 0 ? row[d.col[k]] : ''; });
    if (Object.keys(DIR_COLS_).some(function (k) { return p[k]; })) people.push(p);
    else if (p.end && people.length) people[people.length - 1].end = true;
  }
  if (people.length) people[people.length - 1].end = true;
  return { ok: true, people: people, families: e.how, why: e.why || '', cols: Object.keys(d.col).filter(function (k) { return d.col[k] >= 0; }) };
}
function dirThickUnder_(d, row, on) {   // row is 1-based
  d.sh.getRange(row, d.col.name + 1).setBorder(null, null, !!on, null, null, null, '#000000', SpreadsheetApp.BorderStyle.SOLID_THICK);
}
function dirText_(t) { t = String(t == null ? '' : t).replace(/\s+/g, ' ').trim().slice(0, 300); return /^[=+\-@]/.test(t) || /^[\d\s\/.\-:,()]+$/.test(t) ? "'" + t : t; }
function dirCheck_(d, row, name) {
  const r = d.v[row - 1];
  if (!r || r[d.col.name] !== schedClean_(name)) throw new Error('CONFLICT');
}
// req.op: 'edit' {row, name, changes: {key: {from, to}}} | 'add' {values, after: {row, name} (end of the family) | newFamily: true}
//         | 'remove' {row, name}
function dirSave_(req) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const d = dirSheet_();
    const keys = Object.keys(DIR_COLS_).filter(function (k) { return d.col[k] >= 0; });
    if (req.op === 'edit') {
      dirCheck_(d, req.row, req.name);
      const done = [], ch = req.changes || {};
      Object.keys(ch).forEach(function (k) {
        if (keys.indexOf(k) < 0) return;
        const now = d.v[req.row - 1][d.col[k]];
        if (now !== schedClean_(ch[k].from)) throw new Error('CONFLICT');
      });
      Object.keys(ch).forEach(function (k) {
        if (keys.indexOf(k) < 0) return;
        const to = schedClean_(ch[k].to), from = d.v[req.row - 1][d.col[k]];
        if (to === from) return;
        d.sh.getRange(req.row, d.col[k] + 1).setValue(dirText_(to));
        done.push({ key: k, before: from, after: to });
      });
      return { ok: true, changed: done };
    }
    if (req.op === 'add') {
      const vals = req.values || {};
      if (!schedClean_(vals.name)) return { ok: false, error: 'Type their name.' };
      let at;   // the new row (1-based) goes right after row `at`
      const e = dirEnds_(d);
      if (req.after) {
        dirCheck_(d, req.after.row, req.after.name);
        at = req.after.row;
      } else {
        // a new family: alphabetical by the first person's last name (the list's order)
        const last = function (n) { const w = schedClean_(n).split(' '); return (w[w.length - 1] || '').toLowerCase(); };
        const mine = last(vals.name);
        at = d.hr + 1;   // after the heading row
        let start = true;
        for (let r = d.hr + 1; r < d.v.length; r++) {
          const name = d.v[r][d.col.name];
          if (start && name) { if (last(name) > mine) break; start = false; }
          if (e.ends[r - d.hr - 1]) { at = r + 1; start = true; }
        }
      }
      d.sh.insertRowAfter(at);
      const row = at + 1, width = d.sh.getMaxColumns();
      // the new row takes its look from a person's row (not the bold heading, when it goes first)
      if (at === d.hr + 1 && d.sh.getLastRow() > row) d.sh.getRange(row + 1, 1, 1, width).copyTo(d.sh.getRange(row, 1, 1, width), { formatOnly: true });
      d.sh.getRange(row, 1, 1, d.sh.getMaxColumns()).clearContent();
      keys.forEach(function (k) { if (schedClean_(vals[k])) d.sh.getRange(row, d.col[k] + 1).setValue(dirText_(vals[k])); });
      if (req.after) dirThickUnder_(d, at, false);   // the family's border moves down under the new person
      dirThickUnder_(d, row, true);
      return { ok: true, row: row };
    }
    if (req.op === 'remove') {
      dirCheck_(d, req.row, req.name);
      const e = dirEnds_(d), i = req.row - d.hr - 2;
      const wasEnd = !!e.ends[i], prevEnd = i > 0 ? !!e.ends[i - 1] : true;
      // keep a copy on the "Former Attendees" tab
      let f = d.ss.getSheetByName(FORMER_TAB_);
      if (!f) { f = d.ss.insertSheet(FORMER_TAB_, d.ss.getSheets().length); f.appendRow(['Removed'].concat(d.v[d.hr])); f.getRange(1, 1, 1, d.v[d.hr].length + 1).setFontWeight('bold'); }
      f.appendRow([Utilities.formatDate(new Date(), TZ_, 'M/d/yyyy')].concat(d.v[req.row - 1].map(function (x) { return dirText_(x); })));
      if (wasEnd && !prevEnd) dirThickUnder_(d, req.row - 1, true);   // last of a family: the border moves up
      d.sh.deleteRow(req.row);
      return { ok: true };
    }
    // a whole family at once: req.people = [{row, name}] in order, rows next to each other
    if (req.op === 'remove-family') {
      const ps = (req.people || []).slice().sort(function (a, b) { return a.row - b.row; });
      if (!ps.length) return { ok: false, error: 'Nobody to remove.' };
      for (let i = 0; i < ps.length; i++) { dirCheck_(d, ps[i].row, ps[i].name); if (i && ps[i].row !== ps[i - 1].row + 1) throw new Error('CONFLICT'); }
      let f = d.ss.getSheetByName(FORMER_TAB_);
      if (!f) { f = d.ss.insertSheet(FORMER_TAB_, d.ss.getSheets().length); f.appendRow(['Removed'].concat(d.v[d.hr])); f.getRange(1, 1, 1, d.v[d.hr].length + 1).setFontWeight('bold'); }
      const when = Utilities.formatDate(new Date(), TZ_, 'M/d/yyyy');
      ps.forEach(function (p) { f.appendRow([when].concat(d.v[p.row - 1].map(function (x) { return dirText_(x); }))); });
      d.sh.deleteRows(ps[0].row, ps.length);
      return { ok: true, removed: ps.length };
    }
    return { ok: false, error: 'unknown' };
  } catch (x) {
    if (x.message === 'CONFLICT') return { ok: false, conflict: true };
    throw x;
  } finally { lock.releaseLock(); }
}

// ---------- Reorganization: count the nominations on the round's Google Form (read only) ----------
// One answer per phone number counts (the latest), as the form asks. Names are counted as typed,
// ignoring capitals, spaces and trailing punctuation.
function reorgTally_(req) {
  let f;
  try { f = req.id ? FormApp.openById(req.id) : FormApp.openByUrl(String(req.url || '')); }
  catch (e) { return { ok: false, error: "Couldn't open that form. Use the link from the form's editor (it has /edit in it), and the form has to be in the church Google account." }; }
  const T = FormApp.ItemType, kinds = [T.TEXT, T.PARAGRAPH_TEXT, T.MULTIPLE_CHOICE, T.LIST, T.CHECKBOX];
  const items = f.getItems().filter(function (it) { return kinds.indexOf(it.getType()) >= 0; });
  const isPhone = function (t) { return /phone/i.test(t); };
  const all = f.getResponses(), byPhone = {}, keep = [];
  all.forEach(function (r) {
    let ph = '';
    r.getItemResponses().forEach(function (ir) { if (isPhone(ir.getItem().getTitle())) ph = String(ir.getResponse() || '').replace(/\D/g, '').slice(-10); });
    if (ph) byPhone[ph] = r; else keep.push(r);   // the latest answer from a phone number wins
  });
  for (const k in byPhone) keep.push(byPhone[k]);
  const counts = {};
  keep.forEach(function (r) {
    r.getItemResponses().forEach(function (ir) {
      const title = ir.getItem().getTitle(); if (isPhone(title)) return;
      let a = ir.getResponse(); a = Array.isArray(a) ? a : [a];
      a.forEach(function (x) {
        const name = String(x || '').replace(/\s+/g, ' ').replace(/[.,;:!]+$/, '').trim(); if (!name) return;
        const key = name.toLowerCase(), c = (counts[title] = counts[title] || {});
        c[key] = c[key] || { name: name, n: 0 }; c[key].n++;
      });
    });
  });
  const out = items.filter(function (it) { return !isPhone(it.getTitle()); }).map(function (it) {
    const c = counts[it.getTitle()] || {};
    return { title: it.getTitle(), votes: Object.keys(c).map(function (k) { return c[k]; }).sort(function (a, b) { return b.n - a.n || a.name.localeCompare(b.name); }).slice(0, 8) };
  });
  return { ok: true, title: f.getTitle(), url: f.getEditUrl(), id: f.getId(), responses: keep.length, raw: all.length, accepting: f.isAcceptingResponses(), items: out };
}

// ---------- Reorganization: make the round's nomination form as a DRAFT in the church Drive ----------
// The organizer reviews it in Google Forms and sends it out themselves; nothing is sent from here.
function reorgForm_(req) {
  const f = FormApp.create(String(req.title || 'Reorganization'));
  try { f.setPublished(false); } catch (e) {}          // keep it a draft where Forms supports that
  try { f.setAcceptingResponses(false); } catch (e) {}
  f.setDescription(String(req.intro || ''));
  if (req.members) f.addSectionHeaderItem().setTitle('Members:').setHelpText(String(req.members));
  if (req.attendees) f.addSectionHeaderItem().setTitle('Regular Attendees:').setHelpText(String(req.attendees));
  (req.positions || []).forEach(function (p) { f.addTextItem().setTitle(String(p.title)).setHelpText(String(p.help || '')); });
  f.addTextItem().setTitle('Please enter a unique phone number to help eliminate duplicate submissions.').setRequired(true);
  f.addSectionHeaderItem().setTitle('After you click submit and get the confirmation, please close the tab completely to avoid duplicate submissions.');
  return { ok: true, url: f.getEditUrl(), id: f.getId() };
}

// ---------- Current Offices: write one office's occupant / term end, after the organizer confirms ----------
// req: {office, occupant:{from,to}, expires:{from,to}, term:{from,to}}. The row is found by office + current occupant;
// if either doesn't match (someone changed the sheet), nothing is written and {conflict:true} comes back.
function officesSet_(req) {
  const lock = LockService.getScriptLock(); lock.waitLock(20000);
  try {
    const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SCHEDULE_SHEET_ID') || SHEET_ID_DEFAULT);
    const sh = ss.getSheetByName('Current Offices');
    if (!sh) return { ok: false, error: 'no "Current Offices" tab' };
    const clean = function (v) { return String(v == null ? '' : v).replace(/\s+/g, ' ').trim(); };
    const v = sh.getDataRange().getDisplayValues();
    let hr = -1, oc = -1, ec = -1, nc = -1, tc = -1;
    for (let r = 0; r < Math.min(10, v.length) && hr < 0; r++) {
      for (let c = 0; c < v[r].length; c++) {
        const t = clean(v[r][c]).toLowerCase();
        if (/offices$/.test(t) && oc < 0) oc = c;
        if (t === 'term expires') ec = c;
        if (t === 'term length') tc = c;
        if (t === 'current occupant') nc = c;
      }
      if (oc >= 0 && nc >= 0) hr = r; else { oc = ec = nc = tc = -1; }
    }
    if (hr < 0) return { ok: false, error: 'no "Current Occupant" header in Current Offices' };
    const occFrom = clean(req.occupant && req.occupant.from);
    for (let r = hr + 1; r < v.length; r++) {
      if (clean(v[r][oc]) !== clean(req.office) || clean(v[r][nc]) !== occFrom) continue;
      if (req.expires && ec >= 0 && clean(v[r][ec]) !== clean(req.expires.from)) return { ok: false, conflict: true };
      if (req.term && tc >= 0 && clean(v[r][tc]) !== clean(req.term.from)) return { ok: false, conflict: true };
      const txt = function (s) { s = clean(s); return /^[=+\-@]/.test(s) || /\d/.test(s) ? "'" + s : s; };   // keep "June 2029" as text, not a date
      if (req.occupant) sh.getRange(r + 1, nc + 1).setValue(txt(req.occupant.to));
      if (req.expires && ec >= 0) sh.getRange(r + 1, ec + 1).setValue(txt(req.expires.to));
      if (req.term && tc >= 0) sh.getRange(r + 1, tc + 1).setValue(txt(req.term.to));
      return { ok: true, row: r + 1 };
    }
    return { ok: false, conflict: true };
  } finally { lock.releaseLock(); }
}

// ---------- Baptism Records and Baby Dedication Records ----------
// Both work on a plain sheet (only getDataRange().getDisplayValues, getRange(r,c).setValue / setFontWeight,
// insertRowAfter, insertRowBefore, deleteRow), so the website's test stand-in runs this same code on a fake sheet.
// Baptism Records: header "Baptism Date | Name | Became Member?", one person per row, oldest first.
// Baby Dedication Records: "<year> Babies | Parents | (birth date) | Dedication" headings; under each, babies:
// A name, B parents, C birth date (or a note), D dedication date.
function recsGrid_(sh) { return sh.getDataRange().getDisplayValues().map(function (r) { return r.map(function (x) { return String(x == null ? '' : x).replace(/\s+/g, ' ').trim(); }); }); }
function recsBapHead_(v) {
  for (let r = 0; r < Math.min(10, v.length); r++) {
    const low = v[r].map(function (x) { return x.toLowerCase(); });
    const d = low.indexOf('baptism date'), n = low.indexOf('name');
    if (d >= 0 && n >= 0) return { hr: r, date: d, name: n, member: low.findIndex(function (x) { return /member/.test(x); }) };
  }
  throw new Error('The Baptism Records tab has no "Baptism Date" / "Name" heading.');
}
function recsYear_(a) { const m = /^(\d{4})\s+babies$/i.exec(a || ''); return m ? m[1] : ''; }
function recsRead_(sh, which) {
  const v = recsGrid_(sh), rows = [];
  if (which === 'dedication') {
    // a year's heading row can carry the group's dedication, e.g. "2020 Babies | Parents | | Dedication February 7, 2021"
    let year = '', note = '';
    const groups = {};
    for (let r = 0; r < v.length; r++) {
      const y = recsYear_(v[r][0]);
      if (y) { year = y; note = [v[r][2], v[r][3]].filter(function (x) { return /dedicat/i.test(x || '') && !/^dedication$/i.test(x); }).join(' '); groups[y] = note; continue; }
      if (!year || !v[r][0]) continue;
      rows.push({ row: r + 1, year: year, name: v[r][0], parents: v[r][1] || '', born: v[r][2] || '', dedicated: v[r][3] || '', groupNote: note });
    }
    return { ok: true, rows: rows, groups: groups };
  }
  const h = recsBapHead_(v);
  for (let r = h.hr + 1; r < v.length; r++) {
    if (!v[r][h.name]) continue;
    rows.push({ row: r + 1, date: v[r][h.date] || '', name: v[r][h.name], member: h.member >= 0 ? v[r][h.member] || '' : '' });
  }
  return { ok: true, rows: rows };
}
function recsText_(t) { t = String(t == null ? '' : t).replace(/\s+/g, ' ').trim().slice(0, 300); return /^[=+\-@]/.test(t) || /^[\d\s\/.\-:,()]+$/.test(t) ? "'" + t : t; }
// req: {which, op:'add'|'edit'|'remove', row, name (the name now on that row, to catch sheet edits),
//       values / changes:{key:{from,to}}}. Returns {ok, conflict}.
function recsSave_(sh, req) {
  const v = recsGrid_(sh), clean = function (x) { return String(x == null ? '' : x).replace(/\s+/g, ' ').trim(); };
  const ded = req.which === 'dedication';
  const cols = ded ? { name: 0, parents: 1, born: 2, dedicated: 3 } : (function () { const h = recsBapHead_(v); return { date: h.date, name: h.name, member: h.member }; })();
  const check = function () { const r = v[req.row - 1]; return !!(r && r[cols.name] === clean(req.name)); };
  if (req.op === 'edit') {
    if (!check()) return { ok: false, conflict: true };
    const ch = req.changes || {}, changed = [];
    for (const k in ch) {
      if (!(k in cols) || cols[k] < 0) continue;
      if (clean(v[req.row - 1][cols[k]]) !== clean(ch[k].from)) return { ok: false, conflict: true };
    }
    for (const k in ch) {
      if (!(k in cols) || cols[k] < 0) continue;
      sh.getRange(req.row, cols[k] + 1).setValue(recsText_(ch[k].to)); changed.push({ key: k, before: clean(ch[k].from), after: clean(ch[k].to) });
    }
    return { ok: true, changed: changed };
  }
  if (req.op === 'remove') {
    if (!check()) return { ok: false, conflict: true };
    sh.deleteRow(req.row);
    return { ok: true };
  }
  if (req.op !== 'add') return { ok: false, error: 'Unknown change.' };
  const vals = req.values || {};
  const put = function (row) { for (const k in cols) if (cols[k] >= 0 && vals[k]) sh.getRange(row, cols[k] + 1).setValue(recsText_(vals[k])); };
  let last = v.length; while (last > 0 && !v[last - 1].some(function (x) { return x; })) last--;   // last row with anything in it
  if (!ded) {   // baptisms go at the bottom, after the last one
    const at = Math.max(last, recsBapHead_(v).hr + 1);
    sh.insertRowAfter(at); put(at + 1);
    return { ok: true, row: at + 1 };
  }
  // dedications: under "<year> Babies", after that year's last baby; a new year heading goes in order
  const year = String(req.year || '').match(/^\d{4}$/) ? String(req.year) : '';
  if (!year) return { ok: false, error: 'Pick the year.' };
  let head = -1, after = -1, nextYearRow = -1;
  for (let r = 0; r < v.length; r++) {
    const y = recsYear_(v[r][0]);
    if (y === year) head = r;
    else if (y && head >= 0 && after < 0) after = r;                 // the next heading ends our section
    if (y && +y > +year && nextYearRow < 0) nextYearRow = r;
  }
  if (head >= 0) {
    let end = (after >= 0 ? after : v.length) - 1;
    while (end > head && !v[end][0]) end--;                            // skip blank rows at the end of the section
    sh.insertRowAfter(end + 1); put(end + 2);
    return { ok: true, row: end + 2 };
  }
  // no heading for that year yet: add "<year> Babies | Parents" before the next year's heading, or at the bottom
  let at;
  if (nextYearRow >= 0) { sh.insertRowBefore(nextYearRow + 1); sh.insertRowBefore(nextYearRow + 1); at = nextYearRow + 1; }
  else { sh.insertRowAfter(Math.max(last, 1)); sh.insertRowAfter(Math.max(last, 1)); at = Math.max(last, 1) + 1; }
  sh.getRange(at, 1).setValue(year + ' Babies'); sh.getRange(at, 2).setValue('Parents');
  try { sh.getRange(at, 1, 1, 4).setFontWeight('bold'); } catch (e) {}
  put(at + 1);
  try { sh.getRange(at + 1, 1, 1, 4).setFontWeight('normal'); } catch (e) {}
  return { ok: true, row: at + 1 };
}

// ---------- Safety: weekly backups and "are you sure?" warnings on the important tabs ----------
// The live bulletin Doc (the Bulletin script keeps the same id in its BULLETIN_DOC_ID property).
const BULLETIN_DOC_ID_DEFAULT = '1scFXqTav7aaJNOHgJ-TL4NB4NlJnAcVyqj0RqVFvZ14';
const SAFE_FOLDER_ = 'Church website files - do not delete';
const BACKUPS_FOLDER_ = 'Backups';
const BACKUPS_KEEP_ = 8;
function safeFolder_() {
  const it = DriveApp.getRootFolder().getFoldersByName(SAFE_FOLDER_);
  return it.hasNext() ? it.next() : DriveApp.getRootFolder().createFolder(SAFE_FOLDER_);
}
function backupsFolder_() {
  const parent = safeFolder_(), it = parent.getFoldersByName(BACKUPS_FOLDER_);
  return it.hasNext() ? it.next() : parent.createFolder(BACKUPS_FOLDER_);
}
// Copies the spreadsheet and the bulletin Doc into the private Backups folder and keeps the newest 8 of each.
// Runs every Monday at 2 AM once setupSafety() has been run.
function weeklyBackup() {
  const folder = backupsFolder_(), stamp = Utilities.formatDate(new Date(), TZ_, 'yyyy-MM-dd');
  const ids = [PropertiesService.getScriptProperties().getProperty('SCHEDULE_SHEET_ID') || SHEET_ID_DEFAULT,
               PropertiesService.getScriptProperties().getProperty('BULLETIN_DOC_ID') || BULLETIN_DOC_ID_DEFAULT];
  ids.forEach(function (id) {
    const f = DriveApp.getFileById(id), base = f.getName() + ' (backup ';
    f.makeCopy(base + stamp + ')', folder);
    const old = [], it = folder.getFiles();
    while (it.hasNext()) { const x = it.next(); if (x.getName().indexOf(base) === 0) old.push(x); }
    old.sort(function (a, b) { return b.getDateCreated() - a.getDateCreated(); });
    old.slice(BACKUPS_KEEP_).forEach(function (x) { x.setTrashed(true); });   // to Trash (kept 30 days), never deleted outright
  });
}
const PROTECT_TABS_ = ['Attendee/Member List', 'Current Offices', 'Job Descriptions', 'Baptism Records', 'Baby Dedication Records'];
// Run once from the editor: warning-only protection on the year tabs and the tabs the website reads,
// the weekly backup trigger, a first backup, and the bulletin Doc moved into the "do not delete" folder.
// Warning-only means editors can still change things; Google just asks "are you sure?" first.
function setupSafety() {
  const ss = SpreadsheetApp.openById(PropertiesService.getScriptProperties().getProperty('SCHEDULE_SHEET_ID') || SHEET_ID_DEFAULT);
  const done = [];
  ss.getSheets().forEach(function (sh) {
    const n = sh.getName();
    if (!/^\d{4}$/.test(n) && PROTECT_TABS_.indexOf(n) < 0) return;
    if (sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).length) return;
    sh.protect().setDescription('Used by the church website and bulletin - please edit carefully').setWarningOnly(true);
    done.push(n);
  });
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'weeklyBackup') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('weeklyBackup').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(2).create();
  const doc = DriveApp.getFileById(PropertiesService.getScriptProperties().getProperty('BULLETIN_DOC_ID') || BULLETIN_DOC_ID_DEFAULT);
  doc.moveTo(safeFolder_());
  weeklyBackup();
  Logger.log('Protected (warning only): ' + done.join(', ') + '. Weekly backup set for Mondays 2 AM; first backup made. Bulletin Doc moved to "' + SAFE_FOLDER_ + '".');
}

// ---------- Every December 1st: start next year's Sunday schedule tab ----------
// Runs on the 1st of each month (Apps Script has no yearly timer) and acts only in December.
// Same as "+ Start <year>" in the app: copies the Sundays' layout from this year's tab. Nothing happens if the tab is already there.
function newYearTab() {
  const now = new Date();
  if (Utilities.formatDate(now, TZ_, 'M') !== '12') return;
  const year = String(+Utilities.formatDate(now, TZ_, 'yyyy') + 1);
  const r = schedNewYear_({ year: year });
  if (r.ok) {
    const sh = schedBook_().getSheetByName(year);
    if (sh && !sh.getProtections(SpreadsheetApp.ProtectionType.SHEET).length)
      sh.protect().setDescription('Used by the church website and bulletin - please edit carefully').setWarningOnly(true);
  }
  Logger.log('New year tab ' + year + ': ' + JSON.stringify(r));
}
// Run once from the editor to turn it on.
function setupNewYearTrigger() {
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'newYearTab') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('newYearTab').timeBased().onMonthDay(1).atHour(4).create();
  Logger.log('newYearTab will run on the 1st of each month at 4 AM and start next year\'s tab on December 1.');
}

// ---------- Bulletin page: check, send and post the weekly bulletin ----------
// The bulletin Doc's own script ("Mt Zion Bulletin") is added to this project as a library named
// "Bulletin", so filling, reading and posting use exactly the same code as the Saturday triggers.
// Subscribers are the "Church Bulletin" label in the church Google Contacts (People advanced service);
// the printer is the contact named "Mt Zion Printer" (an HP ePrint address).
const BUL_GROUP_ = 'Church Bulletin', BUL_PRINTER_ = 'Mt Zion Printer';
function bulDocId_() { return PropertiesService.getScriptProperties().getProperty('BULLETIN_DOC_ID') || BULLETIN_DOC_ID_DEFAULT; }
function bulContacts_() {
  const out = []; let tok;
  do {
    const r = People.People.Connections.list('people/me', { personFields: 'names,emailAddresses,memberships', pageSize: 1000, pageToken: tok });
    (r.connections || []).forEach(function (p) { out.push(p); }); tok = r.nextPageToken;
  } while (tok);
  return out;
}
function bulGroupRn_() {
  const r = People.ContactGroups.list({ pageSize: 1000 });
  const g = (r.contactGroups || []).filter(function (g) { return g.name === BUL_GROUP_ || g.formattedName === BUL_GROUP_; })[0];
  if (!g) throw new Error('There is no "' + BUL_GROUP_ + '" label in the church Google Contacts.');
  return g.resourceName;
}
const bulName_ = function (p) { return p.names && p.names[0] ? p.names[0].displayName || '' : ''; };
const bulEmail_ = function (p) { return p.emailAddresses && p.emailAddresses[0] ? p.emailAddresses[0].value || '' : ''; };
function bulPeople_() {
  const rn = bulGroupRn_(), subs = []; let printer = '';
  bulContacts_().forEach(function (p) {
    const inG = (p.memberships || []).some(function (m) { return m.contactGroupMembership && m.contactGroupMembership.contactGroupResourceName === rn; });
    if (inG) subs.push({ id: p.resourceName, name: bulName_(p), email: bulEmail_(p) });
    if (bulName_(p) === BUL_PRINTER_ && bulEmail_(p)) printer = bulEmail_(p);
  });
  subs.sort(function (a, b) { return (a.name || a.email).toLowerCase().localeCompare((b.name || b.email).toLowerCase()); });
  return { group: rn, subs: subs, printer: printer };
}
function bulRead_() {
  const f = DriveApp.getFileById(bulDocId_());
  let parsed = null, parseError = '';
  try { parsed = Bulletin.previewBulletin(); } catch (e) { parseError = e.message; }
  const pp = bulPeople_();
  let edit = null, editError = '', html = '';
  try { edit = Bulletin.bulletinEditable(); } catch (e) { editError = e.message; }
  try { html = Bulletin.bulletinHtml(); } catch (e) {}
  return { ok: true, edit: edit, editError: editError, html: html, doc: { url: f.getUrl(), name: f.getName(), updated: f.getLastUpdated().getTime() }, parsed: parsed, parseError: parseError,
    subs: pp.subs, printer: pp.printer, quota: MailApp.getRemainingDailyQuota() };
}
function bulPdfBlob_(date) {
  const d = date ? new Date(date + 'T12:00:00') : new Date();
  return DriveApp.getFileById(bulDocId_()).getAs(MimeType.PDF).setName('Mt Zion Bulletin ' + Utilities.formatDate(d, TZ_, 'M.d.yy') + '.pdf');
}
function bulPdf_() {
  let date = ''; try { date = Bulletin.previewBulletin().bulletin.date; } catch (e) {}
  const b = bulPdfBlob_(date), bytes = b.getBytes();
  if (bytes.length > 4 * 1024 * 1024) return { ok: false, error: 'too big' };
  return { ok: true, name: b.getName(), data: Utilities.base64Encode(bytes) };
}
// req: {date: 'yyyy-mm-dd', subscribers, printer, website}
function bulSend_(req) {
  const date = String(req.date || '');
  if (!/^\d{4}-\d\d-\d\d$/.test(date)) return { ok: false, error: 'The bulletin has no date.' };
  const pp = req.subscribers || req.printer ? bulPeople_() : null, out = { ok: true };
  const to = req.subscribers ? pp.subs.map(function (s) { return s.email; }).filter(Boolean) : [];
  if (req.subscribers && !to.length) return { ok: false, error: 'Nobody is on the Church Bulletin list.' };
  if (req.printer && !pp.printer) return { ok: false, error: 'There is no "' + BUL_PRINTER_ + '" contact with an email address.' };
  const need = (req.subscribers ? to.length + 1 : 0) + (req.printer ? 1 : 0);
  if (need && MailApp.getRemainingDailyQuota() < need) return { ok: false, error: 'Gmail has hit its sending limit for today. Try again tomorrow.' };
  const pdf = bulPdfBlob_(date), long = Utilities.formatDate(new Date(date + 'T12:00:00'), TZ_, 'MMMM d, yyyy');
  if (req.subscribers) {
    // addresses go in Bcc so subscribers don't see each other's email; the church gets the To copy
    MailApp.sendEmail({ to: 'mtzhop@gmail.com', bcc: to.join(','), name: FROM_NAME, subject: 'Mt Zion Bulletin - ' + long,
      body: "This Sunday's bulletin is attached.\n\nMt. Zion House of Prayer\n20875 Clutter Rd, Utica, OH 43080\nhttps://mtzionhouseofprayer.org", attachments: [pdf] });
    out.subscribers = to.length;
  }
  if (req.printer) { MailApp.sendEmail({ to: pp.printer, name: FROM_NAME, subject: pdf.getName(), body: '', attachments: [pdf] }); out.printer = true; }
  if (req.website) {
    try { const r = Bulletin.postBulletin(); out.website = { ok: true, changed: !!(r && r.changed) }; }
    catch (e) { out.website = { ok: false, error: e.message }; }
  }
  return out;
}
// req: {edits} -> saves into the Doc, then returns what's there now (and the new read-only view)
function bulSave_(req) {
  let edit, before = null, dates = null;
  try { before = Bulletin.bulletinEditable(); const b = Bulletin.previewBulletin().bulletin; dates = { today: b.date, next: (b.next && b.next.date) || '' }; } catch (e) {}
  try { edit = Bulletin.saveBulletinEdits(req.edits || {}); }
  catch (e) { const m = String(e.message || e); return { ok: false, stale: m.indexOf('STALE: ') === 0, error: m.replace(/^STALE: /, '') }; }
  let parsed = null, html = '';
  try { parsed = Bulletin.previewBulletin(); } catch (e) {}
  try { html = Bulletin.bulletinHtml(); } catch (e) {}
  let sync = [], syncError = '';
  try { sync = bulSyncSched_((req.edits || {}).left || [], before, dates); } catch (e) { syncError = e.message; }
  return { ok: true, edit: edit, parsed: parsed, html: html, sync: sync, syncError: syncError, updated: DriveApp.getFileById(bulDocId_()).getLastUpdated().getTime() };
}
// Names changed on the Bulletin page also go into that Sunday's row of the Sunday schedule (year tab),
// so the two always match. Returns [{year, date, col, before, after}] for the change log.
const BUL_SS_COLS_ = { "Men's": 'Mens SS', "Women's": 'Ladies SS' };
function bulSyncSched_(left, before, dates) {
  if (!left.length || !before || !dates) return [];
  const want = {};   // date -> [{col, to}]
  left.forEach(function (e) {
    const f = before.left.filter(function (x) { return x.i === e.i; })[0];
    if (!f || (f.section !== 'today' && f.section !== 'next')) return;
    const date = f.section === 'today' ? dates.today : dates.next;
    if (!/^\d{4}-\d\d-\d\d$/.test(date)) return;
    const add = function (col, to) { (want[date] = want[date] || []).push({ col: col, to: String(to == null ? '' : to).replace(/\s+/g, ' ').trim() }); };
    if (f.kind === 'classes') f.classes.forEach(function (c, k) { if (BUL_SS_COLS_[c.label] && Array.isArray(e.value) && String(e.value[k]).trim() !== c.value) add(BUL_SS_COLS_[c.label], e.value[k]); });
    else if (f.kind === 'bar') add(f.label, e.value);
  });
  const out = [];
  Object.keys(want).forEach(function (date) {
    const year = date.slice(0, 4), sh = schedBook_().getSheetByName(year);
    if (!sh) return;
    const range = sh.getDataRange(), shown = range.getDisplayValues(), raw = range.getValues(), rich = range.getRichTextValues();
    const head = schedHead_(shown).map(function (h) { return h.toLowerCase(); });
    let row = -1;
    for (let r = 1; r < shown.length; r++) if (schedDate_(raw[r][0], shown[r][0], year) === date) { row = r; break; }
    if (row < 0) return;
    want[date].forEach(function (w) {
      const c = head.indexOf(schedClean_(w.col).toLowerCase());
      if (c < 1) return;
      const now = schedClean_(shown[row][c]);
      if (now === w.to) return;
      const cell = sh.getRange(row + 1, c + 1);
      cell.setValue(/^[=+\-@]/.test(w.to) ? "'" + w.to : w.to);
      const rt = rich[row][c];
      if (rt && rt.getText() && rt.getTextStyle().isStrikethrough()) cell.setFontLine('none');   // a new name means it's happening
      out.push({ year: year, date: date, col: shown[0][c].trim(), before: now, after: w.to });
    });
  });
  return out;
}
// req: {op: 'add', name, email} | {op: 'remove', id}
function bulSub_(req) {
  const rn = bulGroupRn_();
  if (req.op === 'remove') {
    People.ContactGroups.Members.modify({ resourceNamesToRemove: [String(req.id)] }, rn);   // only off the label; the contact stays
    return { ok: true };
  }
  if (req.op !== 'add') return { ok: false, error: 'unknown' };
  const email = String(req.email || '').trim().toLowerCase(), name = String(req.name || '').trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, error: 'That email address doesn\'t look right.' };
  let p = bulContacts_().filter(function (c) { return (c.emailAddresses || []).some(function (e) { return String(e.value || '').toLowerCase() === email; }); })[0];
  if (p && (p.memberships || []).some(function (m) { return m.contactGroupMembership && m.contactGroupMembership.contactGroupResourceName === rn; })) return { ok: true, already: true };
  if (!p) p = People.People.createContact({ names: name ? [{ unstructuredName: name }] : [], emailAddresses: [{ value: email }] });
  People.ContactGroups.Members.modify({ resourceNamesToAdd: [p.resourceName] }, rn);
  return { ok: true };
}
