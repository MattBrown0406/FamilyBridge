import { Ionicons } from '@expo/vector-icons';
import { hasCareJourney, isLinkLive } from '@/store/careMap';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { CareJourney } from '@/components/care/CareJourney';
import { HandoffReview } from '@/components/care/HandoffReview';
import { ScopeToggles } from '@/components/care/ScopeToggles';
import { Body, Button, Card, Empty, Field, H2, Intro, Pill, Row, Screen, Section, Small } from '@/components/ui';
import { fmtWhen } from '@/lib/dates';
import { familyPendingHandoffs } from '@/lib/handoffs';
import { clearPendingConnect, readPendingConnect } from '@/lib/pendingConnect';
import { useFamily } from '@/store/FamilyStore';
import { useCare } from '@/store/useCare';
import { colors, radius, space } from '@/theme';
import type { Organization, Scopes } from '@/types';

export default function Professionals() {
  const { t } = useTranslation('careTeam');
  const { care, canDecide, previewOrg, connect, defaultScopes } = useCare();
  // The code saved from a link or at sign-up is for the real account, not the demo.
  const { mode } = useFamily();
  const synced = mode === 'synced';
  const loaded = mode !== 'loading';
  // A code from sign-up or a provider's connect link arrives here ready to look up.
  const params = useLocalSearchParams<{ code?: string }>();
  const clean = (c?: string | null) => (c ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
  const [code, setCode] = useState(() => clean(params.code));
  const [found, setFound] = useState<Organization | null>(null);
  const [scopes, setScopes] = useState<Scopes>(defaultScopes);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const active = care.links.filter((l) => isLinkLive(l));
  const org = (id: string) => care.orgs.find((o) => o.id === id);
  const now = Date.now();

  const lookUp = async (c = code) => {
    setErr(null);
    setBusy(true);
    const o = await previewOrg(c);
    setBusy(false);
    if (!o) setErr(t('connect.notFound'));
    setFound(o);
  };

  const doConnect = async () => {
    if (!found) return;
    setBusy(true);
    const e = await connect(code, scopes, found);
    setBusy(false);
    if (e) setErr(e);
    else {
      setFound(null);
      setCode('');
      if (synced) void clearPendingConnect();
    }
  };

  // A new code in the link replaces the one in the field; with none, the code saved at sign-up fills it.
  // Only these prefilled codes are looked up by themselves (a typed code waits for the Look up button).
  const prefilled = useRef<string | null>(clean(params.code) || null);
  useEffect(() => {
    const p = clean(params.code);
    if (p) {
      prefilled.current = p;
      setCode(p);
    } else if (synced) {
      void readPendingConnect().then((c) => {
        const saved = clean(c);
        if (!saved) return;
        setCode((v) => {
          if (v) return v;
          prefilled.current = saved;
          return saved;
        });
      });
    }
  }, [params.code, synced]);

  // Look the prefilled code up once this person can decide, so they only have to choose what to share.
  useEffect(() => {
    // Wait for the account to load: before then, canDecide and the lookup run against the demo family.
    if (!loaded || !canDecide || !prefilled.current || prefilled.current !== code || code.length < 6) return;
    prefilled.current = null;
    void lookUp(code);
  }, [code, canDecide, loaded]);

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      <Intro icon="briefcase" color={colors.bridge}>
        {t('intro')}
      </Intro>

      {familyPendingHandoffs(care.handoffs, care.links).map((h) => (
        <HandoffReview key={h.id} h={h} />
      ))}

      {active.length === 0 ? <Empty icon="briefcase-outline" title={t('emptyTitle')} body={t('emptyBody')} /> : null}
      {active.map((l) => {
        const o = org(l.orgId);
        const lead = care.staff.find((s) => s.id === l.leadStaffId);
        const next = care.sessions.filter((s) => s.orgId === l.orgId && s.status === 'upcoming' && new Date(s.at).getTime() > now).sort((a, b) => a.at.localeCompare(b.at))[0];
        const open = care.tasks.filter((x) => x.orgId === l.orgId && !x.doneAt).length;
        const last = [...care.messages].filter((m) => m.orgId === l.orgId).sort((a, b) => b.at.localeCompare(a.at))[0];
        return (
          <Pressable key={l.id} onPress={() => router.push({ pathname: '/tools/professional/[orgId]', params: { orgId: l.orgId } })}>
            <Card style={{ gap: space(3) }}>
              <Row>
                <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: colors.bridgeSoft, alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name="briefcase" size={22} color={colors.bridgeDeep} />
                </View>
                <View style={{ flex: 1 }}>
                  <H2>{o?.name ?? t('unknownPractice')}</H2>
                  <Small>
                    {t(`kinds.${o?.kind ?? 'other'}`)}
                    {lead ? ` · ${t('leadBy', { name: lead.name })}` : ''}
                  </Small>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.muted} />
              </Row>
              <Row style={{ flexWrap: 'wrap', gap: 6 }}>
                {next ? <Pill text={t('nextSession', { when: fmtWhen(next.at) })} icon="calendar" color={colors.bridge} /> : null}
                {open ? <Pill text={t('openTasks', { count: open })} icon="checkbox" color={colors.sunrise} /> : null}
              </Row>
              {last ? (
                <Small numberOfLines={2} style={{ color: colors.ink }}>
                  “{last.text}”
                </Small>
              ) : null}
            </Card>
          </Pressable>
        );
      })}

      <Section title={t('connect.title')}>
        <Card style={{ gap: space(3) }}>
          {!canDecide ? (
            <Small>{t('connect.askParent')}</Small>
          ) : found ? (
            <>
              <View style={{ backgroundColor: colors.bridgeSoft, borderRadius: radius.md, padding: space(3), gap: 2 }}>
                <H2>{found.name}</H2>
                <Small>{t(`kinds.${found.kind}`)}</Small>
              </View>
              <Body>{t('connect.chooseWhat')}</Body>
              <ScopeToggles value={scopes} onChange={setScopes} />
              <Small>{t('connect.alwaysShared')}</Small>
              <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                <Button title={busy ? t('common:actions.oneMoment') : t('connect.confirm', { name: found.name })} icon="link" disabled={busy} onPress={doConnect} />
                <Button kind="ghost" title={t('common:actions.cancel')} onPress={() => setFound(null)} />
              </Row>
            </>
          ) : (
            <>
              <Small>{t('connect.howTo')}</Small>
              <Field value={code} onChangeText={(v) => setCode(v.toUpperCase())} placeholder={t('connect.placeholder')} autoCapitalize="characters" />
              <Button title={t('connect.lookUp')} icon="search" disabled={busy || code.trim().length < 6} onPress={() => lookUp()} />
            </>
          )}
          {err ? <Small style={{ color: colors.coral }}>{err}</Small> : null}
        </Card>
      </Section>

      {hasCareJourney(care.links) ? (
        <Section title={t('journey.title')}>
          <Small>{t('journey.body')}</Small>
          <CareJourney care={care} />
        </Section>
      ) : null}
    </Screen>
  );
}
