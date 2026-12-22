import { AxeBuilder } from '@axe-core/playwright';
import { chromium, expect } from '@playwright/test';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import { once } from 'node:events';
import path from 'node:path';

process.env.NODE_ENV = 'test';
process.env.CORS_ORIGINS = 'http://127.0.0.1:15173,http://127.0.0.1:15174';
process.env.VITE_API_URL = 'http://127.0.0.1:15001/api/v1';
const { app, connectTestDb, closeTestDb, createCatalog, createUserAgent, PASSWORD } = await import('./tests/helpers/setup.js');
const replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
process.env.TEST_MONGO_URI = replica.getUri().split('?')[0];
const sites = [];
let api;
let browser;
try {
  await connectTestDb('browser');
  await createCatalog();
  const { user } = await createUserAgent({ email: 'buyer@example.com' });
  user.addresses.push({ fullName: 'Test Buyer', phone: '9876543210', line1: '1 Test Street', city: 'Pune',
    state: 'Maharashtra', postalCode: '411001', isDefault: true });
  await user.save();
  await createUserAgent({ email: 'merchant@example.com', role: 'admin', admin: true });
  api = app.listen(15001, '127.0.0.1');
  await once(api, 'listening');
  for (const [folder, port] of [['client', 15173], ['admin', 15174]]) {
    const { createServer } = await import('../' + folder + '/node_modules/vite/dist/node/index.js');
    const { default: tailwind } = await import('../' + folder + '/node_modules/tailwindcss/lib/index.js');
    const { default: config } = await import('../' + folder + '/tailwind.config.js');
    const content = config.content.map(pattern => path.resolve(folder, pattern).replaceAll('\\', '/'));
    const site = await createServer({ root: path.resolve(folder),
      css: { postcss: { plugins: [tailwind({ ...config, content })] } }, server: { port, host: '127.0.0.1', strictPort: true } });
    sites.push(site);
    await site.listen();
  }
  browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext();
  const page = await context.newPage();
  const violations = [];
  async function audit(view) {
    await page.evaluate(() => Promise.all(globalThis.document.getAnimations()
      .filter(animation => animation.effect?.getTiming().iterations !== Infinity)
      .map(animation => animation.finished.catch(() => {}))));
    const result = await new AxeBuilder({ page }).withTags(['wcag2a','wcag2aa','wcag21a','wcag21aa']).analyze();
    for (const issue of result.violations) {
      console.log(view, issue.impact, issue.id, issue.nodes.length, issue.nodes.map(n => n.target.join(' ').slice(-75)).join(' | '), issue.nodes[0].failureSummary.slice(0,170));
      violations.push({ view, impact: issue.impact, id: issue.id });
    }
  }
  page.setDefaultTimeout(10000);
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    return url.hostname === '127.0.0.1' ? route.continue() : route.abort();
  });
  const store = 'http://127.0.0.1:15173';
  const admin = 'http://127.0.0.1:15174';
  const button = name => page.getByRole('button', { name, exact: true });
  // Reach the control through normal tab order, without injecting focus.
  async function tabTo(target) {
    await expect(target).toBeVisible();
    for (let step = 0; step < 120; step++) {
      if (await target.evaluate(node => node === node.ownerDocument.activeElement)) {
        await expect(target).toBeInViewport();
        return;
      }
      await page.keyboard.press('Tab');
    }
    throw new Error('Keyboard could not reach ' + target);
  }
  async function activate(target) {
    await tabTo(target);
    await page.keyboard.press('Enter');
  }
  async function login(site, email) {
    await page.goto(site + '/login');
    await page.locator('#email').fill(email);
    await page.locator('#password').fill(PASSWORD);
    await activate(page.locator('button[type=submit]'));
    await page.waitForURL(url => url.pathname !== '/login');
  }
  await page.goto(store + '/register');
  await tabTo(page.locator('#name'));
  await page.locator('#name').fill('Test Registration');
  await page.keyboard.press('Tab');
  await expect(page.locator('#email')).toBeFocused();
  await page.locator('#email').fill('registration@example.com');
  await page.locator('#password').fill(PASSWORD);
  await page.locator('#confirm').fill(PASSWORD);
  await audit('registration');
  await activate(button('Create account'));
  await page.waitForURL(url => url.pathname !== '/register');
  await page.context().clearCookies();
  await login(store, 'buyer@example.com');
  await button('Ask ShopVerse Assistant').click();
  await button('Phone under 20000 with good camera').click();
  await expect(page.locator('#assistant-panel a').first()).toContainText('Samsung Galaxy M14 5G');
  await audit('assistant');
  await button('Close shopping assistant').click();
  await page.setViewportSize({ width: 768, height: 1024 });
  await page.goto(store + '/products');
  await checkDrawer(button('Filters'), 'Filters');
  await page.goto(store + '/search?q=phone%20under%2020000%20with%20camera');
  const result = page.getByText('Samsung Galaxy M14 5G', { exact: true }).first();
  await expect(result).toBeVisible();
  await audit('tablet search');
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth)).toBeLessThanOrEqual(768);
  await activate(page.getByRole('link', { name: /Samsung Galaxy M14 5G/ }).first());
  await page.waitForURL('**/product/*');
  await audit('detail');
  await activate(button('Add to wishlist').first());
  await expect(button('Remove from wishlist').first()).toBeVisible();
  const cart = page.waitForResponse(r => r.url().endsWith('/cart/items') && r.status() === 201);
  await activate(button('Add to cart').first());
  await cart;
  await page.goto(store + '/');
  await expect(page.getByRole('heading', { name: 'Recently viewed' })).toBeVisible();
  await page.getByLabel(/Personalize this homepage/).uncheck();
  await expect(page.getByRole('heading', { name: 'Recently viewed' })).toHaveCount(0);
  await page.goto(store + '/cart');
  await tabTo(button('Proceed to checkout'));
  await audit('tablet cart');
  await page.keyboard.press('Enter');
  await page.setViewportSize({ width: 1366, height: 820 });
  await button('Place order & pay').waitFor();
  await audit('checkout');
  await activate(button('Place order & pay'));
  await button('Simulate a failed payment').waitFor();
  const closePayment = button('Close dialog');
  await expect(closePayment).toBeFocused();
  await page.keyboard.press('Shift+Tab');
  await expect(button('Simulate a failed payment')).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(closePayment).toBeFocused();
  await audit('payment dialog');
  expect(await page.getByRole('dialog').ariaSnapshot()).toContain('Simulate a failed payment');
  await activate(button('Simulate a failed payment'));
  await page.waitForURL('**/orders/*');
  await activate(button(/^Pay /).first());
  await activate(page.getByRole('dialog').getByRole('button', { name: /^Pay / }));
  await expect(page.getByText(/Merchant update.*processing/)).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(page.getByLabel('Order progress')).toBeVisible();
  expect(await page.evaluate(() => globalThis.document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await expect(page.getByText('Payment successful. Your order is confirmed.')).toBeHidden({ timeout: 9000 });
  if (process.env.CAPTURE_UI) await page.screenshot({ path: 'docs/screenshots/17-mobile-order.png' });
  await audit('tracking');
  const progress = page.getByRole('list', { name: 'Order progress' });
  expect(await progress.ariaSnapshot()).toContain('Confirmed');
  await expect(progress.locator('[aria-current="step"]')).toContainText('Confirmed');
  await expect(page.locator('[aria-live="polite"]').filter({ hasText: /Merchant update/i })).toHaveCount(1);
  async function checkDrawer(opener, title) {
    await tabTo(opener);
    await page.keyboard.press('Enter');
    const drawer = page.getByRole('dialog', { name: title });
    await expect(drawer).toBeVisible();
    await page.keyboard.press('Shift+Tab');
    await expect(drawer.locator(':focus')).toHaveCount(1);
    await page.keyboard.press('Tab');
    await expect(drawer.locator(':focus')).toHaveCount(1);
    await page.keyboard.press('Escape');
    await expect(opener).toBeFocused();
  }
  await checkDrawer(button('Open menu'), 'Menu');
  const menu = page.getByRole('button', { name: /account menu/ });
  await menu.focus();
  await page.keyboard.press('Enter');
  await expect(menu).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Escape');
  await expect(menu).toBeFocused();
  await expect(menu).toHaveAttribute('aria-expanded', 'false');
  await activate(button('Cancel order'));
  await activate(page.getByRole('dialog').getByRole('button', { name: 'Cancel order' }));
  await expect(page.getByText('Test refund recorded.')).toBeVisible();
  console.log('Storefront flow passed');
  await page.setViewportSize({ width: 1366, height: 820 });
  await login(admin, 'merchant@example.com');
  await expect(page.getByRole('heading', { name: 'Dashboard', exact: true })).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await checkDrawer(button('Open navigation'), 'Admin navigation');
  await page.setViewportSize({ width: 1366, height: 820 });
  await page.goto(admin + '/orders');
  await expect(page.getByText('refunded', { exact: true }).first()).toBeVisible();
  if (process.env.CAPTURE_UI) await page.screenshot({ path: 'docs/screenshots/18-refund.png' });
  await page.locator('td a[href^="/orders/"]').first().click();
  const histories = page.getByRole('list', { name: 'Payment history' });
  await expect(histories).toHaveCount(2);
  await expect(histories.filter({ hasText: 'refunded' })).toContainText('paid');
  await expect(histories.filter({ hasText: 'failed' })).toHaveCount(1);
  await audit('admin payment history');
  await page.goto(admin + '/analytics');
  await expect(page.getByRole('heading', { name: 'Orders placed in this period' })).toBeVisible();
  await page.goto(admin + '/inventory');
  const input = page.getByLabel('Stock for Samsung Galaxy S23 Ultra');
  await input.fill('5');
  const saved = page.waitForResponse(r => r.url().endsWith('/stock') && r.status() === 200);
  await input.press('Enter');
  await saved;
  await page.reload();
  await expect(input).toHaveValue('5');
  await audit('inventory');
  expect(violations).toEqual([]);
  console.log('Admin flow passed', violations.length, 'accessibility findings');
} finally {
  await browser?.close();
  for (const site of sites) await site.close();
  api?.closeAllConnections();
  api?.close();
  await closeTestDb();
  await replica.stop();
}
