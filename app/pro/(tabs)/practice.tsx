import { useFeature } from '@/lib/featureSwitches';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Image, Platform, Share, Switch, Text, View } from 'react-native';
import { AccountSection } from '@/components/AccountSection';
import { AdminEntry } from '@/components/admin/AdminEntry';
import { useBrand } from '@/components/BrandProvider';
import { LanguagePicker } from '@/components/LanguagePicker';
import { BrandingCard } from '@/components/pro/BrandingCard';
import { ConnectFamilies } from '@/components/pro/ConnectFamilies';
import { PlanCard } from '@/components/pro/PlanCard';
import { ListingSection } from '@/components/pro/ListingSection';
import { Avatar, Body, Button, Card, H2, Label, Pill, Row, Screen, Section, Small } from '@/components/ui';
import { useFamily } from '@/store/FamilyStore';
import { ProErrorBanner } from '@/components/pro/ProErrorBanner';
import { usePro } from '@/store/ProStore';
import { staffStats, useCaseload } from '@/store/useCaseload';
import { colors, radius, space } from '@/theme';
import { supabase } from '@/lib/supabase';
import { ConfirmButton } from '@/components/ConfirmButton';
import { removeStaffErrorKey } from '@/lib/removeErrors';
import { orgPaid } from '@/lib/chatRelease';
import { IntakeSetupSection } from '@/components/intake/IntakeParts';
import { UsageOptOut } from '@/components/usage/UsageOptOut';

function CodeCard({ label, code, body, share, children }: { label: string; code: string; body: string; share: string; children?: ReactNode }) {
  const { t } = useTranslation('pro');
  const [copied, setCopied] = useState(false);
  const [copyFailed, setCopyFailed] = useState(false);
  const doShare = async () => {
    if (Platform.OS === 'web') {
      try {
        await navigator.clipboard.writeText(share);
        setCopied(true);
        setCopyFailed(false);
      } catch {
        setCopied(false);
        setCopyFailed(true);
      }
    } else {
      Share.share({ message: share }).catch(() => {});
    }
  };
  return (
    <Card style={{ gap: space(2) }}>
      <Label>{label}</Label>
      <Text selectable style={{ fontSize: 28, fontWeight: '900', letterSpacing: 4, color: colors.bridgeDeep, fontVariant: ['tabular-nums'] }}>
        {code}
      </Text>
      <Small>{body}</Small>
      <Button small kind="secondary" icon={copied ? 'checkmark' : 'share-outline'} title={copied ? t('copied') : t('shareCode')} onPress={doShare} />
      {copyFailed ? <Small style={{ color: colors.coralDeep }}>{t('common:errors.copyFailed')}</Small> : null}
      {children}
    </Card>
  );
}

