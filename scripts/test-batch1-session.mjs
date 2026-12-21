import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

const { chromium } = await import(process.argv[2] ? pathToFileURL(process.argv[2]).href : 'playwright');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const base = process.env.WORKOUT_TEST_URL ?? 'http://127.0.0.1:5173';
let checks = 0;
function check(value, message) { assert(value, message); checks++; }
async function openPage() {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, timezoneId: 'Asia/Shanghai' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/home`);
  await page.locator('.tab-bar').waitFor();
  return { context, page, errors };
}
function session(id, startedAt, exercises, extra = {}) {
  return { id, sessionId: id, planId: 'plan-test', workoutDayId: 'day-test', planName: '批次一验收', workoutDayName: '边界验收训练', startedAt, status: 'in_progress', currentExerciseIndex: 0, exercises, ...extra };
}
function exercise(id, sets, extra = {}) {
  return { id, exerciseId: 'bench-press', name: '卧推', muscle: '胸', category: '其他', restSeconds: 60, skipped: false, sets, ...extra };
}
async function put(page, sessions, schedules = []) {
  await page.evaluate(async ({ sessions, schedules }) => {
    const { db } = await import('/src/db/db.ts');
    await db.transaction('rw', [db.workoutSessions, db.dailySchedules], async () => {
      await db.workoutSessions.bulkPut(sessions);
      await db.dailySchedules.bulkPut(schedules);
    });
  }, { sessions, schedules });
}

try {
  // F01: uncommitted input survives reload; save/complete clears the draft; invalid values never overwrite stored data.
  {
    const { context, page, errors } = await openPage();
    const now = Date.now();
    const draft = session('draft-test', now - 60000, [exercise('ex-1', [
      { id: 'set-1', weight: 40, reps: 8, completed: false },
      { id: 'set-2', weight: 30, reps: 10, completed: false }
    ])]);
    await put(page, [draft]);
    await page.goto(`${base}/workout/session/draft-test`);
    const weight = page.getByRole('textbox', { name: '重量（公斤）', exact: true }).first();
    const reps = page.getByRole('spinbutton', { name: '次数', exact: true }).first();
    await weight.fill('55'); await reps.fill('9');
    await page.waitForFunction(() => JSON.parse(localStorage.getItem('fitflow.workoutDraft.v1.draft-test') ?? '{}')['set-1']?.weight === '55');
    await page.reload();
    await page.waitForFunction(() => document.querySelector('.set-input')?.value === '55');
    check(await weight.inputValue() === '55', 'F01 restored uncommitted weight after reload');
    check(await reps.inputValue() === '9', 'F01 restored uncommitted reps after reload');
    check((await page.locator('.session-summary').innerText()).includes('未提交输入已保存在本机'), 'F01 shows local draft status');
    await page.getByLabel('卧推更多操作').click();
    await page.getByRole('button', { name: '保存组数据', exact: true }).click();
    await page.getByRole('status').filter({ hasText: '组数据已保存' }).waitFor();
    const saved = await page.evaluate(async () => {
      const { db } = await import('/src/db/db.ts');
      return { record: await db.workoutSessions.get('draft-test'), draft: localStorage.getItem('fitflow.workoutDraft.v1.draft-test') };
    });
    check(saved.record.exercises[0].sets[0].weight === 55 && saved.record.exercises[0].sets[0].reps === 9, 'F01 save commits draft values');
    check(saved.draft === null, 'F01 save removes local draft');
    await page.evaluate(() => localStorage.setItem('fitflow.workoutDraft.v1.draft-test', JSON.stringify({ 'set-2': { weight: 'abc', reps: '-1' } })));
    await page.reload();
    await page.waitForFunction(() => document.querySelectorAll('.set-input')[2]?.value === '30');
    check(await page.getByRole('textbox', { name: '重量（公斤）', exact: true }).nth(1).inputValue() === '30', 'F01 invalid stored draft does not replace saved weight');
    await page.getByRole('textbox', { name: '重量（公斤）', exact: true }).nth(1).fill('66');
    await page.getByRole('spinbutton', { name: '次数', exact: true }).nth(1).fill('11');
    await page.getByRole('button', { name: '标记完成组', exact: true }).nth(1).click();
    await page.waitForFunction(async () => { const { db } = await import('/src/db/db.ts'); return (await db.workoutSessions.get('draft-test'))?.exercises[0].sets[1].completed === true; });
    check(await page.evaluate(() => localStorage.getItem('fitflow.workoutDraft.v1.draft-test')) === null, 'F01 completing a set clears its local draft');
    check(errors.length === 0, `F01 browser errors: ${errors.join(', ')}`);
    await context.close();
  }

  // F02: stale sessions stay in progress; explicit save completes; discard removes only the unfinished record and unblocks new training.
  {
    const { context, page, errors } = await openPage();
    const now = Date.now();
    const staleStart = now - 26 * 60 * 60 * 1000;
    const previousDate = await page.evaluate(async startedAt => { const { dateKey } = await import('/src/utils/format.ts'); return dateKey(new Date(startedAt)); }, staleStart);
    const stale = session('stale-end', staleStart, [exercise('stale-ex', [{ id: 'stale-set', weight: 40, reps: 8, completed: true }])]);
    await put(page, [stale], [{ id: previousDate, date: previousDate, type: 'strength', status: 'in_progress', workoutSessionId: 'stale-end', createdAt: staleStart, updatedAt: staleStart }]);
    const read = await page.evaluate(async () => {
      const repo = await import('/src/repositories/workoutRepository.ts');
      const { db } = await import('/src/db/db.ts');
      const session = await repo.getWorkoutSession('stale-end');
      await repo.getInProgressSession();
      await repo.listWorkoutSessions();
      return { session, schedule: await db.dailySchedules.get(session?.startedAt ? (await import('/src/utils/format.ts')).dateKey(new Date(session.startedAt)) : '') };
    });
    check(read.session.status === 'in_progress' && read.session.endedAt === undefined, 'F02 reading across days leaves session in progress');
    check(read.schedule.status === 'in_progress', 'F02 reading across days does not complete schedule');
    await page.reload();
    await page.locator('.mini-workout-glass').getByText('训练待处理', { exact: true }).waitFor();
    await page.getByRole('link', { name: '处理训练', exact: true }).click();
    await page.getByRole('heading', { name: '上一天的训练尚未结束', exact: true }).waitFor();
    check(await page.locator('.simple-sets').count() === 0, 'F02 stale session shows explicit resolution instead of normal editing');
    const explicitButton = page.getByRole('button', { name: '结束并保存', exact: true });
    check(await explicitButton.isEnabled(), 'F02 explicit completion available when valid content exists');
    await explicitButton.click();
    await page.getByRole('heading', { name: '训练完成', exact: true }).waitFor();
    const ended = await page.evaluate(async () => { const { db } = await import('/src/db/db.ts'); return db.workoutSessions.get('stale-end'); });
    check(ended.status === 'completed' && ended.endedAt >= staleStart, 'F02 explicit save completes with a real end time');
    check(errors.length === 0, `F02 explicit-save browser errors: ${errors.join(', ')}`);
    await context.close();

    const discardRun = await openPage();
    const discardPage = discardRun.page;
    const staleTwoStart = now - 50 * 60 * 60 * 1000;
    const staleTwoDate = await discardPage.evaluate(async startedAt => { const { dateKey } = await import('/src/utils/format.ts'); return dateKey(new Date(startedAt)); }, staleTwoStart);
    await put(discardPage, [session('stale-discard', staleTwoStart, [exercise('discard-ex', [{ id: 'discard-set', weight: 20, reps: 5, completed: true }])])], [{ id: staleTwoDate, date: staleTwoDate, type: 'strength', status: 'in_progress', workoutSessionId: 'stale-discard', createdAt: staleTwoStart, updatedAt: staleTwoStart }]);
    await discardPage.goto(`${base}/home`);
    await discardPage.getByRole('link', { name: '处理训练', exact: true }).click();
    await discardPage.getByRole('heading', { name: '上一天的训练尚未结束', exact: true }).waitFor();
    discardPage.once('dialog', dialog => dialog.accept());
    await discardPage.getByRole('button', { name: '放弃本次训练', exact: true }).click();
    await discardPage.waitForURL('**/workout');
    const discarded = await discardPage.evaluate(async ({ date }) => { const { db } = await import('/src/db/db.ts'); return { session: await db.workoutSessions.get('stale-discard'), schedule: await db.dailySchedules.get(date) }; }, { date: staleTwoDate });
    check(discarded.session === undefined && discarded.schedule === undefined, 'F02 discard removes unfinished record and unlocks schedule');
    const fresh = await discardPage.evaluate(async () => {
      const { db } = await import('/src/db/db.ts');
      const { startWorkout } = await import('/src/services/workoutService.ts');
      const settings = await db.settings.get('app');
      const plan = await db.trainingPlans.get(settings.activePlanId);
      const day = plan.days.find(item => !item.isRestDay && item.exercises.length);
      return startWorkout(plan.id, day.id);
    });
    check(fresh?.status === 'in_progress' && fresh.id !== 'stale-discard', 'F02 discard does not block a normal new workout');
    check(discardRun.errors.length === 0, `F02 discard browser errors: ${discardRun.errors.join(', ')}`);
    await discardRun.context.close();
  }

  // F03/F06: unified capacity, skip exclusion, zero-content rejection, and separate completion eligibility for bodyweight/cardio.
  {
    const { context, page, errors } = await openPage();
    const now = Date.now();
    await put(page, [session('zero-test', now - 60000, [])]);
    await page.goto(`${base}/workout/session/zero-test`);
    await page.getByRole('button', { name: '结束训练', exact: true }).click();
    await page.getByRole('status').filter({ hasText: '尚无有效完成组' }).waitFor();
    const zero = await page.evaluate(async () => { const { db } = await import('/src/db/db.ts'); return db.workoutSessions.get('zero-test'); });
    check(zero.status === 'in_progress' && zero.endedAt === undefined, 'F06 zero-content workout cannot complete');
    const rules = await page.evaluate(async () => {
      const metrics = await import('/src/services/analytics.ts');
      const base = exercise => ({ exercises: [exercise] });
      const bodyweight = rulesExercise('其他', 0, 10, true);
      const cardio = rulesExercise('有氧', 0, 1, true);
      const other = rulesExercise('其他', 20, 8, true);
      const empty = base({ category: '其他', skipped: false, sets: [{ weight: 0, reps: 10, completed: false }] });
      return {
        bodyweight: metrics.hasCompletedWorkoutContent(base(bodyweight)),
        cardio: metrics.hasCompletedWorkoutContent(base(cardio)),
        other: metrics.hasCompletedWorkoutContent(base(other)),
        empty: metrics.hasCompletedWorkoutContent(empty),
        cardioVolume: metrics.getVolumeSets(cardio).length,
        bodyweightVolume: metrics.getVolumeSets(bodyweight).length
      };
      function rulesExercise(category, weight, reps, completed) { return { category, skipped: false, sets: [{ weight, reps, completed }] }; }
    });
    check(rules.bodyweight && rules.cardio && rules.other && !rules.empty, 'F03/F06 completion eligibility accepts bodyweight/cardio/other and rejects no completed content');
    check(rules.cardioVolume === 0 && rules.bodyweightVolume === 1, 'F03 capacity qualification stays separate from completion eligibility');
    await put(page, [session('bodyweight-complete', now - 30000, [exercise('bw-ex', [{ id: 'bw-set', weight: 0, reps: 12, completed: true }], { category: '其他' })])]);
    await page.goto(`${base}/workout/session/bodyweight-complete`);
    await page.getByRole('button', { name: '结束训练', exact: true }).click();
    await page.getByRole('heading', { name: '训练完成', exact: true }).waitFor();
    const bodyweight = await page.evaluate(async () => { const { db } = await import('/src/db/db.ts'); return db.workoutSessions.get('bodyweight-complete'); });
    check(bodyweight.status === 'completed', 'F06 self-weight workout can complete normally');
    const cardioCompleted = await page.evaluate(async now => {
      const { db } = await import('/src/db/db.ts');
      const { completeWorkoutSession } = await import('/src/services/workoutService.ts');
      const s = { id: 'cardio-complete', sessionId: 'cardio-complete', planId: 'p', workoutDayId: 'd', planName: '类型验收', workoutDayName: '有氧验收', startedAt: now, status: 'in_progress', currentExerciseIndex: 0, exercises: [{ id: 'cardio-ex', exerciseId: 'cardio', name: '快走', muscle: '核心', category: '有氧', restSeconds: 30, skipped: false, sets: [{ id: 'cardio-set', weight: 0, reps: 1, completed: true }] }] };
      await db.workoutSessions.put(s);
      return completeWorkoutSession('cardio-complete');
    }, now);
    check(cardioCompleted.status === 'completed', 'F06 cardio workout can complete without being treated as zero volume');

    await put(page, [session('skip-test', now - 120000, [exercise('skip-ex', [
      { id: 'skip-set-1', weight: 40, reps: 8, completed: true, completedAt: now - 100000 },
      { id: 'skip-set-2', weight: 40, reps: 8, completed: false }
    ], { exerciseId: 'bench', name: '卧推' })])]);
    await page.goto(`${base}/workout/session/skip-test`);
    await page.locator('.session-summary').filter({ hasText: '已完成 1/2 组' }).waitFor();
    check(true, 'F03 execution denominator includes skipped-remaining set instead of showing 1/0');
    await page.getByLabel('卧推更多操作').click();
    await page.getByRole('button', { name: '跳过动作', exact: true }).click();
    await page.waitForFunction(async () => { const { db } = await import('/src/db/db.ts'); return (await db.workoutSessions.get('skip-test'))?.exercises[0].skipped === true; });
    check((await page.locator('.session-summary').innerText()).includes('已完成 1/2 组'), 'F03 skipping retains consistent execution progress');
    await page.getByRole('button', { name: '结束训练', exact: true }).click();
    await page.getByRole('heading', { name: '训练完成', exact: true }).waitFor();
    const reportValues = await page.locator('.report-stats .report-value').allInnerTexts();
    check(reportValues[1] === '1' && reportValues[2] === '0', 'F03 report and trend use the same skip-excluded volume');
    const trendVolume = await page.evaluate(async () => {
      const { db } = await import('/src/db/db.ts');
      const { calculateAnalytics } = await import('/src/services/analytics.ts');
      const s = await db.workoutSessions.get('skip-test');
      return calculateAnalytics({ sessions: [s], schedules: [], weights: [], meals: [], exercises: [], target: { calories: 0, protein: 0, carbs: 0, fat: 0 } }, 7).volume;
    });
    check(trendVolume === 0, 'F03 trend capacity matches report after skipping remaining action');
    check(errors.length === 0, `F03/F06 browser errors: ${errors.join(', ')}`);
    await context.close();
  }

  // F21: adding a temporary exercise and a concurrent transactional edit do not overwrite each other.
  {
    const { context, page, errors } = await openPage();
    const now = Date.now();
    await put(page, [session('atomic-test', now - 60000, [exercise('atomic-ex', [{ id: 'atomic-set', weight: 20, reps: 8, completed: false }], { exerciseId: 'alias-bench', name: '别名卧推' })])]);
    const result = await page.evaluate(async () => {
      const { addExerciseToWorkout } = await import('/src/services/workoutService.ts');
      const { mutateWorkoutSession } = await import('/src/repositories/workoutRepository.ts');
      const { db } = await import('/src/db/db.ts');
      const planned = { id: 'planned-temp-atomic', exerciseId: 'squat', order: 1, sets: 1, repsMin: 10, repsMax: 10, referenceWeight: 20, restSeconds: 45 };
      const adding = addExerciseToWorkout('atomic-test', planned);
      const changing = mutateWorkoutSession('atomic-test', current => { current.exercises[0].restSeconds = 77; current.exercises[0].sets[0].reps = 12; });
      await Promise.all([adding, changing]);
      return db.workoutSessions.get('atomic-test');
    });
    check(result.exercises.length === 2, 'F21 temporary exercise survives concurrent update');
    check(result.exercises[0].restSeconds === 77 && result.exercises[0].sets[0].reps === 12, 'F21 concurrent transactional edit survives temporary exercise write');
    check(errors.length === 0, `F21 browser errors: ${errors.join(', ')}`);
    await context.close();
  }

  console.log(`Batch 1 workout/session checks passed: ${checks}`);
} finally { await browser.close(); }
