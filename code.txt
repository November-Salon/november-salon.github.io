/**
 * كود ربط تطبيق نوفمبر مع قوقل شيت وقوقل كالندر
 * انسخي هذا الملف كامل والصقيه في: شيت «نوفمبر» ← Extensions ← Apps Script
 * لا تعدلين فيه شي.
 *
 * - تبويبات «هدايا نوفمبر» و«طلبات العملاء» و«مشاهير Ad» يقرأها التطبيق ويكتب فيها مباشرة.
 *   (ينضاف عمود مخفي اسمه id في آخرها، لا تحذفينه)
 * - باقي بيانات التطبيق تنحفظ في تبويبات مخفية تنضاف تلقائيًا.
 * - بعد اللصق شغّلي setup مرة وحدة (تجهز الإشعارات والصلاحيات)، وبعدين Deploy ← Manage deployments ← New version.
 */

const EVENT_COLS = { appointments: true, occasions: true };
const TZ = 'Asia/Riyadh';
const MORNING_HOUR = 9; // تذكير الصباح الساعة ٩

function at_(ymd, hm) { return Utilities.parseDate(String(ymd) + ' ' + (hm || '12:00'), TZ, 'yyyy-MM-dd HH:mm'); }

/* تذكيرات المواعيد: الصباح الساعة ٩، وقبل ٣ ساعات، وقبل ساعة، وقبل نص ساعة */
function apptReminders_(ev, start, ymd) {
  ev.removeAllReminders();
  const morning = at_(ymd, ('0' + MORNING_HOUR).slice(-2) + ':00');
  const mins = Math.round((start.getTime() - morning.getTime()) / 60000);
  if (mins > 180) ev.addPopupReminder(mins);
  ev.addPopupReminder(180);
  ev.addPopupReminder(60);
  ev.addPopupReminder(30);
}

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
  const p = (e && e.parameter) || {};
  const pr = pushAction_({ action: p.action, since: p.since }); if (pr) return out_(pr);
  return out_(handle_({ action: p.action || 'all' }));
}

function doPost(e) {
  let req;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return out_({ ok: false, error: 'bad json' }); }
  if (req.action === 'ai') return out_(ai_(req));
  if (['vapid', 'inbox', 'pushsub', 'pushtest'].indexOf(req.action) > -1) { try { return out_(pushAction_(req)); } catch (err) { return out_({ ok: false, error: String(err) }); } }
  return out_(handle_(req));
}

/* ---------------- الاستوديو: الذكاء الاصطناعي (Gemini) ----------------
   المفتاح ما ينكتب هنا. يُحفظ في: إعدادات المشروع > خصائص النص البرمجي (Script properties)
   باسم GEMINI_KEY. واختياري GEMINI_MODEL لتغيير النموذج. */
