// فحص شامل لمتجر السيف غاليري
// بيكتب تقرير report.json فيه كل المشاكل اللي لقاها + الأرقام، وnotify.js هو اللي بيقرر يبعت إيه
//
// 🔴 مشاكل خطيرة: صفحة مش بتفتح / خطأ سيرفر / مفيش منتجات / الإضافة للسلة واقفة / Cloudflare
// 🟠 مشاكل أداء وجودة: سيرفر بطيء / المحتوى بيتأخر / البنرات مش بتحمّل / البلوكات بتتأخر /
//    صور مكسورة / API بطيء أو بيرجع أخطاء / أخطاء JavaScript / طلبات فاشلة
const fs = require('fs');
const { test } = require('@playwright/test');

const BASE = process.env.SITE_URL || 'https://alsaifgallery.com/SA_ar';
const CATEGORY = process.env.CATEGORY_PATH || '/c-1372/thermoses-1.html';
const num = (k, d) => Number(process.env[k] || d);
const LIM = {
  ttfb: num('TTFB_WARN', 2.5),        // السيرفر ياخد قد إيه لحد ما يبدأ يرد
  content: num('CONTENT_WARN', 8),    // لحد ما المحتوى الأساسي يظهر للزبون
  load: num('LOAD_WARN', 15),         // لحد ما الصفحة تحمّل بالكامل
  blocks: num('BLOCKS_WARN', 20),     // لحد ما كل بلوكات الصفحة الرئيسية تكتمل بعد السكرول
  api: num('API_SLOW_WARN', 5),       // أي طلب API ياخد أكتر من كده
};
const OWN = /(^|\.)alsaifgallery\.com$/;
const PAGES = { home: 'الصفحة الرئيسية', category: 'صفحة القسم', product: 'صفحة المنتج', cart: 'صفحة السلة' };
const BROWSE = 'تصفح المنتجات 🛍️';
const CART = 'الإضافة للسلة 🛒';
const PERF = 'السرعة ⏱️';
const QUALITY = 'شكل الموقع 🖼️';
const TECH = 'السيرفر والـ API ⚙️';

test.setTimeout(240_000);

class Stop extends Error {}
let report, net, current;

