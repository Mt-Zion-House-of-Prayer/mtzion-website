/**
 * Mt Zion House of Prayer - weekly bulletin -> website
 *
 * Lives in the church Google account (mtzhop@gmail.com) at script.google.com.
 * A copy is kept in the website repo (apps-script/Bulletin.gs) - keep them in sync.
 *
 * What it does:
 *   createBulletinTemplate()  one time: builds a new bulletin Google Doc whose LEFT side
 *                             (order of service) is real text the script can read.
 *   postBulletin()            reads the left side and posts it to the website. Runs
 *                             automatically every Saturday evening (installTrigger).
 *                             Emails mtzhop@gmail.com what it posted, or what went wrong.
 *   previewBulletin()         shows what WOULD be posted, without posting (View -> Logs).
 *   fillBulletinFromSheet()   Saturdays ~6 AM: fills the LEFT side for the coming Sunday from the
 *                             "Master Information Lists" spreadsheet (year tab only), fills the
 *                             BIRTHDAYS & ANNIVERSARIES lines on the right side from the
 *                             "Mount Zion Birthdays and Anniversaries" calendar, adds special services
 *                             (from the admin page) in the next 6 weeks to Dates to Remember, takes
 *                             off any Dates to Remember whose date is before that Sunday, fills in
 *                             LAST SUNDAY OFFERING from the offering Google Form, and emails
 *                             mtzhop@gmail.com to review it. Nothing else on the right side is touched.
 *   previewBirthdays()        shows which birthday lines WOULD go in (View -> Logs), without changing the Doc.
 *   previewDates()            shows what WOULD be added to / taken off Dates to Remember, without changing it.
 *   installTrigger()          one time: schedules the Saturday-morning fill and the Saturday-evening post.
 *
 * The website shows only the parts ticked on the admin app's Access page ("Bulletin on the
 * website"). By default that's the order of service only; the right side (Dates to Remember,
 * announcements, birthdays) and the offering amount are sent but dropped by the website.
 *
 * Settings (Project Settings -> Script properties):
 *   BULLETIN_DOC_ID   set automatically by createBulletinTemplate()
 *   ADMIN_PASSWORD    the website's Admin page password (from the church 1Password)
 *   ANNOUNCE_CONTACT  who to send announcements to, e.g. "Becky at 740-555-1234"
 *                     (printed on the bulletin's right side; kept out of this code)
 *   BIRTHDAY_WEEK     optional: "after" (default) = the bulletin's Sunday through the next Saturday
 *                     (the upcoming week); "before" = the Sunday-Saturday week before it.
 *   BIRTHDAYS_CAL_ID  optional: the birthdays calendar's ID, if it's ever renamed.
 *   EVENTS_CAL_ID     optional: the church events calendar's ID (default: this account's main calendar).
 *   AUTO_DATES        kept by the script: the Dates to Remember entries it added, so it can take them off later.
 */

const SITE = 'https://mtzionhouseofprayer.netlify.app';
const NOTIFY = 'mtzhop@gmail.com';

// Labels the website accepts, with the spellings people tend to type.
const SERVICE_LABELS = {
  'moderator': 'Moderator', 'prayer & praise': 'Prayer & Praise', 'prayer and praise': 'Prayer & Praise',
  'message': 'Message', 'offering': 'Offering', 'host family': 'Host Family',
  'kingdom family prayer focus': 'Kingdom Family Prayer Focus', 'prayer focus': 'Kingdom Family Prayer Focus',
};
const CLASS_LABELS = {
  "women's": "Women's", 'womens': "Women's", 'women': "Women's",
  "men's": "Men's", 'mens': "Men's", 'men': "Men's",
  "children's": "Children's", 'childrens': "Children's", 'children': "Children's", 'youth': 'Youth',
};

// ---------------------------------------------------------------- template
// Rebuilds the ORIGINAL bulletin layout, but with real text instead of drawings, so the
// left side can be read. Sample content is the Oct 18, 2026 left side; the right side has
// placeholders only (no birthdays are ever stored in this script).

const SC = 'Alegreya Sans SC', SANS = 'Alegreya Sans', SOFTGRAY = '#999999';

function createBulletinTemplate() {
  // Safety: never swap out a bulletin that's already in use (it may have hand-made formatting).
  const existing = PropertiesService.getScriptProperties().getProperty('BULLETIN_DOC_ID');
  if (existing) throw new Error('A bulletin is already set up: https://docs.google.com/document/d/' + existing +
    '/edit  -- the script will keep using it. To really start a new one, delete BULLETIN_DOC_ID in Project Settings first.');
  const doc = DocumentApp.create('Mt Zion Bulletin (editable)');
  const body = doc.getBody();
  body.setPageWidth(792).setPageHeight(612)                 // US Letter, landscape
      .setMarginTop(24).setMarginBottom(16).setMarginLeft(30).setMarginRight(30);

  const outer = body.appendTable([['', '']]);
  outer.setBorderWidth(0);
  const L = outer.getCell(0, 0).setWidth(360).setPaddingRight(22);
  const R = outer.getCell(0, 1).setPaddingLeft(22);

  // ===== LEFT (the only part the website reads) =====
  buildLeft_(L, SAMPLE_);

  // ===== RIGHT (church-only; never read by the script) =====
  const top = R.appendTable([['', '']]);              // Dates box | Announcements, side by side
  top.setBorderWidth(0);
  const DC = top.getCell(0, 0).setWidth(190).setPaddingLeft(0).setPaddingRight(14);
  const AC = top.getCell(0, 1).setPaddingLeft(10);
  const dates = DC.appendTable([['Dates to Remember'], ['']]);
  dates.setBorderWidth(1).setBorderColor('#000000');
  const dh = dates.getCell(0, 0).setBackgroundColor(SOFTGRAY).setPaddingTop(4).setPaddingBottom(4);
  fmt(dh.getChild(0).asParagraph(), { size: 13, color: '#ffffff' });
  dates.getRow(1).setMinimumHeight(255);
  const db = dates.getCell(1, 0).setPaddingTop(10);
  const items = [['Prayer Meeting', 'Wednesday, October 28th'], ['Communion', 'Sunday, November 1st'],
                 ['Thanksgiving Supper', 'November 14th']];
  items.forEach(([what, when], i) => {
    const p = i === 0 ? db.getChild(0).asParagraph() : db.appendParagraph('');
    p.setText(what); fmt(p, { size: 11, before: i ? 22 : 0 });
    txt(db, when, { font: SANS, size: 10.5, italic: true });
  });
  DC.removeChild(DC.getChild(0));
  const ap = AC.getChild(0).asParagraph(); ap.setText('Announcements');
  fmt(ap, { size: 12, before: 8, after: 8 });
  txt(AC, ' ', { font: SANS, size: 10.5 });
  R.removeChild(R.getChild(0));

  txt(R, 'BIRTHDAYS & ANNIVERSARIES', { font: SANS, size: 14, underline: true, before: 20, after: 10 });
  txt(R, ' ', { size: 12 });
  txt(R, ' ', { size: 12, after: 34 });
  // Contact comes from Script properties (ANNOUNCE_CONTACT, e.g. "Becky at 740-555-1234")
  // so a phone number is never stored in this code, which is public on GitHub.
  const contact = PropertiesService.getScriptProperties().getProperty('ANNOUNCE_CONTACT') || '______ at ___-___-____';
  txt(R, 'To have announcements added to the bulletin, send to ' + contact + ' by Friday evening.',
      { font: SANS, size: 10.5, align: 'LEFT', before: 6 });

  const first = body.getChild(0);
  if (first.getType() === DocumentApp.ElementType.PARAGRAPH && !first.asParagraph().getText()) first.removeFromParent();
  doc.saveAndClose();
  PropertiesService.getScriptProperties().setProperty('BULLETIN_DOC_ID', doc.getId());
  Logger.log('Created: ' + doc.getUrl());
  return doc.getUrl();
}

