import { Ionicons } from '@expo/vector-icons';
import { AccountSection } from '@/components/AccountSection';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Body, Button, Card, Chips, Field, H1, Label, Small } from '@/components/ui';
import { addDays, dayKey } from '@/lib/dates';
import { clearPendingConnect, clearPendingInvite, markFreshFamily, readPendingConnect, readPendingInvite, savePendingConnect } from '@/lib/pendingConnect';
import { takeEndedRequest } from '@/lib/pendingRequest';
import { practiceNameForCode } from '@/lib/practiceCode';
import { asksStage, createReady, MAX_DAYS, parseDays, stageFor } from '@/lib/onboardingForm';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';
import { FAMILY_FOCUSES, FAMILY_STAGES, type FamilyFocus, type FamilyStage, type Role } from '@/types';
import { ChoicePressable } from '@/components/ChoicePressable';
import { EmergencyFooter } from '@/components/safety/EmergencyFooter';

const ROLES: readonly Role[] = ['parent', 'spouse', 'sibling', 'child', 'grandparent', 'recovery'];
const STAGE_ICON: Record<FamilyStage, 'alert-circle' | 'medkit' | 'sunny'> = { active: 'alert-circle', treatment: 'medkit', recovery: 'sunny' };
const ORG_KINDS = ['interventionist', 'treatment_center', 'outpatient', 'sober_living', 'therapist', 'coach', 'other'] as const;