function ai_(req) {
  try {
    const props = PropertiesService.getScriptProperties();
    const key = props.getProperty('GEMINI_KEY');
    if (!key) return { ok: false, error: 'no_key' };
    const contents = (req.messages || []).slice(-30).map(function (m) {
      return { role: m.role === 'assistant' ? 'model' : 'user', parts: [{ text: String(m.content || '').slice(0, 30000) }] };
    });
    if (!contents.length) return { ok: false, error: 'empty' };
    if (req.image && req.image.data) contents[contents.length - 1].parts.push({ inline_data: { mime_type: String(req.image.mime || 'image/jpeg'), data: String(req.image.data) } });
    const body = { contents: contents, generationConfig: { temperature: 0.9, maxOutputTokens: 6000 } };
    if (req.system) body.systemInstruction = { parts: [{ text: String(req.system).slice(0, 80000) }] };
    const models = [props.getProperty('GEMINI_MODEL'), 'gemini-3.5-flash', 'gemini-2.5-flash'].filter(String);
    let last = '';
    for (let i = 0; i < models.length; i++) {
      const r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(models[i]) + ':generateContent', {
        method: 'post', contentType: 'application/json', headers: { 'x-goog-api-key': key }, payload: JSON.stringify(body), muteHttpExceptions: true });
      const code = r.getResponseCode();
      let j = {}; try { j = JSON.parse(r.getContentText() || '{}'); } catch (err) {}
      if (code === 404) { last = 'gemini_404'; continue; }
      if (code !== 200) return { ok: false, error: 'gemini_' + code, detail: (j.error && j.error.message) ? String(j.error.message).slice(0, 300) : '' };
      const c = (j.candidates || [])[0];
      const text = c && c.content && c.content.parts ? c.content.parts.map(function (p) { return p.text || ''; }).join('') : '';
      if (!text) return { ok: false, error: 'empty_answer', detail: c && c.finishReason ? String(c.finishReason) : '' };
      return { ok: true, text: text, model: models[i] };
    }
    return { ok: false, error: last || 'no_model' };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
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
      syncMappedEvents_(cols);
      return { ok: true, cols: cols, gcal: calendarEvents_() };
    }
    if (MAPPED[req.col]) {
      if (req.action === 'upsert') { const it = mappedWrite_(ss, req.col, req.item); syncOne_(req.col, it); return { ok: true, item: it }; }
      if (req.action === 'bulk') { (req.items || []).forEach(function (it) { mappedWrite_(ss, req.col, it); }); return { ok: true }; }
      if (req.action === 'del') { mappedDelete_(ss, req.col, req.id); syncOne_(req.col, { id: req.id, _deleted: true }); return { ok: true }; }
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

/* ---------------- كالندر المشاهير والقيفت كارد ---------------- */
function addMonths_(ymd, n) {
  const a = String(ymd).split('-').map(Number); if (!a[0]) return '';
  const d = new Date(a[0], a[1] - 1 + n, 1);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + Math.min(a[2], last)).slice(-2);
}

/* وش المفروض يكون في الكالندر لهذا العنصر */
function wantedEvent_(col, it) {
  if (!it || it._deleted) return null;
  if (col === 'influencers') {
    if (!it.date || !/^\d{4}-\d{2}-\d{2}$/.test(it.date)) return null;
    return { date: it.date, title: '⭐ موعد مشهورة: ' + (it.name || '') + (it.tiktok ? ' ' + it.tiktok : ''),
      desc: ['الخدمة: ' + (it.service || ''), 'الواتس: ' + (it.phone || ''), it.notes || ''].join('\n'), remind: [240, 900] };
  }
  if (col === 'gifts') {
    const exp = /^\d{4}-\d{2}-\d{2}$/.test(it.expires) ? it.expires : addMonths_(it.sent, 3);
    if (!exp) return null;
    const used = it.used && !it.part;
    const expired = !used && exp < Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd');
    const state = used ? 'مستخدمة ✓' : expired ? 'منتهية ✕' : it.part ? 'صالحة (باقي جزء)' : 'صالحة';
    return { date: exp, title: '🎁 قيفت كارد ' + state + ': ' + (it.to || '') + (it.no ? ' ' + it.no : '') + (it.from ? ' (من ' + it.from + ')' : ''),
      desc: ['الحالة: ' + state, it.no ? 'رقم البطاقة: ' + it.no : '', 'من: ' + (it.from || '') + ' ← إلى: ' + (it.to || ''), 'الخدمة: ' + (it.service || ''),
        'أُرسلت: ' + (it.sent || ''), it.used ? 'تاريخ الاستخدام: ' + it.used : '', it.part ? 'استخدمت: ' + it.part : '', 'تنتهي: ' + exp].filter(String).join('\n'),
      remind: used || expired ? [] : [14 * 24 * 60 - 9 * 60, 3 * 24 * 60 - 9 * 60] };
  }
  return null;
}

function syncOne_(col, it, props, cal) {
  if (col !== 'gifts' && col !== 'influencers') return;
  try {
    props = props || PropertiesService.getScriptProperties();
    const key = 'ev_' + col + '_' + it.id;
    const saved = props.getProperty(key); // "eventId|date|title"
    const want = wantedEvent_(col, it);
    const sig = want ? want.date + '|' + want.title : '';
    if (saved && saved.slice(saved.indexOf('|') + 1) === sig) return;
    cal = cal || CalendarApp.getDefaultCalendar();
    let ev = null;
    if (saved) { try { ev = cal.getEventById(saved.split('|')[0]); } catch (e) { ev = null; } }
    if (!want) { if (ev) ev.deleteEvent(); props.deleteProperty(key); return; }
    const day = at_(want.date);
    if (ev) { ev.setTitle(want.title); ev.setAllDayDate(day); ev.setDescription(want.desc); }
    else { ev = cal.createAllDayEvent(want.title, day, { description: want.desc }); }
    ev.removeAllReminders();
    want.remind.forEach(function (m) { ev.addPopupReminder(m); });
    props.setProperty(key, ev.getId() + '|' + sig);
  } catch (err) {}
}