// Sample left side used when the template is first created (the Oct 18, 2026 bulletin).
const SAMPLE_ = {
  date: '2026-10-18',
  service: { 'Moderator': 'Matt', 'Prayer & Praise': 'Kenlyn Miller', 'Message': 'Austin Miller',
             'Offering': 'General Fund', 'Host Family': '', 'Kingdom Family Prayer Focus': 'Kenlyn & Mary Sue Miller' },
  ss: { "Women's": 'Cherie', "Men's": 'Chris' },
  next: { date: '2026-10-25',
          service: { 'Moderator': 'Larry', 'Prayer & Praise': 'Worship Team (Jonny)', 'Message': 'Brendan Miller',
                     'Offering': 'Building Fund', 'Host Family': 'Joe & Elsie Miller', 'Kingdom Family Prayer Focus': '' },
          ss: { "Men's": 'Brandon Yoder', "Women's": 'Lisa' } },
};
const ORDER_ = ['Moderator', 'Prayer & Praise', 'Message', 'Offering', 'Host Family', 'Kingdom Family Prayer Focus'];

function longDate_(iso, ordinal) {
  const d = new Date(iso + 'T12:00:00');
  const day = d.getDate();
  const suf = !ordinal ? '' : (day % 100 >= 11 && day % 100 <= 13) ? 'th' : ({ 1: 'st', 2: 'nd', 3: 'rd' }[day % 10] || 'th');
  return Utilities.formatDate(d, 'America/New_York', 'MMMM') + ' ' + day + suf + (ordinal ? '' : ', ' + d.getFullYear());
}

// Builds the whole left column from data d (see SAMPLE_). L must be empty except one paragraph.
function buildLeft_(L, d) {
  const lp = L.getChild(0).asParagraph().setAlignment(DocumentApp.HorizontalAlignment.CENTER);
  lp.appendInlineImage(UrlFetchApp.fetch(SITE + '/images/logo.png').getBlob()).setWidth(230).setHeight(105);
  txt(L, '20875 Clutter Rd Utica, OH 43080 | MtZionHouseofPrayer.org', { font: SANS, size: 10, bold: true, after: 2 });

  // Today's Service box: everything inside it is THIS Sunday
  const box = L.appendTable([['']]);
  box.setBorderWidth(1).setBorderColor('#000000');
  const B = box.getCell(0, 0).setPaddingTop(6).setPaddingBottom(6);
  const bp = B.getChild(0).asParagraph(); bp.setText("TODAY'S SERVICE | " + longDate_(d.date));
  fmt(bp, { font: SANS, size: 13, underline: true, after: 8 });
  ORDER_.forEach(k => txt(B, k + ' | ' + (d.service[k] || ''), { size: 12.5 }));

  txt(L, 'Sunday School', { size: 13, before: 10 });
  txt(L, "Women's - " + (d.ss["Women's"] || '') + " \\ Men's - " + (d.ss["Men's"] || ''), { size: 11 });
  L.appendHorizontalRule();
  txt(L, 'Next Sunday, ' + longDate_(d.next.date, true), { size: 13, before: 2 });
  txt(L, "Men's - " + (d.next.ss["Men's"] || ''), { size: 12 });
  txt(L, "Women's - " + (d.next.ss["Women's"] || ''), { size: 11 });
  txt(L, 'NEXT SUNDAY', { font: SANS, size: 13, underline: true, before: 10, after: 6 });
  ORDER_.forEach(k => txt(L, k + ' | ' + (d.next.service[k] || ''), { size: 11.5 }));
  txt(L, 'LAST SUNDAY OFFERING - ', { font: SANS, size: 11.5, before: 10 });
}

// ---------------------------------------------------------------- Saturday morning: fill from the schedule sheet
// Reads ONLY the year tab (e.g. "2026") of the Master Information Lists spreadsheet -
// never the member, baptism, or other tabs.

const SHEET_ID_DEFAULT = '1ldaIZcdiW0gOlv33Tzvx0VTb-rgQmhUkp8-y_6wCwII';
const SHEET_COLS_ = { 'Kingdom Family Prayer Focus': 'Kingdom Family Prayer Focus', 'Moderator': 'Moderator',
  'Message': 'Message', 'Prayer & Praise': 'Prayer & Praise', 'Offering': 'Offering', 'Host Family': 'Host Family' };

function nextSunday_(from) {
  const d = new Date(from || new Date()); d.setHours(12, 0, 0, 0);
  d.setDate(d.getDate() + ((7 - d.getDay()) % 7 || 7));
  return Utilities.formatDate(d, 'America/New_York', 'yyyy-MM-dd');
}

// Returns {service, ss} for one Sunday from the year tab, or null if there's no row for it.
function scheduleFor_(iso) {
  const id = PropertiesService.getScriptProperties().getProperty('SCHEDULE_SHEET_ID') || SHEET_ID_DEFAULT;
  const year = iso.slice(0, 4);
  const sh = SpreadsheetApp.openById(id).getSheetByName(year);
  if (!sh) throw new Error('The schedule spreadsheet has no "' + year + '" tab.');
  const range = sh.getDataRange();
  const shown = range.getDisplayValues(), raw = range.getValues(), rich = range.getRichTextValues();
  const head = shown[0].map(h => h.trim().toLowerCase());
  const col = name => head.indexOf(name.toLowerCase());
  const want = new Date(iso + 'T12:00:00');
  for (let r = 1; r < shown.length; r++) {
    let d = raw[r][0] instanceof Date ? new Date(raw[r][0]) : new Date(shown[r][0] + ' ' + year);
    if (isNaN(d) || d.getMonth() !== want.getMonth() || d.getDate() !== want.getDate()) continue;
    const cell = name => {
      const c = col(name); if (c < 0) return '';
      const rt = rich[r][c];
      if (rt && rt.getText() && rt.getTextStyle().isStrikethrough()) return '';   // crossed out = not happening
      return shown[r][c].replace(/\s+/g, ' ').trim();
    };
    const service = {};
    Object.keys(SHEET_COLS_).forEach(k => { service[k] = cell(SHEET_COLS_[k]); });
    return { service, ss: { "Women's": cell('Ladies SS'), "Men's": cell('Mens SS') } };
  }
  return null;
}

