import { dateKey } from '../utils/format';
import { createSessionExercise } from '../utils/workout';
import { hasCompletedWorkoutContent } from './analytics';
import type { PlannedExercise, WorkoutDay, WorkoutSession } from '../types';
import { listExercises } from '../repositories/exerciseRepository';
import { getInProgressSession, isWorkoutPendingResolution, listWorkoutSessions, mutateWorkoutSession } from '../repositories/workoutRepository';
import { getDailySchedule } from '../repositories/dailyScheduleRepository';
import { createStrengthTemplateFromPlan, saveDailySchedule, startScheduledStrengthWorkout } from './scheduleService';

export class WorkoutCompletionError extends Error {
  constructor(message = '本次训练尚无有效完成组，不能记为完成') {
    super(message);
    this.name = 'WorkoutCompletionError';
  }
}

export async function startWorkout(planId: string, dayId: string): Promise<WorkoutSession> {
  const inProgress = await getInProgressSession();
  if (inProgress) return inProgress;
  const today = dateKey(new Date());
  const schedule = await getDailySchedule(today);
  if (!schedule?.type) {
    const workoutTemplate = await createStrengthTemplateFromPlan(planId, dayId);
    await saveDailySchedule(today, { type: 'strength', workoutTemplate });
  }
  return startScheduledStrengthWorkout(today);
}

export async function addExerciseToWorkout(sessionId: string, planned: PlannedExercise): Promise<WorkoutSession | undefined> {
  const [exercises, sessions] = await Promise.all([listExercises(), listWorkoutSessions()]);
  return mutateWorkoutSession(sessionId, session => {
    if (session.status !== 'in_progress') throw new Error('训练已结束，不能添加动作');
    if (isWorkoutPendingResolution(session)) throw new Error('跨日训练待处理，请先结束保存或放弃本次训练');
    session.exercises.push(createSessionExercise(planned, exercises.filter(exercise => exercise.isCustom), sessions, session.id));
    session.currentExerciseIndex = session.exercises.length - 1;
  });
}

export async function completeWorkoutSession(sessionId: string, prepare?: (session: WorkoutSession) => void): Promise<WorkoutSession> {
  const completed = await mutateWorkoutSession(sessionId, session => {
    if (session.status !== 'in_progress') throw new Error('训练已结束或不存在');
    prepare?.(session);
    if (!hasCompletedWorkoutContent(session)) throw new WorkoutCompletionError();
    session.status = 'completed';
    session.endedAt = Date.now();
    session.restTimer = undefined;
  });
  if (!completed) throw new Error('找不到进行中的训练');
  return completed;
}

export function estimateWorkoutMinutes(day: WorkoutDay): number {
  return Math.max(0, Math.round(day.exercises.reduce((total, exercise) => total + exercise.sets * 2 + exercise.restSeconds / 60, 0)));
}
