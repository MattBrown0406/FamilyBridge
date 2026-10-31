import { Ionicons } from '@expo/vector-icons';
import { isLinkLive } from '@/store/careMap';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { CareJourney } from '@/components/care/CareJourney';
import { HandoffReview } from '@/components/care/HandoffReview';
import { ScopeToggles } from '@/components/care/ScopeToggles';
import { Body, Button, Card, Empty, Field, H2, Intro, Pill, Row, Screen, Section, Small } from '@/components/ui';
import { fmtWhen } from '@/lib/dates';
import { clearPendingConnect } from '@/lib/pendingConnect';
import { useCare } from '@/store/useCare';
import { colors, radius, space } from '@/theme';
import type { Organization, Scopes } from '@/types';

export default function Professionals() {
  const { t } = useTranslation('careTeam');
  const { care, canDecide, previewOrg, connect, defaultScopes } = useCare();
  // A code from sign-up or a provider's connect link arrives here ready to look up.
  const params = useLocalSearchParams<{ code?: string }>();
  const [code, setCode] = useState(() => (params.code ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12));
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
      void clearPendingConnect();
    }
  };

  // Look the prefilled code up once, so the parent/partner only has to choose what to share.
  useEffect(() => {
    if (code.length >= 6 && canDecide) void lookUp(code);
  }, []);

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      <Intro icon="briefcase" color={colors.bridge}>
        {t('intro')}
      </Intro>

      {(care.handoffs ?? []).filter((h) => h.status === 'pending').map((h) => (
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

      {care.links.some((l) => (l.kind ?? 'ongoing') === 'ongoing') ? (
        <Section title={t('journey.title')}>
          <Small>{t('journey.body')}</Small>
          <CareJourney care={care} />
        </Section>
      ) : null}
    </Screen>
  );
}
