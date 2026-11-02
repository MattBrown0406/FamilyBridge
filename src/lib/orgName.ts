/** The name a family knows a practice by: the one it set for families to see, else its own. */
export const orgName = (o?: { name?: string; brandName?: string } | null): string => o?.brandName?.trim() || o?.name || '';
