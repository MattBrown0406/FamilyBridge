import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Body, Button, Card, H2, Label, Small } from '@/components/ui';
import { fmtWhen, money } from '@/lib/dates';
import { sharingPreview } from '@/lib/sharingPreview';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import { SCOPES, type Scopes, type Scope } from '@/types';

type Props = { orgId: string; name: string; value: Scopes; paid?: boolean; since?: string; crisis?: boolean };
export function SharingPreview(props: Props) {
  const [open, setOpen] = useState(false);
  const { t } = useTranslation('careTeam');
  return <>
    <Button kind="secondary" icon="eye-outline" title={t(open ? 'preview.hide' : 'preview.show', { name: props.name })} onPress={() => setOpen(!open)} />
    {open ? <PreviewRecords {...props} /> : null}
  </>;
}

function PreviewRecords({ orgId, name, value, paid, since, crisis }: Props) {
  const { t } = useTranslation('careTeam');
  const { state: s, member } = useFamily();
  const [expanded, setExpanded] = useState('');
  const p = sharingPreview(s, orgId, value, !!paid, since, crisis);
  const who = (id: string) => member(id)?.name ?? '—';
  const rows: Record<Scope, string[]> = {
    money: p.scopes.money ? s.financeRequests.map((r) => [who(r.requesterId), money(r.amount), r.purpose].join(' · ')) : [],
    meetings: p.scopes.meetings ? s.meetings.map((m) => [who(m.memberId), m.date, m.name || m.type].join(' · ')) : [],
    appointments: p.scopes.appointments ? s.appointments.map((a) => [who(a.memberId), fmtWhen(a.at), a.title, a.provider].filter(Boolean).join(' · ')) : [],
    meds: [...p.meds.map((m) => [who(m.memberId), m.name, m.dose].join(' · ')), ...p.doses.map((d) => [d.day, d.time, p.meds.find((m) => m.id === d.medId)?.name].join(' · '))],
    tests: p.scopes.tests ? s.drugTests.map((r) => [who(r.memberId), r.day, r.kind, r.result].join(' · ')) : [],
    plan: p.scopes.plan ? [...s.boundaries.map((b) => b.ifText + ' → ' + b.thenText), ...s.goals.map((g) => g.title),
      ...s.wins.map((w) => w.text), ...s.agenda.map((a) => a.text), ...s.careTeam.map((c) => c.name), ...s.relapsePlan.warningSigns] : [],
    checkins: p.scopes.checkins ? s.checkIns.map((c) => [who(c.memberId), c.day, t('preview.mood', { mood: c.mood, stress: c.stress }), c.note].filter(Boolean).join(' · ')) : [],
    chat: [...p.chat.map((m) => fmtWhen(m.at) + ' · ' + m.text), ...p.notes.map((c) => c.summary),
      ...p.outreach.map((m) => m.body), ...p.insights.map((r) => t('preview.insight', { date: fmtWhen(r.createdAt) }))],
  };
  const group = (id: string, title: string, items: string[]) => <View key={id} style={{ gap: 5 }}>
    {items.length ? <Button small kind="secondary" title={title + ' · ' + items.length} icon={expanded === id ? 'chevron-up' : 'chevron-down'} onPress={() => setExpanded(expanded === id ? '' : id)} />
      : <Small>{title} · {t('preview.none')}</Small>}
    {expanded === id ? items.map((item, i) => <Body key={i}>• {item}</Body>) : null}
  </View>;
  const off = SCOPES.filter((k) => !p.scopes[k]).map((k) => t('scopes.' + k + '.title'));
  return <Card tint={colors.bridgeSoft} style={{ gap: space(2) }}>
    <H2>{name}</H2><Small>{t('preview.help')}</Small>
    <Label>{t('preview.shared')}</Label>
    {SCOPES.filter((k) => p.scopes[k]).map((k) => group(k, t('scopes.' + k + '.title'), rows[k]))}
    {!crisis && group('docs', t('preview.docs'), p.docs.map((d) => d.title))}
    {paid && group('location', t('preview.location'), p.locations.map((l) => fmtWhen(l.at) + ' · ' + l.label))}
    <Small>{t('connect.alwaysShared')}</Small>
    <Label>{t('preview.private')}</Label>
    {off.length ? <Body>{off.join(' · ')}</Body> : null}
    <Small>{t(paid ? 'preview.paid' : 'preview.excluded')}</Small>
  </Card>;
}
