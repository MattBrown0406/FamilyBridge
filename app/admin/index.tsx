import { Ionicons } from '@expo/vector-icons';
import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { ConfirmSwitch } from '@/components/admin/ConfirmSwitch';
import { DangerConfirm } from '@/components/admin/DangerConfirm';
import { DirectoryAdmin } from '@/components/admin/DirectoryAdmin';
import { FeatureSwitchesAdmin } from '@/components/admin/FeatureSwitchesAdmin';
import { UsageReportAdmin } from '@/components/admin/UsageReportAdmin';
import { useAdminApi, useAdminQuery } from '@/components/admin/useAdmin';
import { AdminLoading as Loading } from '@/components/admin/AdminLoading';
import { Segmented } from '@/components/care/Segmented';
import { Body, Button, Card, Empty, Field, H2, Intro, Pill, Row, Screen, Small, Unsplit } from '@/components/ui';
import { fmtDay, dayKey, relTime } from '@/lib/dates';
import type { AdminAccount } from '@/lib/adminApi';
import { ADMIN_LIST_MAX, adminListCapped } from '@/lib/adminLinks';
import { flagOn } from '@/lib/configFlag';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space, textColor } from '@/theme';
import { ConfirmButton } from '@/components/ConfirmButton';
import { useBusy } from '@/components/useBusy';

const SECTIONS = ['overview', 'families', 'practices', 'directory', 'accounts', 'settings', 'activity'] as const;
type Section = (typeof SECTIONS)[number];

export default function AdminHome() {
  const { t } = useTranslation('admin');
  const { mode, signOut, leaveDemo } = useFamily();
  const [section, setSection] = useState<Section>('overview');
  const [q, setQ] = useState('');
  const back = mode === 'pro' ? '/pro' : mode === 'synced' ? '/' : null;

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      <Intro icon="shield-half" color={colors.ink}>
        {t('privacyNote')}
      </Intro>
      <Button icon="people" title={t('demoFamily')} onPress={()=>router.push('/admin/presentation')} />
      <Segmented options={SECTIONS} value={section} onChange={(s) => { setSection(s); setQ(''); }} labels={Object.fromEntries(SECTIONS.map((s) => [s, s === 'directory' ? t('listing:admin.section') : t(`sections.${s}`)])) as Record<Section, string>} />
      {section === 'families' || section === 'practices' || section === 'accounts' ? (
        <Field value={q} onChangeText={setQ} placeholder={t(`search.${section}`)} autoCapitalize="none" />
      ) : null}

      {section === 'overview' ? <Overview go={setSection} /> : null}
      {section === 'families' ? <Families q={q} /> : null}
      {section === 'practices' ? <Practices q={q} /> : null}
      {section === 'directory' ? <DirectoryAdmin /> : null}
      {section === 'accounts' ? <Accounts q={q} /> : null}
      {section === 'settings' ? <Settings /> : null}
      {section === 'activity' ? <Activity /> : null}

      <View style={{ marginTop: space(6), gap: 8 }}>
        {back ? <Button kind="secondary" icon="arrow-back" title={mode === 'pro' ? t('backToPractice') : t('backToFamily')} onPress={() => router.replace(back)} /> : null}
        {mode === 'noFamily' ? <Button kind="secondary" icon="add" title={t('setUpOwn')} onPress={() => router.push('/onboarding')} /> : null}
        {mode === 'adminDemo' ? <Button kind="ghost" icon="log-out-outline" title={t('leaveDemo')} onPress={leaveDemo} /> : <Button kind="ghost" icon="log-out-outline" title={t('signOut')} onPress={signOut} />}
      </View>
    </Screen>
  );
}

