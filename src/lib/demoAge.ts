/**
 * A demo opened again after days away has run past its sample dates: empty goals, missed doses, old appointments. Its
 * newest message says how old it is (the seed's is yesterday's). Anything typed there is only sample play, so it starts over.
 */
const STALE_DAYS = 3;
export const demoIsStale = (messageTimes: string[], now = Date.now()): boolean => {
  const newest = Math.max(...messageTimes.map((at) => new Date(at).getTime()).filter(Number.isFinite));
  return Number.isFinite(newest) && now - newest > STALE_DAYS * 864e5;
};
