// فحص متجر السيف غاليري: تصفح المنتجات + الإضافة للسلة + قياس السرعة
// - لو فشل: بيكتب في failure.txt المشكلة فين بالظبط
// - في كل الأحوال: بيكتب وقت كل خطوة في timings.json عشان نعرف لو الموقع بطيء
const fs = require('fs');
const { test, expect } = require('@playwright/test');

const BASE = process.env.SITE_URL || 'https://alsaifgallery.com/SA_ar';
const CATEGORY = process.env.CATEGORY_PATH || '/c-1372/thermoses-1.html';

test.setTimeout(150_000);

// المرحلة اللي الفحص واقف فيها دلوقتي
let current = { area: '', step: '' };
function at(area, step) {
  current = { area, step };
}

// أوقات الخطوات
let timings = [];
async function timed(name, fn) {
  const start = Date.now();
  try {
    return await fn();
  } finally {
    const sec = Math.round((Date.now() - start) / 100) / 10;
    timings = timings.filter((t) => t.name !== name);
    timings.push({ name, sec });
    console.log(`⏱️ ${name}: ${sec} ثانية`);
  }
}

// هيدر سري (اختياري) لو اللي ماسك Cloudflare وافق يستثني الفحص
test.beforeEach(async ({ page }) => {
  current = { area: '', step: '' };
  timings = [];
  if (!process.env.MONITOR_KEY) return;
  const host = new URL(BASE).host;
  await page.route('**/*', (route) => {
    const req = route.request();
    if (new URL(req.url()).host === host) {
      return route.continue({ headers: { ...req.headers(), 'x-monitor-key': process.env.MONITOR_KEY } });
    }
    return route.continue();
  });
});

test.afterEach(async ({ page }, testInfo) => {
  // الأوقات بتتكتب دايماً (نجح أو فشل)
  fs.writeFileSync('timings.json', JSON.stringify(timings));

  if (testInfo.status === testInfo.expectedStatus) {
    try { fs.unlinkSync('failure.txt'); } catch {}
    return;
  }

  const url = page.url();
  const title = await page.title().catch(() => '');
  const bodyText = await page.locator('body').innerText({ timeout: 3000 }).catch(() => '');
  const isCloudflare =
    /just a moment|attention required|checking your browser|cf-chl/i.test(title + ' ' + bodyText.slice(0, 500));

  const raw = (testInfo.error && testInfo.error.message) || '';
  const tech = raw.replace(/\u001b\[[0-9;]*m/g, '').split('\n').map((s) => s.trim()).filter(Boolean)[0] || '';
  // بس لو الصفحة نفسها مفتحتش، مش لو عنصر معين اتأخر في الظهور
  const isTimeout = /page\.goto|net::ERR|ECONN|ENOTFOUND/i.test(raw);

  let lines;
  if (isCloudflare) {
    lines = [
      '⚠️ Cloudflare وقّف الفحص',
      'غالباً ده مش عطل حقيقي في الموقع، Cloudflare اعتبر الفحص بوت.',
      'لو اتكررت كتير، كلّم اللي ماسك Cloudflare يستثني الفحص.',
    ];
  } else {
    lines = [
      `🚨 المشكلة في: ${current.area || 'غير معروف'}`,
      `📍 الخطوة: ${current.step || 'غير معروفة'}`,
    ];
    if (isTimeout) lines.push('⏱️ الصفحة مفتحتش خالص في الوقت المسموح (الموقع واقع أو بطيء جداً)');
  }
  lines.push(`🔗 آخر صفحة: ${url}`);
  if (tech) lines.push(`🛠️ تفاصيل تقنية: ${tech.slice(0, 250)}`);

  fs.writeFileSync('failure.txt', lines.join('\n'));
});

async function open(page, url, errMsg) {
  const res = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  const status = res ? res.status() : 0;
  expect(status, `${errMsg} (كود ${status})`).toBeLessThan(400);
}

test('تصفح المنتجات والإضافة للسلة', async ({ page }) => {
  const BROWSE = 'تصفح المنتجات 🛍️';
  const CART = 'الإضافة للسلة 🛒';

  // ===== تصفح المنتجات =====
  // الوقت = لحد ما المحتوى يظهر فعلاً للزبون، مش بس لحد ما السيرفر يرد
  await timed('الصفحة الرئيسية', async () => {
    at(BROWSE, 'فتح الصفحة الرئيسية');
    await open(page, BASE, 'الصفحة الرئيسية رجعت خطأ');
    await expect(page.locator('a[href*="/p-"]').first(), 'الصفحة الرئيسية مفيهاش منتجات')
      .toBeVisible({ timeout: 45_000 });
  });

  const productLinks = page.locator('a[href*="/p-"]');
  await timed('صفحة القسم', async () => {
    at(BROWSE, 'فتح صفحة القسم وظهور المنتجات');
    await open(page, BASE + CATEGORY, 'صفحة القسم رجعت خطأ');
    await expect(productLinks.first(), 'صفحة القسم مفيهاش منتجات').toBeVisible({ timeout: 45_000 });
  });
  const hrefs = [...new Set(await productLinks.evaluateAll((els) => els.map((a) => a.href)))].slice(0, 3);

  // ===== الإضافة للسلة =====
  let added = false;
  for (const href of hrefs) {
    const addBtn = page.getByRole('button', { name: 'أضف للسلة', exact: true }).first();
    let ready = true;
    await timed('صفحة المنتج', async () => {
      at(BROWSE, 'فتح صفحة المنتج');
      await open(page, href, 'صفحة المنتج رجعت خطأ');
      at(CART, 'ظهور زرار "أضف للسلة"');
      try {
        await expect(addBtn).toBeEnabled({ timeout: 30_000 });
      } catch {
        ready = false; // المنتج غالباً خلصان، جرب اللي بعده
      }
    });
    if (!ready) continue;

    await timed('الإضافة للسلة', async () => {
      at(CART, 'الضغط على "أضف للسلة" وظهور رسالة النجاح');
      await addBtn.click();
      await expect(page.getByText('تم إضافته بنجاح').first(), 'مظهرتش رسالة النجاح')
        .toBeVisible({ timeout: 30_000 });
    });
    added = true;
    break;
  }
  at(CART, 'زرار "أضف للسلة" مش ظاهر أو مش شغال في أي منتج من أول 3');
  expect(added, 'زرار أضف للسلة مش شغال').toBe(true);

  await timed('صفحة السلة', async () => {
    at(CART, 'فتح صفحة السلة وظهور المنتج فيها');
    await open(page, BASE + '/cart', 'صفحة السلة رجعت خطأ');
    await expect(page.getByText('تفاصيل الطلب').first(), 'السلة فاضية رغم إن الإضافة نجحت')
      .toBeVisible({ timeout: 45_000 });
  });
});
