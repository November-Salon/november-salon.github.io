/**
 * كود ربط تطبيق نوفمبر مع قوقل شيت وقوقل كالندر
 * انسخي هذا الملف كامل والصقيه في: الشيت ← Extensions ← Apps Script
 * لا تعدلين فيه شي.
 */

const EVENT_COLS = { appointments: true, occasions: true };

function doGet(e) {
  return out_(handle_({ action: (e && e.parameter && e.parameter.action) || 'all' }));
}

function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return out_({ ok: false, error: 'bad json' }); }
  return out_(handle_(req));
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function handle_(req) {
  const lock = LockService.getScriptLock();
  lock.waitLock(25000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    if (req.action === 'all') {
      const cols = {};
      ss.getSheets().forEach(function (sh) {
        const name = sh.getName();
        if (name.charAt(0) === '_') return;
        cols[name] = readAll_(sh);
      });
      return { ok: true, cols: cols, gcal: calendarEvents_() };
    }
    if (req.action === 'upsert') {
      const sh = sheet_(ss, req.col);
      const item = withEvent_(req.col, keepEvent_(sh, req.item));
      writeItem_(sh, item);
      return { ok: true, item: item };
    }
    if (req.action === 'bulk') {
      const sh = sheet_(ss, req.col);
      (req.items || []).forEach(function (it) { writeItem_(sh, withEvent_(req.col, keepEvent_(sh, it))); });
      return { ok: true };
    }
    if (req.action === 'del') {
      const sh = sheet_(ss, req.col);
      const rows = readAll_(sh);
      for (let i = 0; i < rows.length; i++) {
        if (String(rows[i].id) === String(req.id)) {
          if (rows[i].eventId) deleteEvent_(rows[i].eventId);
          sh.deleteRow(i + 2);
          break;
        }
      }
      return { ok: true };
    }
    return { ok: false, error: 'unknown action' };
  } catch (err) {
    return { ok: false, error: String(err) };
  } finally {
    lock.releaseLock();
  }
}

function keepEvent_(sh, item) {
  if (!item || item.eventId || !EVENT_COLS[sh.getName()]) return item;
  const rows = readAll_(sh);
  for (let i = 0; i < rows.length; i++) {
    if (String(rows[i].id) === String(item.id) && rows[i].eventId) { item.eventId = rows[i].eventId; break; }
  }
  return item;
}

function sheet_(ss, name) {
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1).setValue('id');
    sh.setFrozenRows(1);
  }
  return sh;
}

function headers_(sh) {
  const lastCol = Math.max(1, sh.getLastColumn());
  return sh.getRange(1, 1, 1, lastCol).getValues()[0].map(String);
}

function readAll_(sh) {
  const last = sh.getLastRow();
  if (last < 2) return [];
  const head = headers_(sh);
  const vals = sh.getRange(2, 1, last - 1, head.length).getDisplayValues();
  return vals.filter(function (r) { return r[0] !== ''; }).map(function (r) {
    const o = {};
    head.forEach(function (h, i) { if (h) o[h] = r[i]; });
    return o;
  });
}

function writeItem_(sh, item) {
  let head = headers_(sh);
  Object.keys(item).forEach(function (k) {
    if (head.indexOf(k) === -1) {
      head.push(k);
      sh.getRange(1, head.length).setValue(k);
    }
  });
  const row = head.map(function (h) { const v = item[h]; return v === undefined || v === null ? '' : String(v); });
  const last = sh.getLastRow();
  let r = -1;
  if (last >= 2) {
    const ids = sh.getRange(2, 1, last - 1, 1).getDisplayValues();
    for (let i = 0; i < ids.length; i++) { if (ids[i][0] === String(item.id)) { r = i + 2; break; } }
  }
  if (r === -1) r = last + 1;
  const range = sh.getRange(r, 1, 1, head.length);
  range.setNumberFormat('@');
  range.setValues([row]);
}

/* ---------------- قوقل كالندر ---------------- */
function calendarEvents_() {
  try {
    const tz = Session.getScriptTimeZone();
    const now = new Date();
    const from = new Date(now.getTime() - 35 * 86400000), to = new Date(now.getTime() + 100 * 86400000);
    return CalendarApp.getDefaultCalendar().getEvents(from, to).map(function (ev) {
      const st = ev.getStartTime();
      return {
        id: ev.getId(), title: ev.getTitle(), allDay: ev.isAllDayEvent(),
        date: Utilities.formatDate(st, tz, 'yyyy-MM-dd'), time: Utilities.formatDate(st, tz, 'HH:mm')
      };
    }).filter(function (e) { return e.title.indexOf('🗓 ') !== 0; });
  } catch (err) { return []; }
}

function withEvent_(col, item) {
  if (!EVENT_COLS[col] || !item || !item.date) return item;
  try {
    const cal = CalendarApp.getDefaultCalendar();
    let ev = null;
    if (item.eventId) { try { ev = cal.getEventById(item.eventId); } catch (e) { ev = null; } }
    const d = String(item.date).split('-').map(Number);
    if (col === 'appointments') {
      const t = String(item.time || '14:00').split(':').map(Number);
      const start = new Date(d[0], d[1] - 1, d[2], t[0] || 14, t[1] || 0);
      const end = new Date(start.getTime() + (Number(item.duration) || 90) * 60000);
      const title = '💜 ' + (item.service || 'موعد') + ' - ' + (item.client || '');
      const desc = ['الحي: ' + (item.area || ''), 'الجوال: ' + (item.phone || ''), item.notes || ''].join('\n');
      if (ev) { ev.setTitle(title); ev.setTime(start, end); ev.setDescription(desc); ev.setLocation(item.area || ''); }
      else { ev = cal.createEvent(title, start, end, { description: desc, location: item.area || '' }); ev.addPopupReminder(60); }
    } else {
      const day = new Date(d[0], d[1] - 1, d[2]);
      const title = '🗓 ' + (item.name || 'مناسبة');
      if (ev) { ev.setTitle(title); ev.setAllDayDate(day); ev.setDescription(item.note || ''); }
      else { ev = cal.createAllDayEvent(title, day, { description: item.note || '' }); ev.removeAllReminders(); ev.addPopupReminder(14 * 24 * 60 - 9 * 60); }
    }
    item.eventId = ev.getId();
  } catch (err) {
    item.calendarError = String(err).slice(0, 120);
  }
  return item;
}

function deleteEvent_(id) {
  try { const ev = CalendarApp.getDefaultCalendar().getEventById(id); if (ev) ev.deleteEvent(); } catch (e) {}
}

/** شغليها مرة وحدة من المحرر عشان قوقل يطلب الموافقة على الشيت والكالندر */
function setup() {
  SpreadsheetApp.getActiveSpreadsheet().getName();
  CalendarApp.getDefaultCalendar().getName();
}