const sec = (ms) => Math.round(ms / 100) / 10;
const short = (e) => String((e && e.message) || e).replace(/\u001b\[[0-9;]*m/g, '').split('\n')[0].slice(0, 160);
function issue(level, key, area, text) {
  if (!report.issues.some((i) => i.key === key)) report.issues.push({ level, key, area, text });
}
function metric(pid, name, value) {
  report.metrics.push({ page: PAGES[pid] || pid, name, value });
}

async function isCloudflare(page) {
  const title = await page.title().catch(() => '');
  const body = await page.locator('body').innerText({ timeout: 2000 }).catch(() => '');
  return /just a moment|attention required|checking your browser|cf-chl/i.test(title + ' ' + body.slice(0, 500));
}

// فتح صفحة + التأكد إنها فتحت من غير خطأ
async function openPage(page, url, pid, area) {
  current = area;
  const t0 = Date.now();
  let res;
  try {
    res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  } catch (e) {
    issue('critical', `open_${pid}`, area, `${PAGES[pid]} مفتحتش خالص خلال 60 ثانية (${short(e)})`);
    throw new Stop();
  }
  if (await isCloudflare(page)) {
    issue('critical', 'cloudflare', area, 'Cloudflare وقّف الفحص. غالباً مش عطل حقيقي، بس لو اتكرر كلّم اللي ماسك Cloudflare.');
    throw new Stop();
  }
  const status = res ? res.status() : 0;
  if (status >= 400) {
    issue('critical', `http_${pid}`, area, `${PAGES[pid]} رجعت خطأ ${status}`);
    throw new Stop();
  }
  return t0;
}

// بيستنى عنصر يظهر، ويرجع الوقت من أول فتح الصفحة (أو null لو مظهرش)
// (مهم: بندوّر على أول عنصر "ظاهر"، مش أول عنصر في الصفحة، لأن فيه عناصر مخفية عمداً زي نسخة الموبايل)
async function visibleAfter(locator, t0, timeoutMs) {
  try {
    await locator.filter({ visible: true }).first().waitFor({ state: 'visible', timeout: timeoutMs });
    return sec(Date.now() - t0);
  } catch {
    return null;
  }
}

// قياس سرعة الصفحة
async function measure(page, pid, t0, contentSec) {
  await page.waitForLoadState('load', { timeout: 30_000 }).catch(() => {});
  const nav = await page
    .evaluate(() => {
      const n = performance.getEntriesByType('navigation')[0];
      return n ? { ttfb: n.responseStart, load: n.loadEventEnd } : null;
    })
    .catch(() => null);
  const ttfb = nav ? sec(nav.ttfb) : null;
  const load = nav && nav.load > 0 ? sec(nav.load) : sec(Date.now() - t0);

  if (ttfb !== null) metric(pid, 'رد السيرفر', ttfb);
  if (contentSec !== null) metric(pid, 'ظهور المحتوى', contentSec);
  metric(pid, 'تحميل كامل', load);

  if (ttfb !== null && ttfb > LIM.ttfb)
    issue('warning', `slow_ttfb_${pid}`, PERF, `${PAGES[pid]}: السيرفر بطيء في الرد (${ttfb} ثانية، الحد ${LIM.ttfb})`);
  if (contentSec !== null && contentSec > LIM.content)
    issue('warning', `slow_content_${pid}`, PERF, `${PAGES[pid]}: المحتوى اتأخر في الظهور (${contentSec} ثانية، الحد ${LIM.content})`);
  if (load > LIM.load)
    issue('warning', `slow_load_${pid}`, PERF, `${PAGES[pid]}: الصفحة خدت وقت طويل لحد ما حمّلت بالكامل (${load} ثانية، الحد ${LIM.load})`);
}

// صور مكسورة (اتحمّلت وطلعت فاضية)
async function checkBrokenImages(page, pid) {
  const broken = await page
    .evaluate(() =>
      [...document.images]
        .filter((i) => i.complete && i.naturalWidth === 0 && i.currentSrc && i.getBoundingClientRect().width > 40)
        .map((i) => i.currentSrc)
    )
    .catch(() => []);
  if (broken.length) {
    const sample = decodeURIComponent(broken[0]).split('/').pop().slice(0, 60);
    issue('warning', `broken_images_${pid}`, QUALITY, `${PAGES[pid]}: ${broken.length} صورة مكسورة (مثال: ${sample})`);
  }
}

// البنرات اللي فوق في الصفحة اتحمّلت؟
async function checkBanners(page, pid, waitSec) {
  const pendingBanners = () =>
    page
      .evaluate(() => {
        const vh = innerHeight;
        return [...document.images].filter((i) => {
          const r = i.getBoundingClientRect();
          return r.top < vh * 1.5 && r.width > 200 && r.height > 40 && !(i.complete && i.naturalWidth > 0);
        }).length;
      })
      .catch(() => 0);
  const deadline = Date.now() + waitSec * 1000;
  let left = await pendingBanners();
  while (left > 0 && Date.now() < deadline) {
    await page.waitForTimeout(500);
    left = await pendingBanners();
  }
  if (left > 0) issue('warning', `banners_${pid}`, QUALITY, `${PAGES[pid]}: ${left} بنر فوق في الصفحة مش بيحمّل`);
}

// البلوكات (الأماكن الرمادية اللي بتستنى المحتوى) بتكتمل في قد إيه بعد السكرول
async function checkBlocks(page, pid) {
  const SKELETON = '[class*="animate-pulse"], [class*="skeleton"]';
  const t0 = Date.now();
  const height = await page.evaluate(() => document.body.scrollHeight).catch(() => 0);
  for (let y = 0; y < height; y += 700) {
    await page.evaluate((yy) => window.scrollTo(0, yy), y).catch(() => {});
    await page.waitForTimeout(300);
  }
  const deadline = t0 + LIM.blocks * 1000;
  let left = await page.locator(SKELETON).count().catch(() => 0);
  let flip = 0;
  while (left > 0 && Date.now() < deadline) {
    // بنحرك السكرول عشان أي بلوك مستني يظهر في الشاشة
    await page.evaluate((f) => window.scrollTo(0, document.body.scrollHeight * (f ? 0.5 : 1)), flip++ % 2).catch(() => {});
    await page.waitForTimeout(700);
    left = await page.locator(SKELETON).count().catch(() => 0);
  }
  metric(pid, 'اكتمال البلوكات', sec(Date.now() - t0));
  if (left > 0)
    issue('warning', `blocks_${pid}`, QUALITY, `${PAGES[pid]}: ${left} بلوك لسه مكملش تحميل بعد ${LIM.blocks} ثانية من السكرول`);
  await page.evaluate(() => window.scrollTo(0, 0)).catch(() => {});
}

test.beforeEach(async ({ page }) => {
  report = { issues: [], metrics: [], time: new Date().toISOString() };
  net = { serverErrors: [], api: [], apiErrors: [], failed: [], jsErrors: [] };
  current = BROWSE;

  // نافذة "تفضيلات الخصوصية" بتغطي الصفحة كلها وبتمنع الضغط على أي زرار.
  // أول ما تظهر بنقفلها بزرار Close (من غير ما نوافق على الكوكيز)، زي ما الزبون بيعمل.
  await page.addLocatorHandler(page.getByText('تفضيلات الخصوصية').first(), async () => {
    const closeBtn = page.getByRole('dialog').getByRole('button', { name: /close|إغلاق/i }).first();
    await closeBtn.click({ timeout: 5000 }).catch(() => page.keyboard.press('Escape'));
  });

  // هيدر سري (اختياري) لو اللي ماسك Cloudflare وافق يستثني الفحص
  if (process.env.MONITOR_KEY) {
    await page.route('**/*', (route) => {
      const req = route.request();
      if (OWN.test(new URL(req.url()).hostname)) {
        return route.continue({ headers: { ...req.headers(), 'x-monitor-key': process.env.MONITOR_KEY } });
      }
      return route.continue();
    });
  }

  // مراقبة كل الطلبات اللي الصفحة بتعملها
  const starts = new Map();
  page.on('request', (r) => starts.set(r, Date.now()));
  page.on('requestfinished', async (r) => {
    let host, path;
    try { const u = new URL(r.url()); host = u.hostname; path = u.pathname; } catch { return; }
    if (!OWN.test(host)) return;
    const d = sec(Date.now() - (starts.get(r) || Date.now()));
    const resp = await r.response().catch(() => null);
    const st = resp ? resp.status() : 0;
    const isApi = /graphql|\/api\//.test(r.url());
    let op = path;
    if (/graphql/.test(r.url())) {
      try { const b = JSON.parse(r.postData() || '{}'); op = b.operationName || (b.query || '').match(/\{\s*(\w+)/)?.[1] || 'graphql'; }
      catch { op = (decodeURIComponent(r.url()).match(/\{\s*(\w+)/) || [])[1] || 'graphql'; }
    }
    if (st >= 500) net.serverErrors.push(`${op} (${st})`);
    if (isApi) {
      net.api.push({ op, d });
      if (st === 200 && /graphql/.test(r.url())) {
        const body = await resp.text().catch(() => '');
        if (body.length < 3e6 && /"errors"\s*:\s*\[\s*\{/.test(body)) net.apiErrors.push(op);
      }
    }
  });
  page.on('requestfailed', (r) => {
    try {
      const u = new URL(r.url());
      const err = (r.failure() && r.failure().errorText) || '';
      if (OWN.test(u.hostname) && !/ERR_ABORTED|ERR_BLOCKED/.test(err)) net.failed.push(`${u.pathname.slice(0, 60)} (${err})`);
    } catch {}
  });
  page.on('pageerror', (e) => net.jsErrors.push(short(e)));
});

test.afterEach(async () => {
  // تلخيص مشاكل الشبكة والـ API
  if (net.serverErrors.length)
    issue('warning', 'server_errors', TECH, `السيرفر رجّع ${net.serverErrors.length} خطأ 5xx (مثال: ${net.serverErrors[0]})`);
  const slow = net.api.filter((a) => a.d > LIM.api).sort((a, b) => b.d - a.d);
  if (net.api.length) {
    const max = net.api.reduce((m, a) => (a.d > m.d ? a : m), net.api[0]);
    metric('api', 'أبطأ طلب API', max.d);
  }
  if (slow.length)
    issue('warning', 'slow_api', TECH, `${slow.length} طلب API بطيء (أبطأهم ${slow[0].op}: ${slow[0].d} ثانية، الحد ${LIM.api})`);
  // دول "ملاحظات" بس (info): بيظهروا في الـ log ومش بيبعتوا تنبيه،
  // لأن الموقع عنده منهم بشكل دايم ومش بيأثروا على الزبون
  if (net.apiErrors.length)
    issue('info', 'api_errors', TECH, `الـ API رجّع أخطاء في ${net.apiErrors.length} طلب (مثال: ${[...new Set(net.apiErrors)].slice(0, 3).join('، ')})`);
  if (net.failed.length)
    issue('info', 'failed_requests', TECH, `${net.failed.length} طلب من الموقع فشل (مثال: ${net.failed[0]})`);
  if (net.jsErrors.length)
    issue('info', 'js_errors', TECH, `${net.jsErrors.length} خطأ JavaScript في الصفحة (مثال: ${net.jsErrors[0]})`);

  fs.writeFileSync('report.json', JSON.stringify(report, null, 2));
  console.log('\n===== التقرير =====');
  for (const m of report.metrics) console.log(`⏱️ ${m.page} - ${m.name}: ${m.value} ثانية`);
  for (const i of report.issues) console.log(`${i.level === 'critical' ? '🔴' : i.level === 'warning' ? '🟠' : 'ℹ️'} ${i.text}`);
  if (!report.issues.length) console.log('✅ مفيش مشاكل');
});

test('فحص شامل للمتجر', async ({ page }) => {
  try {
    // ===== 1) الصفحة الرئيسية =====
    let t0 = await openPage(page, BASE, 'home', BROWSE);
    const homeContent = await visibleAfter(page.locator('a[href*="/p-"], main img'), t0, 45_000);
    if (homeContent === null) {
      issue('critical', 'empty_home', BROWSE, 'الصفحة الرئيسية فتحت بس مفيهاش منتجات ولا بنرات');
      throw new Stop();
    }
    await measure(page, 'home', t0, homeContent);
    await checkBanners(page, 'home', LIM.content);
    await checkBlocks(page, 'home');
    await checkBrokenImages(page, 'home');

    // ===== 2) صفحة القسم =====
    t0 = await openPage(page, BASE + CATEGORY, 'category', BROWSE);
    const products = page.locator('a[href*="/p-"]');
    const catContent = await visibleAfter(products, t0, 45_000);
    if (catContent === null) {
      issue('critical', 'empty_category', BROWSE, 'صفحة القسم فتحت بس مفيهاش منتجات');
      throw new Stop();
    }
    await measure(page, 'category', t0, catContent);
    await checkBrokenImages(page, 'category');
    const hrefs = [...new Set(await products.evaluateAll((els) => els.map((a) => a.href)))].slice(0, 3);

    // ===== 3) صفحة المنتج + الإضافة للسلة =====
    let added = false;
    for (const href of hrefs) {
      t0 = await openPage(page, href, 'product', BROWSE);
      const addBtn = page.getByRole('button', { name: 'أضف للسلة', exact: true });
      current = CART;
      const btnSec = await visibleAfter(addBtn, t0, 30_000);
      const visibleBtn = addBtn.filter({ visible: true }).first();
      if (btnSec === null || !(await visibleBtn.isEnabled().catch(() => false))) continue; // غالباً خلصان، جرب اللي بعده
      if (!report.metrics.some((m) => m.page === PAGES.product)) {
        await measure(page, 'product', t0, btnSec);
        await checkBrokenImages(page, 'product');
      }

      const c0 = Date.now();
      try {
        await visibleBtn.click({ timeout: 20_000 });
      } catch (e) {
        issue('critical', 'add_click', CART, `زرار "أضف للسلة" ظاهر بس مش بيتضغط خلال 20 ثانية (غالباً فيه نافذة أو حاجة مغطياه)`);
        throw new Stop();
      }
      const okSec = await visibleAfter(page.getByText('تم إضافته بنجاح'), c0, 30_000);
      if (okSec === null) {
        issue('critical', 'add_to_cart', CART, 'ضغطنا "أضف للسلة" ومظهرتش رسالة النجاح خلال 30 ثانية');
        throw new Stop();
      }
      metric('cart', 'الإضافة للسلة', okSec);
      if (okSec > LIM.content)
        issue('warning', 'slow_add_to_cart', PERF, `الإضافة للسلة بطيئة (${okSec} ثانية، الحد ${LIM.content})`);
      added = true;
      break;
    }
    if (!added) {
      issue('critical', 'no_add_button', CART, 'زرار "أضف للسلة" مش ظاهر أو مش شغال في أي منتج من أول 3');
      throw new Stop();
    }

    // ===== 4) صفحة السلة =====
    t0 = await openPage(page, BASE + '/cart', 'cart', CART);
    const cartSec = await visibleAfter(page.getByText('تفاصيل الطلب'), t0, 45_000);
    if (cartSec === null) {
      issue('critical', 'cart_empty', CART, 'صفحة السلة فتحت بس المنتج مش ظاهر فيها');
      throw new Stop();
    }
    await measure(page, 'cart', t0, cartSec);
  } catch (e) {
    if (!(e instanceof Stop)) issue('critical', 'unexpected', current, `حصل خطأ غير متوقع: ${short(e)}`);
  }

  // لو فيه مشكلة خطيرة نفشّل الفحص عشان يتعاد مرة تانية ونتأكد إنها مش غلطة عابرة
  const crit = report.issues.filter((i) => i.level === 'critical');
  if (crit.length) throw new Error(crit.map((i) => i.text).join(' | '));
});
