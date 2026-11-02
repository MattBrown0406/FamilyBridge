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
import { cleanCode } from '@/lib/links';
import { clearPendingConnect, readPendingConnect } from '@/lib/pendingConnect';
import { useFamily } from '@/store/FamilyStore';
import { useCare } from '@/store/useCare';
import { colors, radius, space } from '@/theme';
import type { Organization, Scopes } from '@/types';

export default function Professionals() {
  const { t } = useTranslation('careTeam');
  const { care, careKnown, canDecide, previewOrg, connect, defaultScopes } = useCare();
  // The code saved from a link or at sign-up is for the real account, not the demo.
  const { mode, refresh, state } = useFamily();
  // A code saved while making another family on this device is that family's (pendingConnect.ts).
  const familyId = state?.familyId;
  const [retrying, setRetrying] = useState(false);
  const synced = mode === 'synced';
  const loaded = mode !== 'loading';
  // A code from sign-up or a provider's connect link arrives here ready to look up.
  const params = useLocalSearchParams<{ code?: string }>();
  const clean = (c?: string | null) => cleanCode(c ?? '').slice(0, 12);
  const [code, setCode] = useState(() => clean(params.code));
  // The practice a lookup found, with the code it was found by: Connect sends that code, never the field's.
  const [found, setFound] = useState<{ org: Organization; code: string } | null>(null);
  const [scopes, setScopes] = useState<Scopes>(defaultScopes);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const active = care.links.filter((l) => isLinkLive(l));
  const org = (id: string) => care.orgs.find((o) => o.id === id);
  const now = Date.now();

  // The field as it is now (read when a lookup answers) and the latest lookup: an answer for a code the field no
  // longer holds, or for an older lookup, is dropped, so the practice shown is always the one the code connects to.
  const current = useRef(code);
  current.current = code;
  const latest = useRef(0);
  const editCode = (v: string) => {
    const next = cleanCode(v);
    current.current = next;
    setCode(next);
    setFound((f) => (f && f.code !== next ? null : f));
  };

  const lookUp = async (c = code) => {
    const n = ++latest.current;
    setErr(null);
    setBusy(true);
    const { org: o, error } = await previewOrg(c);
    if (n !== latest.current) return;
    setBusy(false);
    if (current.current !== c) return;
    // A lookup that failed says why (the code stays in the field to try again); only a real no-match is "not found".
    if (error) setErr(error);
    else if (!o) setErr(t('connect.notFound'));
    setFound(o ? { org: o, code: c } : null);
  };

  // The practice the code found is already this family's (a live ongoing link): connecting again would replace what
  // they share with the switches below, so its page is offered instead.
  const already = found ? active.find((l) => l.orgId === found.org.id && l.kind !== 'crisis') : undefined;

  const doConnect = async () => {
    // Never while the care team is unknown (it may already be connected) or when it is already connected.
    if (!found || !careKnown || already) return;
    setBusy(true);
    const e = await connect(found.code, scopes, found.org);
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
      void readPendingConnect(familyId).then((c) => {
        const saved = clean(c);
        if (!saved) return;
        setCode((v) => {
          if (v) return v;
          prefilled.current = saved;
          return saved;
        });
      });
    }
  }, [params.code, synced, familyId]);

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

      {!careKnown ? (
        // The care team couldn't be read: say so with Retry, never "No professionals connected".
        <Card style={{ gap: space(2) }}>
          <Small style={{ color: colors.coralDeep }}>{t('careUnknown')}</Small>
          <Button small kind="secondary" icon="refresh" title={retrying ? t('common:actions.oneMoment') : t('common:actions.tryAgain')} disabled={retrying} onPress={async () => { setRetrying(true); await refresh().catch(() => {}); setRetrying(false); }} />
        </Card>
      ) : active.length === 0 ? <Empty icon="briefcase-outline" title={t('emptyTitle')} body={t('emptyBody')} /> : null}
      {active.map((l) => {
        const o = org(l.orgId);
        const lead = care.staff.find((s) => s.id === l.leadStaffId);
        const next = care.sessions.filter((s) => s.orgId === l.orgId && s.status === 'upcoming' && new Date(s.at).getTime() > now).sort((a, b) => a.at.localeCompare(b.at))[0];
        const open = care.tasks.filter((x) => x.orgId === l.orgId && !x.doneAt).length;
        const last = [...care.messages].filter((m) => m.orgId === l.orgId).sort((a, b) => b.at.localeCompare(a.at))[0];
        return (
          <Pressable accessibilityRole="button" key={l.id} onPress={() => router.push({ pathname: '/tools/professional/[orgId]', params: { orgId: l.orgId } })}>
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
          ) : found && already ? (
            <>
              <View style={{ backgroundColor: colors.bridgeSoft, borderRadius: radius.md, padding: space(3), gap: 2 }}>
                <H2>{found.org.name}</H2>
                <Small>{t(`kinds.${found.org.kind}`)}</Small>
              </View>
              <Body>{t('connect.already', { name: found.org.name })}</Body>
              <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                <Button title={t('connect.openPractice', { name: found.org.name })} icon="briefcase" onPress={() => { const orgId = already.orgId; setFound(null); setCode(''); router.push({ pathname: '/tools/professional/[orgId]', params: { orgId } }); }} />
                <Button kind="ghost" title={t('common:actions.cancel')} onPress={() => setFound(null)} />
              </Row>
            </>
          ) : found ? (
            <>
              <View style={{ backgroundColor: colors.bridgeSoft, borderRadius: radius.md, padding: space(3), gap: 2 }}>
                <H2>{found.org.name}</H2>
                <Small>{t(`kinds.${found.org.kind}`)}</Small>
              </View>
              <Body>{t('connect.chooseWhat')}</Body>
              <ScopeToggles value={scopes} onChange={setScopes} />
              <Small>{t('connect.alwaysShared')}</Small>
              {careKnown ? null : <Small style={{ color: colors.coralDeep }}>{t('connect.waitForTeam')}</Small>}
              <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                {careKnown ? (
                  <Button title={busy ? t('common:actions.oneMoment') : t('connect.confirm', { name: found.org.name })} icon="link" disabled={busy} onPress={doConnect} />
                ) : null}
                <Button kind="ghost" title={t('common:actions.cancel')} onPress={() => setFound(null)} />
              </Row>
            </>
          ) : (
            <>
              <Small>{t('connect.howTo')}</Small>
              <Field value={code} onChangeText={editCode} editable={!busy} placeholder={t('connect.placeholder')} autoCapitalize="characters" />
              <Button title={t('connect.lookUp')} icon="search" disabled={busy || code.length < 6} onPress={() => lookUp()} />
            </>
          )}
          {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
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
