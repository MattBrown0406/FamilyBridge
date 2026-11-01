import enAppointments from '@/locales/en/appointments.json';
import esAppointments from '@/locales/es/appointments.json';
import enAuth from '@/locales/en/auth.json';
import esAuth from '@/locales/es/auth.json';
import enCommon from '@/locales/en/common.json';
import esCommon from '@/locales/es/common.json';
import type { ApptKind, Role } from '@/types';

type Translate = (key: string) => string;

// Older versions saved the adder's-language label as the text when none was typed (and plan imports saved the type
// key). Those read as "no text given", so every reader sees the label in their own language.
const KIND_LABELS = [enAppointments.kinds, esAppointments.kinds] as Record<string, string>[];
const ROLE_LABELS = [enCommon.roles, esCommon.roles] as Record<string, string>[];
const RECOVERY_LABELS = [enAuth.onboarding.roleRecovery, esAuth.onboarding.roleRecovery];

const savedKindLabel = (title: string, kind: ApptKind) => title === kind || KIND_LABELS.some((l) => l[kind] === title);
// Any role's label counts: an admin can change someone's role, and the relation saved with the old role stays.
const savedRoleLabel = (relation: string, _role: Role) =>
  ROLE_LABELS.some((l) => Object.values(l).includes(relation)) || RECOVERY_LABELS.includes(relation);

/** An appointment's name: what was typed, else its type in the reader's language. */
export function apptName(a: { title?: string | null; kind: ApptKind }, t: Translate): string {
  const title = (a.title ?? '').trim();
  return title && !savedKindLabel(title, a.kind) ? title : t(`appointments:kinds.${a.kind}`);
}

/** What the member typed as their relation, or '' when nothing was (an empty or saved role label). */
export function typedRelation(m: { relation?: string | null; role: Role }): string {
  const relation = (m.relation ?? '').trim();
  return relation && !savedRoleLabel(relation, m.role) ? relation : '';
}

/** How a member is related to the family: what they typed, else their role in the reader's language. */
export function memberRelation(m: { relation?: string | null; role: Role }, t: Translate): string {
  const relation = (m.relation ?? '').trim();
  return relation && !savedRoleLabel(relation, m.role) ? relation : t(`common:roles.${m.role}`);
}