// Fills the bulletin's LEFT side for the coming Sunday from the schedule sheet, IN PLACE:
// only the names/dates after "|" or "-" are replaced, so any fonts, sizes, or spacing set
// by hand in the Doc are kept. The right side is never touched. Then emails a review note.
// The Saturday trigger runs fillBulletinFromSheet(): if the bulletin was already started for that
// Sunday earlier in the week (from the admin app), the names, Sunday School and birthdays are left as
// they are, so changes made during the week aren't lost; only Dates to Remember is tidied.
// The admin app's "Start next Sunday's bulletin" / "Fill again" run fillBulletinNow(), which always fills.
function fillBulletinFromSheet() { return fillBulletin_(false); }
function fillBulletinNow() { return fillBulletin_(true); }
// From the admin app when the Bulletin page is opened after Sunday: switch the Doc to the coming Sunday.
// Only when the Doc's Sunday is in the PAST (on Sunday itself, today's bulletin stays) and the coming
// Sunday isn't started yet. No email. Returns {ok, started, date}.
function startBulletin() {
  const date = nextSunday_(), today = Utilities.formatDate(new Date(), 'America/New_York', 'yyyy-MM-dd');
  let cur = ''; try { cur = parseBulletin_().bulletin.date; } catch (e) {}
  if (cur && (cur >= today || cur === date)) return { ok: true, started: false, date: cur };
  fillBulletin_(true, true);
  return { ok: true, started: true, date: date };
}
function fillBulletin_(force, quiet) {
  try {
    const date = nextSunday_(), next = nextSunday_(new Date(date + 'T12:00:00'));
    if (!force) {
      let cur = ''; try { cur = parseBulletin_().bulletin.date; } catch (e) {}
      if (cur === date) {
        const doc0 = DocumentApp.openById(PropertiesService.getScriptProperties().getProperty('BULLETIN_DOC_ID'));
        let note = '';
        try { const r = fillDates_(doc0, date); note = r.added.length || r.removed.length ? '\n\nDates to Remember: ' + [r.added.length ? 'added ' + r.added.join(', ') : '', r.removed.length ? 'took off ' + r.removed.join(', ') : ''].filter(String).join('; ') + '.' : ''; }
        catch (e) { note = '\n\nDates to Remember was NOT tidied (' + e.message + ').'; }
        note += fillOffering_(doc0, date);
        doc0.saveAndClose();
        MailApp.sendEmail(NOTIFY, 'Bulletin for ' + longDate_(date) + ' - already started this week',
          'The bulletin for ' + longDate_(date) + ' was already started earlier this week, so the names and birthdays were left as they are (nothing was filled from the schedule).\n' + doc0.getUrl() + note);
        return;
      }
    }
    const today = scheduleFor_(date);
    let after = null;
    try { after = scheduleFor_(next); } catch (e) { /* e.g. next year's tab doesn't exist yet */ }
    if (!today) throw new Error('No row for ' + longDate_(date) + ' in the schedule spreadsheet.');
    after = after || { service: {}, ss: {} };

    const id = PropertiesService.getScriptProperties().getProperty('BULLETIN_DOC_ID');
    const doc = DocumentApp.openById(id);
    const missing = [];
    let section = null;   // outside the box: 'ss' | 'nextss' | 'next'
    for (const it of leftColumnParas_(doc)) {
      const p = it.para, t = p.getText();
      const bar = t.indexOf('|');
      const key = norm_(bar >= 0 ? t.slice(0, bar) : t);
      if (it.inBox) {
        if (key.startsWith("today's service") || key.startsWith('todays service')) setAfter_(p, bar, longDate_(date));
        else if (key === 'sunday school' && bar >= 0) fillClasses_(p, today.ss);
        else if (bar >= 0 && SERVICE_LABELS[key]) setAfter_(p, bar, today.service[SERVICE_LABELS[key]] || '');
        continue;
      }
      if (key.startsWith('last sunday')) break;
      if (key === 'sunday school' && bar >= 0) { fillClasses_(p, section === 'next' ? after.ss : today.ss); continue; }
      if (key === 'sunday school') { section = 'ss'; continue; }
      if (key.startsWith('next sunday')) {
        const comma = t.indexOf(',');
        if (comma >= 0 || /\d/.test(t)) { section = 'nextss'; if (comma >= 0) setAfter_(p, comma, longDate_(next, true)); }
        else section = 'next';
        continue;
      }
      if (section === 'next' && bar >= 0 && SERVICE_LABELS[key]) setAfter_(p, bar, after.service[SERVICE_LABELS[key]] || '');
      else if (section === 'ss') fillClasses_(p, today.ss);
      else if (section === 'nextss') fillClasses_(p, after.ss);
    }
    let bdayNote = '';
    try {
      const n = fillBirthdays_(doc, date);
      bdayNote = n ? '\n\nBirthdays & anniversaries: ' + n + ' filled in from the birthdays calendar.' : '\n\nNo birthdays or anniversaries this week (that section was left blank).';
    } catch (e) { bdayNote = '\n\nBirthdays were NOT filled in (' + e.message + '). Type them in by hand.'; }
    let datesNote = '';
    try {
      const r = fillDates_(doc, date);
      datesNote = r.added.length || r.removed.length ? '\n\nDates to Remember: ' + [r.added.length ? 'added ' + r.added.join(', ') : '', r.removed.length ? 'took off ' + r.removed.join(', ') : ''].filter(String).join('; ') + '.' : '';
    } catch (e) { datesNote = '\n\nSpecial services were NOT added to Dates to Remember (' + e.message + ').'; }
    const offNote = fillOffering_(doc, date);
    doc.saveAndClose();
    const blanks = ORDER_.filter(k => !today.service[k]);
    if (quiet) return;
    MailApp.sendEmail(NOTIFY, 'Bulletin draft ready to review - ' + longDate_(date),
      'The left side of the bulletin has been filled in from the schedule spreadsheet:\n' + doc.getUrl() +
      '\n\nPlease review it, fill in Sunday School and anything missing' +
      (blanks.length ? ' (blank this week: ' + blanks.join(', ') + ')' : '') +
      ', and add the right side (dates, announcements, birthdays) as usual.' +
      '\n\nOn Saturday evening the order of service is posted to the website automatically.' + bdayNote + datesNote + offNote);
  } catch (e) {
    if (quiet) throw e;
    MailApp.sendEmail(NOTIFY, 'Bulletin draft could NOT be filled from the spreadsheet',
      'The Saturday-morning auto-fill did not run:\n\n  ' + e.message + '\n\nThe bulletin was not changed; fill it in by hand as usual.');
    throw e;
  }
}

// ---------------------------------------------------------------- last Sunday's offering (left side, printed only)
// From the "Mt Zion Offering and Attendance Record" Google Form (read only): the response whose Date is
// the Sunday before this bulletin's. A Sunday sent in twice uses the latest. Script property OFFERING_FORM_ID
// can point at a different form. Returns a line for the review email.
const OFFERING_FORM_DEFAULT_ = '1Ck7hHTQQ36mZJycHQgoL0F9db5LKRk3kQfNQH8xyE00';
function offeringFor_(sundayIso) {
  const form = FormApp.openById(PropertiesService.getScriptProperties().getProperty('OFFERING_FORM_ID') || OFFERING_FORM_DEFAULT_);
  let amount = '', which = '';
  form.getResponses().forEach(function (r) {
    let d = '', a = '', w = '';
    r.getItemResponses().forEach(function (ir) {
      const t = ir.getItem().getTitle().trim().toLowerCase(), v = String(ir.getResponse() == null ? '' : ir.getResponse()).trim();
      if (t === 'date') d = v; else if (t === 'offering amount') a = v; else if (t === 'which offering?') w = v;
    });
    if (d === sundayIso && a) { amount = a; which = w; }   // responses come oldest first, so the latest wins
  });
  return amount ? { amount: amount, which: which } : null;
}
function moneyText_(v) {
  const n = Number(String(v).replace(/[$,\s]/g, ''));
  if (!isFinite(n) || n < 0) return '';
  return '$' + (Math.round(n * 100) % 100 ? n.toFixed(2) : String(Math.round(n)));
}
function fillOffering_(doc, sundayIso) {
  const last = Utilities.formatDate(new Date(new Date(sundayIso + 'T12:00:00').getTime() - 7 * 864e5), 'America/New_York', 'yyyy-MM-dd');
  try {
    const f = leftFields_(doc).filter(function (x) { return x.kind === 'offering'; })[0];
    if (!f) return '\n\nLast Sunday\'s offering: the "LAST SUNDAY OFFERING" line wasn\'t found, so it wasn\'t filled in.';
    const r = offeringFor_(last), text = r ? moneyText_(r.amount) : '';
    if (!text) return '\n\nLast Sunday\'s offering: nothing has been entered on the offering form for ' + longDate_(last) + ' yet. Type it in by hand.';
    if (f.value !== text) { const p = leftColumnParas_(doc)[f.i].para; setAfter_(p, p.getText().indexOf('-'), text); }
    return '\n\nLast Sunday\'s offering: ' + text + (r.which ? ' (' + r.which + ')' : '') + ', from the offering form for ' + longDate_(last) + '.';
  } catch (e) { return '\n\nLast Sunday\'s offering was NOT filled in (' + e.message + ').'; }
}

