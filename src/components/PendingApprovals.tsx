import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Avatar, Body, Button, Card, Row, Section, Small } from '@/components/ui';
import { isApprover } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

/** Parents/partners approve or decline people who joined with the invite code. */
export function PendingApprovals() {
  const { t } = useTranslation('approval');
  const { state, me, approveMember } = useFamily();
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const pending = state.pendingMembers ?? [];
  if (!pending.length) return null;
  const approversWithAccounts = state.members.filter((m) => isApprover(m) && m.userId);
  const canApprove = isApprover(me) || approversWithAccounts.length === 0;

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
              <Small>{t('wantsToJoinAs', { role: t(`common:roles.${m.role}`), relation: m.relation })}</Small>
            </View>
          </Row>
          {canApprove ? (
            <Row style={{ flexWrap: 'wrap', gap: 8 }}>
              <Button small kind="success" icon="checkmark" title={t('approve')} disabled={busy === m.id} onPress={() => act(m.id, true)} />
              <Button small kind="danger" icon="close" title={t('decline')} disabled={busy === m.id} onPress={() => act(m.id, false)} />
            </Row>
          ) : (
            <Small>{t('onlyParents')}</Small>
          )}
          <Small>{t('checkRole')}</Small>
        </Card>
      ))}
      {err ? <Small style={{ color: colors.coral }}>{err}</Small> : null}
    </Section>
  );
}
