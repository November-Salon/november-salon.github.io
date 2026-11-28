/**
 * كود ربط تطبيق نوفمبر مع قوقل شيت وقوقل كالندر
 * انسخي هذا الملف كامل والصقيه في: شيت «نوفمبر» ← Extensions ← Apps Script
 * لا تعدلين فيه شي.
 *
 * - تبويبات «هدايا نوفمبر» و«طلبات العملاء» و«مشاهير Ad» يقرأها التطبيق ويكتب فيها مباشرة.
 *   (ينضاف عمود مخفي اسمه id في آخرها، لا تحذفينه)
 * - باقي بيانات التطبيق تنحفظ في تبويبات مخفية تنضاف تلقائيًا.
 */

const EVENT_COLS = { appointments: true, occasions: true };

/* التبويبات الموجودة عندكم، وأسماء أعمدتها */
const MAPPED = {
  influencers: {
    sheets: [{ name: 'مشاهير Ad', src: '' }],
    fields: { code: 'رقم الإعلان', name: 'الاسم', tiktok: 'حساب تيك توك', phone: 'رقم الواتس', via: 'طريقة التواصل',
      service: 'الخدمة', date: 'تاريخ الموعد', posted: 'تم النشر؟', postDate: 'تاريخ النشر', status: 'الحالة',
      notes: 'ملاحظات', replied: 'ردت على الواتس؟', waName: 'الاسم للحفظ في الواتس' },
    dates: ['date', 'postDate'], computed: ['status'], link: 'tiktok'
  },
  gifts: {
    sheets: [{ name: 'هدايا نوفمبر', src: 'november' }, { name: 'طلبات العملاء', src: 'client' }],
    fields: { no: 'رقم البطاقة', type: 'نوع البطاقة', from: 'من', to: 'إلى', service: 'الخدمة', sent: 'تاريخ الإرسال',
      used: 'تاريخ الإستخدام', expires: 'تاريخ الإنتهاء', status: 'الحالة', part: 'المستخدم' },
    dates: ['sent', 'used', 'expires'], computed: ['expires', 'status']
  }
};
const MAPPED_NAMES = {};
Object.keys(MAPPED).forEach(function (c) { MAPPED[c].sheets.forEach(function (d) { MAPPED_NAMES[d.name] = true; }); });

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
        if (name.charAt(0) === '_' || MAPPED_NAMES[name]) return;
        if (sh.getRange(1, 1).getValue() !== 'id') return;
        cols[name] = readAll_(sh);
      });
      Object.keys(MAPPED).forEach(function (c) { cols[c] = mappedRead_(ss, c); });
      return { ok: true, cols: cols, gcal: calendarEvents_() };
    }
    if (MAPPED[req.col]) {
      if (req.action === 'upsert') return { ok: true, item: mappedWrite_(ss, req.col, req.item) };
      if (req.action === 'bulk') { (req.items || []).forEach(function (it) { mappedWrite_(ss, req.col, it); }); return { ok: true }; }
      if (req.action === 'del') { mappedDelete_(ss, req.col, req.id); return { ok: true }; }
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

/* ---------------- تبويبات التطبيق (المخفية) ---------------- */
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
    sh = ss.insertSheet(name, ss.getSheets().length);
    sh.getRange(1, 1).setValue('id');
    sh.setFrozenRows(1);
    try { sh.hideSheet(); } catch (e) {}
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

/* ---------------- تبويباتكم: القيفت كارد والمشاهير ---------------- */
function norm_(s) { return String(s).replace(/\s+/g, ' ').trim(); }

function mapCols_(sh, cfg) {
  const lastCol = Math.max(1, sh.getLastColumn());
  const head = sh.getRange(1, 1, 1, lastCol).getValues()[0].map(norm_);
  const idx = {};
  Object.keys(cfg.fields).forEach(function (k) { const i = head.indexOf(norm_(cfg.fields[k])); if (i > -1) idx[k] = i + 1; });
  let idCol = head.indexOf('id') + 1;
  if (!idCol) {
    if (sh.getMaxColumns() <= lastCol) sh.insertColumnAfter(lastCol);
    idCol = lastCol + 1;
    sh.getRange(1, idCol).setValue('id');
    try { sh.hideColumns(idCol); } catch (e) {}
  }
  return { idx: idx, idCol: idCol, width: Math.max(idCol, lastCol) };
}

function editableKeys_(cfg, m) {
  return Object.keys(m.idx).filter(function (k) { return cfg.computed.indexOf(k) === -1; });
}

function toAppDate_(s) {
  const t = String(s || '').trim();
  const a = t.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
  if (!a) return t;
  return a[1] + '-' + ('0' + a[2]).slice(-2) + '-' + ('0' + a[3]).slice(-2);
}

function rowToItem_(cfg, m, r, src) {
  const o = { id: String(r[m.idCol - 1] || ''), _src: src };
  Object.keys(m.idx).forEach(function (k) {
    let v = r[m.idx[k] - 1];
    if (cfg.dates.indexOf(k) > -1) v = toAppDate_(v);
    o[k] = String(v === undefined ? '' : v);
  });
  return o;
}

function hasData_(cfg, m, r) {
  return editableKeys_(cfg, m).some(function (k) { return String(r[m.idx[k] - 1] || '').trim() !== ''; });
}

function mappedRead_(ss, col) {
  const cfg = MAPPED[col], out = [];
  cfg.sheets.forEach(function (def) {
    const sh = ss.getSheetByName(def.name);
    if (!sh) return;
    const m = mapCols_(sh, cfg);
    const last = sh.getLastRow();
    if (last < 2) return;
    const vals = sh.getRange(2, 1, last - 1, m.width).getDisplayValues();
    vals.forEach(function (r, i) {
      if (!hasData_(cfg, m, r)) return;
      if (!r[m.idCol - 1]) {
        r[m.idCol - 1] = Utilities.getUuid().slice(0, 8);
        sh.getRange(i + 2, m.idCol).setNumberFormat('@').setValue(r[m.idCol - 1]);
      }
      out.push(rowToItem_(cfg, m, r, def.src));
    });
  });
  return out;
}

function findRow_(sh, m, id) {
  const last = sh.getLastRow();
  if (last < 2 || !id) return -1;
  const ids = sh.getRange(2, m.idCol, last - 1, 1).getDisplayValues();
  for (let i = 0; i < ids.length; i++) if (ids[i][0] === String(id)) return i + 2;
  return -1;
}

function lastDataRow_(sh, cfg, m) {
  const last = sh.getLastRow();
  if (last < 2) return 1;
  const vals = sh.getRange(2, 1, last - 1, m.width).getDisplayValues();
  for (let i = vals.length - 1; i >= 0; i--) if (hasData_(cfg, m, vals[i])) return i + 2;
  return 1;
}

function nextCode_(sh, col, prefix, digits) {
  const last = sh.getLastRow();
  let max = 0;
  if (last >= 2) sh.getRange(2, col, last - 1, 1).getDisplayValues().forEach(function (r) {
    const a = String(r[0]).match(/(\d+)\s*$/);
    if (a && String(r[0]).indexOf(prefix) === 0) max = Math.max(max, Number(a[1]));
  });
  let n = String(max + 1);
  while (n.length < digits) n = '0' + n;
  return prefix + n;
}

function mappedWrite_(ss, col, item) {
  const cfg = MAPPED[col];
  let def = cfg.sheets[0];
  cfg.sheets.forEach(function (d) { if (item._src && d.src === item._src) def = d; });
  // إذا تغيّر التبويب (مثلًا من «طلبات العملاء» إلى «هدايا نوفمبر») نحذفه من القديم
  cfg.sheets.forEach(function (d) {
    if (d === def) return;
    const s2 = ss.getSheetByName(d.name); if (!s2) return;
    const m2 = mapCols_(s2, cfg); const r2 = findRow_(s2, m2, item.id);
    if (r2 > 0) s2.deleteRow(r2);
  });
  const sh = ss.getSheetByName(def.name);
  if (!sh) throw new Error('ما لقيت تبويب ' + def.name);
  const m = mapCols_(sh, cfg);
  if (!item.id) item.id = Utilities.getUuid().slice(0, 8);
  let r = findRow_(sh, m, item.id);
  if (r < 0) {
    r = lastDataRow_(sh, cfg, m) + 1;
    if (r > sh.getMaxRows()) sh.insertRowAfter(sh.getMaxRows());
    sh.getRange(r, m.idCol).setNumberFormat('@').setValue(item.id);
    if (col === 'influencers' && !item.code && m.idx.code) item.code = nextCode_(sh, m.idx.code, 'AD-', 2);
    if (col === 'gifts' && def.src === 'november' && !item.no && m.idx.no) item.no = nextCode_(sh, m.idx.no, 'NOV-', 3);
    if (col === 'influencers' && !item.waName) {
      item.waName = [item.code, String(item.name || '').replace(/\s*\(.*\)\s*/, ''), item.tiktok].filter(String).join(' | ');
    }
  }
  editableKeys_(cfg, m).forEach(function (k) {
    if (item[k] === undefined) return;
    const cell = sh.getRange(r, m.idx[k]);
    const v = String(item[k] === null ? '' : item[k]).trim();
    if (cfg.dates.indexOf(k) > -1) {
      const a = v.match(/^(\d{4})-(\d{2})-(\d{2})$/);
      cell.setNumberFormat('yyyy/mm/dd');
      cell.setValue(a ? new Date(Number(a[1]), Number(a[2]) - 1, Number(a[3])) : '');
    } else if (k === cfg.link && v) {
      const h = v.charAt(0) === '@' ? v : '@' + v;
      cell.setFormula('=HYPERLINK("https://www.tiktok.com/' + h + '","' + h + '")');
    } else {
      cell.setNumberFormat('@').setValue(v);
    }
  });
  // الأعمدة اللي تنحسب بمعادلة (الحالة، تاريخ الانتهاء): ننسخ المعادلة من الصف اللي فوق لو ناقصة
  cfg.computed.forEach(function (k) {
    if (!m.idx[k] || r < 3) return;
    const cell = sh.getRange(r, m.idx[k]);
    if (cell.getFormula()) return;
    const above = sh.getRange(r - 1, m.idx[k]);
    if (above.getFormula()) above.copyTo(cell, SpreadsheetApp.CopyPasteType.PASTE_NORMAL, false);
  });
  SpreadsheetApp.flush();
  const row = sh.getRange(r, 1, 1, m.width).getDisplayValues()[0];
  return rowToItem_(cfg, m, row, def.src);
}

function mappedDelete_(ss, col, id) {
  const cfg = MAPPED[col];
  cfg.sheets.forEach(function (d) {
    const sh = ss.getSheetByName(d.name); if (!sh) return;
    const m = mapCols_(sh, cfg); const r = findRow_(sh, m, id);
    if (r > 0) sh.deleteRow(r);
  });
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
