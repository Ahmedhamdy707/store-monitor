// فحص متجر السيف غاليري: تصفح المنتجات + الإضافة للسلة
// لو الفحص فشل، بيكتب في ملف failure.txt المشكلة فين بالظبط عشان تتبعت على تيليجرام
const fs = require('fs');
const { test, expect } = require('@playwright/test');

const BASE = process.env.SITE_URL || 'https://alsaifgallery.com/SA_ar';
const CATEGORY = process.env.CATEGORY_PATH || '/c-1372/thermoses-1.html';

test.setTimeout(90_000);

// المرحلة اللي الفحص واقف فيها دلوقتي
let current = { area: '', step: '' };
function at(area, step) {
  current = { area, step };
}

// هيدر سري (اختياري) لو اللي ماسك Cloudflare وافق يستثني الفحص
test.beforeEach(async ({ page }) => {
  current = { area: '', step: '' };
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

// لو فشل: اكتب تقرير واضح
test.afterEach(async ({ page }, testInfo) => {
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
  const isTimeout = /timeout|net::ERR|ECONN|ENOTFOUND/i.test(raw);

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
    if (isTimeout) lines.push('⏱️ الصفحة مردّتش في الوقت المسموح (الموقع بطيء جداً أو واقع)');
  }
  lines.push(`🔗 آخر صفحة: ${url}`);
  if (tech) lines.push(`🛠️ تفاصيل تقنية: ${tech.slice(0, 250)}`);

  fs.writeFileSync('failure.txt', lines.join('\n'));
});

async function open(page, url, errMsg) {
  const res = await page.goto(url, { waitUntil: 'domcontentloaded' });
  const status = res ? res.status() : 0;
  expect(status, `${errMsg} (كود ${status})`).toBeLessThan(400);
}

test('تصفح المنتجات والإضافة للسلة', async ({ page }) => {
  const BROWSE = 'تصفح المنتجات 🛍️';
  const CART = 'الإضافة للسلة 🛒';

  // ===== تصفح المنتجات =====
  at(BROWSE, 'فتح الصفحة الرئيسية');
  await open(page, BASE, 'الصفحة الرئيسية رجعت خطأ');

  at(BROWSE, 'فتح صفحة القسم');
  await open(page, BASE + CATEGORY, 'صفحة القسم رجعت خطأ');

  at(BROWSE, 'ظهور المنتجات في صفحة القسم');
  const productLinks = page.locator('a[href*="/p-"]');
  await expect(productLinks.first(), 'صفحة القسم مفيهاش منتجات').toBeVisible({ timeout: 20_000 });
  const hrefs = [...new Set(await productLinks.evaluateAll((els) => els.map((a) => a.href)))].slice(0, 3);

  // ===== الإضافة للسلة =====
  let added = false;
  for (const href of hrefs) {
    at(BROWSE, 'فتح صفحة المنتج');
    await open(page, href, 'صفحة المنتج رجعت خطأ');

    at(CART, 'ظهور زرار "أضف للسلة"');
    const addBtn = page.getByRole('button', { name: 'أضف للسلة', exact: true }).first();
    try {
      await expect(addBtn).toBeEnabled({ timeout: 15_000 });
    } catch {
      continue; // المنتج غالباً خلصان، جرب اللي بعده
    }

    at(CART, 'الضغط على "أضف للسلة" وظهور رسالة النجاح');
    await addBtn.click();
    await expect(page.getByText('تم إضافته بنجاح').first(), 'مظهرتش رسالة النجاح')
      .toBeVisible({ timeout: 15_000 });
    added = true;
    break;
  }
  at(CART, 'زرار "أضف للسلة" مش ظاهر أو مش شغال في أي منتج من أول 3');
  expect(added, 'زرار أضف للسلة مش شغال').toBe(true);

  at(CART, 'فتح صفحة السلة');
  await open(page, BASE + '/cart', 'صفحة السلة رجعت خطأ');

  at(CART, 'المنتج ظاهر في السلة');
  await expect(page.getByText('تفاصيل الطلب').first(), 'السلة فاضية رغم إن الإضافة نجحت')
    .toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'إتمام الطلب' }).first(), 'زرار إتمام الطلب مش ظاهر')
    .toBeVisible();
});
