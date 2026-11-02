import { loadModule } from './module';

/** The real src/lib/todayReminders.ts (who Today and the phone reminders remind), for tests that load reminders.ts. */
export function todayReminders() {
  const scores = loadModule('src/lib/scores.ts', {
    './recoveryRows': loadModule('src/lib/recoveryRows.ts', {}),
    '@/lib/dates': { ...loadModule('src/lib/dayKeys.ts', {}), isThisMonth: () => false, isThisWeek: () => false },
    './milestone': loadModule('src/lib/milestone.ts', {}),
  });
  return loadModule('src/lib/todayReminders.ts', { './scores': scores });
}
