import type { FamilyState, Scopes } from '@/types';
import { ALL_SCOPES, currentRelease, releasedAt, releaseSigners } from '@/lib/chatRelease';

/** Mirror the practice's scope switches and member releases on the viewer's own loaded records.
 * A preview never fetches a record that the family member can't already read. */
export function sharingPreview(s: FamilyState, orgId: string, switches: Scopes, paid: boolean, since?: string, crisis = false) {
  const scopes = paid ? ALL_SCOPES : switches;
  const releases = (s.chatReleases ?? []).filter((r) => r.orgId === orgId);
  const connection = releases.filter((r) => since && Date.parse(r.answeredAt) >= Date.parse(since));
  const declined = (id: string) => currentRelease(releases, id, orgId)?.answer === 'declined';
  const signed = (id: string) => currentRelease(connection, id, orgId)?.answer === 'signed';
  const writing = (id: string, at?: string) => paid ? !!at && releasedAt(connection, id, orgId, at) : scopes.chat && !declined(id);
  const signers = new Set(releaseSigners(s.members).map((m) => m.id));
  const meds = s.medications.filter((m) => scopes.meds && m.shareWithFamily && (paid
    ? signed(m.memberId) || (s.members.some((p) => !!p.userId) && s.members.some((p) => p.id === m.memberId && !p.userId))
    : !declined(m.memberId)));
  const medIds = new Set(meds.map((m) => m.id));
  const insights = s.insightsEnabled && scopes.chat && scopes.plan && scopes.tests && scopes.meetings && scopes.appointments &&
    scopes.money && scopes.checkins && (paid ? [...signers].every(signed)
      : s.members.filter((m) => !m.left && m.status !== 'pending').every((m) => !declined(m.id)));
  return {
    scopes, meds, doses: s.doseLogs.filter((d) => medIds.has(d.medId)),
    chat: s.chat.filter((m) => (paid && m.orgId === orgId) || writing(m.postedBy ?? m.memberId, m.at)),
    notes: s.conversations.filter((m) => writing(m.memberId, m.createdAt)),
    outreach: s.outreach.filter((m) => writing(m.memberId, m.createdAt)),
    insights: insights ? s.insights ?? [] : [],
    docs: s.documents.filter((d) => !crisis && (d.audience === 'mine' ? paid && signed(d.uploadedBy) : paid || d.sharePro)),
    locations: s.locationCheckins.filter((c) => paid && writing(c.memberId, c.at) && (!c.outAt || writing(c.memberId, c.outAt))),
  };
}
