import { Ionicons } from '@expo/vector-icons';
import { AccountSection } from '@/components/AccountSection';
import { AdminEntry } from '@/components/admin/AdminEntry';
import { useEasyView } from '@/components/EasyView';
import { offersEasyView } from '@/lib/easyView';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Body, Button, Card, Chips, Field, H1, Label, Row, Small } from '@/components/ui';
import { addDays, dayKey } from '@/lib/dates';
import { clearPendingConnect, clearPendingInvite, markFreshFamily, readPendingConnect, readPendingInvite, savePendingConnect } from '@/lib/pendingConnect';
import { takeEndedRequest } from '@/lib/pendingRequest';
import { checkPracticeCode, practiceNameForCode } from '@/lib/practiceCode';
import { cleanCode } from '@/lib/codes';
import { asksStage, createReady, MAX_DAYS, parseDays } from '@/lib/onboardingForm';
import { looksLikeCrisis } from '@/lib/coach';
import { asksDaysFor, familyStart, HELPER_SITUATIONS, OWN_WORDS_MAX, saveFirstRun, SITUATION_START, type Situation } from '@/lib/firstRun';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';
import type { Role } from '@/types';
import { ChoicePressable } from '@/components/ChoicePressable';
import { EmergencyFooter } from '@/components/safety/EmergencyFooter';

const ROLES: readonly Role[] = ['parent', 'spouse', 'sibling', 'child', 'grandparent', 'recovery'];
/** "What's happening?" (7.0): a helper's answers, then the person in recovery's own. Each starts a family. */
const SITUATION_CHOICES: readonly Situation[] = [...HELPER_SITUATIONS, 'inRecovery'];
const SITUATION_ICON: Record<Situation, 'heart' | 'warning' | 'wallet' | 'medkit' | 'sunny' | 'leaf' | 'person'> = {
  using: 'heart', scary: 'warning', money: 'wallet', treatment: 'medkit', recovery: 'sunny', myself: 'leaf', inRecovery: 'person',
};
const ORG_KINDS = ['interventionist', 'treatment_center', 'outpatient', 'sober_living', 'therapist', 'coach', 'other'] as const;