function syncMappedEvents_(cols) {
  try {
    const props = PropertiesService.getScriptProperties();
    const all = props.getProperties();
    let cal = null;
    const started = Date.now();
    ['influencers', 'gifts'].forEach(function (col) {
      const seen = {};
      (cols[col] || []).forEach(function (it) {
        seen['ev_' + col + '_' + it.id] = true;
        if (Date.now() - started > 20000) return; // الباقي بالمرة الجاية
        const want = wantedEvent_(col, it), saved = all['ev_' + col + '_' + it.id];
        const sig = want ? want.date + '|' + want.title : '';
        if ((saved ? saved.slice(saved.indexOf('|') + 1) : '') === sig) return;
        cal = cal || CalendarApp.getDefaultCalendar();
        syncOne_(col, it, props, cal);
      });
      Object.keys(all).forEach(function (k) {
        if (k.indexOf('ev_' + col + '_') === 0 && !seen[k]) syncOne_(col, { id: k.slice(('ev_' + col + '_').length), _deleted: true }, props, cal);
      });
    });
  } catch (err) {}
}

/* ---------------- قوقل كالندر ---------------- */
function calendarEvents_() {
  try {
    const tz = TZ;
    const now = new Date();
    const from = new Date(now.getTime() - 35 * 86400000), to = new Date(now.getTime() + 100 * 86400000);
    return CalendarApp.getDefaultCalendar().getEvents(from, to).map(function (ev) {
      const st = ev.getStartTime();
      return {
        id: ev.getId(), title: ev.getTitle(), allDay: ev.isAllDayEvent(),
        date: Utilities.formatDate(st, tz, 'yyyy-MM-dd'), time: Utilities.formatDate(st, tz, 'HH:mm')
      };
    }).filter(function (e) { return !/^(🗓|⭐|🎁) /.test(e.title); });
  } catch (err) { return []; }
}

