// بيقرا report.json اللي الفحص كتبه ويقرر يبعت إيه على تيليجرام.
//
// عشان ميزعجكش برسايل كتير لما الموقع "يتأرجح" (مرة كويس ومرة لأ):
// - المشكلة متتعتبرش "حقيقية" غير لما تظهر في كذا فحص ورا بعض
//     الخطيرة 🔴: CRITICAL_CONFIRM_RUNS (افتراضي 2)
//     السرعة/الشكل 🟠: SLOW_CONFIRM_RUNS (افتراضي 3)
// - المشكلة متتعتبرش "اتحلت" غير لما تختفي في CLEAR_CONFIRM_RUNS فحص ورا بعض (افتراضي 3)
// - بيبعت بس لما: تظهر مشكلة حقيقية جديدة، أو كل المشاكل تتحل
// - الملاحظات (ℹ️) زي أخطاء JavaScript بتظهر في الـ log بس ومش بتبعت تنبيه
// كمان بيفحص شهادة SSL بتاعة الموقع
const fs = require('fs');
const tls = require('tls');

const env = process.env;
const TOKEN = (env.TG_TOKEN || '').replace(/\s/g, '');
const CHAT = (env.TG_CHAT_ID || '').replace(/\s/g, '');
const N_CRIT = Number(env.CRITICAL_CONFIRM_RUNS || 2);
const N_WARN = Number(env.SLOW_CONFIRM_RUNS || 3);
const N_CLEAR = Number(env.CLEAR_CONFIRM_RUNS || 3);
const SITE = env.SITE_URL || 'https://alsaifgallery.com/SA_ar';
const STATE_FILE = 'state/state2.json';

const nowTxt = () =>
  new Date().toLocaleString('en-GB', { timeZone: 'Asia/Riyadh', hour12: false }).replace(',', '');

function sslDaysLeft(host) {
  return new Promise((resolve) => {
    const s = tls.connect(443, host, { servername: host, timeout: 10_000 }, () => {
      const c = s.getPeerCertificate();
      s.end();
      resolve(c && c.valid_to ? Math.floor((new Date(c.valid_to) - Date.now()) / 864e5) : null);
    });
    s.on('error', () => resolve(null));
    s.on('timeout', () => { s.destroy(); resolve(null); });
  });
}

