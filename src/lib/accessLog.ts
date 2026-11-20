import type { Scope, Scopes } from '@/types';

/** Family Insights are built from all of these, so a practice reads them only when the family shares every one. */
export const INSIGHT_SCOPES: Scope[] = ['chat', 'plan', 'checkins', 'money', 'appointments', 'tests', 'meetings'];

/** Whether the practice can read this family's Insights: every scope shared, and Insights not turned off. */
export const insightsReadable = (scopes: Scopes, insightsEnabled?: boolean) => insightsEnabled !== false && INSIGHT_SCOPES.every((k) => scopes[k]);

/**
 * What the family's access log should say about a practice opening this tab of their file, or null when nothing of
 * theirs was opened. A tab whose scope is off shows a lock card, so "read your family chat" would be untrue (also on an
 * SOS link, where every scope starts off). The practice's own Notes are never logged.
 */
export function viewLogAction(tab: string, scopes: Scopes, insightsEnabled?: boolean, sharedLetters = false, sharedDocuments = false, insightsReleased = true): string | null {
  switch (tab) {
    case 'notes':
      return null;
    case 'chat':
      return scopes.chat ? 'viewed_chat' : null;
    case 'tests':
      return scopes.tests ? 'viewed_tests' : null;
    case 'plan':
      return scopes.plan ? 'viewed_plan' : null;
    case 'insights':
      // The tab also shows the letters the family shared with the practice, whatever else is locked.
      // insightsReleased: false on a family a practice pays for until everyone has signed its release (they sum up everyone).
      if (insightsReleased && insightsReadable(scopes, insightsEnabled)) return sharedLetters ? 'viewed_insights_letters' : 'viewed_insights';
      return sharedLetters ? 'viewed_letters' : null;
    case 'reports':
      // The practice's own list of authorizations and reports: nothing of the family's is read (making a report is
      // logged as 'made_report' by the server).
      return null;
    case 'documents':
      // Only what the family shared with the practice is there: with nothing shared, nothing was opened.
      return sharedDocuments ? 'viewed_documents' : null;
    case 'overview':
      // With nothing shared the overview's tiles are all locked: they opened the file, not the family's progress.
      return Object.values(scopes).some(Boolean) ? 'viewed_overview' : 'viewed';
    default:
      return `viewed_${tab}`;
  }
}
