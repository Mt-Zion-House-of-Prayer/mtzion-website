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
