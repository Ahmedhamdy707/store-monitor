// بيقرا report.json اللي الفحص كتبه، ويقارنه باللي اتبعت قبل كده، ويبعت على تيليجرام بس لما حاجة تتغير
// - مشكلة خطيرة جديدة: يبعت فوراً
// - مشكلة أداء/جودة جديدة: يبعت لو اتكررت SLOW_CONFIRM_RUNS مرات ورا بعض (عشان البطء اللحظي ميزعجكش)
// - المشاكل اتحلت كلها: يبعت "رجع طبيعي"
// كمان بيفحص شهادة SSL بتاعة الموقع
const fs = require('fs');
const tls = require('tls');

const env = process.env;
const TOKEN = (env.TG_TOKEN || '').replace(/\s/g, '');
const CHAT = (env.TG_CHAT_ID || '').replace(/\s/g, '');
const CONFIRM = Number(env.SLOW_CONFIRM_RUNS || 2);
const SITE = env.SITE_URL || 'https://alsaifgallery.com/SA_ar';
const STATE_FILE = 'state/state.json';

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
  const host = new URL(SITE).hostname;
  const days = await sslDaysLeft(host);
  if (days !== null) {
    report.metrics.push({ page: 'شهادة SSL', name: 'باقي على انتهائها', value: days, unit: 'يوم' });
    if (days < 0) report.issues.push({ level: 'critical', key: 'ssl_expired', area: 'الأمان 🔒', text: 'شهادة SSL انتهت! الزباين هيشوفوا تحذير إن الموقع مش آمن' });
    else if (days < 14) report.issues.push({ level: 'warning', key: 'ssl_expiring', area: 'الأمان 🔒', text: `شهادة SSL هتنتهي خلال ${days} يوم` });
  }

  const issues = report.issues;
  const level = issues.some((i) => i.level === 'critical') ? 'critical' : issues.length ? 'warning' : 'ok';
  const sig = issues.map((i) => i.key).sort().join('|');

  // ---- الحالة السابقة ----
  fs.mkdirSync('state', { recursive: true });
  let st = { notifiedSig: '', notifiedIssues: [], since: null, sinceTxt: '', pendingSig: '', pendingCount: 0 };
  try { st = { ...st, ...JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')) }; } catch {}
  const save = () => fs.writeFileSync(STATE_FILE, JSON.stringify(st, null, 2));

  console.log(`الحالة: ${level} | المشاكل: ${sig || 'مفيش'} | آخر اللي اتبعت: ${st.notifiedSig || 'مفيش'}`);

  if (sig === st.notifiedSig) {
    st.pendingSig = ''; st.pendingCount = 0; save();
    console.log('مفيش تغيير عن آخر رسالة، مش هنبعت.');
    return;
  }

  // المشاكل الخطيرة بتتبعت فوراً، الباقي لازم يتكرر
  if (level !== 'critical') {
    if (st.pendingSig === sig) st.pendingCount++;
    else { st.pendingSig = sig; st.pendingCount = 1; }
    if (st.pendingCount < CONFIRM) {
      save();
      console.log(`تغيير مستني يتأكد (${st.pendingCount} من ${CONFIRM})`);
      return;
    }
  }

  // ---- الرسالة ----
  const prevKeys = new Set(st.notifiedIssues.map((i) => i.key));
  const curKeys = new Set(issues.map((i) => i.key));
  const resolved = st.notifiedIssues.filter((i) => !curKeys.has(i.key));
  const lines = [];
  const now = nowTxt();

  if (level === 'ok') {
    const mins = st.since ? Math.round((Date.now() - st.since) / 60000) : null;
    lines.push('✅ الموقع رجع طبيعي - السيف غاليري', `🕒 ${now}`, '');
    if (mins !== null) lines.push(`المشاكل فضلت حوالي ${mins} دقيقة (من ${st.sinceTxt}).`, '');
  } else {
    lines.push(level === 'critical' ? '🔴 مشكلة خطيرة في الموقع - السيف غاليري' : '🟠 الموقع فيه مشاكل - السيف غاليري', `🕒 ${now}`, '');
    const sorted = [...issues].sort((a, b) => (a.level === b.level ? 0 : a.level === 'critical' ? -1 : 1));
    for (const i of sorted) {
      const icon = i.level === 'critical' ? '🔴' : '🟠';
      const isNew = st.notifiedSig && !prevKeys.has(i.key) ? ' 🆕' : '';
      lines.push(`${icon} ${i.area}: ${i.text}${isNew}`);
    }
    lines.push('');
  }

  if (resolved.length) {
    lines.push('✔️ اتحلت:');
    for (const i of resolved) lines.push(`• ${i.text}`);
    lines.push('');
  }

  if (report.metrics.length) {
    lines.push('📊 الأرقام:');
    const byPage = {};
    for (const m of report.metrics) (byPage[m.page] = byPage[m.page] || []).push(`${m.name} ${m.value}${m.unit ? ' ' + m.unit : 'ث'}`);
    for (const [p, ms] of Object.entries(byPage)) lines.push(`• ${p}: ${ms.join(' | ')}`);
    lines.push('');
  }

  if (level !== 'ok') lines.push('مش هبعتلك تاني غير لو حاجة اتغيرت.');
  if (env.RUN_URL) lines.push(`📄 ${env.RUN_URL}`);

  await send(lines.join('\n'));

  // ---- نحفظ اللي اتبعت ----
  if (level === 'ok') { st.since = null; st.sinceTxt = ''; }
  else if (!st.notifiedSig) { st.since = Date.now(); st.sinceTxt = now; }
  st.notifiedSig = sig;
  st.notifiedIssues = issues.map(({ key, text }) => ({ key, text }));
  st.pendingSig = ''; st.pendingCount = 0;
  save();
  console.log('اتبعتت رسالة.');
})().catch((e) => {
  console.error('فشل:', e.message);
  process.exit(1);
});