// ---------------------------------------------------------------- birthdays & anniversaries (right side)
const BDAY_CAL_NAME_ = 'Mount Zion Birthdays and Anniversaries';

// The lines for the bulletin of Sunday `sundayIso`, in date order:
// "Mary Sue Miller | December 11, 1968", "Larry & Marlene Troyer | February 14, 1987".
function birthdayLines_(sundayIso) {
  const p = PropertiesService.getScriptProperties();
  const id = p.getProperty('BIRTHDAYS_CAL_ID');
  const cal = id ? CalendarApp.getCalendarById(id) : CalendarApp.getCalendarsByName(BDAY_CAL_NAME_)[0];
  if (!cal) throw new Error('the "' + BDAY_CAL_NAME_ + '" calendar was not found');
  const sun = Utilities.parseDate(sundayIso, 'America/New_York', 'yyyy-MM-dd');
  const start = (p.getProperty('BIRTHDAY_WEEK') || 'after') === 'after' ? sun : new Date(sun.getTime() - 7 * 864e5);
  const end = new Date(start.getTime() + 7 * 864e5);
  return cal.getEvents(start, end)
    .map(e => ({ t: (e.isAllDayEvent() ? e.getAllDayStartDate() : e.getStartTime()).getTime(),
                 line: e.getTitle().replace(/\s*♥\s*/g, ' & ').replace(/\s*\\\s*/g, ' | ').replace(/\s+/g, ' ').trim() }))
    .sort((a, b) => a.t - b.t).map(x => x.line);
}

function previewBirthdays() {
  const lines = birthdayLines_(nextSunday_());
  Logger.log(lines.length ? lines.join('\n') : '(none this week)');
  return lines;
}

// Rewrites the lines right under the "BIRTHDAYS & ANNIVERSARIES" heading, keeping their look:
// the existing lines are reused (extra ones copied from the last, leftovers removed). Stops at
// the first blank line or the "To have announcements..." line, so nothing else is touched.
function fillBirthdays_(doc, sundayIso) {
  const lines = birthdayLines_(sundayIso);
  writeBirthdayLines_(doc, lines);
  return lines.length;
}

// The BIRTHDAYS & ANNIVERSARIES heading and the lines under it (stops at the first blank line
// or the "To have announcements..." line). blankOnly: the one blank line an empty week leaves.
function birthdayParas_(doc) {
  const tables = doc.getBody().getTables();
  if (!tables.length || tables[0].getRow(0).getNumCells() < 2) throw new Error('the right side of the page was not found');
  const paras = [];
  (function walk(el) {
    for (let i = 0; i < el.getNumChildren(); i++) {
      const c = el.getChild(i), type = c.getType();
      if (type === DocumentApp.ElementType.PARAGRAPH || type === DocumentApp.ElementType.LIST_ITEM) paras.push(c);
      else if (type === DocumentApp.ElementType.TABLE) {
        const tb = c.asTable();
        for (let r = 0; r < tb.getNumRows(); r++) for (let k = 0; k < tb.getRow(r).getNumCells(); k++) walk(tb.getRow(r).getCell(k));
      }
    }
  })(tables[0].getCell(0, 1));
  const h = paras.findIndex(p => /birthdays\s*(&|and)\s*anniversaries/i.test(p.asText().getText()));
  if (h < 0) throw new Error('the BIRTHDAYS & ANNIVERSARIES heading was not found');
  const old = [];
  const first = paras[h + 1];   // an empty week leaves one blank line: reuse it
  let blankOnly = false;
  if (first && !first.asText().getText().trim() && first.getParent() === paras[h].getParent()) { old.push(first); blankOnly = true; }
  else for (let i = h + 1; i < paras.length; i++) {
    const t = paras[i].asText().getText().trim();
    if (!t || /^to have announcements/i.test(t) || paras[i].getParent() !== paras[h].getParent()) break;
    old.push(paras[i]);
  }
  return { head: paras[h], old: old, blankOnly: blankOnly };
}

// Rewrites the lines under the heading, keeping their look: the existing lines are reused
// (extra ones copied from the last, leftovers removed).
function writeBirthdayLines_(doc, lines) {
  const b = birthdayParas_(doc), old = b.old, parent = b.head.getParent();
  if (!old.length) {   // nothing there yet: add a line under the heading, styled like a plain line
    const p = parent.insertParagraph(parent.getChildIndex(b.head) + 1, ' ');
    p.editAsText().setUnderline(false).setBold(false);
    old.push(p);
  }
  const want = lines.length ? lines : [' '];
  for (let i = 0; i < want.length; i++) {
    let p = old[i];
    if (!p) { p = old[old.length - 1].copy(); parent.insertParagraph(parent.getChildIndex(old[i - 1] || old[old.length - 1]) + 1, p); old.push(p); }
    retext_(p, want[i]);
  }
  for (let i = old.length - 1; i >= want.length; i--) old[i].removeFromParent();
}

// New text takes the line's existing style, then the old text goes.
function retext_(p, value) {
  const t = p.editAsText(), len = t.getText().length, v = String(value);
  if (t.getText() === v) return;
  if (!v) { if (len) t.deleteText(0, len - 1); return; }
  t.insertText(len, v);
  if (len) t.deleteText(0, len - 1);
}

// ---------------------------------------------------------------- special services -> Dates to Remember
// A special service planned on the admin page puts its own event on the church calendar whose description
// starts with "Special service". Each Saturday, the ones in the next 6 weeks are added to the bottom of the
// Dates to Remember box (name, then the date in italics, copying the look of the entries already there).
// Hand-typed entries are never touched. Entries this script added are remembered (Script Property
// AUTO_DATES) and taken off once the service is past, moved, or deleted.
const SVC_MARK_ = 'Special service';
const DATES_WEEKS_ = 6;
// Any event can also be set (on the admin page's event form) to go in: its tag says how long before.
// 'week' = the bulletin whose Sunday-Saturday week it falls in; '1w' = a week before that; '1m' = 30 days
// before; 'now' = as soon as it's on the calendar (looking up to a year ahead). Special services with
// no tag keep the 6 weeks. A repeating event (every other week) shows its next date only: the name is
// only added once, and the next date goes on after the last one is past.
const REMEMBER_TAG_ = 'mzRemember';
const REMEMBER_DAYS_ = { now: 366, week: 0, '1w': 7, '2w': 14, '3w': 21, '1m': 30, '2m': 61, '3m': 91, '4m': 122, '6m': 183 };
function rememberTag_(e) {
  try { const v = e.getTag(REMEMBER_TAG_); if (v) return v; } catch (x) {}
  try { if (e.isRecurringEvent()) return e.getEventSeries().getTag(REMEMBER_TAG_) || ''; } catch (x) {}
  return '';
}

function serviceDates_(sundayIso) {
  const id = PropertiesService.getScriptProperties().getProperty('EVENTS_CAL_ID');
  const cal = id ? CalendarApp.getCalendarById(id) : CalendarApp.getDefaultCalendar();
  const start = Utilities.parseDate(sundayIso, 'America/New_York', 'yyyy-MM-dd');
  const end = new Date(start.getTime() + 374 * 864e5);
  const seriesTag = {};
  return cal.getEvents(start, end)
    .filter(e => {
      const d = e.isAllDayEvent() ? e.getAllDayStartDate() : e.getStartTime();
      const days = (d.getTime() - start.getTime()) / 864e5;
      let tag = '';
      if (e.isRecurringEvent()) { const k = e.getId(); tag = k in seriesTag ? seriesTag[k] : (seriesTag[k] = rememberTag_(e)); }
      else tag = rememberTag_(e);
      if (tag === 'never') return false;   // a special service set to stay out
      if (tag && tag in REMEMBER_DAYS_) return days < 7 + REMEMBER_DAYS_[tag];
      return String(e.getDescription() || '').split('\n')[0].trim() === SVC_MARK_ && days < DATES_WEEKS_ * 7 + 1;
    })
    .map(e => {
      const d = e.isAllDayEvent() ? e.getAllDayStartDate() : e.getStartTime();
      const iso = Utilities.formatDate(d, 'America/New_York', 'yyyy-MM-dd');
      return { t: d.getTime(), what: e.getTitle().trim(),
               when: Utilities.formatDate(d, 'America/New_York', 'EEEE') + ', ' + longDate_(iso, true) };
    })
    .sort((a, b) => a.t - b.t);
}

