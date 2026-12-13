import { Stack, router } from 'expo-router';
import { AccountSection } from '@/components/AccountSection';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Alert, Platform, Pressable, Text, View } from 'react-native';
import { AdminEntry } from '@/components/admin/AdminEntry';
import { EasyViewSwitch, useEasyView } from '@/components/EasyView';
import { LanguagePicker } from '@/components/LanguagePicker';
import { PendingApprovals } from '@/components/PendingApprovals';
import { Avatar, Body, Button, Card, Chips, Field, H2, Intro, Label, Pill, Row, Screen, Section, Sheet, Small, TextCol } from '@/components/ui';
import { dayKey, parseDay, fmtDayYear } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { viewAs } from '@/lib/demoPersona';
import { memberRelation } from '@/lib/labels';
import { withNewRow } from '@/lib/newRow';
import { confirmSignOut } from '@/components/signOutGuard';
import { useFamily } from '@/store/FamilyStore';
import { colors, memberPalette, space } from '@/theme';
import type { Role } from '@/types';
import { supabase } from '@/lib/supabase';
import { canManageFamily } from '@/lib/scores';
import { ConfirmButton } from '@/components/ConfirmButton';
import { StagePicker } from '@/components/together/StagePicker';
import { inviteLink } from '@/lib/links';
import { shareText } from '@/lib/shareText';
import { track } from '@/lib/usage';
import { UsageOptOut } from '@/components/usage/UsageOptOut';
import { savedStartDay } from '@/lib/recoveryDays';
import { removeMemberErrorKey } from '@/lib/removeErrors';
import { LeaveFamily } from '@/components/LeaveFamily';

const ROLES: readonly Role[] = ['recovery', 'parent', 'spouse', 'sibling', 'child', 'grandparent', 'professional'];