export default function Onboarding() {
  const { t } = useTranslation('auth');
  const { createFamily, joinFamily, createOrg, joinOrg, signOut, syncError, session, mode, isAdmin } = useFamily();
  const easy = useEasyView();
  const ROLE_LABEL: Record<Role, string> = {
    recovery: t('onboarding.roleRecovery'),
    parent: t('common:roles.parent'),
    spouse: t('common:roles.spouse'),
    sibling: t('common:roles.sibling'),
    child: t('common:roles.child'),
    grandparent: t('common:roles.grandparent'),
    professional: t('common:roles.professional'),
  };
  const { t: tf } = useTranslation('firstRun');
  const { t: tr } = useTranslation('recovery');
  const [path, setPath] = useState<'create' | 'join' | 'practice' | 'staff' | null>(null);
  // "What's happening?": their answer (a family starts from it), and their own words, kept on the phone for Today.
  const [situation, setSituation] = useState<Situation | null>(null);
  const [ownWords, setOwnWords] = useState('');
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
  // A grandparent is offered Easy view (on unless they say no). It is saved on their own account once they're in.
  const [easyChoice, setEasyChoice] = useState<'yes' | 'no'>('yes');
  // Starting a family asks only what making it needs (family name, your name, your role). Where things are and what's
  // hardest are asked on Today right after (StartDetailsCard). A practice's code and a relationship stay one tap away,
  // and show open when they already hold something (a code from a connect link, or one moved here from Join).
  const [providerCode, setProviderCode] = useState('');
  const [codeOpen, setCodeOpen] = useState(false);
  const [relationOpen, setRelationOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // A practice's code typed into "Join my family": moved to Start a new family, and this says why.
  const [movedCode, setMovedCode] = useState<string | null>(null);
  // The code under "Have a code from a professional?", checked before the family is made: whose practice it is, or that
  // no practice has it (then the family isn't made: it may be a family's invite code, which goes under Join).
  // A practice at its family limit (a free practice that is full) is said before the family is made; starting again with
  // the same code goes on (the code is kept, and the connect step afterwards can be tried once the practice has room).
  const [codeCheck, setCodeCheck] = useState<{ code: string; practice: string; full?: boolean } | { code: string; none: true } | null>(null);
  // The other way round: a code that matched no practice, moved to Join my family with one tap, and this says so.
  const [movedToJoin, setMovedToJoin] = useState(false);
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
    setCodeCheck(null);
    setMovedToJoin(false);
  };

  // "That's a code from my family": Join my family, with it in the family invite code field.
  const moveCodeToJoin = () => {
    setCode(cleanCode(providerCode));
    setProviderCode('');
    setCodeOpen(false);
    setPath('join');
    setErr(null);
    setMovedCode(null);
    setCodeCheck(null);
    setMovedToJoin(true);
  };

  // A "What's happening?" answer starts a family. The person in recovery's own answer picks their role; a helper's answer
  // after it goes back to a helper's role.
  const chooseSituation = (k: Situation) => {
    choosePath('create');
    setSituation(k);
    if (SITUATION_START[k].role === 'recovery') setRole('recovery');
    else if (role === 'recovery') setRole('parent');
  };
  // The role chips can say otherwise: picking "I'm in recovery" there is their own answer too.
  const pickRole = (r: Role) => {
    setRole(r);
    setRolePicked(true);
    if (path === 'create' && r === 'recovery') setSituation('inRecovery');
    else if (path === 'create' && situation === 'inRecovery') setSituation(null);
  };
  // Words that sound like an emergency, or "something scary just happened": help is shown first, before any setup.
  const danger = path === 'create' && (situation === 'scary' || looksLikeCrisis(ownWords));

  const go = async () => {
    // The person in recovery is asked only their start day. A family helper isn't asked the stage here: the family starts
    // as "still using" with no day count (as create_family leaves it), and Today asks where things are right after.
    const helper = asksStage(role);
    // A helper whose loved one has stopped (in treatment, or in recovery) may give the days so far, as Today would ask.
    const n = helper && !asksDaysFor(situation) ? undefined : parseDays(days);
    // A count that can't be a start day (1000000, 1e12): say so before the family is made, not after.
    if (path === 'create' && n === null) return setErr(t('onboarding.daysInvalid', { max: MAX_DAYS }));
    setBusy(true);
    setErr(null);
    // Nothing typed still saves the role label, so builds from before reader-language labels show a name; newer builds
    // read a saved label as nothing typed and show it in the reader's language (src/lib/labels.ts).
    const you = { name, role, relation: relation.trim() || ROLE_LABEL[role] };
    const start = typeof n === 'number' ? dayKey(addDays(new Date(), -n)) : undefined;
    const pro = { name, title };
    const typed = path === 'create' && helper ? cleanCode(providerCode) : '';
    // A practice's code is checked before the family is made. No practice has it: nothing is made (it may be a family
    // invite code a relative sent, which would make a second family instead of a request to join theirs). A lookup that
    // couldn't be made (offline) doesn't hold them up: the code is kept, and the connect step afterwards checks it again.
    if (typed) {
      const found = await checkPracticeCode(typed);
      if (found !== 'failed' && !found.found) {
        setBusy(false);
        setCodeCheck({ code: typed, none: true });
        return;
      }
      // Full: said once, before the family is made. Pressing again with the same code goes on.
      const warned = codeCheck && !('none' in codeCheck) && codeCheck.full && codeCheck.code === typed;
      if (found !== 'failed' && found.found && found.full && !warned) {
        setBusy(false);
        setCodeCheck({ code: typed, practice: found.name, full: true });
        return;
      }
      setCodeCheck(found !== 'failed' && found.found ? { code: typed, practice: found.name, ...(found.full ? { full: true } : {}) } : null);
    }
    // A code they cleared from the field is forgotten, so Today doesn't offer it back.
    if (path === 'create' && role !== 'recovery') await (typed ? savePendingConnect(typed) : clearPendingConnect());
    // A helper's family is saved with the stage their answer gives, else as "still using" (no start day): without a stage
    // the store would start the count today. No family name typed: "<their name>'s family" (it can be renamed later).
    const helperStart = familyStart(situation);
    const focus = situation ? SITUATION_START[situation].focus ?? null : null;
    const made = path === 'create' ? await createFamily(familyName.trim() || tf('defaultFamilyName', { name: name.trim() }), typed && helper ? { ...you, practiceInvite: true } : you, start, helper ? helperStart : undefined) : null;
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
        setProviderCode(cleanCode(code));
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
    // Their own choice, on their own account: only once the family was made or the request to join went in.
    if (offersEasyView(role) && easyChoice === 'yes' && (path === 'join' ? !e : made?.created)) void easy.set(true);
    if (made?.created) {
      void clearPendingInvite();
      // Marked fresh with what's hardest when their answer said it (Today asks where things are when it didn't), then
      // Today shows the first step.
      if (role !== 'recovery' && made.familyId) void markFreshFamily(made.familyId, helper && !helperStart.focus ? focus : null);
      // Today opens with words and a plan for their answer (and their own words, for the Coach if they choose).
      // Kept with this account: another member signing in on this phone never sees these words.
      if (situation && made.familyId && userId) void saveFirstRun({ familyId: made.familyId, uid: userId, situation, text: ownWords.trim(), at: new Date().toISOString() });
    }
    // Already in the person's language (a wrong invite code and a wrong staff code each have their own message).
    if (e) setErr(e);
  };

  const valid = name.trim() && (path === 'create' ? createReady(name, familyName.trim() || name) : path === 'practice' ? orgName.trim() : cleanCode(path === 'staff' ? staffCode : code).length >= 6 && (path !== 'join' || rolePicked));

  // Starting or joining a family: what's asked, right under the answer picked.
  const familyCard = (
    <Card style={{ gap: space(3.5) }}>
      {/* Danger first: the emergency numbers and crisis help before anything else is asked. */}
      {danger ? (
        <View accessibilityLiveRegion="polite" style={styles.danger}>
          <Small style={{ color: colors.coralDeep, fontWeight: '700', textAlign: 'center' }}>{tf('dangerNow')}</Small>
          <EmergencyFooter />
        </View>
      ) : null}
      {path === 'create' ? (
        <Field label={tf('ownWords')} value={ownWords} onChangeText={setOwnWords} placeholder={tf('ownWordsPlaceholder')} multiline maxLength={OWN_WORDS_MAX} />
      ) : null}
      {path === 'create' && ownWords.trim() ? <Small>{tf('ownWordsHint')}</Small> : null}
      {path === 'create' && movedCode ? (
        <View accessibilityLiveRegion="polite" style={styles.moved}>
          <Ionicons name="information-circle" size={20} color={colors.bridge} />
          <Small style={{ flex: 1, color: colors.ink }}>{t(role === 'recovery' ? 'onboarding.practiceCodeMovedRecovery' : 'onboarding.practiceCodeMoved', { practice: movedCode })}</Small>
        </View>
      ) : null}
      {path === 'join' && movedToJoin ? (
        <View accessibilityLiveRegion="polite" style={styles.moved}>
          <Ionicons name="information-circle" size={20} color={colors.bridge} />
          <Small style={{ flex: 1, color: colors.ink }}>{t('onboarding.codeMovedToJoin')}</Small>
        </View>
      ) : null}
      {path === 'create' ? (
        <Field label={t('onboarding.familyName')} value={familyName} onChangeText={setFamilyName} placeholder={name.trim() ? tf('defaultFamilyName', { name: name.trim() }) : t('onboarding.familyNamePlaceholder')} />
      ) : (
        <Field label={t('onboarding.inviteCode')} value={code} onChangeText={(v) => { setCode(v.toUpperCase()); setErr(null); }} autoCapitalize="characters" placeholder={t('onboarding.inviteCodePlaceholder')} />
      )}
      <Field label={t('onboarding.firstName')} value={name} onChangeText={setName} />
      <Label>{t('onboarding.role')}</Label>
      <Chips options={ROLES} value={path === 'join' && !rolePicked ? null : role} onChange={pickRole} labels={ROLE_LABEL} />
      {path === 'join' && !rolePicked ? <Small>{t('onboarding.pickRole')}</Small> : null}
      {/* The person in recovery joining their family: what's in it for them (dignity, never pressure). */}
      {path === 'join' && rolePicked && role === 'recovery' ? (
        <View style={styles.why}>
          <Text style={styles.easyTitle}>{tr('join.title')}</Text>
          {(['days', 'trust', 'money'] as const).map((k) => (
            <Row key={k} style={{ alignItems: 'flex-start' }}>
              <Ionicons name="checkmark-circle" size={18} color={colors.sage} />
              <Small style={{ flex: 1, color: colors.ink }}>{tr(`join.${k}`)}</Small>
            </Row>
          ))}
        </View>
      ) : null}
      {offersEasyView(role) && (path === 'create' || rolePicked) ? (
        <View style={styles.easy}>
          <Text style={styles.easyTitle}>{t('easy:setup.question')}</Text>
          <Body>{t('easy:setup.body')}</Body>
          <Chips options={['yes', 'no'] as const} value={easyChoice} onChange={setEasyChoice} labels={{ yes: t('easy:setup.yes'), no: t('easy:setup.no') }} />
        </View>
      ) : null}
      {/* Joining: the relationship shows with the rest. Starting a family: one tap away (the role label is saved without it). */}
      {path === 'join' || relationOpen || relation ? (
        <Field label={t('onboarding.relation')} value={relation} onChangeText={(v) => { setRelationOpen(true); setRelation(v); }} placeholder={t('onboarding.relationPlaceholder')} />
      ) : (
        <Button small kind="ghost" icon="add" title={t('onboarding.addRelation')} onPress={() => setRelationOpen(true)} style={{ alignSelf: 'flex-start' }} />
      )}
      {path === 'create' && !asksStage(role) ? (
        // The person in recovery: only their start day (the stage is a helper's answer).
        <Field label={t('onboarding.days')} value={days} onChangeText={setDays} keyboardType="number-pad" maxLength={5} placeholder={t('onboarding.daysPlaceholder')} />
      ) : path === 'create' && asksDaysFor(situation) ? (
        // A helper whose loved one has stopped (their answer says so): the days so far, as Today would ask.
        <Field label={t('onboarding.daysTreatment')} value={days} onChangeText={setDays} keyboardType="number-pad" maxLength={5} placeholder={t('onboarding.daysPlaceholder')} />
      ) : null}
      {/* The connect step afterwards is for family helpers (the person in recovery doesn't choose what's shared). */}
      {path === 'create' && asksStage(role) ? (
        codeOpen || providerCode ? (
          <>
            <Field
              label={t('onboarding.providerCode')}
              value={providerCode}
              onChangeText={(v) => { setCodeOpen(true); setCodeCheck(null); setErr(null); setProviderCode(v.toUpperCase()); }}
              autoCapitalize="characters"
              placeholder={t('onboarding.providerCodePlaceholder')}
            />
            {codeCheck && codeCheck.code === cleanCode(providerCode) ? (
              'none' in codeCheck ? (
                <View accessibilityLiveRegion="polite" style={{ gap: space(2) }}>
                  <Small style={{ color: colors.coralDeep }}>{t('onboarding.codeNotPractice')}</Small>
                  <Button small kind="secondary" icon="key" title={t('onboarding.codeToJoin')} onPress={moveCodeToJoin} style={{ alignSelf: 'flex-start' }} />
                </View>
              ) : codeCheck.full ? (
                <View accessibilityLiveRegion="polite">
                  <Small style={{ color: colors.coralDeep }}>{t(codeCheck.practice ? 'onboarding.codePracticeFull' : 'onboarding.codePracticeFullNoName', { practice: codeCheck.practice })}</Small>
                </View>
              ) : codeCheck.practice ? (
                <View accessibilityLiveRegion="polite">
                  <Small style={{ color: colors.bridgeDeep, fontWeight: '700' }}>{t('onboarding.codeConnectsTo', { practice: codeCheck.practice })}</Small>
                </View>
              ) : null
            ) : (
              <Small>{t('onboarding.providerCodeHint')}</Small>
            )}
          </>
        ) : (
          <Button small kind="ghost" icon="key-outline" title={t('onboarding.haveCode')} onPress={() => setCodeOpen(true)} style={{ alignSelf: 'flex-start' }} />
        )
      ) : null}
      {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
      <Button title={busy ? t('common:actions.oneMoment') : path === 'create' ? t('onboarding.createSubmit') : t('onboarding.joinSubmit')} onPress={go} disabled={busy || !valid} />
      {/* What happens next, so three questions don't feel like the whole setup was skipped. */}
      {path === 'create' ? <Small>{t(asksStage(role) ? 'onboarding.createNext' : 'onboarding.createNextRecovery')}</Small> : null}
    </Card>
  );

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      {/* Keeps the focused field and the button above the keyboard on small phones, as Screen does. */}
      <KeyboardAwareScrollView contentContainerStyle={styles.wrap} keyboardShouldPersistTaps="handled" bottomOffset={24}>
        <H1>{tf('title')}</H1>
        <Body style={{ color: colors.muted }}>{tf('intro')}</Body>
        {syncError ? <Small style={{ color: colors.coralDeep }}>{syncError}</Small> : null}
        {ended ? <Small style={{ color: colors.ink }}>{t('onboarding.requestEnded', { family: ended.family ?? t('approval:yourFamily') })}</Small> : null}

        <View style={{ gap: space(2.5), marginTop: space(2) }}>
          {SITUATION_CHOICES.map((k) => {
            const on = path === 'create' && situation === k;
            return (
              <ChoicePressable key={k} testID={`situation-${k}`} accessibilityRole="radio" aria-checked={on} onPress={() => chooseSituation(k)}>
                <Card style={[styles.choice, on && { borderColor: colors.bridge, borderWidth: 2 }]}>
                  <View style={styles.choiceIcon}>
                    <Ionicons name={SITUATION_ICON[k]} size={22} color={colors.bridge} />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.choiceTitle}>{tf(`situations.${k}.title`)}</Text>
                    <Small>{tf(`situations.${k}.sub`)}</Small>
                  </View>
                  <Ionicons name={on ? 'radio-button-on' : 'radio-button-off'} size={22} color={on ? colors.bridge : colors.muted} />
                </Card>
              </ChoicePressable>
            );
          })}
          {/* Each answer's card opens right under it (no scrolling past the other choices). */}
          {path === 'create' ? familyCard : null}
          <Label style={{ marginTop: space(2) }}>{tf('haveCode')}</Label>
          <ChoicePressable testID="path-join" accessibilityRole="radio" aria-checked={path === 'join'} onPress={() => choosePath('join')}>
            <Card style={[styles.choice, path === 'join' && { borderColor: colors.bridge, borderWidth: 2 }]}>
              <View style={styles.choiceIcon}>
                <Ionicons name="key" size={22} color={colors.bridge} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.choiceTitle}>{t('onboarding.joinTitle')}</Text>
                <Small>{t('onboarding.joinSub')}</Small>
              </View>
              <Ionicons name={path === 'join' ? 'radio-button-on' : 'radio-button-off'} size={22} color={path === 'join' ? colors.bridge : colors.muted} />
            </Card>
          </ChoicePressable>
          {path === 'join' ? familyCard : null}
          <Label style={{ marginTop: space(2) }}>{t('pro:onboarding.forPros')}</Label>
          {([
            ['practice', 'business', t('pro:onboarding.practiceTitle'), t('pro:onboarding.practiceSub')],
            ['staff', 'id-card', t('pro:onboarding.staffTitle'), t('pro:onboarding.staffSub')],
          ] as const).map(([k, icon, ttl, sub]) => (
            <ChoicePressable key={k} testID={`path-${k}`} accessibilityRole="radio" aria-checked={path === k} onPress={() => choosePath(k)}>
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
          {path === 'practice' || path === 'staff' ? (
            <Card style={{ gap: space(3.5) }}>
              {path === 'practice' ? (
                <>
                  <Field label={t('pro:onboarding.orgName')} value={orgName} onChangeText={setOrgName} placeholder={t('pro:onboarding.orgNamePlaceholder')} />
                  <Label>{t('pro:onboarding.orgKind')}</Label>
                  <Chips options={ORG_KINDS} value={orgKind} onChange={setOrgKind} labels={Object.fromEntries(ORG_KINDS.map((k) => [k, t(`pro:kinds.${k}`)])) as Record<(typeof ORG_KINDS)[number], string>} />
                </>
              ) : (
                <Field label={t('pro:onboarding.staffCode')} value={staffCode} onChangeText={(v) => { setStaffCode(v.toUpperCase()); setErr(null); }} autoCapitalize="characters" placeholder={t('pro:onboarding.staffCodePlaceholder')} />
              )}
              <Field label={t('pro:onboarding.yourName')} value={name} onChangeText={setName} />
              <Field label={t('pro:onboarding.yourTitle')} value={title} onChangeText={setTitle} placeholder={t('pro:onboarding.titlePlaceholder')} />
              {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
              <Button title={busy ? t('common:actions.oneMoment') : path === 'practice' ? t('pro:onboarding.createPractice') : t('pro:onboarding.joinPractice')} onPress={go} disabled={busy || !valid} />
            </Card>
          ) : null}
        </View>

        {/* An admin with no family or practice of their own: the way (back) into the portal. They land there on their
            own once the admin check answers; this covers a check that answered late, and coming here from the portal. */}
        {isAdmin ? <AdminEntry /> : null}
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
  easy: { gap: space(2), padding: space(4), borderRadius: radius.md, backgroundColor: colors.bridgeSoft },
  easyTitle: { fontSize: 19, fontWeight: '800', color: colors.ink },
  moved: { flexDirection: 'row', gap: space(2), padding: space(3), borderRadius: radius.md, backgroundColor: colors.bridgeSoft },
  danger: { gap: space(2), padding: space(3), borderRadius: radius.md, backgroundColor: colors.coralSoft },
  why: { gap: space(2), padding: space(4), borderRadius: radius.md, backgroundColor: colors.sageSoft },
});