function datesBox_(doc) {
  let found = null;
  (function walk(el) {
    for (let i = 0; i < el.getNumChildren() && !found; i++) {
      const c = el.getChild(i);
      if (c.getType() !== DocumentApp.ElementType.TABLE) { if (c.getNumChildren && c.getType() !== DocumentApp.ElementType.PARAGRAPH) walk(c); continue; }
      const tb = c.asTable();
      if (tb.getNumRows() >= 2 && /^dates to remember$/i.test(tb.getCell(0, 0).getText().trim())) { found = tb.getCell(1, 0); return; }
      for (let r = 0; r < tb.getNumRows() && !found; r++) for (let k = 0; k < tb.getRow(r).getNumCells() && !found; k++) walk(tb.getRow(r).getCell(k));
    }
  })(doc.getBody());
  if (!found) throw new Error('the Dates to Remember box was not found');
  return found;
}

// dryRun: work out the changes without editing the Doc.
function fillDates_(doc, sundayIso, dryRun) {
  const props = PropertiesService.getScriptProperties();
  const auto = JSON.parse(props.getProperty('AUTO_DATES') || '[]');   // [{what, when}] this script added
  const want = serviceDates_(sundayIso);
  const box = datesBox_(doc);
  const paras = () => { const out = []; for (let i = 0; i < box.getNumChildren(); i++) { const c = box.getChild(i); if (c.getType() === DocumentApp.ElementType.PARAGRAPH) out.push(c.asParagraph()); } return out; };
  const key = x => x.what + '|' + x.when;
  const removed = [], added = [];
  // 0. take off ANY entry (hand-typed too) whose date is before this bulletin's Sunday.
  //    Entries with no readable date ("Every Wednesday", "TBA") are left alone.
  groupsIn_(box, 0).forEach(function (g) {
    const when = g.paras.map(function (p) { return p.getText(); }).join(' ');
    const d = whenDate_(when, sundayIso);
    if (!d || d >= sundayIso) return;
    removed.push(g.paras[0].getText().trim());
    if (dryRun) return;
    const go = g.paras.concat(g.blanks);
    if (box.getNumChildren() - go.length < 1) { go.slice(1).forEach(function (p) { p.removeFromParent(); }); retext_(g.paras[0], ' '); }
    else go.forEach(function (p) { p.removeFromParent(); });
  });
  // 1. take off what this script added before and no longer belongs (past, moved, renamed, deleted)
  const keep = [];
  for (const a of auto) {
    if (want.some(w => key(w) === key(a))) { keep.push(a); continue; }
    const ps = paras();
    const i = ps.findIndex((p, j) => p.getText().trim() === a.what && ps[j + 1] && ps[j + 1].getText().trim() === a.when);
    if (i < 0) continue;   // someone already removed or edited it by hand
    removed.push(a.what);
    if (!dryRun) {
      if (ps.length <= 2) { ps[i].setText(' '); ps[i + 1].removeFromParent(); }   // a box can't be left with no paragraph
      else { ps[i + 1].removeFromParent(); ps[i].removeFromParent(); }
    }
  }
  // 2. add upcoming services that aren't in the box yet (by name, so a hand-typed entry counts)
  for (const w of want) {
    const ps = paras();
    if (ps.some(p => p.getText().trim().toLowerCase() === w.what.toLowerCase())) { if (!keep.some(a => key(a) === key(w)) && auto.some(a => key(a) === key(w))) keep.push(w); continue; }
    added.push(w.what); keep.push(w);
    if (dryRun) continue;
    const filled = ps.filter(p => p.getText().trim());
    if (!filled.length) {   // empty box: use its blank line, then add the date line
      const p = ps[0] || box.appendParagraph('');
      p.setText(w.what);
      const d = box.insertParagraph(box.getChildIndex(p) + 1, w.when);
      d.editAsText().setItalic(true).setFontSize(10.5);
      continue;
    }
    // copy the look of the last entry already there (its name line and its date line)
    const lastWhen = filled[filled.length - 1], lastWhat = filled.length > 1 ? filled[filled.length - 2] : lastWhen;
    const p1 = lastWhat.copy(), p2 = lastWhen.copy();
    let at = box.getChildIndex(lastWhen) + 1;
    box.insertParagraph(at, p1); box.insertParagraph(at + 1, p2);
    for (const [p, t] of [[p1, w.what], [p2, w.when]]) { const x = p.editAsText(), len = x.getText().length; x.insertText(len, t); if (len) x.deleteText(0, len - 1); }
  }
  if (!dryRun) props.setProperty('AUTO_DATES', JSON.stringify(keep.map(x => ({ what: x.what, when: x.when }))));
  return { added, removed, want: want.map(w => w.what + ' - ' + w.when) };
}

