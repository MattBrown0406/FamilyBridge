import { loadModule } from './module';

// The real _shared/pause.ts, for the functions that import it (notify, insights). Absent on an older baseline.
let loaded: any;
export function sharedPause() {
  try {
    return (loaded ??= loadModule('supabase/functions/_shared/pause.ts', {}));
  } catch {
    return {};
  }
}