export default function Onboarding() {
  const { t } = useTranslation('auth');
  const { createFamily, joinFamily, createOrg, joinOrg, signOut, syncError, session, mode } = useFamily();
  const ROLE_LABEL: Record<Role, string> = {
    recovery: t('onboarding.roleRecovery'),
    parent: t('common:roles.parent'),
    spouse: t('common:roles.spouse'),
    sibling: t('common:roles.sibling'),
    child: t('common:roles.child'),
    grandparent: t('common:roles.grandparent'),
    professional: t('common:roles.professional'),
  };
  const [path, setPath] = useState<'create' | 'join' | 'practice' | 'staff' | null>(null);
  const [orgName, setOrgName] = useState('');
  const [orgKind, setOrgKind] = useState<(typeof ORG_KINDS)[number]>('interventionist');
  const [title, setTitle] = useState('');
  const [familyName, setFamilyName] = useState('');
  const [code, setCode] = useState('');
  // Its own field, so a family invite code from a link never lands in the practice staff code.
  const [staffCode, setStaffCode] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>('parent');
  // Joining: nothing is preselected, or a sibling who doesn't change it asks to join with a parent's say.
  const [rolePicked, setRolePicked] = useState(false);
  const [relation, setRelation] = useState('');
  const [days, setDays] = useState('');
  // Stage-first: where their loved one is, what's hardest, and an optional code from their provider.
  const [stage, setStage] = useState<FamilyStage | null>(null);
  const [focus, setFocus] = useState<FamilyFocus | null>(null);
  const [providerCode, setProviderCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // A practice's code typed into "Join my family": moved to Start a new family, and this says why.
  const [movedCode, setMovedCode] = useState<string | null>(null);
  // They were waiting to join a family and it ended without them: a declined request just disappears.
  const [ended, setEnded] = useState<{ family: string | null } | null>(null);
  const userId = session?.user.id;
  useEffect(() => {
    if (userId) void takeEndedRequest(userId).then(setEnded);
  }, [userId]);
  // Opened from a family invite link: "Join my family" with the code filled in.
  useEffect(() => {
    void readPendingInvite().then((c) => {
      if (!c) return;
      setPath((p) => p ?? 'join');
      setCode((v) => v || c);
    });
    // Opened from a practice's connect link: the provider code is already filled in, under Start a new family (a
    // family invite link, read above, still chooses Join).
    void readPendingConnect().then((c) => {
      if (!c) return;
      setProviderCode((v) => v || c);
      void readPendingInvite().then((inv) => {
        if (!inv) setPath((p) => p ?? 'create');
      });
    });
  }, []);

  // Another path starts clean: an error from the one left (a bad code, days out of range) is about that one.
  const choosePath = (k: NonNullable<typeof path>) => {
    setPath(k);
    setErr(null);
    setMovedCode(null);
  };

  const go = async () => {
    // The person in recovery isn't asked the stage (they can't set it); only their start day is saved.
    const chosen = stageFor(role, stage);
    // Days only mean something once the loved one has stopped (in treatment or recovery).
    const n = chosen !== 'active' ? parseDays(days) : undefined;
    // A count that can't be a start day (1000000, 1e12): say so before the family is made, not after.
    if (path === 'create' && n === null) return setErr(t('onboarding.daysInvalid', { max: MAX_DAYS }));
    setBusy(true);
    setErr(null);
    // Nothing typed still saves the role label, so builds from before reader-language labels show a name; newer builds
    // read a saved label as nothing typed and show it in the reader's language (src/lib/labels.ts).
    const you = { name, role, relation: relation.trim() || ROLE_LABEL[role] };
    const start = typeof n === 'number' ? dayKey(addDays(new Date(), -n)) : undefined;
    const pro = { name, title };
    // A code they cleared from the field is forgotten, so Today doesn't offer it back.
    if (path === 'create' && role !== 'recovery') await (providerCode.trim() ? savePendingConnect(providerCode) : clearPendingConnect());
    const made = path === 'create' ? await createFamily(familyName, you, start, chosen ? { stage: chosen, focus: role !== 'recovery' ? focus ?? undefined : undefined } : undefined) : null;
    const e =
      made ? made.error
      : path === 'join' ? await joinFamily(code, you)
      : path === 'practice' ? await createOrg(orgName, orgKind, pro)
      : await joinOrg(staffCode, pro);
    // "That code didn't match a family": it may be a practice's connect code (they look alike). Then this family hasn't
    // been started: move the code to Start a new family, where it connects the family to the practice once it's made.
    if (e && path === 'join' && e === t('onboarding.invalidCode')) {
      const practice = await practiceNameForCode(code);
      if (practice) {
        setBusy(false);
        setProviderCode(code.trim().toUpperCase());
        setCode('');
        setPath('create');
        setErr(null);
        setMovedCode(practice);
        return;
      }
    }
    setBusy(false);
    // Joined, or made a family: the invite from the link is used up, and a family made here is marked fresh. Only on
    // the store's word (created): also when its start didn't save (an error) or its first read failed (this screen is
    // on its way to /offline), never for a family that already existed. A retry the store can't tell yet, it marks
    // itself after its next read. Both are safe to run twice.
    if (!e && path === 'join') void clearPendingInvite();
    if (made?.created) {
      void clearPendingInvite();
      if (role !== 'recovery' && made.familyId) void markFreshFamily(made.familyId, focus);
    }
    // Already in the person's language (a wrong invite code and a wrong staff code each have their own message).
    if (e) setErr(e);
  };

  const valid = name.trim() && (path === 'create' ? createReady(name, familyName, role, stage) : path === 'practice' ? orgName.trim() : (path === 'staff' ? staffCode : code).trim().length >= 6 && (path !== 'join' || rolePicked));

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      {/* Keeps the focused field and the button above the keyboard on small phones, as Screen does. */}
      <KeyboardAwareScrollView contentContainerStyle={styles.wrap} keyboardShouldPersistTaps="handled" bottomOffset={24}>
        <H1>{t('onboarding.title')}</H1>
        <Body style={{ color: colors.muted }}>{t('onboarding.intro')}</Body>
        {syncError ? <Small style={{ color: colors.coralDeep }}>{syncError}</Small> : null}
        {ended ? <Small style={{ color: colors.ink }}>{t('onboarding.requestEnded', { family: ended.family ?? t('approval:yourFamily') })}</Small> : null}

        <View style={{ gap: space(3), marginTop: space(2) }}>
          {([
            ['create', 'home', t('onboarding.createTitle'), t('onboarding.createSub')],
            ['join', 'key', t('onboarding.joinTitle'), t('onboarding.joinSub')],
          ] as const).map(([k, icon, title, sub]) => (
            <ChoicePressable key={k} accessibilityRole="radio" aria-checked={path === k} onPress={() => choosePath(k)}>
              <Card style={[styles.choice, path === k && { borderColor: colors.bridge, borderWidth: 2 }]}>
                <View style={styles.choiceIcon}>
                  <Ionicons name={icon} size={22} color={colors.bridge} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.choiceTitle}>{title}</Text>
                  <Small>{sub}</Small>
                </View>
                <Ionicons name={path === k ? 'radio-button-on' : 'radio-button-off'} size={22} color={path === k ? colors.bridge : colors.muted} />
              </Card>
            </ChoicePressable>
          ))}
          <Label style={{ marginTop: space(2) }}>{t('pro:onboarding.forPros')}</Label>
          {([
            ['practice', 'business', t('pro:onboarding.practiceTitle'), t('pro:onboarding.practiceSub')],
            ['staff', 'id-card', t('pro:onboarding.staffTitle'), t('pro:onboarding.staffSub')],
          ] as const).map(([k, icon, ttl, sub]) => (
            <ChoicePressable key={k} accessibilityRole="radio" aria-checked={path === k} onPress={() => choosePath(k)}>
              <Card style={[styles.choice, path === k && { borderColor: colors.bridgeDeep, borderWidth: 2 }]}>
                <View style={[styles.choiceIcon, { backgroundColor: colors.plumSoft }]}>
                  <Ionicons name={icon} size={22} color={colors.plum} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.choiceTitle}>{ttl}</Text>
                  <Small>{sub}</Small>
                </View>
                <Ionicons name={path === k ? 'radio-button-on' : 'radio-button-off'} size={22} color={path === k ? colors.bridgeDeep : colors.muted} />
              </Card>
            </ChoicePressable>
          ))}
        </View>

        {path === 'practice' || path === 'staff' ? (
          <Card style={{ gap: space(3.5) }}>
            {path === 'practice' ? (
              <>
                <Field label={t('pro:onboarding.orgName')} value={orgName} onChangeText={setOrgName} placeholder={t('pro:onboarding.orgNamePlaceholder')} />
                <Label>{t('pro:onboarding.orgKind')}</Label>
                <Chips options={ORG_KINDS} value={orgKind} onChange={setOrgKind} labels={Object.fromEntries(ORG_KINDS.map((k) => [k, t(`pro:kinds.${k}`)])) as Record<(typeof ORG_KINDS)[number], string>} />
              </>
            ) : (
              <Field label={t('pro:onboarding.staffCode')} value={staffCode} onChangeText={(v) => setStaffCode(v.toUpperCase())} autoCapitalize="characters" placeholder={t('pro:onboarding.staffCodePlaceholder')} />
            )}
            <Field label={t('pro:onboarding.yourName')} value={name} onChangeText={setName} />
            <Field label={t('pro:onboarding.yourTitle')} value={title} onChangeText={setTitle} placeholder={t('pro:onboarding.titlePlaceholder')} />
            {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
            <Button title={busy ? t('common:actions.oneMoment') : path === 'practice' ? t('pro:onboarding.createPractice') : t('pro:onboarding.joinPractice')} onPress={go} disabled={busy || !valid} />
          </Card>
        ) : path ? (
          <Card style={{ gap: space(3.5) }}>
            {path === 'create' && movedCode ? (
              <View accessibilityLiveRegion="polite" style={styles.moved}>
                <Ionicons name="information-circle" size={20} color={colors.bridge} />
                <Small style={{ flex: 1, color: colors.ink }}>{t(role === 'recovery' ? 'onboarding.practiceCodeMovedRecovery' : 'onboarding.practiceCodeMoved', { practice: movedCode })}</Small>
              </View>
            ) : null}
            {path === 'create' ? (
              <Field label={t('onboarding.familyName')} value={familyName} onChangeText={setFamilyName} placeholder={t('onboarding.familyNamePlaceholder')} />
            ) : (
              <Field label={t('onboarding.inviteCode')} value={code} onChangeText={(v) => setCode(v.toUpperCase())} autoCapitalize="characters" placeholder={t('onboarding.inviteCodePlaceholder')} />
            )}
            <Field label={t('onboarding.firstName')} value={name} onChangeText={setName} />
            <Label>{t('onboarding.role')}</Label>
            <Chips options={ROLES} value={path === 'join' && !rolePicked ? null : role} onChange={(r) => { setRole(r); setRolePicked(true); }} labels={ROLE_LABEL} />
            {path === 'join' && !rolePicked ? <Small>{t('onboarding.pickRole')}</Small> : null}
            <Field label={t('onboarding.relation')} value={relation} onChangeText={setRelation} placeholder={t('onboarding.relationPlaceholder')} />
            {path === 'create' && !asksStage(role) ? (
              // The person in recovery: only their start day (the stage is a helper's answer).
              <Field label={t('onboarding.days')} value={days} onChangeText={setDays} keyboardType="number-pad" maxLength={5} placeholder={t('onboarding.daysPlaceholder')} />
            ) : null}
            {path === 'create' && asksStage(role) ? (
              <>
                <Label>{t('onboarding.stage.question')}</Label>
                <View style={{ gap: 8 }} accessibilityRole="radiogroup">
                  {FAMILY_STAGES.map((k) => (
                    <ChoicePressable
                      key={k}
                      accessibilityRole="radio"
                      aria-checked={stage === k}
                      onPress={() => setStage(k)}
                      style={[styles.stage, stage === k && { borderColor: colors.bridge, backgroundColor: colors.bridgeSoft }]}
                    >
                      <Ionicons name={STAGE_ICON[k]} size={20} color={stage === k ? colors.bridge : colors.muted} />
                      <View style={{ flex: 1 }}>
                        <Text style={styles.choiceTitle}>{t(`onboarding.stage.${k}`)}</Text>
                        <Small>{t(`onboarding.stage.${k}Sub`)}</Small>
                      </View>
                    </ChoicePressable>
                  ))}
                </View>
                {stage && stage !== 'active' ? (
                  <Field label={t(stage === 'treatment' ? 'onboarding.daysTreatment' : 'onboarding.days')} value={days} onChangeText={setDays} keyboardType="number-pad" maxLength={5} placeholder={t('onboarding.daysPlaceholder')} />
                ) : null}
                {/* What's hardest is a helper's question (it picks the family helpers' first step); this block is helpers only. */}
                <Label>{t('onboarding.focus.question')}</Label>
                <Chips options={FAMILY_FOCUSES} value={focus} onChange={setFocus} labels={Object.fromEntries(FAMILY_FOCUSES.map((k) => [k, t(`onboarding.focus.${k}`)])) as Record<FamilyFocus, string>} />
                {/* The connect step afterwards is for family helpers (the person in recovery doesn't choose what's shared). */}
                <Field
                  label={t('onboarding.providerCode')}
                  value={providerCode}
                  onChangeText={(v) => setProviderCode(v.toUpperCase())}
                  autoCapitalize="characters"
                  placeholder={t('onboarding.providerCodePlaceholder')}
                />
                <Small>{t('onboarding.providerCodeHint')}</Small>
              </>
            ) : null}
            {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
            <Button title={busy ? t('common:actions.oneMoment') : path === 'create' ? t('onboarding.createSubmit') : t('onboarding.joinSubmit')} onPress={go} disabled={busy || !valid} />
          </Card>
        ) : null}

        <AccountSection />
        <Button title={t('onboarding.signOut')} kind="ghost" onPress={signOut} style={{ alignSelf: 'center' }} />
        <View style={{ marginTop: 24, marginBottom: 8 }}>
          <EmergencyFooter />
        </View>
      </KeyboardAwareScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: space(5), paddingTop: space(10), gap: space(3), width: '100%', maxWidth: 560, alignSelf: 'center' },
  choice: { flexDirection: 'row', alignItems: 'center', gap: space(3), borderRadius: radius.md },
  choiceIcon: { width: 44, height: 44, borderRadius: 13, backgroundColor: colors.bridgeSoft, alignItems: 'center', justifyContent: 'center' },
  choiceTitle: { fontSize: 16, fontWeight: '800', color: colors.ink },
  moved: { flexDirection: 'row', gap: space(2), padding: space(3), borderRadius: radius.md, backgroundColor: colors.bridgeSoft },
  stage: { flexDirection: 'row', alignItems: 'center', gap: space(3), padding: space(3), borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card },
});