export default function Practice() {
  const { t } = useTranslation('pro');
  const { mode, signOut, leaveDemo, isAdmin } = useFamily();
  const { pro, me, approveStaff, resetDemo, refresh } = usePro();
  const support = useFeature('support_center');
  const programs = useFeature('organization_programs');
  const paidPlan = orgPaid(pro?.org);
  const { rows } = useCaseload();
  const brand = useBrand();
  const [err, setErr] = useState<string | null>(null);
  const [staffErr, setStaffErr] = useState<{ id: string; text: string } | null>(null);
  const owner = me?.role === 'owner';
  const orgId = pro?.org.id;
  // The staff code lets anyone join the team, so only the owner can read it (not part of the practice's row).
  const [staffCode, setStaffCode] = useState<string | null>(null);
  // Each read of the code and each new code made here takes a number: a read started before a newer one (or before a
  // new code was made) never puts its older code back on screen.
  const codeSeq = useRef(0);
  const readFor = useRef('');
  const [staffRead, setStaffRead] = useState(0);
  // A new code made on this screen ('done' shows while it is the code on screen; a newer one read later replaces it).
  const [madeCode, setMadeCode] = useState<{ org?: string; code: string } | null>(null);
  const [codeErr, setCodeErr] = useState<string | null>(null);
  // The pending staff member whose Approve or Decline is running: both wait for it (a second Approve tap answered
  // "Someone already took care of this"). The ref also catches a second tap before the screen redraws.
  const [staffBusy, setStaffBusy] = useState<string | null>(null);
  const staffBusyRef = useRef<string | null>(null);
  const decideStaff = async (id: string, approve: boolean) => {
    if (staffBusyRef.current) return;
    staffBusyRef.current = id;
    setStaffBusy(id);
    setErr(null);
    try {
      setErr(await approveStaff(id, approve));
    } finally {
      staffBusyRef.current = null;
      setStaffBusy(null);
    }
  };
  useEffect(() => {
    let live = true;
    const key = `${mode}:${owner}:${orgId}`;
    // Another practice or account: its code isn't known yet (a re-read of the same one keeps it showing).
    if (readFor.current !== key) {
      readFor.current = key;
      setStaffCode(null);
      setMadeCode(null);
      setCodeErr(null);
    }
    if (mode === 'pro' && owner && orgId && supabase) {
      const seq = ++codeSeq.current;
      supabase.rpc('org_staff_code', { oid: orgId }).then(({ data }) => live && seq === codeSeq.current && typeof data === 'string' && setStaffCode(data), () => {});
    }
    return () => {
      live = false;
    };
  }, [mode, owner, orgId, staffRead]);
  // The owner can replace the staff code, so someone who shouldn't join can't keep asking with the old one.
  const newStaffCode = async () => {
    setCodeErr(null);
    const seq = ++codeSeq.current;
    const { data, error } = (await supabase?.rpc('regenerate_staff_code', { p_org: orgId })) ?? { data: null, error: { message: 'offline' } };
    if (error || typeof data !== 'string' || !data) return setCodeErr(/only the practice owner can change the staff code/i.test(error?.message ?? '') ? t('staffNewCode.notOwner') : t('staffNewCode.failed'));
    if (seq === codeSeq.current) setStaffCode(data);
    setMadeCode({ org: orgId, code: data });
    setStaffRead((n) => n + 1);
  };
  // Still loading, or this account is no longer on the team: always leave a way out.
  if (!pro) {
    return (
      <Screen>
        <ActivityIndicator color={colors.muted} />
        <Button kind="ghost" icon="log-out-outline" title={t('signOut')} onPress={signOut} />
      </Screen>
    );
  }
  const code = mode === 'pro' ? staffCode : pro.org.staffCode;
  const active = pro.staff.filter((s) => s.status === 'active');
  const pending = pro.staff.filter((s) => s.status === 'pending');

  return (
    <Screen>
      <ProErrorBanner />
      <Card tint={brand ? colors.bridgeSoft : undefined} style={{ flexDirection: 'row', alignItems: 'center', gap: space(3) }}>
        {brand?.logoUrl ? (
          <Image source={{ uri: brand.logoUrl }} accessibilityLabel={brand.name} resizeMode="contain" style={{ width: 52, height: 52, borderRadius: radius.md }} />
        ) : (
          <View style={{ width: 52, height: 52, borderRadius: radius.md, backgroundColor: colors.bridgeDeep, alignItems: 'center', justifyContent: 'center' }}>
            <Ionicons name="business" size={26} color="#fff" />
          </View>
        )}
        <View style={{ flex: 1 }}>
          <H2 style={{ color: colors.bridgeDeep }}>{brand?.name ?? pro.org.name}</H2>
          <Small>
            {t(`kinds.${pro.org.kind}`)} · {t('familiesCount', { count: rows.length })}
          </Small>
        </View>
      </Card>

      {pro.org.connectCode ? (
        <>
          <CodeCard key={pro.org.connectCode} label={t('connectCodeLabel')} code={pro.org.connectCode} body={t(paidPlan ? 'connectCodeBodyPaid' : 'connectCodeBody')} share={t(paidPlan ? 'connectSharePaid' : 'connectShare', { name: pro.org.brandName?.trim() || pro.org.name, code: pro.org.connectCode })} />
          <ConnectFamilies code={pro.org.connectCode} practice={brand?.name ?? pro.org.brandName ?? pro.org.name} paid={paidPlan} />
        </>
      ) : null}
      {/* Keyed on the code: a new code starts with Share again, not the old code's "Copied". */}
      {owner && code ? (
        <CodeCard key={code} label={t('staffCodeLabel')} code={code} body={t('staffCodeBody')} share={t('staffShare', { name: pro.org.name, code })}>
          {mode === 'pro' ? <ConfirmButton icon="refresh" title={t('staffNewCode.button')} confirmTitle={t('staffNewCode.confirmTitle')} message={t('staffNewCode.confirm')} onConfirm={newStaffCode} /> : null}
          {madeCode && madeCode.org === orgId && madeCode.code === code && !codeErr ? <Small style={{ color: colors.ink }}>{t('staffNewCode.done')}</Small> : null}
          {codeErr ? <Small style={{ color: colors.coralDeep }}>{codeErr}</Small> : null}
        </CodeCard>
      ) : null}

      <Button kind="secondary" icon="bar-chart" title={t('report.open')} onPress={() => router.push('/pro/report')} />

      {(support || mode === 'proDemo') && !pro.org.isCrisisLine && <Button icon="notifications" title={t('partners:support')} onPress={() => router.push('/pro/support')} />}
      {(programs || mode === 'proDemo') && !pro.org.isCrisisLine ?
        <Button icon="school" title={t('partners:manage')} onPress={() => router.push('/pro/programs')} /> : null}
      {owner ? <PlanCard /> : null}

      {owner ? <BrandingCard /> : null}

      {owner && pending.length ? (
        <Section title={t('pendingStaff', { count: pending.length })}>
          {pending.map((s) => (
            <Card key={s.id} tint={colors.sunriseSoft} style={{ gap: space(2) }}>
              <Row>
                <Avatar member={{ id: s.id, name: s.name, role: 'professional', relation: '', color: colors.sunrise }} />
                <View style={{ flex: 1 }}>
                  <Body style={{ fontWeight: '800' }}>{s.name}</Body>
                  <Small>{s.title}</Small>
                </View>
              </Row>
              <Small>{t('approveStaffNote')}</Small>
              <Row style={{ gap: 8 }}>
                <Button small kind="success" icon="checkmark" title={t('approve')} disabled={staffBusy === s.id} onPress={() => decideStaff(s.id, true)} />
                <ConfirmButton kind="danger" icon="close" title={t('decline')} message={t('declineConfirm', { name: s.name })} disabled={staffBusy === s.id} onConfirm={() => decideStaff(s.id, false)} />
              </Row>
            </Card>
          ))}
          {/* Here, next to the buttons: lower down it's off screen and Approve looks like it did nothing. */}
          {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
        </Section>
      ) : null}

      <Section title={t('teamTitle')}>
        <Small>{t('teamIntro')}</Small>
        {active.map((s) => {
          const st = staffStats(rows, s.id);
          return (
            <Card key={s.id} style={{ gap: space(2) }}>
              <Row>
                <Avatar member={{ id: s.id, name: s.name, role: 'professional', relation: '', color: colors.bridgeDeep }} />
                <View style={{ flex: 1 }}>
                  <Body style={{ fontWeight: '800' }}>
                    {s.name}
                    {s.id === pro.meId ? ` (${t('common:you')})` : ''}
                  </Body>
                  <Small>
                    {s.title}
                    {s.role === 'owner' ? ` · ${t('owner')}` : ''}
                  </Small>
                </View>
              </Row>
              {owner ? (
              <Row style={{ flexWrap: 'wrap', gap: 6 }}>
                <Pill text={t('statFamilies', { count: st.families })} color={colors.bridge} icon="people" />
                <Pill text={st.medianReply === null ? t('statReplyNone') : t('statReply', { hours: Math.max(1, Math.round(st.medianReply)) })} color={st.medianReply !== null && st.medianReply > 24 ? colors.coral : colors.sage} icon="time" />
                {st.awaiting ? <Pill text={t('statAwaiting', { count: st.awaiting })} color={colors.sunrise} icon="mail-unread" /> : null}
                {st.overdue ? <Pill text={t('statOverdue', { count: st.overdue })} color={colors.coral} icon="alert-circle" /> : null}
              </Row>
              ) : null}
              {owner && mode === 'pro' && s.id !== pro.meId ? (
                <ConfirmButton
                  icon="person-remove"
                  title={t('removeStaff.button', { name: s.name })}
                  message={t('removeStaff.confirm', { name: s.name })}
                  onConfirm={async () => {
                    // A failed earlier remove's message doesn't outlive this try.
                    setStaffErr(null);
                    const { error } = (await supabase?.rpc('remove_staff', { p_staff: s.id })) ?? { error: null };
                    if (error) setStaffErr({ id: s.id, text: t(removeStaffErrorKey(error.message)) });
                    await refresh().catch(() => {});
                  }}
                />
              ) : null}
              {/* Here, next to the button: further down it's off screen and the person looks removed. */}
              {staffErr?.id === s.id ? <Small style={{ color: colors.coralDeep }}>{staffErr.text}</Small> : null}
            </Card>
          );
        })}
      </Section>

      {/* This person's own listing in "Find a professional" (each professional has their own). */}
      <ListingSection />

      {isAdmin ? <AdminEntry /> : null}

      <IntakeSetupSection />

      {mode === 'pro' && paidPlan && me ? <MorningSummary on={me.digest !== false} staffId={me.id} refresh={refresh} /> : null}

      <Section title={t('languageTitle')}>
        <LanguagePicker />
      </Section>
      {mode === 'pro' ? <UsageOptOut /> : null}

      <AccountSection />

      {err && !(owner && pending.length) ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
      {mode === 'proDemo' ? (
        <>
          <Button kind="ghost" icon="refresh" title={t('resetDemo')} onPress={resetDemo} />
          {process.env.EXPO_PUBLIC_DEMO_SITE === '1' ? null : <Button kind="ghost" icon="log-out-outline" title={t('leaveDemo')} onPress={leaveDemo} />}
        </>
      ) : (
        <Button kind="ghost" icon="log-out-outline" title={t('signOut')} onPress={signOut} />
      )}
    </Screen>
  );
}

/** The morning summary (pro-digest): this professional's own choice, saved on their own staff row. */
function MorningSummary({ on, staffId, refresh }: { on: boolean; staffId: string; refresh: () => Promise<unknown> }) {
  const { t } = useTranslation('pro');
  const [saving, setSaving] = useState<boolean | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const change = async (v: boolean) => {
    if (!supabase || saving !== null) return;
    setSaving(v);
    setErr(null);
    try {
      // A refused update can come back with no error and no row: that's not saved either.
      const { data, error } = await supabase.from('org_staff').update({ digest: v }).eq('id', staffId).select('id');
      if (error || !data?.length) setErr(t('morningSummary.failed'));
      await refresh();
    } catch {
      setErr(t('morningSummary.failed'));
    } finally {
      setSaving(null);
    }
  };
  return (
    <Section title={t('morningSummary.title')}>
      <Row style={{ alignItems: 'flex-start' }}>
        <Small style={{ flex: 1, color: colors.ink }}>{t('morningSummary.body')}</Small>
        <Switch accessibilityLabel={t('morningSummary.title')} value={saving ?? on} disabled={saving !== null} onValueChange={change} />
      </Row>
      {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
    </Section>
  );
}