function Overview({ go }: { go: (s: Section) => void }) {
  const { t } = useTranslation('admin');
  const { data, error, reload } = useAdminQuery((api) => api.overview(), []);
  if (!data) return <Loading error={error} reload={reload} />;
  const tiles: [string, number | null, Section, string?][] = [
    ['accounts', data.accounts, 'accounts'],
    ['families', data.families, 'families'],
    ['practices', data.practices, 'practices'],
    ['pendingMembers', data.pendingMembers, 'families', data.pendingMembers ? colors.sunrise : undefined],
    ['pendingStaff', data.pendingStaff, 'practices', data.pendingStaff ? colors.sunrise : undefined],
    ['activeCrisis', data.activeCrisis, 'practices', data.activeCrisis ? colors.coral : undefined],
    ['premiumFamilies', data.premiumFamilies, 'families'],
  ];
  return (
    <View style={{ gap: space(3) }}>
      {data.crisisLines === 0 ? (
        <Card tint={colors.sunriseSoft} style={{ gap: 6 }}>
          <Row>
            <Ionicons name="warning" size={18} color={colors.sunrise} />
            <Body style={{ flex: 1, fontWeight: '800' }}>{t('noCrisisLine')}</Body>
          </Row>
          <Small style={{ color: colors.ink }}>{t('noCrisisLineBody')}</Small>
          <Button small kind="secondary" title={t('sections.practices')} onPress={() => go('practices')} />
        </Card>
      ) : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space(2.5) }}>
        {tiles.map(([k, n, target, color]) => (
          <Pressable accessibilityRole="button" key={k} onPress={() => go(target)} style={{ flexGrow: 1, flexBasis: '30%', minWidth: 100, backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: color ?? colors.line, padding: space(3), gap: 2 }}>
            <Text style={{ fontSize: 24, fontWeight: '900', color: color ? textColor(color) : colors.ink, fontVariant: ['tabular-nums'] }}>{n ?? '—'}</Text>
            <Small style={{ fontSize: 12, fontWeight: '700' }}>{t(`overview.${k}`)}</Small>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

/** The list stops at the server's limit: say so, so a family or practice that isn't here isn't read as missing. */
function useCappedNote(list: { length: number; capped?: boolean } | null, q: string, tile: 'families' | 'practices') {
  const { t } = useTranslation('admin');
  // The Overview's count is read only for a list that's full (it's what says there are more).
  const full = !!list && list.length >= ADMIN_LIST_MAX;
  const { data: overview } = useAdminQuery((api) => (full ? api.overview() : Promise.resolve(null)), [full]);
  if (!list || !adminListCapped(list, overview?.[tile], !!q.trim())) return null;
  return <Small style={{ color: colors.ink }}>{t(`listCapped.${tile}`, { count: list.length })}</Small>;
}

function Families({ q }: { q: string }) {
  const { t } = useTranslation('admin');
  const { data, error, reload } = useAdminQuery((api) => api.families(q.trim() || undefined), [q]);
  const capped = useCappedNote(data, q, 'families');
  if (!data) return <Loading error={error} reload={reload} />;
  if (!data.length) return <Empty icon="home-outline" title={t('empty.families')} body={q ? t('empty.search') : t('empty.familiesBody')} />;
  return (
    <View style={{ gap: space(2.5) }}>
      {capped}
      {data.map((f) => (
        <Pressable accessibilityRole="button" key={f.id} onPress={() => router.push({ pathname: '/admin/family/[id]', params: { id: f.id } })}>
          <Card style={{ gap: 6 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <H2 style={{ fontSize: 16, flex: 1 }}>{f.name}</H2>
              <Ionicons name="chevron-forward" size={18} color={colors.muted} />
            </Row>
            <Row style={{ flexWrap: 'wrap', gap: 6 }}>
              <Pill text={t('membersCount', { count: f.members })} color={colors.bridge} icon="people" />
              {f.pending ? <Pill text={t('pendingCount', { count: f.pending })} color={colors.sunrise} icon="hourglass" /> : null}
              {f.premium ? <Pill text={t('plusPill')} color={colors.sage} icon="star" /> : null}
              {f.practices.map((p) => <Pill key={p} text={p} color={colors.plum} icon="briefcase" />)}
            </Row>
            <Small>{t('created', { day: fmtDay(dayKey(new Date(f.createdAt))) })}</Small>
          </Card>
        </Pressable>
      ))}
    </View>
  );
}

function Practices({ q }: { q: string }) {
  const { t } = useTranslation('admin');
  const { data, error, reload } = useAdminQuery((api) => api.practices(q.trim() || undefined), [q]);
  const capped = useCappedNote(data, q, 'practices');
  if (!data) return <Loading error={error} reload={reload} />;
  if (!data.length) return <Empty icon="business-outline" title={t('empty.practices')} body={q ? t('empty.search') : t('empty.practicesBody')} />;
  return (
    <View style={{ gap: space(2.5) }}>
      {capped}
      {data.map((p) => (
        <Pressable accessibilityRole="button" key={p.id} onPress={() => router.push({ pathname: '/admin/practice/[id]', params: { id: p.id } })}>
          <Card style={{ gap: 6 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <H2 style={{ fontSize: 16, flex: 1 }}>{p.name}</H2>
              <Ionicons name="chevron-forward" size={18} color={colors.muted} />
            </Row>
            <Row style={{ flexWrap: 'wrap', gap: 6 }}>
              <Pill text={t(`pro:kinds.${p.kind}`)} color={colors.muted} />
              {p.isCrisisLine ? <Pill text={t('crisisLine')} color={colors.coral} icon="medkit" /> : null}
              {p.plan && p.plan !== 'none' && p.planUntil && new Date(p.planUntil).getTime() > Date.now() ? <Pill text={p.billingPeriod ? `${t(`plans.${p.plan}`)} · ${t(`periods.${p.billingPeriod}`)}` : t(`plans.${p.plan}`)} color={colors.sage} icon="card" /> : null}
              <Pill text={t('staffCount', { count: p.staff })} color={colors.bridge} icon="people" />
              {p.pending ? <Pill text={t('pendingCount', { count: p.pending })} color={colors.sunrise} icon="hourglass" /> : null}
              <Pill text={t('familiesCount', { count: p.families })} color={colors.plum} icon="home" />
            </Row>
          </Card>
        </Pressable>
      ))}
    </View>
  );
}

function AccountRow({ a, onChanged }: { a: AdminAccount; onChanged: () => void }) {
  const { t } = useTranslation('admin');
  const api = useAdminApi();
  const [open, setOpen] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  // One action at a time (a double tap on Reset password sent two emails).
  const { busy, guard } = useBusy();
  const run = (fn: () => Promise<void>, done: string) =>
    guard(async () => {
      setMsg(null);
      try {
        await fn();
        setMsg(done);
        onChanged();
      } catch (e) {
        setMsg(e instanceof Error ? e.message : String(e));
      }
    });
  return (
    <Card style={{ gap: 8, borderColor: a.banned ? colors.coral : colors.line }}>
      <Pressable accessibilityRole="button" aria-expanded={open} onPress={() => setOpen(!open)}>
        <Row style={{ justifyContent: 'space-between' }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Body style={{ fontWeight: '800' }}><Unsplit text={a.email} /></Body>
            <Small>{a.lastSignIn ? t('lastSeen', { when: relTime(a.lastSignIn) }) : t('neverSignedIn')}</Small>
          </View>
          <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />
        </Row>
      </Pressable>
      <Row style={{ flexWrap: 'wrap', gap: 6 }}>
        {a.isAdmin ? <Pill text={t('admin')} color={colors.ink} icon="shield-half" /> : null}
        {a.banned ? <Pill text={t('disabled')} color={colors.coral} icon="ban" /> : null}
        {a.families.map((f) => <Pill key={`f${f.id}`} text={`${f.name} · ${t(`common:roles.${f.role}`)}${f.status === 'pending' ? ` · ${t('pending')}` : ''}`} color={colors.bridge} icon="home" />)}
        {a.practices.map((p) => <Pill key={`p${p.id}`} text={`${p.name} · ${t(`roleStaff.${p.role}`)}${p.status === 'pending' ? ` · ${t('pending')}` : ''}`} color={colors.plum} icon="briefcase" />)}
        {!a.families.length && !a.practices.length ? <Pill text={t('noMembership')} color={colors.muted} /> : null}
      </Row>
      {open ? (
        <View style={{ gap: 8 }}>
          <Row style={{ flexWrap: 'wrap', gap: 8 }}>
            {a.banned ? (
              <Button small kind="success" icon="checkmark-circle" title={t('enable')} disabled={busy} onPress={() => run(() => api.run({ action: 'account.unban', id: a.id }), t('enabled'))} />
            ) : (
              <ConfirmButton kind="secondary" icon="ban" disabled={busy} title={t('disable')} message={t('confirm.disable', { email: a.email })} onConfirm={() => run(() => api.run({ action: 'account.ban', id: a.id }), t('disabledDone'))} />
            )}
            <Button small kind="secondary" icon="key" title={t('resetPassword')} disabled={busy} onPress={() => run(() => api.run({ action: 'account.resetPassword', id: a.id }), t('resetSent', { email: a.email }))} />
          </Row>
          <DangerConfirm label={t('deleteAccount')} expected={a.email} body={t('deleteAccountBody')} onConfirm={async (typed) => { await api.run({ action: 'account.delete', id: a.id, confirm: typed }); onChanged(); }} />
        </View>
      ) : null}
      {msg ? <Small style={{ color: colors.ink }}>{msg}</Small> : null}
    </Card>
  );
}

function Accounts({ q }: { q: string }) {
  const { t } = useTranslation('admin');
  const { data, error, reload } = useAdminQuery((api) => api.accounts(q.trim() || undefined), [q]);
  if (!data) return <Loading error={error} reload={reload} />;
  // The search stops at the server's bound: say so, so a miss isn't read as "no such account".
  const truncated = data.truncated ? <Small style={{ color: colors.ink }}>{t('accountsTruncated')}</Small> : null;
  const capped = data.capped ? <Small style={{ color: colors.ink }}>{t('accountsCapped')}</Small> : null;
  if (!data.accounts.length) return <View style={{ gap: space(2.5) }}>{truncated}<Empty icon="person-outline" title={t('empty.accounts')} body={t('empty.search')} /></View>;
  return (
    <View style={{ gap: space(2.5) }}>
      <Small>{t('accountsIntro')}</Small>
      {capped}
      {truncated}
      {data.accounts.map((a) => <AccountRow key={a.id} a={a} onChanged={reload} />)}
    </View>
  );
}

function Settings() {
  const { t } = useTranslation('admin');
  const { data, error, reload, api } = useAdminQuery((a) => a.overview(), []);
  const [settingErr, setSettingErr] = useState<string | null>(null);
  const { busy, guard } = useBusy();
  if (!data) return <Loading error={error} reload={reload} />;
  // As the database reads it (a hand-written "true" or 1 also turns it on).
  const requiresPlus = flagOn(data.config.crisis_requires_plus);
  return (
    <View style={{ gap: space(3) }}>
    <Card style={{ gap: space(2) }}>
      <ConfirmSwitch
        title={t('settings.crisisPlus')}
        body={t('settings.crisisPlusBody')}
        value={requiresPlus}
        disabled={busy}
        messageOn={t('confirm.crisisPlusOn')}
        messageOff={t('confirm.crisisPlusOff')}
        onConfirm={(v) =>
          guard(async () => {
            setSettingErr(null);
            try {
              await api.run({ action: 'config.set', key: 'crisis_requires_plus', value: v });
            } catch (e) {
              setSettingErr(e instanceof Error ? e.message : String(e));
            }
            await reload();
          })
        }
      />
      {settingErr ? <Small style={{ color: colors.coralDeep }}>{settingErr}</Small> : null}
    </Card>
    <FeatureSwitchesAdmin />
    <UsageReportAdmin />
    </View>
  );
}

function Activity() {
  const { t } = useTranslation('admin');
  const { data, error, reload } = useAdminQuery((api) => api.audit(), []);
  if (!data) return <Loading error={error} reload={reload} />;
  if (!data.length) return <Empty icon="list-outline" title={t('empty.activity')} body={t('empty.activityBody')} />;
  return (
    <View style={{ gap: 8 }}>
      <Small>{t('activityIntro')}</Small>
      {data.map((r) => (
        <Card key={r.id} style={{ gap: 2, padding: space(3) }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Body style={{ fontWeight: '700', flex: 1 }}>{t(`actions.${r.action}`, { defaultValue: r.action })}</Body>
            <Small>{relTime(r.at)}</Small>
          </Row>
          <Small>
            {r.adminEmail}
            {r.detail && Object.keys(r.detail).length ? ` · ${Object.entries(r.detail).filter(([k]) => k !== 'id').map(([k, v]) => `${k}: ${String(v)}`).join(', ')}` : ''}
          </Small>
        </Card>
      ))}
    </View>
  );
}
