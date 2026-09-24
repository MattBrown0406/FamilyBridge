import { randomUUID } from 'expo-crypto';

// Real UUIDs so rows can sync to Postgres uuid columns unchanged later.
export const uid = (): string => randomUUID();
