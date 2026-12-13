import AsyncStorage from '@react-native-async-storage/async-storage';

/**
 * Today's "Not now" (7.0): a step put aside stays aside for the rest of that day, on this phone, for that family. A
 * new day starts with nothing aside. Only step keys are kept (no names, nothing typed).
 * "I'm okay" on the safety step raised by today's own check-in note is kept here too, under that note's key (the
 * check-in's id and a short mark of its wording, never the words: checkInOkKey in nextStep.ts), for the same day.
 */
const KEY = 'fb.nextStepAside';

export interface Aside {
  familyId: string;
  day: string;
  keys: string[];
}

/** The keys put aside today for this family (none for another family or another day). */
export async function readAside(familyId: string | undefined, day: string): Promise<string[]> {
  if (!familyId) return [];
  const v = await AsyncStorage.getItem(KEY).catch(() => null);
  if (!v) return [];
  try {
    const a = JSON.parse(v) as Partial<Aside>;
    return a && a.familyId === familyId && a.day === day && Array.isArray(a.keys) ? a.keys.filter((k): k is string => typeof k === 'string') : [];
  } catch {
    return [];
  }
}

// Serialize read-modify-write so two taps before the first write finishes both survive a restart.
let writing = Promise.resolve();

/** Puts one more step aside for the rest of today; returns the day's keys. */
export async function putAside(familyId: string | undefined, day: string, key: string): Promise<string[]> {
  const result = writing.then(async () => {
    const keys = [...new Set([...(await readAside(familyId, day)), key])].slice(-50);
    if (familyId) await AsyncStorage.setItem(KEY, JSON.stringify({ familyId, day, keys })).catch(() => {});
    return keys;
  });
  writing = result.then(() => {}, () => {});
  return result;
}