export default function Family() {
  const { t } = useTranslation('family');
  const { state, me, mode, update, save, reset, signOut, leaveDemo, isAdmin, refresh, waitingToSend } = useFamily();
  // Easy view's switch is first on this screen while it's on (the way back to the full app), else beside the language.
  // Where it was when the screen opened: flipping it doesn't move it out from under the person's finger.
  const { on: easyNow } = useEasyView();
  const [easy] = useState(easyNow);
  // Edit the start day as a draft; save it only when it's a real date that isn't in the future.
  const [startDraft, setStartDraft] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  // A new invite code made here shows at once (the family re-reads after it); 'failed' if the server refused or was unreachable.
  // `was`: the code showing when it was made. Once the family's code is neither (another approver made a newer one), it's stale.
  const [newCode, setNewCode] = useState<{ familyId?: string; was?: string; code: string } | null>(null);
  const [codeErr, setCodeErr] = useState(false);
  const [startError, setStartError] = useState(false);
  const commitStart = () => {
    if (startDraft === null) return;
    const v = startDraft.trim();
    const valid = /^\d{4}-\d{2}-\d{2}$/.test(v) && dayKey(parseDay(v)) === v && v <= dayKey();
    setStartError(!valid);
    if (valid) {
      // Saved explicitly: the day the field suggests (none saved yet) is still a choice, even when it doesn't change.
      update((st) => ({ ...st, recoveryStartDay: v, recoveryStartSaved: v }));
      setStartDraft(null);
    }
  };
  const roleLabel = (r: Role) => t(`common:roles.${r}`);
  const synced = mode === 'synced';
  // Parents/partners manage the family (or anyone, while no parent/partner has an account) — matches the server.
  const canManage = canManageFamily(me, state.members, mode === 'demo');
  const canSetStart = me.role !== 'recovery' || canManage;
  // As in StagePicker: someone who can't set the stage isn't shown the choices, written about them in the third person.
  const canSetStage = me.role === 'recovery' ? canManage : me.role !== 'professional';
  const [removeErr, setRemoveErr] = useState<string | null>(null);
  const [copyFailed, setCopyFailed] = useState(false);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [relation, setRelation] = useState('');
  const [role, setRole] = useState<Role | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // Holds off a second tap made before the re-render that disables the button.
  const inFlight = useRef(false);
  // One id across tries: a save can land and lose its answer, and trying again must not add a second row.
  const newId = useRef<string | null>(null);

  const add = () => {
    if (!name.trim() || !role || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setFailed(null);
    const color = memberPalette[state.members.length % memberPalette.length];
    // Nothing typed still saves the role label, so builds from before reader-language labels show a name; newer builds
    // read a saved label as nothing typed and show it in the reader's language (src/lib/labels.ts).
    // The sheet stays until the answer: a refused save keeps what was typed and says why.
    const id = (newId.current ??= uid());
    void save((s) => {
      const members = withNewRow(s.members, { id, name: name.trim(), role, relation: relation.trim() || roleLabel(role), color }, { keep: ['color'] });
      return members === s.members ? s : { ...s, members };
    }).then((refused) => {
      inFlight.current = false;
      setSaving(false);
      if (refused) return setFailed(friendlyError(refused));
      setOpen(false);
      clearForm();
    });
  };

  const clearForm = () => {
    newId.current = null;
    setName('');
    setRelation('');
    setRole(null);
  };
  // Back on the list after a lost answer: it saved, so the form starts fresh and the next entry gets its own id.
  const openSheet = () => {
    if (state.members.some((x) => x.id === newId.current)) clearForm();
    setOpen(true);
  };

  const switchTo = (id: string) => {
    if (synced) return; // Real accounts: everyone sees the app as themselves.
    // Each person's Coach conversation is their own: looking as someone else starts theirs empty.
    update((s) => viewAs(s, id));
    if (router.canGoBack()) router.back();
    else router.replace('/');
  };

  const newCodeShown = !!newCode && newCode.familyId === state.familyId && (state.inviteCode === newCode.was || state.inviteCode === newCode.code);
  const inviteCode = newCodeShown ? newCode!.code : state.inviteCode;
  // An approver can replace the code, so someone removed (or never meant to join) can't keep asking with the old one.
  const regenerateCode = async () => {
    setCodeErr(false);
    setCopied(false);
    setCopyFailed(false);
    const was = state.inviteCode;
    const { data, error } = (await supabase?.rpc('regenerate_family_code', { p_family: state.familyId })) ?? { data: null, error: { message: 'offline' } };
    if (error || typeof data !== 'string' || !data) return setCodeErr(true);
    setNewCode({ familyId: state.familyId, was, code: data });
    await refresh().catch(() => {});
  };

  const shareInvite = () => {
    // One tap for the relative: the link opens FamilyBridge with "Join my family" and the code filled in.
    const message = t('shareMessageLink', { code: inviteCode, link: inviteLink(inviteCode ?? '') });
    // On the web without a share sheet it's copied, and the page itself says so (Alert does nothing there).
    void shareText(message).then((r) => {
      if (r !== 'failed') track('family_invited');
      if (r === 'copied') { setCopied(true); setCopyFailed(false); }
      else if (r === 'failed') { setCopied(false); setCopyFailed(true); }
    });
  };

  // 7.0: the person in recovery is invited with what's in it for them (their own progress, trust, fair money).
  const recoveryOnApp = state.members.some((m) => m.role === 'recovery' && !!m.userId && !m.left);
  const shareRecoveryInvite = () => {
    const message = t('recovery:invite.message', { code: inviteCode, link: inviteLink(inviteCode ?? '') });
    void shareText(message).then((r) => {
      if (r === 'copied') { setCopied(true); setCopyFailed(false); }
      else if (r === 'failed') { setCopied(false); setCopyFailed(true); }
    });
  };

  const resetDemo = () => {
    const go = () => reset();
    if (Platform.OS === 'web') {
      if (globalThis.confirm?.(t('resetConfirmWeb'))) go();
    } else {
      Alert.alert(t('resetAlertTitle'), t('resetAlertBody'), [{ text: t('common:actions.cancel'), style: 'cancel' }, { text: t('resetConfirm'), style: 'destructive', onPress: go }]);
    }
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      {/* Easy view: someone asking to join comes first (Easy Home's "wants to join" opens this screen), then the switch. */}
      {easy ? <PendingApprovals /> : null}
      {easy ? <EasyViewSwitch /> : null}
      <Button kind="secondary" icon="phone-portrait-outline" title={t('common:device.title')} onPress={() => router.push('/tools/device')} />
      {synced ? (
        <Card tint={colors.bridgeSoft} style={{ gap: space(2) }}>
          <Label>{t('inviteCode')}</Label>
          <H2 style={{ fontSize: 30, letterSpacing: 4, color: colors.bridgeDeep }}>{inviteCode}</H2>
          <Small style={{ color: colors.ink }}>{t('inviteHelpLink')}</Small>
          <Text selectable style={{ color: colors.bridgeDeep, fontWeight: '700', fontSize: 13 }}>{inviteLink(inviteCode ?? '')}</Text>
          <Button small icon="share-outline" title={t('shareInvite')} onPress={shareInvite} />
          {me.role !== 'recovery' && me.role !== 'professional' && !recoveryOnApp ? (
            <>
              <Small style={{ color: colors.ink }}>{t('recovery:invite.why')}</Small>
              <Button small kind="secondary" icon="heart-outline" title={t('recovery:invite.button')} onPress={shareRecoveryInvite} />
            </>
          ) : null}
          {copied ? <Small style={{ color: colors.ink }}>{t('copiedTitle')} · {t('copiedBody')}</Small> : null}
          {copyFailed ? <Small style={{ color: colors.coralDeep }}>{t('copyFailed')}</Small> : null}
          {canManage ? <ConfirmButton icon="refresh" title={t('newCode.button')} confirmTitle={t('newCode.confirmTitle')} message={t('newCode.confirm')} onConfirm={regenerateCode} /> : null}
          {newCodeShown && !codeErr ? <Small style={{ color: colors.ink }}>{t('newCode.done')}</Small> : null}
          {codeErr ? <Small style={{ color: colors.coralDeep }}>{t('newCode.failed')}</Small> : null}
        </Card>
      ) : (
        <Intro icon="people" color={colors.bridge}>
          {t('demoIntro')}
        </Intro>
      )}
      {easy ? null : <PendingApprovals />}
      <Section title={state.familyName}>
        {/* People who were removed keep their history but aren't in the family any more. */}
        {state.members.filter((m) => !m.left).map((m) => (
          <View key={m.id} style={{ gap: 6 }}>
          {/* Switching who you see the app as is for the demo only: with real accounts a card is not a button. */}
          <Pressable accessibilityRole={synced ? undefined : 'button'} disabled={synced} onPress={synced ? undefined : () => switchTo(m.id)}>
            <Card style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 6, alignItems: 'center', gap: space(3), borderColor: m.id === me.id ? m.color : colors.line, borderWidth: m.id === me.id ? 2 : 1 }}>
              <Avatar member={m} size={40} />
              <TextCol>
                <H2 style={{ fontSize: 16 }}>{m.name}</H2>
                <Small>{memberRelation(m, t)}</Small>
              </TextCol>
              {m.id === me.id ? <Pill text={synced ? t('common:you') : t('viewingAs')} color={m.color} /> : synced && !m.userId ? <Pill text={t('common:noAccount')} color={colors.muted} /> : <Pill text={roleLabel(m.role)} color={colors.muted} />}
            </Card>
          </Pressable>
          {/* Added without a phone and has since joined: one person, and what's kept here moves to their account. */}
          {synced && canManage && !m.userId && m.role === 'recovery' ? state.members.filter((x) => x.role === 'recovery' && !x.left && x.userId).map((x) => (
            <ConfirmButton
              key={x.id}
              icon="git-merge"
              title={t('samePerson', { name: x.name })}
              message={t('samePersonConfirm', { name: x.name })}
              onConfirm={async () => {
                setRemoveErr(null);
                const { error } = (await supabase?.rpc('merge_placeholder_member', { p_from: m.id, p_to: x.id })) ?? { error: null };
                if (error) setRemoveErr(t('samePersonFailed'));
                await refresh().catch(() => {});
              }}
            />
          )) : null}
          {/* Someone without an account (added here, no phone) can be removed too: remove_member marks them left. */}
          {synced && canManage && m.id !== me.id && (m.userId || !m.left) ? (
            <ConfirmButton
              icon="person-remove"
              title={t('remove.button', { name: m.name })}
              message={m.userId ? t('remove.confirm', { name: m.name }) : t(m.role === 'recovery' && state.members.some((x) => x.role === 'recovery' && !x.left && x.userId) ? 'remove.confirmSamePerson' : 'remove.confirmNoAccount', { name: m.name })}
              onConfirm={async () => {
                setRemoveErr(null);
                const { error } = (await supabase?.rpc('remove_member', { p_member: m.id })) ?? { error: null };
                if (error) setRemoveErr(t(removeMemberErrorKey(error.message)));
                await refresh().catch(() => {});
              }}
            />
          ) : null}
          </View>
        ))}
        {removeErr ? <Small style={{ color: colors.coralDeep }}>{removeErr}</Small> : null}
      </Section>
      <Button title={synced ? t('addWithoutPhone') : t('addMember')} kind={synced ? 'secondary' : 'primary'} icon="person-add" onPress={openSheet} />

      <Section title={t('languageTitle')}>
        <LanguagePicker />
      </Section>

      {easy ? null : (
        <View style={{ marginTop: space(6) }}>
          <EasyViewSwitch />
        </View>
      )}
      <UsageOptOut />

      <Section title="FamilyBridge Plus">
        <Pressable accessibilityRole="button" onPress={() => router.push('/tools/subscription')}>
          <Card tint={colors.sunriseSoft} style={{ flexDirection: 'row', alignItems: 'center', gap: space(3) }}>
            <Pill text={state.premium ? t('plusActive') : t('plusFree')} color={state.premium ? colors.sage : colors.sunrise} icon="star" />
            <Body style={{ flex: 1 }}>{state.premium ? t('plusHas') : t('plusPitch')}</Body>
          </Card>
        </Pressable>
      </Section>

      {(synced || mode === 'demo') && canSetStage ? (
        <Section title={t('together:stage.label')}>
          <Small>{t('together:stage.sub')}</Small>
          <StagePicker />
        </Section>
      ) : null}

      <Section title={t('recoveryDate')}>
        <Card style={{ gap: 8 }}>
          {/* With no saved start day there's no count yet; the field below only suggests a day. */}
          {savedStartDay(state) !== null ? <Body>{t('countedFrom', { day: fmtDayYear(state.recoveryStartDay) })}</Body> : null}
          {/* The day count a practice sees and the trust ladder run on it: helpers set it (the server enforces this too). */}
          {canSetStart ? (
            <>
              <Field
                value={startDraft ?? state.recoveryStartDay}
                onChangeText={setStartDraft}
                onBlur={commitStart}
                onSubmitEditing={commitStart}
                placeholder={t('datePlaceholder')}
                autoCapitalize="none"
              />
              {startError ? <Small style={{ color: colors.coralDeep }}>{t('dateInvalid')}</Small> : null}
              <Small>{t('resetDateHelp')}</Small>
              {/* Resets the day count everyone (and their professionals) sees, so it asks first. */}
              <ConfirmButton
                kind="secondary"
                title={t('startToday')}
                message={t('startTodayConfirm')}
                onConfirm={() => {
                  setStartDraft(null);
                  setStartError(false);
                  const today = dayKey();
                  update((s) => ({ ...s, recoveryStartDay: today, recoveryStartSaved: today }));
                }}
              />
            </>
          ) : (
            <Small>{t('dateHelpersOnly')}</Small>
          )}
        </Card>
      </Section>

      <AccountSection />

      {isAdmin ? <AdminEntry /> : null}

      {synced ? (
        <>
          {/* Leaving the family yourself (not the account): until now only a parent could remove someone. */}
          <LeaveFamily />
          <Button title={t('signOut')} kind="ghost" icon="log-out-outline" onPress={() => void confirmSignOut(waitingToSend).then((go) => { if (go) void signOut(); })} />
        </>
      ) : (
        <>
          <Button title={t('resetDemo')} kind="ghost" icon="refresh" onPress={resetDemo} />
          {process.env.EXPO_PUBLIC_DEMO_SITE === '1' ? null : <Button title={t('leaveDemo')} kind="ghost" icon="log-in-outline" onPress={leaveDemo} />}
        </>
      )}

      <Sheet visible={open} onClose={() => { if (!saving) { setOpen(false); setFailed(null); } }} title={synced ? t('addWithoutPhone') : t('addMemberSheet')}>
        {synced ? <Small>{t('noPhoneHelp')}</Small> : null}
        <Field label={t('name')} value={name} onChangeText={setName} maxLength={40} />
        <Label>{t('role')}</Label>
        <Chips options={ROLES} value={role} onChange={setRole} labels={Object.fromEntries(ROLES.map((r) => [r, roleLabel(r)]))} />
        <Field label={t('relationLabel')} value={relation} onChangeText={setRelation} placeholder={t('relationPlaceholder')} />
        {failed ? <Small style={{ color: colors.coralDeep }}>{failed}</Small> : null}
        <Button title={saving ? t('common:actions.oneMoment') : t('common:actions.add')} onPress={add} disabled={saving || !name.trim() || !role} />
      </Sheet>
    </Screen>
  );
}
