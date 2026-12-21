import { db } from '../db/db';
import { initializeDatabase } from '../db/seed';
import { builtinFoods } from '../data/foodCatalog';
import { dateKey } from '../utils/format';
import { migrateMealRecord } from '../utils/nutrition';
import type { BackupData, FitFlowBackup } from '../types';
import type { BodyRecord, DailySchedule, Exercise, FavoriteFood, Food, RecentFood, TrainingPlan, WorkoutSession } from '../types';
import type { StoredAppSettings, StoredMeal, StoredNutritionTarget } from '../types';
import { listAllBodyRecords } from '../repositories/bodyRecordRepository';
import { listDailySchedules } from '../repositories/dailyScheduleRepository';
import { listAllMeals } from '../repositories/mealRepository';
import { listExercises } from '../repositories/exerciseRepository';
import { listTrainingPlans } from '../repositories/trainingPlanRepository';
import { listWorkoutSessions } from '../repositories/workoutRepository';
import { getNutritionTarget, getSettings } from '../repositories/settingsRepository';

const exerciseCategories = ['胸', '背', '肩', '二头', '三头', '腿', '腹部', '核心', '有氧', '其他'];
const foodCategories = ['主食', '肉类', '蛋奶', '蔬菜', '水果', '豆制品', '饮品', '零食', '其他'];
const cardioActivities = ['跑步', '骑行', '椭圆机', '爬楼机', '跳绳', '游泳', '其他'];

export async function createBackup(): Promise<FitFlowBackup> {
  const [trainingPlans, exercises, workoutSessions, dailySchedules, meals, foods, favoriteFoods, recentFoods, bodyRecords, nutritionTarget, settings] = await Promise.all([
    listTrainingPlans(), listExercises(), listWorkoutSessions(), listDailySchedules(), listAllMeals(), db.foods.toArray(),
    db.favoriteFoods.toArray(), db.recentFoods.toArray(), listAllBodyRecords(), getNutritionTarget(), getSettings()
  ]);
  return { version: 3, app: 'FitFlow', exportedAt: new Date().toISOString(), data: { trainingPlans, exercises, workoutSessions, dailySchedules, meals, foods, favoriteFoods, recentFoods, bodyRecords, nutritionTarget, settings } };
}

export function parseBackup(text: string): FitFlowBackup {
  const value: unknown = JSON.parse(text);
  if (!isRecord(value) || (value.version !== 1 && value.version !== 2 && value.version !== 3) || value.app !== 'FitFlow' || !isRecord(value.data)) throw new Error('备份文件版本或应用标识无效');
  const data = value.data;
  const version = value.version;
  const dailySchedules = version === 1 ? [] : data.dailySchedules;
  const legacyMeals = version !== 3;
  if (legacyMeals && (!Array.isArray(data.meals) || !data.meals.every(isLegacyMeal))) throw new Error('备份内容不完整或格式不正确');
  const meals = legacyMeals ? (data.meals as Array<Record<string, unknown>>).map(migrateMealRecord) : data.meals;
  const foods = version === 3 ? data.foods : builtinFoods;
  const favoriteFoods = version === 3 ? data.favoriteFoods : [];
  const recentFoods = version === 3 ? data.recentFoods : [];
  const candidate: BackupData = {
    trainingPlans: data.trainingPlans as TrainingPlan[],
    exercises: data.exercises as Exercise[],
    workoutSessions: data.workoutSessions as WorkoutSession[],
    dailySchedules: dailySchedules as DailySchedule[],
    meals: meals as StoredMeal[],
    foods: foods as Food[],
    favoriteFoods: favoriteFoods as FavoriteFood[],
    recentFoods: recentFoods as RecentFood[],
    bodyRecords: data.bodyRecords as BodyRecord[],
    nutritionTarget: data.nutritionTarget as StoredNutritionTarget,
    settings: data.settings as StoredAppSettings
  };
  if (!isBackupData(candidate)) throw new Error('备份内容不完整或格式不正确');
  return {
    version: 3,
    sourceVersion: version,
    app: 'FitFlow',
    exportedAt: typeof value.exportedAt === 'string' ? value.exportedAt : '',
    data: candidate
  };
}

