import { useFeature } from '@/lib/featureSwitches';
import { Ionicons } from '@expo/vector-icons';
import { isFamilyHelper } from '@/data/tools';
import { cleanCode } from '@/lib/codes';
import { directoryHasListings } from '@/lib/directory';
import { hasCareJourney, isLinkLive } from '@/store/careMap';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { CareJourney } from '@/components/care/CareJourney';
import { HandoffReview } from '@/components/care/HandoffReview';
import { SharingPreview } from '@/components/care/SharingPreview';
import { ScopeToggles } from '@/components/care/ScopeToggles';
import { NOTHING_SHARED } from '@/lib/chatRelease';
import { Body, Button, Card, Empty, Field, H2, Intro, Pill, Row, Screen, Section, Small } from '@/components/ui';
import { fmtWhen } from '@/lib/dates';
import { orgName } from '@/lib/orgName';
import { familyPendingHandoffs } from '@/lib/handoffs';
import { clearPendingConnect, readPendingConnect } from '@/lib/pendingConnect';
import { useFamily } from '@/store/FamilyStore';
import { useCare } from '@/store/useCare';
import { colors, radius, space } from '@/theme';
import type { Organization, Scopes } from '@/types';

export default function Professionals() {
  const { t } = useTranslation('careTeam');
  const { care, canDecide, previewOrg, connect, defaultScopes } = useCare();
  const programs = useFeature('organization_programs');
  const { mode, me } = useFamily();
  // The directory's entry shows once someone is listed (unknown, e.g. offline or the demo: shown, and the screen says).
  const [listed, setListed] = useState<boolean | null>(null);
  useEffect(() => {
    let on = true;
    // Only a signed-in family asks the server; the demo shows the entry (as when it's unknown).
    if (mode === 'synced') void directoryHasListings().then((x) => on && setListed(x)).catch(() => {});
    return () => {
      on = false;
    };
  }, [mode]);
  // The code saved from a link or at sign-up is for the real account, not the demo.
  const synced = mode === 'synced';
  const loaded = mode !== 'loading';
  // A code from sign-up or a provider's connect link arrives here ready to look up.
  const params = useLocalSearchParams<{ code?: string }>();
  const clean = (c?: string | null) => cleanCode(c).slice(0, 12);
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
    const next = v.toUpperCase();
    current.current = next;
    setCode(next);
    setFound((f) => (f && f.code !== next ? null : f));
    // A "didn't match" (or any lookup's message) was about the code before this edit.
    setErr(null);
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
    // Connecting again would put what they can see back to the defaults.
    else if (active.some((l) => l.orgId === o.id && l.kind !== 'crisis')) {
      setErr(t('connect.already', { name: orgName(o) }));
      setFound(null);
      // A code saved from a link has done its job: it shouldn't fill in and say this again every visit.
      if (synced) void clearPendingConnect();
      return;
    }
    setFound(o ? { org: o, code: c } : null);
  };

  const doConnect = async () => {
    if (!found) return;
    setErr(null);
    setBusy(true);
    // A practice that pays: the switches don't apply while it does, and if its plan lapses nothing is shared until a
    // parent turns areas on (the family never saw switches to choose from).
    const e = await connect(found.code, found.org.licenses ? NOTHING_SHARED : scopes, found.org);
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
      {/* The directory of professionals is for the family's helpers (its questions are about a loved one): not the
          person in recovery, nor a professional the family added as a member (the server refuses both). */}
      {(me && !isFamilyHelper(me.role)) || listed === false ? null : (
        <Card tint={colors.bridgeSoft} style={{ gap: space(2) }}>
          <Row style={{ alignItems: 'flex-start' }}>
            <Ionicons name="compass" size={20} color={colors.bridge} style={{ marginTop: 1 }} />
            <View style={{ flex: 1, gap: 2 }}>
              <H2 style={{ fontSize: 16 }}>{t('directory:entry.title')}</H2>
              <Small style={{ color: colors.ink }}>{t('directory:entry.body')}</Small>
            </View>
          </Row>
          <Button icon="search" title={t('directory:entry.button')} onPress={() => router.push('/tools/find-professional')} />
        </Card>
      )}
      <Intro icon="briefcase" color={colors.bridge}>
        {t('intro')}
      </Intro>

      {(programs || mode === 'demo') && care.links.some(l => l.kind !== 'crisis' && (l.status === 'active' || l.endedBy === 'practice')) ?
        <Button icon="school" title={t('partners:title')} onPress={() => router.push('/tools/partner-programs')} /> : null}
      {familyPendingHandoffs(care.handoffs, care.links).map((h) => (
        <HandoffReview key={h.id} h={h} />
      ))}

      {active.length === 0 ? <Empty icon="briefcase-outline" title={t('emptyTitle')} body={t('emptyBody')} /> : null}
      {active.map((l) => {
        const o = org(l.orgId);
        const lead = care.staff.find((s) => s.id === l.leadStaffId);
        // A 24-hour SOS link has no tasks or sessions tab to open, so none are counted for it.
        const ongoing = l.kind !== 'crisis';
        const next = ongoing ? care.sessions.filter((s) => s.orgId === l.orgId && s.status === 'upcoming' && new Date(s.at).getTime() > now).sort((a, b) => a.at.localeCompare(b.at))[0] : undefined;
        const open = ongoing ? care.tasks.filter((x) => x.orgId === l.orgId && !x.doneAt).length : 0;
        const last = [...care.messages].filter((m) => m.orgId === l.orgId).sort((a, b) => b.at.localeCompare(a.at))[0];
        return (
          <Pressable accessibilityRole="button" key={l.id} onPress={() => router.push({ pathname: '/tools/professional/[orgId]', params: { orgId: l.orgId } })}>
            <Card style={{ gap: space(3) }}>
              <Row>
                <View style={{ width: 44, height: 44, borderRadius: 12, backgroundColor: colors.bridgeSoft, alignItems: 'center', justifyContent: 'center' }}>
                  <Ionicons name="briefcase" size={22} color={colors.bridgeDeep} />
                </View>
                <View style={{ flex: 1 }}>
                  <H2>{orgName(o) || t('unknownPractice')}</H2>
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
                <H2>{found.org.name}</H2>
                <Small>{t(`kinds.${found.org.kind}`)}</Small>
              </View>
              {found.org.licenses ? (
                // A practice that pays: the switches wouldn't apply, so say what connecting shares instead.
                <Body>{t('release.connectLicensed', { practice: found.org.name })}</Body>
              ) : (
                <>
                  <Body>{t('connect.chooseWhat')}</Body>
                  <ScopeToggles value={scopes} onChange={setScopes} />
                </>
              )}
              <SharingPreview name={found.org.name} orgId={found.org.id} value={scopes} paid={!!found.org.licenses} />
              <Small>{t('connect.alwaysShared')}</Small>
              <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                <Button title={busy ? t('common:actions.oneMoment') : t('connect.confirm', { name: found.org.name })} icon="link" disabled={busy} onPress={doConnect} />
                <Button kind="ghost" title={t('common:actions.cancel')} onPress={() => setFound(null)} />
              </Row>
            </>
          ) : (
            <>
              <Small>{t('connect.howTo')}</Small>
              <Field value={code} onChangeText={editCode} editable={!busy} placeholder={t('connect.placeholder')} autoCapitalize="characters" />
              <Button title={t('connect.lookUp')} icon="search" disabled={busy || code.trim().length < 6} onPress={() => lookUp()} />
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
