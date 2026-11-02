import type { CareMessage, FamilyLink, Member } from '@/types';

const DAY = 24 * 3600e3;

/** Who a practice's message goes to: everyone, the family's helpers only, or the id of someone in recovery (and helpers). */
export type ReplyAudience = 'everyone' | 'helpers' | string;

/**
 * What the practice's composer offers, and what the server would choose by itself (care_message_audience, keep the two
 * in step). `options` is empty when the thread has nothing private in it, and the choice doesn't come up.
 */
export function replyAudience(messages: CareMessage[], members: Member[], link: Pick<FamilyLink, 'kind' | 'expiresAt' | 'connectedBy'>, now: number): { auto: ReplyAudience; options: ReplyAudience[] } {
  const inRecovery = (id?: string) => { const m = members.find((x) => x.id === id); return m?.role === 'recovery' && !m.left; };
  const live = link.kind === 'crisis' && !!link.expiresAt && new Date(link.expiresAt).getTime() > now;
  const since = live ? new Date(link.expiresAt!).getTime() - DAY : now - 7 * DAY;
  const time = (m: CareMessage) => new Date(m.at).getTime();
  const family = messages.filter((m) => m.senderMemberId && time(m) >= since).sort((a, b) => time(b) - time(a));
  const last = family[0];
  let auto: ReplyAudience = 'everyone';
  if (last) {
    const answered = messages.some((m) => m.senderStaffId && time(m) > time(last));
    // Everything in a session is private.
    if (live || (last.hiddenFromRecovery && (now - time(last) < DAY || !answered))) {
      // A session someone in recovery started is theirs, unless a helper's urgent message is what's being answered.
      auto = inRecovery(last.senderMemberId) ? last.senderMemberId! : live && inRecovery(link.connectedBy) && !last.urgent ? link.connectedBy! : 'helpers';
    }
  } else if (live) {
    auto = inRecovery(link.connectedBy) ? link.connectedBy! : 'helpers';
  }
  const people = [...new Set([...family.map((m) => m.senderMemberId!), ...(live && link.connectedBy ? [link.connectedBy] : [])])].filter((id) => inRecovery(id));
  const privateLately = messages.some((m) => m.hiddenFromRecovery && now - time(m) < 14 * DAY);
  if (!live && !privateLately) return { auto, options: [] };
  return { auto, options: [...(live ? [] : ['everyone']), 'helpers', ...people] };
}