export function isBackupData(value: unknown): value is BackupData {
  if (!isRecord(value)
    || !Array.isArray(value.trainingPlans) || !value.trainingPlans.every(isTrainingPlan)
    || !Array.isArray(value.exercises) || !value.exercises.every(isExercise)
    || !Array.isArray(value.workoutSessions) || !value.workoutSessions.every(isWorkoutSession)
    || !Array.isArray(value.dailySchedules) || !value.dailySchedules.every(isDailySchedule)
    || !Array.isArray(value.meals) || !value.meals.every(isStoredMeal)
    || !Array.isArray(value.foods) || !value.foods.every(isFood)
    || !Array.isArray(value.favoriteFoods) || !value.favoriteFoods.every(isFavoriteFood)
    || !Array.isArray(value.recentFoods) || !value.recentFoods.every(isRecentFood)
    || !Array.isArray(value.bodyRecords) || !value.bodyRecords.every(isBodyRecord)
    || !isStoredNutritionTarget(value.nutritionTarget) || !isStoredAppSettings(value.settings)) return false;
  const planIds = new Set(value.trainingPlans.map(item => item.id));
  const sessionIds = new Set(value.workoutSessions.map(item => item.id));
  const foodIds = new Set(value.foods.map(item => item.id));
  if (!unique(value.trainingPlans.map(item => item.id)) || !unique(value.exercises.map(item => item.id))
    || !unique(value.workoutSessions.map(item => item.id)) || !unique(value.meals.map(item => item.id))
    || !unique(value.bodyRecords.map(item => item.date)) || !unique(value.dailySchedules.map(item => item.id))
    || !unique(value.dailySchedules.map(item => item.date)) || !unique(value.foods.map(item => item.id))
    || !unique(value.favoriteFoods.map(item => item.foodId)) || !unique(value.recentFoods.map(item => item.foodId))) return false;
  if (value.favoriteFoods.some(item => !foodIds.has(item.foodId)) || value.recentFoods.some(item => !foodIds.has(item.foodId))) return false;
  if (value.dailySchedules.some(item => item.workoutSessionId !== undefined && !sessionIds.has(item.workoutSessionId))) return false;
  if (value.settings.activePlanId !== undefined && !planIds.has(value.settings.activePlanId)) return false;
  return true;
}

export async function restoreBackup(backup: FitFlowBackup): Promise<void> {
  if (!isBackupData(backup?.data)) throw new Error('备份内容不完整或格式不正确');
  const data = backup.data;
  await db.transaction('rw', [db.trainingPlans, db.exercises, db.workoutSessions, db.dailySchedules, db.meals, db.foods, db.favoriteFoods, db.recentFoods, db.bodyRecords, db.nutritionTargets, db.settings], async () => {
    await Promise.all([db.trainingPlans.clear(), db.exercises.clear(), db.workoutSessions.clear(), db.dailySchedules.clear(), db.meals.clear(), db.foods.clear(), db.favoriteFoods.clear(), db.recentFoods.clear(), db.bodyRecords.clear(), db.nutritionTargets.clear(), db.settings.clear()]);
    if (data.trainingPlans.length) await db.trainingPlans.bulkPut(data.trainingPlans);
    if (data.exercises.length) await db.exercises.bulkPut(data.exercises);
    if (data.workoutSessions.length) await db.workoutSessions.bulkPut(data.workoutSessions);
    if (data.dailySchedules.length) await db.dailySchedules.bulkPut(data.dailySchedules);
    if (data.meals.length) await db.meals.bulkPut(data.meals);
    if (data.foods.length) await db.foods.bulkPut(data.foods);
    if (data.favoriteFoods.length) await db.favoriteFoods.bulkPut(data.favoriteFoods);
    if (data.recentFoods.length) await db.recentFoods.bulkPut(data.recentFoods);
    if (data.bodyRecords.length) await db.bodyRecords.bulkPut(data.bodyRecords);
    await db.nutritionTargets.put(data.nutritionTarget);
    await db.settings.put(data.settings);
    const counts = await Promise.all([db.trainingPlans.count(), db.exercises.count(), db.workoutSessions.count(), db.dailySchedules.count(), db.meals.count(), db.foods.count(), db.favoriteFoods.count(), db.recentFoods.count(), db.bodyRecords.count()]);
    const expected = [data.trainingPlans.length, data.exercises.length, data.workoutSessions.length, data.dailySchedules.length, data.meals.length, data.foods.length, data.favoriteFoods.length, data.recentFoods.length, data.bodyRecords.length];
    if (counts.some((count, index) => count !== expected[index])) throw new Error('备份恢复后的数据数量不一致');
    const [sessions, plans, foods, schedules, settings, target] = await Promise.all([
      db.workoutSessions.toCollection().primaryKeys(), db.trainingPlans.toCollection().primaryKeys(), db.foods.toCollection().primaryKeys(), db.dailySchedules.toArray(), db.settings.get('app'), db.nutritionTargets.get('current')
    ]);
    const sessionSet = new Set(sessions.map(String));
    const planSet = new Set(plans.map(String));
    const foodSet = new Set(foods.map(String));
    if (schedules.some(item => item.workoutSessionId !== undefined && !sessionSet.has(item.workoutSessionId))) throw new Error('备份恢复后的日程引用不一致');
    if (!settings || (settings.activePlanId !== undefined && !planSet.has(settings.activePlanId)) || !target) throw new Error('备份恢复后的设置不一致');
    if (data.favoriteFoods.some(item => !foodSet.has(item.foodId)) || data.recentFoods.some(item => !foodSet.has(item.foodId))) throw new Error('备份恢复后的食物引用不一致');
  });
}

