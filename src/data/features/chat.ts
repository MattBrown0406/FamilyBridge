import { FORMER_MEMBER_ID, FORMER_STAFF_ID } from '@/store/careMap';
import type { ChatMessage } from '@/types';
import { opt, ts, type Feature, type Spec } from '@/data/features/spec';

/*
 * The family chat (7.0 data layer). Moved here unchanged from src/store/sync.ts. Live: a message from someone else is
 * read on its own when the family's channel says chat_messages changed (FamilyStore's live reads). Never queued
 * offline: a message shows as sent only once the server has it, and a refused one goes back in the box (chat.tsx).
 */
export const chat: Spec<ChatMessage> = {
  table: 'chat_messages',
  key: (x) => x.id,
  toRow: (x, f) => ({ id: x.id, family_id: f, member_id: x.memberId === 'system' || x.memberId === FORMER_MEMBER_ID ? null : x.memberId, kind: x.kind ?? 'message', text: x.text, reply_to: x.replyTo ?? null }),
  // A post with neither a member nor a staff member: the app's own notices are pause notices only (guard_chat_message).
  // Any other kind with a practice (org_id, which the server sets on every professional's post) is a professional's
  // whose staff member was removed since (sender_staff_id is set null on delete): a practice post, from a former team
  // member. With no practice either it was a family member's, left behind by the admin's earlier member.remove
  // (member_id set null on delete): a former family member's message.
  fromRow: (r) => ({
    id: r.id, memberId: r.member_id ?? (r.kind !== 'pause' && !r.sender_staff_id && !r.org_id ? FORMER_MEMBER_ID : 'system'), kind: r.kind, text: r.text, at: ts(r.at)!,
    senderStaffId: r.sender_staff_id ?? (!r.member_id && r.kind !== 'pause' && r.org_id ? FORMER_STAFF_ID : undefined), orgId: opt(r.org_id), replyTo: opt(r.reply_to),
    // The server sets posted_by itself (never sent from here): a pause notice is shown as its poster's.
    postedBy: opt(r.posted_by),
  }),
  insertOnly: true,
};

export const CHAT_FEATURE: Feature = { name: 'chat', specs: { chat }, queueOffline: false };
