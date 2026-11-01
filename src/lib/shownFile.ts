/**
 * Which family's file (/pro/family/[id]) is the screen in front, for work that finishes after the person may have moved
 * on (complete care leaves for the caseload only if that family's file is still the one showing, even once the
 * finished link has dropped out of it).
 */
let shown: string | null = null;

/** The family's file came into view; the returned function is for when it leaves (useFocusEffect's cleanup). */
export function fileShown(familyId: string): () => void {
  shown = familyId;
  return () => {
    if (shown === familyId) shown = null;
  };
}

export const isFileShown = (familyId: string) => shown === familyId;
