import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

const { chromium } = await import(process.argv[2] ? pathToFileURL(process.argv[2]).href : 'playwright');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const base = process.env.WORKOUT_TEST_URL ?? 'http://127.0.0.1:5173';
let checks = 0;
function check(value, message) { assert(value, message); checks++; }
try {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, permissions: ['clipboard-read', 'clipboard-write'] });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/home`);
  await page.locator('.tab-bar').waitFor();
  const fixture = await page.evaluate(async () => {
    const { db } = await import('/src/db/db.ts');
    const plan = (await db.trainingPlans.toArray())[0];
    let rangeCount = 0;
    plan.days = plan.days.map(day => ({ ...day, exercises: day.exercises.map((item, index) => {
      const repsMin = 8 + (index % 2); const repsMax = repsMin + 4; rangeCount++;
      return { ...item, repsMin, repsMax, referenceWeight: item.referenceWeight ?? 0, restSeconds: item.restSeconds ?? 60 };
    }) }));
    plan.name = '区间保真基线';
    await db.trainingPlans.put(plan);
    const day = plan.days.find(item => !item.isRestDay && item.exercises.length);
    const first = day.exercises.slice().sort((a, b) => a.order - b.order)[0];
    return { id: plan.id, dayId: day.id, exerciseId: first.id, firstSets: first.sets, expectedDays: plan.days, rangeCount };
  });
  check(fixture.rangeCount > 0, 'fixture contains ranged exercises');

  await page.goto(`${base}/workout/plans/${fixture.id}?day=${fixture.dayId}`);
  await page.getByRole('heading', { name: '编辑训练计划', exact: true }).waitFor();
  const summaries = page.locator('.plan-exercise-summary');
  check((await summaries.first().innerText()).includes('8–12 次'), 'F04 editor displays existing reps range');
  await page.getByRole('textbox', { name: '计划名称', exact: true }).fill('仅改名不修改参数');
  await page.getByRole('button', { name: '保存训练计划', exact: true }).click();
  await page.waitForURL('**/workout');
  const renamed = await page.evaluate(async id => { const { db } = await import('/src/db/db.ts'); return db.trainingPlans.get(id); }, fixture.id);
  check(renamed.name === '仅改名不修改参数', 'F04 rename persists');
  check(JSON.stringify(renamed.days) === JSON.stringify(fixture.expectedDays), 'F04 rename-only save preserves every reps range and all exercise parameters');
  const rangedAfterRename = renamed.days.flatMap(day => day.exercises).filter(item => item.repsMin !== item.repsMax).length;
  check(rangedAfterRename === fixture.rangeCount, 'F04 all existing ranges survive rename-only save');

  await page.goto(`${base}/workout/plans/${fixture.id}?day=${fixture.dayId}`);
  await page.getByRole('heading', { name: '编辑训练计划', exact: true }).waitFor();
  await summaries.first().click();
  const reps = page.getByRole('spinbutton', { name: '次数', exact: true });
  const repsMax = page.getByRole('spinbutton', { name: '次数上限', exact: true });
  check(await reps.inputValue() === '8' && await repsMax.inputValue() === '12', 'F04 range bounds populate independently');
  await reps.fill('10');
  check(await repsMax.inputValue() === '10', 'F04 explicitly editing count produces a fixed count');
  await summaries.first().click();
  check((await summaries.first().innerText()).includes(`${fixture.firstSets} 组 × 10 次`), 'F04 summary reflects explicit fixed count');
  await page.getByRole('button', { name: '保存训练计划', exact: true }).click();
  await page.waitForURL('**/workout');
  const fixed = await page.evaluate(async fixture => { const { db } = await import('/src/db/db.ts'); const plan = await db.trainingPlans.get(fixture.id); return { plan, target: plan.days.find(day => day.id === fixture.dayId).exercises.find(item => item.id === fixture.exerciseId) }; }, fixture);
  check(fixed.target.repsMin === 10 && fixed.target.repsMax === 10, 'F04 explicit fixed edit stores equal bounds');
  const expectedAfterFixed = structuredClone(fixture.expectedDays);
  expectedAfterFixed.find(day => day.id === fixture.dayId).exercises.find(item => item.id === fixture.exerciseId).repsMin = 10;
  expectedAfterFixed.find(day => day.id === fixture.dayId).exercises.find(item => item.id === fixture.exerciseId).repsMax = 10;
  check(JSON.stringify(fixed.plan.days) === JSON.stringify(expectedAfterFixed), 'F04 editing one exercise does not alter other ranges or parameters');

  await page.goto(`${base}/workout/plans/${fixture.id}?day=${fixture.dayId}`);
  await page.getByRole('heading', { name: '编辑训练计划', exact: true }).waitFor();
  await summaries.first().click();
  await repsMax.fill('15');
  await summaries.first().click();
  check((await summaries.first().innerText()).includes('10–15 次'), 'F04 explicit upper bound preserves a range');
  await page.getByRole('button', { name: '保存训练计划', exact: true }).click();
  await page.waitForURL('**/workout');
  const ranged = await page.evaluate(async fixture => { const { db } = await import('/src/db/db.ts'); const plan = await db.trainingPlans.get(fixture.id); return plan.days.find(day => day.id === fixture.dayId).exercises.find(item => item.id === fixture.exerciseId); }, fixture);
  check(ranged.repsMin === 10 && ranged.repsMax === 15, 'F04 explicit range edit saves both bounds');

  await page.goto(`${base}/workout/plans/${fixture.id}?day=${fixture.dayId}`);
  await page.getByRole('heading', { name: '编辑训练计划', exact: true }).waitFor();
  await summaries.first().click();
  await reps.fill('20'); await repsMax.fill('5');
  await page.getByRole('button', { name: '保存训练计划', exact: true }).click();
  await page.getByRole('status').filter({ hasText: '次数上限' }).waitFor();
  await page.waitForTimeout(100);
  const afterInvalid = await page.evaluate(async fixture => { const { db } = await import('/src/db/db.ts'); const plan = await db.trainingPlans.get(fixture.id); return plan.days.find(day => day.id === fixture.dayId).exercises.find(item => item.id === fixture.exerciseId); }, fixture);
  check(afterInvalid.repsMin === 10 && afterInvalid.repsMax === 15, 'F04 invalid range is rejected without changing stored plan');
  check(page.url().includes(`/workout/plans/${fixture.id}`), 'F04 invalid range keeps editor open');

  // Regression counterexample: multi-key, backspace, clear/retype, and paste must use the same derived range logic.
  await page.goto(`${base}/workout/plans/${fixture.id}?day=${fixture.dayId}`);
  await page.getByRole('heading', { name: '编辑训练计划', exact: true }).waitFor();
  await summaries.first().click();
  await reps.click(); await reps.press('Control+A'); await page.keyboard.type('12');
  check(await reps.inputValue() === '12' && await repsMax.inputValue() === '12', 'F04 multi-key input keeps both fixed bounds synchronized');
  await summaries.first().click();
  check((await summaries.first().innerText()).includes(`${fixture.firstSets} 组 × 12 次`), 'F04 multi-key fixed count is reflected before save');
  await page.getByRole('button', { name: '保存训练计划', exact: true }).click();
  await page.waitForURL('**/workout');
  let storedTarget = await page.evaluate(async fixture => { const { db } = await import('/src/db/db.ts'); const plan = await db.trainingPlans.get(fixture.id); return plan.days.find(day => day.id === fixture.dayId).exercises.find(item => item.id === fixture.exerciseId); }, fixture);
  check(storedTarget.repsMin === 12 && storedTarget.repsMax === 12, 'F04 multi-key fixed count saves successfully');

  await page.goto(`${base}/workout/plans/${fixture.id}?day=${fixture.dayId}`);
  await page.getByRole('heading', { name: '编辑训练计划', exact: true }).waitFor();
  await summaries.first().click();
  await reps.click(); await reps.press('Control+A'); await page.keyboard.type('15');
  await reps.press('Backspace');
  check(await reps.inputValue() === '1' && await repsMax.inputValue() === '1', 'F04 backspace keeps fixed bounds synchronized');
  await page.keyboard.type('8');
  check(await reps.inputValue() === '18' && await repsMax.inputValue() === '18', 'F04 retyping after backspace stays synchronized');
  await page.getByRole('button', { name: '保存训练计划', exact: true }).click();
  await page.waitForURL('**/workout');
  storedTarget = await page.evaluate(async fixture => { const { db } = await import('/src/db/db.ts'); const plan = await db.trainingPlans.get(fixture.id); return plan.days.find(day => day.id === fixture.dayId).exercises.find(item => item.id === fixture.exerciseId); }, fixture);
  check(storedTarget.repsMin === 18 && storedTarget.repsMax === 18, 'F04 backspace and retype save successfully');

  await page.goto(`${base}/workout/plans/${fixture.id}?day=${fixture.dayId}`);
  await page.getByRole('heading', { name: '编辑训练计划', exact: true }).waitFor();
  await summaries.first().click();
  await reps.click(); await reps.press('Control+A'); await reps.press('Backspace');
  check(await reps.inputValue() === '' && await repsMax.inputValue() === '', 'F04 clearing count clears the derived upper bound');
  await page.keyboard.type('9');
  check(await reps.inputValue() === '9' && await repsMax.inputValue() === '9', 'F04 clear and retype synchronizes fixed bounds');
  await page.getByRole('button', { name: '保存训练计划', exact: true }).click();
  await page.waitForURL('**/workout');
  storedTarget = await page.evaluate(async fixture => { const { db } = await import('/src/db/db.ts'); const plan = await db.trainingPlans.get(fixture.id); return plan.days.find(day => day.id === fixture.dayId).exercises.find(item => item.id === fixture.exerciseId); }, fixture);
  check(storedTarget.repsMin === 9 && storedTarget.repsMax === 9, 'F04 clear and retyped count saves successfully');

  await page.goto(`${base}/workout/plans/${fixture.id}?day=${fixture.dayId}`);
  await page.getByRole('heading', { name: '编辑训练计划', exact: true }).waitFor();
  await summaries.first().click();
  await page.evaluate(() => navigator.clipboard.writeText('11'));
  await reps.click(); await reps.press('Control+A'); await page.keyboard.press('Control+V');
  check(await reps.inputValue() === '11' && await repsMax.inputValue() === '11', 'F04 pasted count synchronizes fixed bounds');
  await page.getByRole('button', { name: '保存训练计划', exact: true }).click();
  await page.waitForURL('**/workout');
  storedTarget = await page.evaluate(async fixture => { const { db } = await import('/src/db/db.ts'); const plan = await db.trainingPlans.get(fixture.id); return plan.days.find(day => day.id === fixture.dayId).exercises.find(item => item.id === fixture.exerciseId); }, fixture);
  check(storedTarget.repsMin === 11 && storedTarget.repsMax === 11, 'F04 pasted count saves successfully');
  check(errors.length === 0, `F04 browser errors: ${errors.join(', ')}`);
  console.log(`Batch 1 plan checks passed: ${checks}`);
  await context.close();
} finally { await browser.close(); }