// The (last) date in a Dates to Remember line, as yyyy-mm-dd, or '' if there isn't one.
// "Wednesday, December 23rd @ 7pm", "Dec 20-22", "January 3", "12/31", "June 5, 2027".
// With no year, the year that puts it closest to the bulletin's Sunday is used (so in
// December, "January 3rd" means next January). A range counts by its last day.
const MONTHS_ = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
function whenDate_(text, sundayIso) {
  const t = String(text || ''), hits = [];
  const re1 = /\b(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?(?:\s*[-\u2013]\s*(\d{1,2})(?:st|nd|rd|th)?)?(?:,?\s+(\d{4}))?/gi;
  const re2 = /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g;
  let m;
  while ((m = re1.exec(t))) hits.push({ at: m.index, mo: MONTHS_[m[1].toLowerCase()], d: +(m[3] || m[2]), y: m[4] ? +m[4] : 0 });
  while ((m = re2.exec(t))) hits.push({ at: m.index, mo: +m[1], d: +m[2], y: m[3] ? (m[3].length === 2 ? 2000 + +m[3] : +m[3]) : 0 });
  if (!hits.length) return '';
  const h = hits.sort(function (a, b) { return a.at - b.at; })[hits.length - 1];
  if (h.mo < 1 || h.mo > 12 || h.d < 1 || h.d > 31) return '';
  const pad = function (n) { return (n < 10 ? '0' : '') + n; };
  const sy = +sundayIso.slice(0, 4), sun = new Date(sundayIso + 'T12:00:00').getTime();
  const years = h.y ? [h.y] : [sy - 1, sy, sy + 1];
  let best = '', gap = Infinity;
  years.forEach(function (y) {
    const iso = y + '-' + pad(h.mo) + '-' + pad(h.d), g = Math.abs(new Date(iso + 'T12:00:00').getTime() - sun);
    if (g < gap) { gap = g; best = iso; }
  });
  return best;
}

// Shows what the Saturday fill would do to Dates to Remember, without changing the bulletin.
function previewDates() {
  const doc = DocumentApp.openById(PropertiesService.getScriptProperties().getProperty('BULLETIN_DOC_ID'));
  const box = datesBox_(doc), lines = [];
  for (let i = 0; i < box.getNumChildren(); i++) lines.push('  [' + box.getChild(i).getType() + '] ' + (box.getChild(i).asText ? box.getChild(i).asText().getText() : ''));
  const r = fillDates_(doc, nextSunday_(), true);
  Logger.log('Dates to Remember now:\n' + lines.join('\n') + '\n\nEvents due in Dates to Remember (special services 6 weeks ahead, others as set on the event): ' + (r.want.join('; ') || '(none)') +
    '\nWould add: ' + (r.added.join(', ') || '(nothing)') + '\nWould take off: ' + (r.removed.join(', ') || '(nothing)'));
  return r;
}

// Replace everything after position `at` (the "|" or ",") with " value", keeping the
// formatting of the text that was there (new text takes on the style of what precedes it).
function setAfter_(p, at, value) {
  if (at < 0) return;
  const text = p.editAsText(), len = text.getText().length;
  if (len - 1 > at) text.deleteText(at + 1, len - 1);
  text.insertText(at + 1, ' ' + value);
}

// "Women's - Cherie \ Men's - Chris": replace each name after its class label, in place.
// If the sheet has nothing for a class, the name is cleared (so last week's doesn't linger).
function fillClasses_(p, ss) {
  const text = p.editAsText();
  const labels = Object.keys(CLASS_LABELS);
  let s = text.getText();
  const re = /([A-Za-z\u2019']+)\s*-\s*([^\\\/|]*)/g;
  const edits = [];
  let m;
  while ((m = re.exec(s))) {
    const cls = CLASS_LABELS[norm_(m[1])];
    if (!cls) continue;
    const start = m.index + m[0].length - m[2].length;
    const end = start + m[2].replace(/\s+$/, '').length - 1;
    edits.push([start, end, ss[cls] || '']);
  }
  edits.reverse().forEach(([start, end, v]) => {        // right to left, so indexes stay valid
    if (end >= start) text.deleteText(start, end);
    if (v) text.insertText(start, v);
  });
}

// Like leftColumnItems_, but returns the paragraphs themselves (so they can be edited).
function leftColumnParas_(doc) {
  const tables = doc.getBody().getTables();
  if (!tables.length) throw new Error('The bulletin layout changed: the two-column page table is missing.');
  const out = [];
  (function walk(el, inBox) {
    for (let i = 0; i < el.getNumChildren(); i++) {
      const c = el.getChild(i), type = c.getType();
      if (type === DocumentApp.ElementType.PARAGRAPH || type === DocumentApp.ElementType.LIST_ITEM) {
        if (c.asText().getText().trim()) out.push({ para: c, inBox });
      } else if (type === DocumentApp.ElementType.TABLE) {
        const tb = c.asTable();
        for (let r = 0; r < tb.getNumRows(); r++)
          for (let k = 0; k < tb.getRow(r).getNumCells(); k++) walk(tb.getRow(r).getCell(k), true);
      }
    }
  })(tables[0].getCell(0, 0), false);
  return out;
}

function fmt(p, o) {
  p.setAlignment(DocumentApp.HorizontalAlignment[o.align || 'CENTER'])
   .setSpacingBefore(o.before || 0).setSpacingAfter(o.after || 0).setLineSpacing(1);
  const A = DocumentApp.Attribute, at = {}; at[A.FONT_FAMILY] = o.font || SC; at[A.FONT_SIZE] = o.size || 12;
  p.setAttributes(at);   // so even blank lines have the right size
  if (p.getText()) p.editAsText().setFontFamily(o.font || SC).setFontSize(o.size || 12)
    .setForegroundColor(o.color || '#000000').setBold(!!o.bold).setItalic(!!o.italic).setUnderline(!!o.underline);
  return p;
}
function txt(container, t, o = {}) { return fmt(container.appendParagraph(t), o); }

// ---------------------------------------------------------------- reading the left side

// Returns the LEFT column as a list of {text, inBox} lines, in order. inBox = inside the
// bordered Today's Service box (everything in there is THIS Sunday).
function leftColumnItems_() {
  const id = PropertiesService.getScriptProperties().getProperty('BULLETIN_DOC_ID');
  if (!id) throw new Error('BULLETIN_DOC_ID is not set. Run createBulletinTemplate() first.');
  const tables = DocumentApp.openById(id).getBody().getTables();
  if (!tables.length) throw new Error('The bulletin layout changed: the two-column page table is missing.');
  const out = [];
  (function walk(el, inBox) {
    for (let i = 0; i < el.getNumChildren(); i++) {
      const c = el.getChild(i), type = c.getType();
      if (type === DocumentApp.ElementType.PARAGRAPH || type === DocumentApp.ElementType.LIST_ITEM) {
        const t = c.asText().getText().replace(/\s+/g, ' ').trim();
        if (t) out.push({ text: t, inBox });
      } else if (type === DocumentApp.ElementType.TABLE) {
        const tb = c.asTable();
        for (let r = 0; r < tb.getNumRows(); r++)
          for (let k = 0; k < tb.getRow(r).getNumCells(); k++) walk(tb.getRow(r).getCell(k), true);
      }
    }
  })(tables[0].getCell(0, 0), false);
  return out;
}

function parseDate_(s, fallbackFrom) {
  const clean = String(s || '').replace(/^[^A-Za-z0-9]+/, '').replace(/^\s*(sun|sunday)\.?,?\s*/i, '')
    .replace(/\s+,/g, ',').replace(/(\d+)(st|nd|rd|th)\b/i, '$1').trim();
  if (!/\d/.test(clean)) return '';
  const d = new Date(clean);
  if (isNaN(d)) return '';
  if (!/\d{4}/.test(clean) && fallbackFrom) d.setFullYear(new Date(fallbackFrom + 'T12:00:00').getFullYear());
  return Utilities.formatDate(d, 'America/New_York', 'yyyy-MM-dd');
}

const norm_ = s => s.trim().toLowerCase().replace(/[\u2019`]/g, "'");

// "Womens - Cherie \ Mens - Chris"  ->  [["Women's","Cherie"],["Men's","Chris"]]
function classPairs_(line) {
  const out = [];
  for (const part of line.split(/\s[\\\/|]\s|[\\\/|]/)) {
    const m = part.match(/^\s*([^-|:]+?)\s*[-|:]\s*(.*)$/);
    if (m && CLASS_LABELS[norm_(m[1])] !== undefined) out.push([CLASS_LABELS[norm_(m[1])], m[2].trim()]);
    else if (part.trim()) out.push(['', part.replace(/\s*-\s*$/, '').trim()]);
  }
  return out;
}

function parseBulletin_() {
  const out = { date: '', service: [], sunday_school: [], next: { date: '', service: [], sunday_school: [] } };
  const warnings = [];
  let section = null;   // outside the box: 'ss' | 'nextss' | 'next' | 'stop'
  for (const it of leftColumnItems_()) {
    if (section === 'stop') break;
    const [left, ...rest] = it.text.split('|');
    const key = norm_(left), val = rest.join('|').trim();
    if (key.includes('clutter rd')) continue;
    if (it.inBox) {                                   // ---- THIS Sunday ----
      if (key.startsWith("today's service") || key.startsWith('todays service')) { out.date = parseDate_(val); continue; }
      if (key.startsWith('next sunday') && !val) continue;                       // stray heading inside the box
      if (key === 'sunday school' && rest.length) { out.sunday_school.push(...classPairs_(val)); continue; }
      if (rest.length && SERVICE_LABELS[key] !== undefined) out.service.push([SERVICE_LABELS[key], val]);
      else warnings.push('Skipped (in Today\'s box): "' + it.text + '"');
      continue;
    }
    if (key.startsWith('last sunday offering') || key.startsWith("last sunday's offering")) { section = 'stop'; continue; }
    if (key === 'sunday school' && rest.length) {          // one-line form: "Sunday School | Women's - X | Men's - Y"
      (section === 'next' ? out.next.sunday_school : out.sunday_school).push(...classPairs_(val));
      continue;
    }
    if (key === 'sunday school') { section = 'ss'; continue; }
    if (key.startsWith('next sunday')) {
      const d = parseDate_(val || left.replace(/next sunday,?/i, ''), out.date);
      if (d) { section = 'nextss'; out.next.date = d; } else section = 'next';
      continue;
    }
    if (section === 'ss') out.sunday_school.push(...classPairs_(it.text));
    else if (section === 'nextss') out.next.sunday_school.push(...classPairs_(it.text));
    else if (section === 'next' && rest.length && SERVICE_LABELS[key] !== undefined) out.next.service.push([SERVICE_LABELS[key], val]);
    else if (section) warnings.push('Skipped a line I did not recognize: "' + it.text + '"');
  }
  if (!out.next.date && out.date) {
    const d = new Date(out.date + 'T12:00:00'); d.setDate(d.getDate() + 7);
    out.next.date = Utilities.formatDate(d, 'America/New_York', 'yyyy-MM-dd');
  }
  if (!out.date) throw new Error('Could not find the date on the "TODAY\'S SERVICE | date" line.');
  if (!out.service.some(p => p[1])) throw new Error("The Today's Service box looks empty.");
  return { bulletin: out, warnings };
}

// ---------------------------------------------------------------- posting

function previewBulletin() {
  const r = parseBulletin_();
  Logger.log(JSON.stringify(r, null, 2));
  return r;
}

// The other parts of the bulletin. The website keeps only the ones ticked on the admin app's
// Access page (by default none of these), and drops the rest before anything is saved.
function extraParts_() {
  const doc = bulletinDoc_(), out = {};
  try { const f = leftFields_(doc).filter(function (x) { return x.kind === 'offering'; })[0]; if (f && f.value) out.offering_amount = f.value; } catch (e) {}
  try { out.dates = datesNow_(doc); } catch (e) {}
  try { out.announcements = announceNow_(doc); } catch (e) {}
  try { out.birthdays = birthdaysNow_(doc); } catch (e) {}
  return out;
}

function postBulletin() {
  let r;
  try {
    r = parseBulletin_();
    const pw = PropertiesService.getScriptProperties().getProperty('ADMIN_PASSWORD');
    if (!pw) throw new Error('ADMIN_PASSWORD is not set in Script properties.');
    const res = UrlFetchApp.fetch(SITE + '/.netlify/functions/admin-post-bulletin', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { 'x-admin-password': pw },
      payload: JSON.stringify(Object.assign({ by: 'bulletin Google Doc' }, r.bulletin, extraParts_())),
    });
    const data = JSON.parse(res.getContentText() || '{}');
    if (res.getResponseCode() !== 200) throw new Error(data.error || ('Website error ' + res.getResponseCode()));
    if (data.changed) {
      const lines = r.bulletin.service.filter(p => p[1]).map(p => '  ' + p[0] + ': ' + p[1]).join('\n');
      MailApp.sendEmail(NOTIFY, 'Bulletin posted to the website - ' + r.bulletin.date,
        'The order of service for ' + r.bulletin.date + ' is on the website (live in about a minute):\n' +
        SITE + '/bulletins\n\n' + lines + (r.warnings.length ? '\n\nNotes:\n  ' + r.warnings.join('\n  ') : '') +
        '\n\nOnly the parts ticked on the admin app\'s Access page (Bulletin on the website) are shown.');
    }
    return data;
  } catch (e) {
    MailApp.sendEmail(NOTIFY, 'Bulletin was NOT posted to the website',
      'The weekly bulletin could not be posted:\n\n  ' + e.message +
      '\n\nCheck the left side of the bulletin Google Doc (the "Today\'s Service | date" line and the "Label | name" lines), ' +
      'then run postBulletin again from script.google.com - or post it from the website Admin page.');
    throw e;
  }
}

// ---------------------------------------------------------------- editing from the admin app (Bulletin page)
// The Agenda script (admin app) adds this project as a library named "Bulletin" and calls
// bulletinEditable() / saveBulletinEdits() / bulletinHtml(). Every change is made IN PLACE, the
// same way the Saturday fill does it, so hand-set fonts and spacing in the Doc are kept.

function bulletinDoc_() {
  const id = PropertiesService.getScriptProperties().getProperty('BULLETIN_DOC_ID');
  if (!id) throw new Error('BULLETIN_DOC_ID is not set.');
  return DocumentApp.openById(id);
}
const CLASS_RE_ = /([A-Za-z’']+)\s*-\s*([^\\\/|]*)/g;
function classSpans_(t) {   // [{label, value, start, end}] for "Men - Matt | Women - Hannah"
  const out = []; let m; CLASS_RE_.lastIndex = 0;
  while ((m = CLASS_RE_.exec(t))) {
    const cls = CLASS_LABELS[norm_(m[1])];
    if (!cls) continue;
    const v = m[2].replace(/\s+$/, ''), start = m.index + m[0].length - m[2].length;
    out.push({ label: cls, value: v.trim(), start: start, end: start + v.length - 1 });
  }
  return out;
}
// The left side as editable fields, in order. i = position among its non-blank lines.
function leftFields_(doc) {
  // Nothing above the TODAY'S SERVICE heading is a field (the church address | website line).
  const out = []; let section = '';
  leftColumnParas_(doc).forEach(function (it, i) {
    const t = it.para.getText(), bar = t.indexOf('|'), key = norm_(bar >= 0 ? t.slice(0, bar) : t);
    if (!it.inBox && key.startsWith('next sunday')) { section = 'next'; return; }
    if (key.startsWith("today's service") || key.startsWith('todays service')) { section = 'today'; return; }
    if (!section) return;
    if (key.startsWith('last sunday')) { const d = t.indexOf('-'); out.push({ i: i, kind: 'offering', section: 'offering', label: 'Last Sunday offering', value: d >= 0 ? t.slice(d + 1).trim() : '' }); return; }
    const cls = classSpans_(t);
    if (key.startsWith('sunday school') || (bar < 0 && cls.length)) {
      if (cls.length) out.push({ i: i, kind: 'classes', section: section, label: 'Sunday School', classes: cls.map(function (c) { return { label: c.label, value: c.value }; }) });
      return;
    }
    if (bar >= 0) out.push({ i: i, kind: 'bar', section: section, label: t.slice(0, bar).trim(), value: t.slice(bar + 1).trim() });
  });
  return out;
}
function groupsIn_(cell, fromIdx) {   // runs of non-blank paragraphs, with the blank ones after each
  const groups = []; let cur = null;
  for (let k = fromIdx; k < cell.getNumChildren(); k++) {
    const c = cell.getChild(k);
    if (c.getType() !== DocumentApp.ElementType.PARAGRAPH) { cur = null; continue; }
    const p = c.asParagraph();
    if (p.getText().trim()) { if (!cur) { cur = { paras: [], blanks: [] }; groups.push(cur); } if (cur.blanks.length) { cur = { paras: [p], blanks: [] }; groups.push(cur); } else cur.paras.push(p); }
    else if (cur) cur.blanks.push(p);
  }
  return groups;
}
function announceCell_(doc) {
  const tables = doc.getBody().getTables();
  let found = null;
  (function walk(el) {
    for (let i = 0; i < el.getNumChildren() && !found; i++) {
      const c = el.getChild(i), type = c.getType();
      if (type === DocumentApp.ElementType.PARAGRAPH && /^announcements$/i.test(c.asParagraph().getText().trim())) { found = { cell: el, head: c.asParagraph(), at: i }; return; }
      if (type === DocumentApp.ElementType.TABLE) { const tb = c.asTable(); for (let r = 0; r < tb.getNumRows(); r++) for (let k = 0; k < tb.getRow(r).getNumCells(); k++) walk(tb.getRow(r).getCell(k)); }
    }
  })(tables[0].getCell(0, 1));
  if (!found) throw new Error('the Announcements heading was not found');
  return found;
}
function datesNow_(doc) {
  return groupsIn_(datesBox_(doc), 0).map(function (g) { return { what: g.paras[0].getText().trim(), when: g.paras.slice(1).map(function (p) { return p.getText().trim(); }).join(' ') }; });
}
function announceNow_(doc) {
  const a = announceCell_(doc);
  const out = [];
  groupsIn_(a.cell, a.at + 1).forEach(function (g) { g.paras.forEach(function (p) { out.push(p.getText().trim()); }); });
  return out;
}
function birthdaysNow_(doc) { const b = birthdayParas_(doc); return b.blankOnly ? [] : b.old.map(function (p) { return p.getText().trim(); }); }

function bulletinEditable() {
  const doc = bulletinDoc_(), out = { left: leftFields_(doc) };
  try { out.dates = datesNow_(doc); } catch (e) { out.datesError = e.message; }
  try { out.announce = announceNow_(doc); } catch (e) { out.announceError = e.message; }
  try { out.birthdays = birthdaysNow_(doc); } catch (e) { out.birthdaysError = e.message; }
  return out;
}

// edits: {left: [{i, label, was, value} | {i, label, was: [..], value: [..]}], dates: {was, value: [{what, when}]},
//         announce: {was: [..], value: [..]}, birthdays: {was: [..], value: [..]}}
// "was" is what the app showed; if the Doc changed since, nothing is saved and the app is told to reload.
function saveBulletinEdits(edits) {
  const doc = bulletinDoc_(), same = function (a, b) { return JSON.stringify(a) === JSON.stringify(b); };
  const stale = function (what) { throw new Error('STALE: ' + what + ' was changed in the Doc since you opened this page.'); };
  const paras = leftColumnParas_(doc), fields = leftFields_(doc);
  const L = (edits.left || []).map(function (e) {
    const f = fields.filter(function (x) { return x.i === e.i; })[0];
    if (!f || f.label !== e.label) stale(e.label || 'A line');
    if (f.kind === 'classes') { if (!same(f.classes.map(function (c) { return c.value; }), e.was)) stale('Sunday School'); }
    else if (f.value !== e.was) stale(f.label);
    return { f: f, e: e };
  });
  if (edits.dates && !same(datesNow_(doc), edits.dates.was)) stale('Dates to Remember');
  if (edits.announce && !same(announceNow_(doc), edits.announce.was)) stale('Announcements');
  if (edits.birthdays && !same(birthdaysNow_(doc), edits.birthdays.was)) stale('Birthdays');

  L.forEach(function (x) {
    const p = paras[x.f.i].para, t = p.getText();
    if (x.f.kind === 'bar') setAfter_(p, t.indexOf('|'), String(x.e.value).trim());
    else if (x.f.kind === 'offering') setAfter_(p, t.indexOf('-'), String(x.e.value).trim());
    else {
      const text = p.editAsText(), spans = classSpans_(t);
      spans.map(function (sp, k) { return [sp, String(x.e.value[k] == null ? sp.value : x.e.value[k]).trim()]; }).reverse().forEach(function (z) {
        const sp = z[0], v = z[1];
        if (v === sp.value) return;
        if (sp.end >= sp.start) text.deleteText(sp.start, sp.end);
        if (v) text.insertText(sp.start, v);
      });
    }
  });
  if (edits.dates) writeGroups_(datesBox_(doc), 0, edits.dates.value.map(function (d) { return [String(d.what).trim(), String(d.when).trim()]; }));
  if (edits.announce) { const a = announceCell_(doc); writeGroups_(a.cell, a.at + 1, edits.announce.value.map(function (t) { return [String(t).trim()]; }), true); }
  if (edits.birthdays) writeBirthdayLines_(doc, edits.birthdays.value.map(function (t) { return String(t).trim(); }).filter(String));
  doc.saveAndClose();
  return bulletinEditable();
}

// Rewrites groups of lines in a box (Dates: [what, when]; Announcements: [text]) in place:
// existing entries keep their own look, new ones copy the last entry's look, removed ones go.
// lines: true = Announcements, where each line is its own entry (entries may sit next to each other).
function writeGroups_(cell, fromIdx, want, lines) {
  let groups = groupsIn_(cell, fromIdx);
  if (lines) groups = [].concat.apply([], groups.map(function (g) { return g.paras.map(function (p, k) { return { paras: [p], blanks: k === g.paras.length - 1 ? g.blanks : [] }; }); }));
  const firstBlank = function () {   // an empty box/area: the blank line where text goes
    for (let k = fromIdx; k < cell.getNumChildren(); k++) { const c = cell.getChild(k); if (c.getType() === DocumentApp.ElementType.PARAGRAPH && !c.asParagraph().getText().trim()) return c.asParagraph(); }
    return cell.appendParagraph('');
  };
  if (!groups.length && want.length) groups = [{ paras: [firstBlank()], blanks: [], fresh: true }];
  const tpl = groups[groups.length - 1];
  let last = null;
  want.forEach(function (w, i) {
    let g = groups[i];
    if (!g) {   // copy the last entry's look (and a blank line before it, if entries are spaced out)
      const gap = tpl.blanks.length ? tpl.blanks[0] : (groups[groups.length - 2] && groups[groups.length - 2].blanks[0]);
      let at = cell.getChildIndex(last.paras[last.paras.length - 1]) + 1 + last.blanks.length;
      g = { paras: [], blanks: [] };
      if (gap && !lines) { const b = gap.copy(); cell.insertParagraph(at++, b); last.blanks.push(b); }
      for (let k = 0; k < w.length; k++) { const src = tpl.paras[Math.min(k, tpl.paras.length - 1)].copy(); cell.insertParagraph(at++, src); g.paras.push(src); }
      groups.splice(i, 0, g);
    }
    while (g.paras.length < w.length) { const c = g.paras[g.paras.length - 1].copy(); cell.insertParagraph(cell.getChildIndex(g.paras[g.paras.length - 1]) + 1, c); g.paras.push(c); }
    while (g.paras.length > w.length) g.paras.pop().removeFromParent();
    g.paras.forEach(function (p, k) { retext_(p, w[k] || ' '); });
    last = g;
  });
  for (let i = groups.length - 1; i >= want.length; i--) {
    const g = groups[i], go = g.paras.concat(g.blanks);
    if (i === 0 || cell.getNumChildren() - go.length < 1) {   // keep one blank line so the box keeps its look
      go.slice(1).forEach(function (p) { p.removeFromParent(); }); retext_(g.paras[0], ' ');
    } else go.forEach(function (p) { p.removeFromParent(); });
  }
}

// The Doc as Google's own web page (for the read-only view in the admin app).
function bulletinHtml() {
  const id = PropertiesService.getScriptProperties().getProperty('BULLETIN_DOC_ID');
  const r = UrlFetchApp.fetch('https://docs.google.com/document/d/' + id + '/export?format=html',
    { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error('Google could not make the preview (' + r.getResponseCode() + ')');
  return r.getContentText();
}

function installTrigger() {
  ScriptApp.getProjectTriggers().filter(t => ['postBulletin', 'fillBulletinFromSheet'].includes(t.getHandlerFunction()))
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('fillBulletinFromSheet').timeBased().onWeekDay(ScriptApp.WeekDay.SATURDAY).atHour(6).inTimezone('America/New_York').create();
  ScriptApp.newTrigger('postBulletin').timeBased().onWeekDay(ScriptApp.WeekDay.SATURDAY).atHour(20).inTimezone('America/New_York').create();
  Logger.log('fillBulletinFromSheet: Saturdays ~6 AM.  postBulletin: Saturdays ~8 PM (Eastern).');
}
