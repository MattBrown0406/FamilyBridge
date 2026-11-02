import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Avatar, Body, Button, Card, Row, Section, Small } from '@/components/ui';
import { memberRelation } from '@/lib/labels';
import { canManageFamily } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

/** Parents/partners approve or decline people who joined with the invite code. */
export function PendingApprovals() {
  const { t } = useTranslation('approval');
  const { state, me, mode, approveMember } = useFamily();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const pending = state.pendingMembers ?? [];
  if (!pending.length) return null;
  const canApprove = canManageFamily(me, state.members, mode === 'demo');

  const act = async (id: string, approve: boolean) => {
    setBusy(id);
    setErr(null);
    const e = await approveMember(id, approve);
    setBusy(null);
    if (e) setErr(e);
  };

  return (
    <Section title={t('sectionTitle', { count: pending.length })}>
      {pending.map((m) => (
        <Card key={m.id} tint={colors.sunriseSoft} style={{ gap: space(3) }}>
          <Row>
            <Avatar member={m} />
            <View style={{ flex: 1 }}>
              <Body style={{ fontWeight: '800' }}>{m.name}</Body>
              <Small>{memberRelation(m, t) === t(`common:roles.${m.role}`) ? t('wantsToJoinAsRole', { role: t(`common:roles.${m.role}`) }) : t('wantsToJoinAs', { role: t(`common:roles.${m.role}`), relation: memberRelation(m, t) })}</Small>
            </View>
          </Row>
          {canApprove ? (
            <Row style={{ flexWrap: 'wrap', gap: 8 }}>
              <Button small kind="success" icon="checkmark" title={t('approve')} disabled={busy === m.id} onPress={() => act(m.id, true)} />
              <ConfirmButton kind="danger" icon="close" title={t('decline')} message={t('declineConfirm', { name: m.name })} disabled={busy === m.id} onConfirm={() => act(m.id, false)} />
            </Row>
          ) : (
            <Small>{t('onlyParents')}</Small>
          )}
          <Small>{t('checkRole')}</Small>
          {/* Added without a phone and now joining: both rows would show, as two people. */}
          {canApprove && m.role === 'recovery' && state.members.some((x) => x.role === 'recovery' && !x.left && !x.userId) ? <Small style={{ color: colors.ink }}>{t('samePerson')}</Small> : null}
        </Card>
      ))}
      {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
    </Section>
  );
}
