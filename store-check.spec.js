// فحص متجر السيف غاليري: تصفح المنتجات + الإضافة للسلة
const { test, expect } = require('@playwright/test');

const BASE = process.env.SITE_URL || 'https://alsaifgallery.com/SA_ar';
// قسم ثابت فيه منتجات كتير. لو اتشال في يوم، غيّره لأي قسم تاني
const CATEGORY = process.env.CATEGORY_PATH || '/c-1372/thermoses-1.html';

test.setTimeout(90_000);

// هيدر سري (اختياري) لو اللي ماسك Cloudflare وافق يستثني الفحص
test.beforeEach(async ({ page }) => {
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

test('تصفح المنتجات والإضافة للسلة', async ({ page }) => {
  // 1) الصفحة الرئيسية
  const home = await page.goto(BASE, { waitUntil: 'domcontentloaded' });
  expect(home.status(), 'الصفحة الرئيسية رجعت خطأ').toBeLessThan(400);

  // 2) صفحة القسم فيها منتجات
  const cat = await page.goto(BASE + CATEGORY, { waitUntil: 'domcontentloaded' });
  expect(cat.status(), 'صفحة القسم رجعت خطأ').toBeLessThan(400);
  const productLinks = page.locator('a[href*="/p-"]');
  await expect(productLinks.first(), 'صفحة القسم مفيهاش منتجات').toBeVisible({ timeout: 20_000 });

  // اجمع لينكات أول كام منتج (لو أول منتج خلصان نجرب اللي بعده)
  const hrefs = [...new Set(await productLinks.evaluateAll((els) => els.map((a) => a.href)))].slice(0, 3);

  // 3) افتح منتج واضغط "أضف للسلة"
  let added = false;
  for (const href of hrefs) {
    const res = await page.goto(href, { waitUntil: 'domcontentloaded' });
    expect(res.status(), `صفحة المنتج رجعت خطأ: ${href}`).toBeLessThan(400);

    const addBtn = page.getByRole('button', { name: 'أضف للسلة', exact: true }).first();
    try {
      await expect(addBtn).toBeEnabled({ timeout: 15_000 });
    } catch {
      continue; // المنتج غالباً خلصان، جرب اللي بعده
    }
    await addBtn.click();

    // 4) رسالة النجاح ظهرت
    await expect(
      page.getByText('تم إضافته بنجاح').first(),
      'ضغطنا أضف للسلة ومظهرتش رسالة النجاح'
    ).toBeVisible({ timeout: 15_000 });
    added = true;
    break;
  }
  expect(added, 'زرار "أضف للسلة" مش شغال في أي منتج من اللي جربناهم').toBe(true);

  // 5) المنتج موجود فعلاً في صفحة السلة
  const cart = await page.goto(BASE + '/cart', { waitUntil: 'domcontentloaded' });
  expect(cart.status(), 'صفحة السلة رجعت خطأ').toBeLessThan(400);
  // (مش بنعد لينكات المنتجات هنا لأن صفحة السلة فيها "الأكثر مبيعاً" حتى لو فاضية)
  await expect(page.getByText('تفاصيل الطلب').first(), 'السلة فاضية رغم إن الإضافة نجحت')
    .toBeVisible({ timeout: 20_000 });
  await expect(page.getByRole('button', { name: 'إتمام الطلب' }).first(), 'زرار إتمام الطلب مش ظاهر في السلة')
    .toBeVisible();
});