export async function clearLocalData(): Promise<void> {
  await db.delete();
  await db.open();
  await initializeDatabase();
}

export function backupCounts(backup: FitFlowBackup) {
  return {
    plans: backup.data.trainingPlans.length,
    sessions: backup.data.workoutSessions.length,
    schedules: backup.data.dailySchedules.length,
    meals: backup.data.meals.reduce((count, meal) => count + meal.items.length, 0),
    foods: backup.data.foods.length,
    favorites: backup.data.favoriteFoods.length,
    bodyRecords: backup.data.bodyRecords.length
  };
}

function isTrainingPlan(value: unknown): value is TrainingPlan {
  if (!isRecord(value) || !nonEmpty(value.id) || typeof value.name !== 'string' || !Array.isArray(value.days) || !value.days.every(isWorkoutDay)
    || !finite(value.createdAt) || !finite(value.updatedAt)) return false;
  const dayIds = value.days.map(day => day.id);
  const plannedIds = value.days.flatMap(day => day.exercises.map(exercise => exercise.id));
  return unique(dayIds) && unique(plannedIds);
}
function isWorkoutDay(value: unknown): value is TrainingPlan['days'][number] {
  return isRecord(value) && nonEmpty(value.id) && typeof value.name === 'string' && typeof value.targetMuscles === 'string'
    && typeof value.isRestDay === 'boolean' && typeof value.weekday === 'string'
    && integer(value.order) && integer(value.cycleIndex) && value.cycleIndex >= 0 && value.cycleIndex <= 6
    && Array.isArray(value.exercises) && value.exercises.every(isPlannedExercise);
}
function isPlannedExercise(value: unknown): value is TrainingPlan['days'][number]['exercises'][number] {
  return isRecord(value) && nonEmpty(value.id) && nonEmpty(value.exerciseId) && integer(value.order) && value.order >= 0
    && integer(value.sets) && value.sets >= 1 && value.sets <= 20
    && integer(value.repsMin) && value.repsMin >= 1 && integer(value.repsMax) && value.repsMax >= value.repsMin
    && (value.referenceWeight === undefined || nonNegative(value.referenceWeight))
    && integer(value.restSeconds) && value.restSeconds >= 0 && value.restSeconds <= 600;
}
function isExercise(value: unknown): value is Exercise {
  if (!isRecord(value) || !nonEmpty(value.id) || typeof value.name !== 'string' || typeof value.muscle !== 'string'
    || !exerciseCategories.includes(String(value.category)) || !integer(value.sets) || value.sets < 1 || value.sets > 20
    || typeof value.repRange !== 'string' || !finite(value.restSeconds) || value.restSeconds < 0 || value.restSeconds > 600
    || (value.referenceWeight !== undefined && !nonNegative(value.referenceWeight))
    || (value.isCustom !== undefined && typeof value.isCustom !== 'boolean')) return false;
  if (value.lastSets !== undefined && (!Array.isArray(value.lastSets) || !value.lastSets.every(set => isRecord(set) && nonNegative(set.weight) && integer(set.reps) && set.reps >= 1))) return false;
  return true;
}
function isWorkoutSession(value: unknown): value is WorkoutSession {
  if (!isRecord(value) || !nonEmpty(value.id) || typeof value.sessionId !== 'string' || typeof value.planId !== 'string'
    || typeof value.workoutDayId !== 'string' || typeof value.planName !== 'string' || typeof value.workoutDayName !== 'string'
    || !finite(value.startedAt) || !integer(value.currentExerciseIndex) || value.currentExerciseIndex < 0
    || (value.status !== 'in_progress' && value.status !== 'completed') || !Array.isArray(value.exercises) || !value.exercises.every(isSessionExercise)) return false;
  if (value.status === 'completed' && (!finite(value.endedAt) || value.endedAt < value.startedAt)) return false;
  if (value.status === 'in_progress' && value.endedAt !== undefined) return false;
  if (value.restTimer !== undefined && !isRestTimer(value.restTimer)) return false;
  const exerciseIds = value.exercises.map(exercise => exercise.id);
  const setIds = value.exercises.flatMap(exercise => exercise.sets.map(set => set.id));
  return unique(exerciseIds) && unique(setIds);
}
function isSessionExercise(value: unknown): value is WorkoutSession['exercises'][number] {
  return isRecord(value) && nonEmpty(value.id) && nonEmpty(value.exerciseId) && typeof value.name === 'string' && typeof value.muscle === 'string'
    && exerciseCategories.includes(String(value.category)) && finite(value.restSeconds) && value.restSeconds >= 0 && value.restSeconds <= 600
    && typeof value.skipped === 'boolean' && Array.isArray(value.sets) && value.sets.every(isWorkoutSet);
}
function isWorkoutSet(value: unknown): value is WorkoutSession['exercises'][number]['sets'][number] {
  return isRecord(value) && nonEmpty(value.id) && nonNegative(value.weight) && integer(value.reps) && value.reps >= 1
    && typeof value.completed === 'boolean' && (value.completedAt === undefined || finite(value.completedAt));
}
function isRestTimer(value: unknown): boolean {
  return isRecord(value) && finite(value.restStartedAt) && finite(value.restEndsAt) && value.restEndsAt >= value.restStartedAt
    && integer(value.exerciseIndex) && value.exerciseIndex >= 0 && integer(value.setIndex) && value.setIndex >= 0
    && (value.targetExerciseId === undefined || typeof value.targetExerciseId === 'string')
    && (value.targetSetId === undefined || typeof value.targetSetId === 'string')
    && (value.triggeredBySetId === undefined || typeof value.triggeredBySetId === 'string')
    && typeof value.expanded === 'boolean' && typeof value.expiredNotified === 'boolean';
}
function isDailySchedule(value: unknown): value is DailySchedule {
  if (!isRecord(value) || !nonEmpty(value.id) || typeof value.date !== 'string' || value.id !== value.date
    || !['planned', 'in_progress', 'completed'].includes(String(value.status))
    || (value.type !== undefined && !['strength', 'cardio', 'rest'].includes(String(value.type)))) return false;
  const parsedDate = new Date(`${value.date}T12:00:00`);
  if (Number.isNaN(parsedDate.getTime()) || dateKey(parsedDate) !== value.date) return false;
  if (value.type === 'strength') {
    const template = value.workoutTemplate;
    if (!isRecord(template) || typeof template.planName !== 'string' || typeof template.workoutDayName !== 'string'
      || (template.planId !== undefined && typeof template.planId !== 'string') || (template.workoutDayId !== undefined && typeof template.workoutDayId !== 'string')
      || !Array.isArray(template.exercises)) return false;
    if (!template.exercises.every(exercise => isRecord(exercise) && nonEmpty(exercise.exerciseId)
      && typeof exercise.name === 'string' && typeof exercise.muscle === 'string' && exerciseCategories.includes(String(exercise.category))
      && finite(exercise.restSeconds) && exercise.restSeconds >= 0 && exercise.restSeconds <= 600 && Array.isArray(exercise.sets)
      && exercise.sets.every(set => isRecord(set) && nonNegative(set.weight) && integer(set.reps) && set.reps >= 1))) return false;
  }
  if (value.type === 'cardio') {
    const cardio = value.cardioData;
    if (!isRecord(cardio) || !cardioActivities.includes(String(cardio.activity))) return false;
    if (['plannedDurationMinutes', 'actualDurationMinutes', 'distanceKm'].some(key => cardio[key] !== undefined && !nonNegative(cardio[key]))) return false;
    if (cardio.note !== undefined && typeof cardio.note !== 'string') return false;
  }
  return finite(value.createdAt) && finite(value.updatedAt)
    && (value.note === undefined || typeof value.note === 'string')
    && (value.workoutSessionId === undefined || nonEmpty(value.workoutSessionId));
}
function isStoredMeal(value: unknown): value is StoredMeal {
  if (!isRecord(value) || !nonEmpty(value.id) || !validDateString(value.date) || !isMealType(value.type)
    || typeof value.title !== 'string' || !finite(value.createdAt) || !finite(value.updatedAt)
    || !Array.isArray(value.items) || !value.items.every(isMealItem)) return false;
  return unique(value.items.map(item => item.id));
}
function isLegacyMeal(value: unknown): value is Record<string, unknown> {
  return isRecord(value) && nonEmpty(value.id) && validDateString(value.date) && Array.isArray(value.items)
    && value.items.every(item => isRecord(item) && typeof item.name === 'string' && finite(item.amount) && item.amount > 0
      && ['calories', 'protein', 'carbs', 'fat'].every(key => finite(item[key]) && item[key] >= 0));
}
function isMealItem(value: unknown): boolean {
  if (!isRecord(value) || !nonEmpty(value.id) || typeof value.foodId !== 'string' || typeof value.foodNameSnapshot !== 'string'
    || !finite(value.amount) || value.amount <= 0 || !isMealAmountUnit(value.unit) || !isRecord(value.nutritionSnapshot)) return false;
  const snapshot = value.nutritionSnapshot;
  return ['calories', 'protein', 'carbs', 'fat'].every(key => finite(snapshot[key]) && snapshot[key] >= 0)
    && finite(snapshot.referenceAmount) && snapshot.referenceAmount > 0 && isMealAmountUnit(snapshot.referenceUnit)
    && (snapshot.gramsPerUnit === undefined || (finite(snapshot.gramsPerUnit) && snapshot.gramsPerUnit > 0))
    && (value.gramsEquivalent === undefined || (finite(value.gramsEquivalent) && value.gramsEquivalent > 0))
    && (value.nutritionSource === undefined || value.nutritionSource === 'ai');
}
function isFood(value: unknown): value is Food {
  return isRecord(value) && nonEmpty(value.id) && typeof value.name === 'string' && !!value.name.trim()
    && foodCategories.includes(String(value.category))
    && finite(value.servingBase) && value.servingBase > 0 && isFoodUnit(value.servingUnit)
    && (value.nutritionUnit === 'g' || value.nutritionUnit === 'ml') && value.nutritionPer === 100
    && ['calories', 'protein', 'carbs', 'fat'].every(key => finite(value[key]) && value[key] >= 0)
    && (value.gramsPerUnit === undefined || (finite(value.gramsPerUnit) && value.gramsPerUnit > 0))
    && (value.isCustom === undefined || typeof value.isCustom === 'boolean')
    && (value.aliases === undefined || (Array.isArray(value.aliases) && value.aliases.every(alias => typeof alias === 'string' && !!alias.trim() && alias.length <= 60)));
}
function isFavoriteFood(value: unknown): value is FavoriteFood {
  return isRecord(value) && nonEmpty(value.foodId) && finite(value.createdAt);
}
function isRecentFood(value: unknown): value is RecentFood {
  return isRecord(value) && nonEmpty(value.foodId) && finite(value.lastUsedAt);
}
function isMealType(value: unknown): value is StoredMeal['type'] {
  return value === 'breakfast' || value === 'lunch' || value === 'dinner' || value === 'snack';
}
function isMealAmountUnit(value: unknown): value is 'g' | 'ml' | '个' | '份' {
  return value === 'g' || value === 'ml' || value === '个' || value === '份';
}
function isFoodUnit(value: unknown): value is Food['servingUnit'] {
  return value === 'g' || value === 'ml' || value === '个';
}
function isBodyRecord(value: unknown): value is BodyRecord {
  return isRecord(value) && validDateString(value.date) && finite(value.weight) && value.weight > 0
    && finite(value.height) && value.height > 0;
}
function isStoredNutritionTarget(value: unknown): value is StoredNutritionTarget {
  return isRecord(value) && value.id === 'current' && ['calories', 'protein', 'carbs', 'fat'].every(key => finite(value[key]) && (value[key] as number) >= 0);
}
function isStoredAppSettings(value: unknown): value is StoredAppSettings {
  if (!isRecord(value) || value.id !== 'app' || (value.activePlanId !== undefined && typeof value.activePlanId !== 'string')
    || !isRecord(value.trainingSettings) || !isRecord(value.user)) return false;
  const training = value.trainingSettings;
  const user = value.user;
  return integer(training.defaultRestSeconds) && training.defaultRestSeconds >= 30 && training.defaultRestSeconds <= 600
    && typeof training.vibrationEnabled === 'boolean' && typeof training.soundEnabled === 'boolean' && typeof training.autoRestTimer === 'boolean'
    && training.weightUnit === 'kg' && typeof user.name === 'string' && typeof user.avatarText === 'string' && typeof user.goal === 'string';
}
function validDateString(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const parsed = new Date(`${value}T12:00:00`);
  return Number.isFinite(parsed.getTime()) && dateKey(parsed) === value;
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}
function nonNegative(value: unknown): value is number {
  return finite(value) && value >= 0;
}
function integer(value: unknown): value is number {
  return finite(value) && Number.isInteger(value);
}
function nonEmpty(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}
function unique(values: string[]): boolean {
  return new Set(values).size === values.length;
}
