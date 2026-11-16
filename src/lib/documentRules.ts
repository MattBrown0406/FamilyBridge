import { DOC_TYPES, type DocType, type FamilyDocument, type FamilyState, type InfoRelease, type Member } from '../types';

/** The document parts of a family with nothing in them yet. */
export const emptyDocuments = (): Pick<FamilyState, 'documents' | 'releases'> => ({ documents: [], releases: [] });

/**
 * A path in the documents bucket: `<familyId>/<file>`, nothing that reads as an address (no scheme, no leading slash,
 * no "..", no backslash). With `familyId`, it must be in that family's folder.
 */
export function isDocumentPath(path: string, familyId?: string): boolean {
  if (!path || /[:\\]/.test(path) || path.startsWith('/') || path.split('/').some((p) => p === '..' || p === '.' || p === '')) return false;
  const [folder, ...rest] = path.split('/');
  return rest.length > 0 && (!familyId || folder === familyId);
}

export const isDocType = (t: string | undefined): t is DocType => (DOC_TYPES as readonly string[]).includes(t ?? '');
const EXT: Record<DocType, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };
/** Where a new file goes: the family's own folder, named for its row. */
export const documentPath = (familyId: string, docId: string, mime: DocType, nowMs: number): string => `${familyId}/${docId}-${nowMs}.${EXT[mime]}`;

/** A file's type from what the picker said, or from its name when the picker said nothing. */
export function docTypeOf(mime: string | undefined, name: string): DocType | null {
  if (isDocType(mime)) return mime;
  if (mime === 'image/jpg') return 'image/jpeg';
  const ext = name.toLowerCase().split('.').pop() ?? '';
  const byExt: Record<string, DocType> = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
  return mime ? null : byExt[ext] ?? null;
}

/**
 * The documents this person may open. The server already sends only those (documents_read); the demo keeps everyone's
 * on the phone, so the same rule is applied here: yours, the family's, and the helpers' unless you are the person in
 * recovery.
 */
export function visibleDocuments(s: Pick<FamilyState, 'documents'>, me: Member): FamilyDocument[] {
  return s.documents
    .filter((d) => d.uploadedBy === me.id || d.audience === 'family' || (d.audience === 'helpers' && me.role !== 'recovery'))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** Whoever added it removes it; a parent or partner can also remove one shared with the family or the helpers. */
export const canRemoveDocument = (d: FamilyDocument, me: Member, manages: boolean): boolean =>
  d.uploadedBy === me.id || (d.audience !== 'mine' && manages);

/** Who a document may be shared with, for the person adding it: only helpers can make one helpers-only. */
export const audiencesFor = (me: Member): FamilyDocument['audience'][] => (me.role === 'recovery' ? ['family', 'mine'] : ['helpers', 'family', 'mine']);

export type ReleaseState = 'active' | 'expired' | 'revoked';
/** `today` is a YYYY-MM-DD day: a release is good through its last day. */
export const releaseState = (r: InfoRelease, today: string): ReleaseState => (r.revokedAt ? 'revoked' : r.expiresOn < today ? 'expired' : 'active');

/** The releases this person signed or is named in (the server sends only those; the demo holds everyone's). */
export function visibleReleases(s: Pick<FamilyState, 'releases'>, me: Member): InfoRelease[] {
  return s.releases.filter((r) => r.signerId === me.id || r.recipients.includes(me.id)).sort((a, b) => b.signedAt.localeCompare(a.signedAt));
}

/** The longest a release may run (the server's own limit): two years from the day it is signed. */
export const RELEASE_MAX_DAYS = 731;
/** What the form suggests: one year. */
export const RELEASE_DEFAULT_DAYS = 365;

/** A file size for people: "840 KB", "2.4 MB". */
export function fileSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
