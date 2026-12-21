import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';

const { chromium } = await import(process.argv[2] ? pathToFileURL(process.argv[2]).href : 'playwright');
const browser = await chromium.launch({ channel: 'chrome', headless: true });
const base = process.env.WORKOUT_TEST_URL ?? 'http://127.0.0.1:5173';
let checks = 0;
function check(value, message) { assert(value, message); checks++; }
async function pageWithData() {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(`${base}/home`);
  await page.locator('.tab-bar').waitFor();
  return { context, page, errors };
}
try {
  const { context, page, errors } = await pageWithData();
  const exported = await page.evaluate(async () => (await import('/src/services/backupService.ts')).createBackup());
  check(exported.version === 3 && Array.isArray(exported.data.trainingPlans), 'F05 fixture exports backup version 3');
  const validation = await page.evaluate(async exported => {
    const service = await import('/src/services/backupService.ts');
    const valid = service.parseBackup(JSON.stringify(exported));
    const malformedExercises = structuredClone(exported); malformedExercises.data.trainingPlans[0].days[0].exercises[0] = {};
    const missingSets = structuredClone(exported); missingSets.data.trainingPlans[0].days[0].exercises[0].sets = 'bad';
    const badReps = structuredClone(exported); badReps.data.trainingPlans[0].days[0].exercises[0].repsMin = 0;
    const badScheduleRef = { ...structuredClone(exported), data: { ...structuredClone(exported.data), dailySchedules: [{ id: '2026-01-01', date: '2026-01-01', type: 'strength', status: 'planned', workoutSessionId: 'missing-session', workoutTemplate: { planName: 'x', workoutDayName: 'y', exercises: [] }, createdAt: 1, updatedAt: 1 }] } };
    const badSettings = structuredClone(exported); badSettings.data.settings.activePlanId = 'missing-plan';
    const largeBody = structuredClone(exported); largeBody.data.bodyRecords = [{ date: '2026-12-20', weight: 2000, height: 400 }];
    const invalidBody = structuredClone(exported); invalidBody.data.bodyRecords = [{ date: '2026-12-20', weight: 0, height: 400 }];
    const rejected = item => { try { service.parseBackup(JSON.stringify(item)); return false; } catch { return true; } };
    const legacyBase = {
      version: 1, app: 'FitFlow', exportedAt: '', data: {
        trainingPlans: exported.data.trainingPlans, exercises: exported.data.exercises, workoutSessions: exported.data.workoutSessions,
        meals: [], bodyRecords: exported.data.bodyRecords, nutritionTarget: exported.data.nutritionTarget, settings: exported.data.settings
      }
    };
    const v1 = service.parseBackup(JSON.stringify(legacyBase));
    const v2 = service.parseBackup(JSON.stringify({ ...legacyBase, version: 2, data: { ...legacyBase.data, dailySchedules: [] } }));
    const zeroExport = structuredClone(exported);
    zeroExport.data.trainingPlans = [];
    zeroExport.data.settings.activePlanId = undefined;
    const zero = service.parseBackup(JSON.stringify(zeroExport));
    const parsedLargeBody = service.parseBackup(JSON.stringify(largeBody));
    return {
      valid: service.backupCounts(valid),
      rejected: [rejected(malformedExercises), rejected(missingSets), rejected(badReps), rejected(badScheduleRef), rejected(badSettings)],
      v1: { sourceVersion: v1.sourceVersion, foods: v1.data.foods.length },
      v2: { sourceVersion: v2.sourceVersion, foods: v2.data.foods.length },
      zero: service.backupCounts(zero),
      largeBody: parsedLargeBody.data.bodyRecords[0],
      invalidBodyRejected: rejected(invalidBody)
    };
  }, exported);
  check(validation.valid.plans > 0 && validation.rejected.every(Boolean), 'F05 valid roundtrip accepted and deep structural/reference corruption rejected');
  check(validation.v1.sourceVersion === 1 && validation.v2.sourceVersion === 2 && validation.v1.foods > 0 && validation.v2.foods > 0, 'F05 legacy v1/v2 backups still normalize and validate');
  check(validation.zero.plans === 0, 'F05 valid zero-plan backup remains a valid canonical backup');
  check(validation.largeBody?.weight === 2000 && validation.largeBody?.height === 400, 'F05 positive body values beyond old upper bounds remain restorable');
  check(validation.invalidBodyRejected, 'F05 non-positive body values remain rejected matching entry rules');
  const largeBodyRestore = await page.evaluate(async exported => {
    const service = await import('/src/services/backupService.ts');
    const { db } = await import('/src/db/db.ts');
    const large = structuredClone(exported);
    large.data.bodyRecords = [{ date: '2026-12-20', weight: 2000, height: 400 }];
    await service.restoreBackup(service.parseBackup(JSON.stringify(large)));
    return db.bodyRecords.get('2026-12-20');
  }, structuredClone(exported));
  check(largeBodyRestore?.weight === 2000 && largeBodyRestore?.height === 400, 'F05 large positive body record restores and persists');

  await page.goto(`${base}/profile/data`);
  const bad = structuredClone(exported); bad.data.trainingPlans[0].days[0].exercises[0] = {};
  await page.locator('input[type=file]').setInputFiles({ name: 'corrupt-fitflow.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(bad)) });
  await page.getByRole('status').filter({ hasText: '备份内容不完整或格式不正确' }).waitFor();
  check(await page.locator('.backup-preview').count() === 0, 'F05 corrupt backup does not reach preview');
  check(await page.getByRole('button', { name: '继续恢复数据', exact: true }).count() === 0, 'F05 corrupt backup cannot enter restore confirmation');

  await page.evaluate(async () => { const { db } = await import('/src/db/db.ts'); const plan = (await db.trainingPlans.toArray())[0]; plan.name = '恢复前临时名称'; await db.trainingPlans.put(plan); });
  await page.locator('input[type=file]').setInputFiles({ name: 'fitflow-valid.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(exported)) });
  await page.locator('.backup-preview').waitFor();
  await page.getByRole('button', { name: '继续恢复数据', exact: true }).click();
  await page.getByRole('button', { name: '替换本地数据并恢复', exact: true }).click();
  await page.getByRole('status').filter({ hasText: '数据已恢复' }).waitFor();
  const restoredName = await page.evaluate(async () => (await import('/src/db/db.ts')).db.trainingPlans.toArray().then(items => items[0]?.name));
  check(restoredName === exported.data.trainingPlans[0].name, 'F05 valid backup restores through confirmation UI');

  const rollback = await page.evaluate(async exported => {
    const { db } = await import('/src/db/db.ts');
    const { restoreBackup } = await import('/src/services/backupService.ts');
    const marker = (await db.trainingPlans.toArray())[0];
    marker.name = '恢复失败后必须保留';
    await db.trainingPlans.put(marker);
    const beforeCount = await db.exercises.count();
    const originalBulkPut = db.exercises.bulkPut;
    db.exercises.bulkPut = async () => { throw new Error('注入恢复失败'); };
    let failed = false;
    try { await restoreBackup(exported); } catch { failed = true; } finally { db.exercises.bulkPut = originalBulkPut; }
    return { failed, name: (await db.trainingPlans.get(marker.id))?.name, exercises: await db.exercises.count(), beforeCount };
  }, structuredClone(exported));
  check(rollback.failed, 'F05 restore failure path is exercised');
  check(rollback.name === '恢复失败后必须保留' && rollback.exercises === rollback.beforeCount, 'F05 failed restore rolls back and preserves current valid data');

  const zeroRestore = await page.evaluate(async exported => {
    const { db } = await import('/src/db/db.ts');
    const service = await import('/src/services/backupService.ts');
    const zero = structuredClone(exported);
    zero.data.trainingPlans = [];
    zero.data.settings.activePlanId = undefined;
    const parsed = service.parseBackup(JSON.stringify(zero));
    await service.restoreBackup(parsed);
    return { plansImmediately: await db.trainingPlans.count(), settings: await db.settings.get('app') };
  }, structuredClone(exported));
  check(zeroRestore.plansImmediately === 0 && zeroRestore.settings.activePlanId === undefined, 'F05 restore itself does not synthesize a default plan');
  await page.reload();
  await page.locator('.tab-bar').waitFor();
  const afterRestart = await page.evaluate(async () => { const { db } = await import('/src/db/db.ts'); return db.trainingPlans.toArray(); });
  check(afterRestart.length === 1, 'F39 isolated verification: app startup initialization recreates default plan after restart');
  console.log(`F39 isolated observation: startup plan count after empty-plan restore = ${afterRestart.length}; F39 is not fixed by this batch.`);
  check(errors.length === 0, `F05 browser errors: ${errors.join(', ')}`);
  console.log(`Batch 1 backup checks passed: ${checks}`);
  await context.close();
} finally { await browser.close(); }
