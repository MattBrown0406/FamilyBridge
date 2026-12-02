import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { DangerConfirm } from '@/components/admin/DangerConfirm';
import { FeatureSwitchesAdmin } from '@/components/admin/FeatureSwitchesAdmin';
import { useAdminQuery } from '@/components/admin/useAdmin';
import { AdminLoading } from '@/components/admin/AdminLoading';
import { Avatar, Body, Button, Card, Chips, H2, Label, Pill, Row, Screen, Section, Small } from '@/components/ui';
import { adminLinkExpired, adminLinkLive } from '@/lib/adminLinks';
import { dayKey, fmtDay, fmtWhen } from '@/lib/dates';
import type { AdminMember } from '@/lib/adminApi';
import { splitMembers } from '@/lib/adminMembers';
import { memberRelation } from '@/lib/labels';
import { colors, space } from '@/theme';
import type { Role } from '@/types';
import { ConfirmButton } from '@/components/ConfirmButton';
import { useBusy } from '@/components/useBusy';

const ROLES: Role[] = ['recovery', 'parent', 'spouse', 'sibling', 'child', 'grandparent'];

export default function AdminFamily() {
  const { t } = useTranslation('admin');
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: f, error, reload, api } = useAdminQuery((a) => a.family(id), [id]);
  const [editing, setEditing] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  // One change at a time (a double tap on Grant gave two credits); the buttons wait until the page has reloaded.
  const { busy, guard } = useBusy();

  const act = (fn: () => Promise<void>) =>
    guard(async () => {
      setMsg(null);
      try {
        await fn();
        await reload();
      } catch (e) {
        setMsg(e instanceof Error ? e.message : String(e));
      }
    });

  // A failed read or a deleted record: Try again, and Back so the screen isn't a dead end.
  // Named from the start: without a title of its own the bar shows the screen's file name ("family/[id]") while the
  // record is read, and for good when it can't be (deleted, or the read failed).
  if (!f) return <Screen><Stack.Screen options={{ title: t('familyTitle') }} /><AdminLoading error={error} reload={reload} back /></Screen>;

  const { current, former } = splitMembers(f.members);

  // Removed from the family: shown for the record, with no role and nothing to change.
  const formerCard = (m: AdminMember) => (
    <Card key={m.id} style={{ gap: 4 }}>
      <Row>
        <Avatar member={{ id: m.id, name: m.name, role: m.role, relation: m.relation, color: colors.muted }} />
        <View style={{ flex: 1 }}>
          <Body style={{ fontWeight: '800' }}>
            {m.name} <Small>· {memberRelation(m, t)}</Small>
          </Body>
          <Small>{t('removedOn', { day: fmtDay(dayKey(new Date(m.leftAt!))) })}</Small>
        </View>
      </Row>
    </Card>
  );

  const memberCard = (m: AdminMember) => (
    <Card key={m.id} style={{ gap: 8, borderColor: m.status === 'pending' ? colors.sunrise : colors.line }}>
      <Row>
        <Avatar member={{ id: m.id, name: m.name, role: m.role, relation: m.relation, color: m.status === 'pending' ? colors.sunrise : colors.bridge }} />
        <View style={{ flex: 1 }}>
          <Body style={{ fontWeight: '800' }}>
            {m.name} <Small>· {memberRelation(m, t)}</Small>
          </Body>
          <Small>{m.email ?? t('noAccountPlaceholder')}</Small>
        </View>
      </Row>
      <Row style={{ flexWrap: 'wrap', gap: 6 }}>
        <Pill text={t(`common:roles.${m.role}`)} color={colors.bridge} />
        {m.status === 'pending' ? <Pill text={t('pending')} color={colors.sunrise} icon="hourglass" /> : null}
        {m.banned ? <Pill text={t('disabled')} color={colors.coral} icon="ban" /> : null}
      </Row>
      <Row style={{ flexWrap: 'wrap', gap: 8 }}>
        {m.status === 'pending' ? <Button small kind="success" icon="checkmark" title={t('approve')} disabled={busy} onPress={() => act(() => api.run({ action: 'member.update', id: m.id, status: 'active' }))} /> : null}
        <Button small kind="secondary" icon="swap-horizontal" title={t('changeRole')} onPress={() => setEditing(editing === m.id ? null : m.id)} />
        <ConfirmButton icon="person-remove" disabled={busy} title={t('removeMember')} message={t('confirm.removeMember', { name: m.name })} onConfirm={() => act(() => api.run({ action: 'member.remove', id: m.id }))} />
      </Row>
      {editing === m.id ? (
        <View style={{ gap: 6 }}>
          <Small>{t('roleWarning')}</Small>
          <Chips options={ROLES} value={m.role} onChange={(r) => act(async () => { await api.run({ action: 'member.update', id: m.id, role: r }); setEditing(null); })} labels={Object.fromEntries(ROLES.map((r) => [r, t(`common:roles.${r}`)])) as Record<Role, string>} />
        </View>
      ) : null}
    </Card>
  );

  return (
    <Screen>
      <Stack.Screen options={{ title: f.name }} />
      <Card style={{ gap: 4 }}>
        <H2>{f.name}</H2>
        <Small>{t('created', { day: fmtDay(dayKey(new Date(f.createdAt))) })}</Small>
        <Small>
          {t('inviteCode')}: <Small style={{ fontWeight: '800', color: colors.ink }}>{f.inviteCode}</Small>
        </Small>
      </Card>
      <Section title={t('members')}>{current.map(memberCard)}</Section>
      {former.length ? <Section title={t('formerMembers')}>{former.map(formerCard)}</Section> : null}
      {f.crisis ? (
        <Section title={t('crisis.title')}>
          <Card style={{ gap: 6 }}>
            <Row style={{ flexWrap: 'wrap', gap: 6 }}>
              <Pill text={f.crisis.includedRemaining ? t('crisis.includedAvailable') : t('crisis.includedUsed')} color={f.crisis.includedRemaining ? colors.sage : colors.muted} icon="medkit" />
              <Pill text={t('crisis.credits', { count: f.crisis.credits })} color={f.crisis.credits ? colors.plum : colors.muted} icon="ticket" />
            </Row>
            {f.crisis.sessions.map((x) => (
              <Small key={x.startedAt}>{t(`crisis.session_${x.source}`, { when: fmtWhen(x.startedAt) })}</Small>
            ))}
            <Button small kind="secondary" icon="gift" title={t('crisis.grant')} disabled={busy} onPress={() => act(() => api.run({ action: 'crisis.grantCredit', id: f.id }))} />
            <Small>{t('crisis.grantNote')}</Small>
          </Card>
        </Section>
      ) : null}
      <Section title={t('connectedPractices')}>
        {f.links.length === 0 ? <Small>{t('noneConnected')}</Small> : null}
        {f.links.map((l) => (
          <Card key={l.id} style={{ gap: 4 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Body style={{ fontWeight: '700', flex: 1 }}>{l.orgName}</Body>
              <Pill text={l.kind !== 'crisis' ? t(`linkStatus.${l.status}`) : adminLinkLive(l) ? t('crisisSession') : t('crisisSessionEnded')} color={adminLinkLive(l) ? colors.sage : colors.muted} />
            </Row>
            {l.expiresAt && adminLinkLive(l) ? <Small>{t('endsAt', { when: fmtWhen(l.expiresAt) })}</Small> : null}
            {l.expiresAt && adminLinkExpired(l) ? <Small>{t('endedAt', { when: fmtWhen(l.expiresAt) })}</Small> : null}
          </Card>
        ))}
      </Section>
      {msg ? <Small style={{ color: colors.coralDeep }}>{msg}</Small> : null}
      <FeatureSwitchesAdmin familyId={f.id} />
      <Section title={t('dangerZone')}>
        <DangerConfirm label={t('deleteFamily')} expected={f.name} body={t('deleteFamilyBody')} onConfirm={async (typed) => { await api.run({ action: 'family.delete', id: f.id, confirm: typed }); if (router.canGoBack()) router.back(); else router.replace('/admin'); }} />
      </Section>
      <Label style={{ marginTop: space(4) }}>{t('privacyShort')}</Label>
    </Screen>
  );
}
