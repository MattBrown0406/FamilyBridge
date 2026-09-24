/** The Today countdown targets whole years of recovery: 365 days, then 730, 1,095… */
export function milestone(daysSober: number): { next: number; prev: number } {
  const year = 365;
  const prev = Math.floor(Math.max(0, daysSober) / year) * year;
  return { next: prev + year, prev };
}