function withEvent_(col, item) {
  if (!EVENT_COLS[col] || !item || !item.date) return item;
  try {
    const cal = CalendarApp.getDefaultCalendar();
    let ev = null;
    if (item.eventId) { try { ev = cal.getEventById(item.eventId); } catch (e) { ev = null; } }
        if (col === 'appointments') {
      const start = at_(item.date, /^\d{1,2}:\d{2}$/.test(String(item.time)) ? ('0' + item.time).slice(-5) : '14:00');
      const end = new Date(start.getTime() + (Number(item.duration) || 90) * 60000);
      const title = '💜 ' + (item.service || 'موعد') + ' - ' + (item.client || '');
      const desc = ['الحي: ' + (item.area || ''), 'الجوال: ' + (item.phone || ''), item.notes || ''].join('\n');
      if (ev) { ev.setTitle(title); ev.setTime(start, end); ev.setDescription(desc); ev.setLocation(item.area || ''); }
      else { ev = cal.createEvent(title, start, end, { description: desc, location: item.area || '' }); }
      apptReminders_(ev, start, item.date);
    } else {
      const day = at_(item.date);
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
  setupPush();
}

/* شغّليه مرة وحدة بعد لصق الكود: يطلب الصلاحية ويجرب الاتصال بـ Gemini */
function testAI() { Logger.log(JSON.stringify(ai_({ messages: [{ role: "user", content: "قولي: نوفمبر جاهز" }] }))); }

/* ---------------- إشعارات التطبيق (Web Push) ----------------
   ما يحتاج أي خدمة خارجية ولا مفتاح منك: المفتاح ينصنع تلقائي وينحفظ في Script properties. */
const N0_ = BigInt(0), N1_ = BigInt(1), N2_ = BigInt(2), N3_ = BigInt(3), N4_ = BigInt(4), N8_ = BigInt(8), N255_ = BigInt(255);
const P256 = {
  p: BigInt('0xffffffff00000001000000000000000000000000ffffffffffffffffffffffff'),
  n: BigInt('0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551'),
  a: BigInt(-3),
  gx: BigInt('0x6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296'),
  gy: BigInt('0x4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5')
};
function pmod_(a, m) { const r = a % m; return r < N0_ ? r + m : r; }
function pinv_(a, m) { let t = N0_, nt = N1_, r = m, nr = pmod_(a, m); while (nr) { const q = r / nr; [t, nt] = [nt, t - q * nt]; [r, nr] = [nr, r - q * nr]; } return pmod_(t, m); }
function pdbl_(P) { // Jacobian
  if (!P || P[1] === N0_) return null; const p = P256.p; const [X, Y, Z] = P;
  const YY = Y * Y % p, S = N4_ * X * YY % p, ZZ = Z * Z % p, M = pmod_(N3_ * (X - ZZ) * (X + ZZ), p);
  const X3 = pmod_(M * M - N2_ * S, p), Y3 = pmod_(M * (S - X3) - N8_ * YY * YY, p), Z3 = N2_ * Y * Z % p; return [X3, Y3, Z3];
}
function padd_(P, Q) {
  if (!P) return Q; if (!Q) return P; const p = P256.p;
  const Z1Z1 = P[2] * P[2] % p, Z2Z2 = Q[2] * Q[2] % p;
  const U1 = P[0] * Z2Z2 % p, U2 = Q[0] * Z1Z1 % p, S1 = P[1] * Q[2] % p * Z2Z2 % p, S2 = Q[1] * P[2] % p * Z1Z1 % p;
  if (U1 === U2) return S1 === S2 ? pdbl_(P) : null;
  const H = pmod_(U2 - U1, p), R = pmod_(S2 - S1, p), HH = H * H % p, HHH = H * HH % p, V = U1 * HH % p;
  const X3 = pmod_(R * R - HHH - N2_ * V, p), Y3 = pmod_(R * (V - X3) - S1 * HHH, p), Z3 = P[2] * Q[2] % p * H % p; return [X3, Y3, Z3];
}
function pmul_(k) {
  let R = null, A = [P256.gx, P256.gy, N1_];
  while (k > N0_) { if (k & N1_) R = padd_(R, A); A = pdbl_(A); k >>= N1_; }
  const zi = pinv_(R[2], P256.p), zi2 = zi * zi % P256.p; return [R[0] * zi2 % P256.p, R[1] * zi2 % P256.p * zi % P256.p];
}
function b2n_(b) { let n = N0_; for (let i = 0; i < b.length; i++) n = (n << N8_) | BigInt(b[i] & 255); return n; }
function n2b_(n, len) { const b = []; for (let i = len - 1; i >= 0; i--) { b[i] = Number(n & N255_); n >>= N8_; } return b; }
function sb_(b) { return b.map(function (x) { x &= 255; return x > 127 ? x - 256 : x; }); } // لصيغة Apps Script
function sha256_(bytes) { return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, sb_(bytes)).map(function (x) { return x & 255; }); }
function hmac_(key, msg) { return Utilities.computeHmacSha256Signature(sb_(msg), sb_(key)).map(function (x) { return x & 255; }); }
function b64u_(bytes) { return Utilities.base64EncodeWebSafe(sb_(bytes)).replace(/=+$/, ''); }
function strBytes_(s) { return Utilities.newBlob(s).getBytes().map(function (x) { return x & 255; }); }
function ecdsaSign_(d, msgBytes) { // RFC 6979
  const n = P256.n, h1 = sha256_(msgBytes), x = n2b_(d, 32), hm = n2b_(pmod_(b2n_(h1), n), 32);
  let V = new Array(32).fill(1), K = new Array(32).fill(0);
  K = hmac_(K, V.concat([0], x, hm)); V = hmac_(K, V); K = hmac_(K, V.concat([1], x, hm)); V = hmac_(K, V);
  while (true) {
    V = hmac_(K, V); const k = b2n_(V);
    if (k > N0_ && k < n) {
      const r = pmod_(pmul_(k)[0], n);
      const s = pmod_(pinv_(k, n) * (b2n_(h1) + r * d), n);
      if (r && s) return n2b_(r, 32).concat(n2b_(s, 32));
    }
    K = hmac_(K, V.concat([0])); V = hmac_(K, V);
  }
}
function vapidKeys_() {
  const props = PropertiesService.getScriptProperties();
  let d = props.getProperty('VAPID_D'), pub = props.getProperty('VAPID_PUB');
  if (!d || !pub) {
    const seed = strBytes_(Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid() + Date.now() + Math.random());
    const dn = pmod_(b2n_(sha256_(seed)), P256.n - N1_) + N1_;
    const Q = pmul_(dn);
    d = dn.toString(16); pub = b64u_([4].concat(n2b_(Q[0], 32), n2b_(Q[1], 32)));
    props.setProperty('VAPID_D', d); props.setProperty('VAPID_PUB', pub);
  }
  return { d: BigInt('0x' + d), pub: pub };
}
function vapidAuth_(endpoint) {
  const k = vapidKeys_(), aud = endpoint.match(/^https:\/\/[^/]+/)[0];
  const head = b64u_(strBytes_(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u_(strBytes_(JSON.stringify({ aud: aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: 'https://november-salon.github.io/' })));
  const sig = b64u_(ecdsaSign_(k.d, strBytes_(head + '.' + body)));
  return 'vapid t=' + head + '.' + body + '.' + sig + ', k=' + k.pub;
}

/* ---- إعدادات الإشعارات (أوقات بتوقيت الرياض) ---- */
const PUSH_DAILY_HOUR = 13;   // ملخص مهام اليوم الساعة ١ الظهر (قبل الدوام)
const PUSH_EVENING_HOUR = 21; // تذكير تأكيد مواعيد بكرة الساعة ٩ الليل
const PUSH_LOC_BEFORE = 120;  // قبل الموعد بساعتين إذا ما وصل اللوكيشن
const PUSH_REVIEW_AFTER = 30; // بعد نهاية الموعد بنص ساعة إذا ما انرسلت رسالة التقييم

function pushSubsSheet_() { return pushSheet_('_pushsubs', ['id', 'endpoint', 'device', 'at']); }
function pushQSheet_() { return pushSheet_('_pushq', ['id', 'at', 'title', 'body', 'url']); }
function pushSheet_(name, head) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) { sh = ss.insertSheet(name, ss.getSheets().length); sh.getRange(1, 1, 1, head.length).setValues([head]); try { sh.hideSheet(); } catch (e) {} }
  return sh;
}
function pushAction_(req) {
  if (req.action === 'vapid') return { ok: true, key: vapidKeys_().pub };
  if (req.action === 'inbox') {
    const since = Number(req.since) || 0, floor = Date.now() - 6 * 3600000;
    const rows = pushQSheet_().getDataRange().getValues().slice(1)
      .filter(function (r) { return Number(r[1]) > Math.max(since, floor); })
      .map(function (r) { return { id: String(r[0]), at: Number(r[1]), title: String(r[2]), body: String(r[3]), url: String(r[4] || '') }; });
    return { ok: true, items: rows.slice(-4) };
  }
  if (req.action === 'pushsub') {
    const s = req.sub || {}; if (!/^https:\/\//.test(String(s.endpoint || ''))) return { ok: false, error: 'bad sub' };
    const sh = pushSubsSheet_(), vals = sh.getDataRange().getValues();
    for (let i = 1; i < vals.length; i++) if (vals[i][1] === s.endpoint) { sh.getRange(i + 1, 3, 1, 2).setValues([[String(req.device || ''), new Date()]]); return { ok: true }; }
    sh.appendRow([Utilities.getUuid().slice(0, 8), s.endpoint, String(req.device || ''), new Date()]);
    return { ok: true };
  }
  if (req.action === 'pushtest') { return { ok: true, sent: pushSend_([{ title: '🔔 نوفمبر', body: 'الإشعارات شغالة ✓', url: '/' }]) }; }
  return null;
}
/* يحفظ الإشعارات ويرسل تنبيه لكل الجوالات المسجلة. الجوال يسحب النص من الشيت */
function pushSend_(notes) {
  if (!notes.length) return 0;
  const q = pushQSheet_(), now = Date.now();
  notes.forEach(function (n, i) { q.appendRow([Utilities.getUuid().slice(0, 8), now + i, n.title, n.body, n.url || '/']); });
  if (q.getLastRow() > 300) q.deleteRows(2, q.getLastRow() - 200);
  const sh = pushSubsSheet_(), vals = sh.getDataRange().getValues();
  let sent = 0;
  for (let i = vals.length - 1; i >= 1; i--) {
    const ep = String(vals[i][1] || ''); if (!ep) continue;
    try {
      const res = UrlFetchApp.fetch(ep, { method: 'post', payload: '', contentType: 'application/octet-stream', muteHttpExceptions: true,
        headers: { TTL: '43200', Urgency: 'high', Authorization: vapidAuth_(ep) } });
      const code = res.getResponseCode();
      if (code === 404 || code === 410) sh.deleteRow(i + 1); else if (code < 300) sent++;
      else console.log('push ' + code + ' ' + res.getContentText().slice(0, 200));
    } catch (e) { console.log('push err ' + e); }
  }
  return sent;
}
function pushOnce_(tag) {
  const props = PropertiesService.getScriptProperties();
  let m = {}; try { m = JSON.parse(props.getProperty('PUSH_SENT') || '{}'); } catch (e) {}
  if (m[tag]) return false;
  const cut = Date.now() - 4 * 86400000; Object.keys(m).forEach(function (k) { if (m[k] < cut) delete m[k]; });
  m[tag] = Date.now(); props.setProperty('PUSH_SENT', JSON.stringify(m)); return true;
}
function arNum_(n) { return String(n).replace(/\d/g, function (d) { return '٠١٢٣٤٥٦٧٨٩'[d]; }); }
function hm12_(t) { const m = String(t || '').match(/^(\d{1,2}):(\d{2})/); if (!m) return ''; let h = Number(m[1]) % 12 || 12; return arNum_(h + ':' + m[2]); }
function genericRows_(name) { const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(name); return sh ? readAll_(sh) : []; }
const PUSH_FIRST = function (s) { return String(s || '').trim().split(/\s+/)[0] || ''; };

/* يشتغل تلقائي كل ١٥ دقيقة (من setupPush) */
function pushTick() {
  const now = new Date(), f = function (p) { return Utilities.formatDate(now, TZ, p); };
  const ymd = f('yyyy-MM-dd'), hour = Number(f('H')), dow = Number(f('u')); // 1=الاثنين … 7=الأحد
  const tomorrow = Utilities.formatDate(new Date(now.getTime() + 86400000), TZ, 'yyyy-MM-dd');
  const appts = genericRows_('appointments').filter(function (a) { return a.date; });
  const notes = [];
  const isOn = function (a, k) { return a[k] && String(a[k]) !== 'false'; };

  // ١) ملخص مهام اليوم (الاثنين-السبت)
  if (dow !== 7 && hour >= PUSH_DAILY_HOUR && pushOnce_('daily-' + ymd)) {
    const todays = appts.filter(function (a) { return a.date === ymd; }).sort(function (a, b) { return String(a.time).localeCompare(String(b.time)); });
    const lines = [];
    lines.push(todays.length ? '💜 مواعيد اليوم ' + arNum_(todays.length) + ': ' + todays.map(function (a) { return PUSH_FIRST(a.client) + ' ' + hm12_(a.time); }).join('، ') : '💜 ما فيه مواعيد اليوم');
    const content = ['تيك توك', 'ستوري انستا']; if ([2, 4, 6].indexOf(dow) > -1) content.push('بوست انستا');
    lines.push('📱 ' + content.join(' + '));
    if (dow === 6) lines.push('🔄 تبادل التحديثات');
    const upcoming = appts.filter(function (a) { return a.date >= ymd; });
    const noConf = upcoming.filter(function (a) { return !isOn(a, 's_confirmed'); }).length;
    const noLoc = upcoming.filter(function (a) { return !isOn(a, 's_location'); }).length;
    if (noConf) lines.push('✉️ ' + arNum_(noConf) + ' تأكيد ما انرسل');
    if (noLoc) lines.push('📍 ' + arNum_(noLoc) + ' بدون لوكيشن');
    const meta = genericRows_('giftmeta'), unsent = meta.filter(function (m) { return m.unsent === 'نعم'; }).length;
    if (unsent) lines.push('🎁 ' + arNum_(unsent) + ' قيفت كارد لم ترسل');
    const tasks = genericRows_('tasks').filter(function (t) { return t.text && String(t.done) !== 'true'; }).length;
    if (tasks) lines.push('☑️ ' + arNum_(tasks) + ' مهام باقية بقائمة المهام');
    if (dow === 6) {
      const ss = SpreadsheetApp.getActiveSpreadsheet();
      const soon = mappedRead_(ss, 'gifts').filter(function (g) {
        if (g.used && !g.part) return false; const e = String(g.expires || ''); if (!/^\d{4}-\d{2}-\d{2}$/.test(e)) return false;
        const days = (at_(e).getTime() - now.getTime()) / 86400000; return days >= 0 && days <= 14; }).length;
      if (soon) lines.push('⌛ ' + arNum_(soon) + ' قيفت كارد قربت تنتهي');
      const wait = mappedRead_(ss, 'influencers').filter(function (x) { return String(x.status || '') === 'بانتظار الرد'; }).length;
      if (wait) lines.push('⭐ ' + arNum_(wait) + ' مشاهير بانتظار الرد');
    }
    notes.push({ title: '📋 مهام اليوم', body: lines.join('\n'), url: '/' });
  }
  // ٢) لكل موعد اليوم: لوكيشن ناقص قبل بساعتين، ورسالة التقييم بعد النهاية
  appts.filter(function (a) { return a.date === ymd && /^\d{1,2}:\d{2}/.test(String(a.time)); }).forEach(function (a) {
    const start = at_(a.date, ('0' + a.time).slice(-5)), end = new Date(start.getTime() + (Number(a.duration) || 90) * 60000);
    const minsTo = (start.getTime() - now.getTime()) / 60000, minsAfter = (now.getTime() - end.getTime()) / 60000;
    if (!isOn(a, 's_location') && minsTo <= PUSH_LOC_BEFORE && minsTo > 0 && pushOnce_('loc-' + a.id))
      notes.push({ title: '📍 لوكيشن ' + PUSH_FIRST(a.client) + ' ما وصل', body: 'موعدها ' + hm12_(a.time) + ' (' + (a.service || '') + ')، اطلبي اللوكيشن.', url: '/' });
    if (!isOn(a, 's_review') && minsAfter >= PUSH_REVIEW_AFTER && minsAfter < 240 && pushOnce_('rev-' + a.id))
      notes.push({ title: '⭐ رسالة التقييم لـ ' + PUSH_FIRST(a.client), body: 'خلص موعدها، أرسلي رسالة التقييم وقفلي الطلب في Fresha.', url: '/' });
  });
  // ٣) الساعة ٩ الليل: مواعيد بكرة اللي ما انرسل لها تأكيد
  if (hour >= PUSH_EVENING_HOUR) {
    const t = appts.filter(function (a) { return a.date === tomorrow && !isOn(a, 's_confirmed'); });
    if (t.length && pushOnce_('conf-' + tomorrow))
      notes.push({ title: '✉️ تأكيد مواعيد بكرة', body: t.map(function (a) { return PUSH_FIRST(a.client) + ' ' + hm12_(a.time); }).join('، ') + (t.length > 1 ? ' — ما انرسل لهم تأكيد.' : ' — ما انرسل لها تأكيد.'), url: '/' });
  }
  pushSend_(notes);
}
/** شغليها مرة وحدة: تجهز مفتاح الإشعارات وتشغل الفحص كل ١٥ دقيقة */
function setupPush() {
  vapidKeys_();
  ScriptApp.getProjectTriggers().forEach(function (t) { if (t.getHandlerFunction() === 'pushTick') ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('pushTick').timeBased().everyMinutes(15).create();
  UrlFetchApp.fetch('https://www.google.com', { muteHttpExceptions: true });
  pushSubsSheet_(); pushQSheet_();
}
