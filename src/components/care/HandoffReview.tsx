import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { SharingPreview } from '@/components/care/SharingPreview';
import { ScopeToggles } from '@/components/care/ScopeToggles';
import { handoffStartScopes, NOTHING_SHARED } from '@/lib/chatRelease';
import { Body, Button, Card, H2, Label, Row, Small } from '@/components/ui';
import { isLinkLive } from '@/store/careMap';
import { useCare } from '@/store/useCare';
import { colors, radius, space } from '@/theme';
import type { CareHandoff, Scopes } from '@/types';

/**
 * A practice recommends continuing care with another practice; a parent/partner decides and chooses what to share.
 * quietRead: a failed read after the decision keeps this screen (the SOS screen) instead of opening the offline one.
 */
export function HandoffReview({ h, compact, quietRead }: { h: CareHandoff; compact?: boolean; quietRead?: boolean }) {
  const { t } = useTranslation('careTeam');
  const { care, canDecide, decideHandoff, defaultScopes, handoffOrgPaid } = useCare();
  // The practice it goes to pays: accepting shares by its licence, so the switches below wouldn't apply.
  const [plan, setPlan] = useState<{ id: string; paid: boolean | null } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const paid = !handoffOrgPaid ? false : plan?.id === h.id ? plan.paid : undefined;
  useEffect(() => {
    let live = true;
    void handoffOrgPaid?.(h.id).then(
      (result) => { if (live) setPlan({ id: h.id, paid: result }); },
      () => { if (live) setPlan({ id: h.id, paid: null }); },
    );
    return () => {
      live = false;
    };
  }, [h.id, handoffOrgPaid, attempt]);
  const invite = h.kind === 'invite';
  // The sending practice was deleted (only its stored name is left): none of its history or notes goes along, and
  // there is no care with it to end, whatever the referral asked for.
  const fromGone = !h.fromOrgId;
  // The family already works with the receiving practice: accepting writes the toggles over that link's scopes, so
  // they start from what it can see now, not from the sender's.
  const existing = care.links.find((l) => l.orgId === h.toOrgId && l.kind !== 'crisis' && isLinkLive(l));
  // An SOS session shares nothing, so an invitation starts from the usual defaults; so does a referral from a practice
  // that pays for the family (its switches are saved off). Until a toggle is touched the default follows the family's
  // links as they load.
  const [picked, setScopes] = useState<Scopes | null>(null);
  const scopes = picked ?? handoffStartScopes(h, care, defaultScopes);
  // Busy until the read after the decision has finished (decideHandoff waits for it), so the card goes away without
  // offering the buttons again; if it is still pending after that read, the buttons work again.
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const decide = async (accept: boolean) => {
    if (busy || (accept && paid == null)) return;
    setBusy(true);
    setErr(null);
    const e = await decideHandoff(h, accept, paid ? NOTHING_SHARED : scopes, quietRead);
    setBusy(false);
    if (e) setErr(e);
  };

  const header = (
    <Row style={{ alignItems: 'flex-start' }}>
      <View style={{ width: 40, height: 40, borderRadius: 12, backgroundColor: colors.bridgeSoft, alignItems: 'center', justifyContent: 'center' }}>
        <Ionicons name="swap-horizontal" size={20} color={colors.bridgeDeep} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Label>{invite ? t('invite.label') : t('handoff.label')}</Label>
        <H2 style={{ fontSize: 16 }}>{invite ? t('invite.title', { org: h.toOrgName }) : t('handoff.title', { from: h.fromOrgName, to: h.toOrgName })}</H2>
        <Small>{t(`kinds.${h.toOrgKind}`)}</Small>
      </View>
    </Row>
  );

  if (compact)
    return (
      <Pressable onPress={() => router.push('/tools/professionals')} accessibilityRole="button">
        <Card tint={colors.bridgeSoft} style={{ gap: space(2), borderColor: colors.bridge }}>
          {header}
          <Small style={{ color: colors.ink }}>{canDecide ? t('handoff.reviewCta') : t('handoff.waitingParent')}</Small>
        </Card>
      </Pressable>
    );

  return (
    <Card style={{ gap: space(3), borderColor: colors.bridge }}>
      {header}
      {h.note ? (
        <View style={{ backgroundColor: colors.bg, borderRadius: radius.md, padding: space(3), gap: 4 }}>
          <Small style={{ fontWeight: '700', color: colors.ink }}>{t('handoff.noteFrom', { from: h.fromOrgName })}</Small>
          <Body>{h.note}</Body>
        </View>
      ) : null}
      {invite ? (
        <View style={{ gap: 6 }}>
          <Row style={{ alignItems: 'flex-start' }}>
            <Ionicons name="link" size={16} color={colors.bridge} style={{ marginTop: 2 }} />
            <Small style={{ flex: 1, color: colors.ink }}>{t('invite.body', { org: h.toOrgName })}</Small>
          </Row>
          <Row style={{ alignItems: 'flex-start' }}>
            <Ionicons name="receipt" size={16} color={colors.bridge} style={{ marginTop: 2 }} />
            <Small style={{ flex: 1, color: colors.ink }}>{t('invite.fees', { org: h.toOrgName })}</Small>
          </Row>
        </View>
      ) : (
      <View style={{ gap: 6 }}>
        <Row style={{ alignItems: 'flex-start' }}>
          <Ionicons name="time" size={16} color={colors.bridge} style={{ marginTop: 2 }} />
          <Small style={{ flex: 1, color: colors.ink }}>{fromGone ? t('handoff.fromGoneHistory', { from: h.fromOrgName, to: h.toOrgName }) : h.includeHistory ? t('handoff.historyYes', { from: h.fromOrgName, to: h.toOrgName }) : t('handoff.historyNo', { to: h.toOrgName })}</Small>
        </Row>
        {!fromGone && h.includeHistory && h.includeNotes ? (
          <Row style={{ alignItems: 'flex-start' }}>
            <Ionicons name="document-lock" size={16} color={colors.bridge} style={{ marginTop: 2 }} />
            <Small style={{ flex: 1, color: colors.ink }}>{t('handoff.notesYes', { from: h.fromOrgName })}</Small>
          </Row>
        ) : null}
        <Row style={{ alignItems: 'flex-start' }}>
          <Ionicons name={fromGone ? 'information-circle' : h.endMyCare ? 'log-out' : 'people'} size={16} color={colors.bridge} style={{ marginTop: 2 }} />
          <Small style={{ flex: 1, color: colors.ink }}>{fromGone ? t('handoff.fromGone', { from: h.fromOrgName }) : h.endMyCare ? t('handoff.fromSteps', { from: h.fromOrgName }) : t('handoff.fromStays', { from: h.fromOrgName })}</Small>
        </Row>
      </View>
      )}
      {existing ? (
        <Row style={{ alignItems: 'flex-start' }}>
          <Ionicons name="people-circle" size={16} color={colors.bridge} style={{ marginTop: 2 }} />
          <Small style={{ flex: 1, color: colors.ink }}>{t('handoff.alreadyWorks', { to: h.toOrgName })}</Small>
        </Row>
      ) : null}
      {canDecide ? (
        <>
          {paid === undefined ? <Small>{t('common:actions.oneMoment')}</Small> : paid === null ? (
            <Button kind="secondary" title={t('preview.retry')} onPress={() => { setPlan(null); setAttempt((n) => n + 1); }} />
          ) : paid ? (
            <Body>{t('release.connectLicensed', { practice: h.toOrgName })}</Body>
          ) : (
            <>
              <Body>{t('handoff.chooseWhat', { to: h.toOrgName })}</Body>
              <ScopeToggles value={scopes} onChange={setScopes} />
            </>
          )}
          {paid != null ? <SharingPreview name={h.toOrgName} orgId={h.toOrgId} value={scopes} paid={paid} since={existing?.connectedAt ?? existing?.createdAt} /> : null}
          <Row style={{ flexWrap: 'wrap', gap: 8 }}>
            <Button title={busy ? t('common:actions.oneMoment') : invite ? t('invite.accept') : t('handoff.accept')} icon="checkmark" disabled={busy || paid == null} onPress={() => decide(true)} />
            <Button kind="ghost" title={t('handoff.decline')} disabled={busy} onPress={() => decide(false)} />
          </Row>
        </>
      ) : (
        <Small>{t('handoff.waitingParent')}</Small>
      )}
      {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
    </Card>
  );
}
