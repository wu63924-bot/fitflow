import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

const { chromium } = await import(process.argv[2] ? pathToFileURL(process.argv[2]).href : 'playwright');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const base = process.env.WORKOUT_TEST_URL ?? 'http://127.0.0.1:5173';
let checks = 0;
function check(value, message) { assert(value, message); checks++; }
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: 'Asia/Shanghai' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/home`);
  await page.locator('.tab-bar').waitFor();
  const dates = await page.evaluate(async () => {
    const { db } = await import('/src/db/db.ts');
    const { dateKey } = await import('/src/utils/format.ts');
    const today = dateKey(new Date());
    const rows = [];
    for (let offset = 364; offset >= 0; offset -= 1) {
      const date = new Date(`${today}T12:00:00`); date.setDate(date.getDate() - offset);
      const key = dateKey(date);
      rows.push({ date: key, weight: 60 + (364 - offset) * 0.02, height: 175 });
    }
    await db.bodyRecords.bulkPut(rows);
    return rows.map(row => row.date);
  });
  check(dates.length === 365, 'F07 fixture contains 365 dated points');
  await page.goto(`${base}/history?view=trends`);
  await page.getByRole('button', { name: '一年', exact: true }).click();
  const section = page.locator('.analytics-section').filter({ hasText: '体重与 7 日移动平均' });
  await section.locator('svg[aria-label="体重趋势"]').waitFor();
  const dots = section.locator('circle.analytics-dot');
  await page.waitForFunction(() => document.querySelectorAll('.analytics-section circle.analytics-dot').length === 365);
  check(await dots.count() === 365, 'F07 yearly chart draws all 365 points');
  const readout = section.locator('.analytics-chart-readout');
  async function tapIndex(index) {
    await section.scrollIntoViewIfNeeded();
    const box = await dots.nth(index).boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForFunction(expected => {
      const text = document.querySelector('.analytics-section .analytics-chart-readout')?.textContent ?? '';
      return text.includes(expected);
    }, dates[index]);
  }
  await tapIndex(275);
  check((await readout.innerText()).startsWith(dates[275]), 'F07 touching a 365-point target reads its own date');
  await tapIndex(0);
  check((await readout.innerText()).startsWith(dates[0]), 'F07 left endpoint selects its own date');
  await tapIndex(364);
  check((await readout.innerText()).startsWith(dates[364]), 'F07 right endpoint selects its own date');
  await section.scrollIntoViewIfNeeded();
  const box100 = await dots.nth(100).boundingBox();
  const box101 = await dots.nth(101).boundingBox();
  const midpointX = (box100.x + box100.width / 2) + (box101.x + box101.width / 2 - box100.x - box100.width / 2) * 0.25;
  const midpointY = box100.y + box100.height / 2;
  await page.touchscreen.tap(midpointX, midpointY);
  await page.waitForFunction(expected => (document.querySelector('.analytics-section .analytics-chart-readout')?.textContent ?? '').includes(expected), dates[100]);
  check((await readout.innerText()).startsWith(dates[100]), 'F07 touch between points selects the nearest date');
  await section.locator('select.analytics-date-select').selectOption('42');
  check((await readout.innerText()).startsWith(dates[42]), 'F07 accessible date selector still reads the chosen date');
  const fifth = section.locator('svg g[role=button]').nth(5);
  await fifth.focus();
  await page.keyboard.press('Enter');
  check((await readout.innerText()).startsWith(dates[5]), 'F07 keyboard selection remains available');
  await page.setViewportSize({ width: 320, height: 700 });
  await tapIndex(200);
  check((await readout.innerText()).startsWith(dates[200]), 'F07 nearest-point touch remains correct after responsive resize');
  check(errors.length === 0, `F07 browser errors: ${errors.join(', ')}`);
  console.log(`Batch 1 chart checks passed: ${checks}`);
  await context.close();
} finally { await browser.close(); }
