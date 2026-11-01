import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
const { chromium } = await import(pathToFileURL(process.argv[2]).href);
const browser = await chromium.launch({channel:'chrome',headless:true});
try {
 const page=await browser.newPage(); await page.goto('http://127.0.0.1:5173');
 const result=await page.evaluate(async()=>{
  const {db}=await import('/src/db/db.ts');
  const {expireWorkoutSessions,workoutDayEndsAt,mutateWorkoutSession}=await import('/src/repositories/workoutRepository.ts');
  const start=new Date(2030,9,31,23,50).getTime(), end=workoutDayEndsAt(start);
  const exercises=[{id:'e',sets:[{id:'s',weight:20,reps:8,completed:true},{id:'s2',weight:10,reps:6,completed:false}]}];
  await db.workoutSessions.put({id:'midnight-test',status:'in_progress',startedAt:start,exercises,restTimer:{restEndsAt:end+60000}});
  await db.dailySchedules.put({id:'2026-10-31',date:'2026-10-31',status:'in_progress',workoutSessionId:'midnight-test'});
  await expireWorkoutSessions(end-1); const before=await db.workoutSessions.get('midnight-test');
  await expireWorkoutSessions(end); const after=await db.workoutSessions.get('midnight-test');
  await expireWorkoutSessions(end+86400000); const again=await db.workoutSessions.get('midnight-test');
  const schedule=await db.dailySchedules.get('2026-10-31');
  return {before,after,again,schedule,end,exercises};
 });
 assert.equal(result.before.status,'in_progress');
 assert.equal(result.after.status,'completed');
 assert.equal(result.after.endedAt,result.end-1);
 assert.deepEqual(result.after.exercises,result.exercises);
 assert.equal(result.after.restTimer,undefined);
 assert.equal(result.schedule.status,'completed');
 assert.deepEqual(result.again,result.after);
 console.log('7 midnight expiration checks passed');
} finally {await browser.close();}