async function send(text) {
  if (text.length > 4000) text = text.slice(0, 3990) + '\n…';
  const r = await fetch(`https://api.telegram.org/bot${TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: CHAT, text, disable_web_page_preview: true }),
  });
  const body = await r.text();
  if (!r.ok) throw new Error(`Telegram: ${r.status} ${body}`);
}

(async () => {
  // ---- التقرير ----
  let report;
  try {
    report = JSON.parse(fs.readFileSync('report.json', 'utf8'));
  } catch {
    report = {
      issues: [{ level: 'warning', key: 'monitor_broken', area: 'أداة المراقبة ⚙️', text: 'الفحص وقع قبل ما يكتب تقرير. غالباً مشكلة في GitHub مش في الموقع.' }],
      metrics: [],
    };
  }

  // ---- شهادة SSL ----
  const days = await sslDaysLeft(new URL(SITE).hostname);
  if (days !== null) {
    report.metrics.push({ page: 'شهادة SSL', name: 'باقي على انتهائها', value: days, unit: 'يوم' });
    if (days < 0) report.issues.push({ level: 'critical', key: 'ssl_expired', area: 'الأمان 🔒', text: 'شهادة SSL انتهت! الزباين هيشوفوا تحذير إن الموقع مش آمن' });
    else if (days < 14) report.issues.push({ level: 'warning', key: 'ssl_expiring', area: 'الأمان 🔒', text: `شهادة SSL هتنتهي خلال ${days} يوم` });
  }

  const real = report.issues.filter((i) => i.level === 'critical' || i.level === 'warning');
  const infos = report.issues.filter((i) => i.level === 'info');
  for (const i of infos) console.log(`ℹ️ ملاحظة (مش بتبعت تنبيه): ${i.text}`);

  // ---- الحالة السابقة ----
  fs.mkdirSync('state', { recursive: true });
  let st = { active: {}, seen: {}, missing: {}, resolvedSinceLast: [], since: null, sinceTxt: '' };
  try { st = { ...st, ...JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) }; } catch {}
  const save = () => fs.writeFileSync(STATE_FILE, JSON.stringify(st, null, 2));

  const cur = new Map(real.map((i) => [i.key, i]));
  const newlyActive = [];
  const newlyResolved = [];

  // مشاكل ظاهرة دلوقتي
  for (const [key, i] of cur) {
    st.seen[key] = (st.seen[key] || 0) + 1;
    st.missing[key] = 0;
    if (st.active[key]) {
      st.active[key] = { ...st.active[key], text: i.text, level: i.level, area: i.area }; // نحدّث الأرقام
    } else if (st.seen[key] >= (i.level === 'critical' ? N_CRIT : N_WARN)) {
      st.active[key] = { text: i.text, level: i.level, area: i.area };
      newlyActive.push(key);
    }
  }
  // مشاكل اختفت
  for (const key of Object.keys(st.seen)) {
    if (cur.has(key)) continue;
    st.seen[key] = 0;
    if (st.active[key]) {
      st.missing[key] = (st.missing[key] || 0) + 1;
      if (st.missing[key] >= N_CLEAR) {
        newlyResolved.push(st.active[key].text);
        delete st.active[key];
      }
    }
  }
  st.resolvedSinceLast.push(...newlyResolved);

  const activeKeys = Object.keys(st.active);
  console.log(`ظاهر دلوقتي: ${[...cur.keys()].join('، ') || 'مفيش'}`);
  console.log(`مشاكل مؤكدة: ${activeKeys.join('، ') || 'مفيش'} | جديد: ${newlyActive.join('، ') || '-'} | اتحل: ${newlyResolved.length}`);

  const allClear = activeKeys.length === 0 && newlyResolved.length > 0;
  if (!newlyActive.length && !allClear) {
    save();
    console.log('مفيش حاجة جديدة تستاهل رسالة.');
    return;
  }

  // ---- الرسالة ----
  const now = nowTxt();
  const lines = [];
  if (allClear) {
    const mins = st.since ? Math.round((Date.now() - st.since) / 60000) : null;
    lines.push('✅ الموقع رجع طبيعي - السيف غاليري', `🕒 ${now}`, '');
    if (mins !== null) lines.push(`المشاكل فضلت حوالي ${mins} دقيقة (من ${st.sinceTxt}).`, '');
  } else {
    const crit = activeKeys.some((k) => st.active[k].level === 'critical');
    lines.push(crit ? '🔴 مشكلة خطيرة في الموقع - السيف غاليري' : '🟠 الموقع فيه مشاكل - السيف غاليري', `🕒 ${now}`, '');
    const sorted = activeKeys.sort((a, b) => (st.active[a].level === st.active[b].level ? 0 : st.active[a].level === 'critical' ? -1 : 1));
    for (const k of sorted) {
      const i = st.active[k];
      lines.push(`${i.level === 'critical' ? '🔴' : '🟠'} ${i.area}: ${i.text}${newlyActive.includes(k) ? ' 🆕' : ''}`);
    }
    lines.push('');
  }
  if (st.resolvedSinceLast.length) {
    lines.push('✔️ اتحلت:');
    for (const t of st.resolvedSinceLast) lines.push(`• ${t}`);
    lines.push('');
  }
  if (report.metrics.length) {
    lines.push('📊 الأرقام دلوقتي:');
    const byPage = {};
    for (const m of report.metrics) (byPage[m.page] = byPage[m.page] || []).push(`${m.name} ${m.value}${m.unit ? ' ' + m.unit : 'ث'}`);
    for (const [p, ms] of Object.entries(byPage)) lines.push(`• ${p}: ${ms.join(' | ')}`);
    lines.push('');
  }
  if (!allClear) lines.push('مش هبعتلك تاني غير لو ظهرت مشكلة جديدة أو كله اتحل.');
  if (env.RUN_URL) lines.push(`📄 ${env.RUN_URL}`);

  await send(lines.join('\n'));

  // ---- نحفظ ----
  if (allClear) { st.since = null; st.sinceTxt = ''; }
  else if (!st.since) { st.since = Date.now(); st.sinceTxt = now; }
  st.resolvedSinceLast = [];
  save();
  console.log('اتبعتت رسالة.');
})().catch((e) => {
  console.error('فشل:', e.message);
  process.exit(1);
});
