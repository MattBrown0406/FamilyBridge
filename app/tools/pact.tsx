import { Ionicons } from '@expo/vector-icons';
import { useOncePerRender } from '@/components/useBusy';
import { Stack, router } from 'expo-router';
import { useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { ConfirmButton } from '@/components/ConfirmButton';
import { useTogether } from '@/components/together/useTogether';
import { confirmLeave } from '@/components/unsavedChanges';
import { Avatar, Body, Button, Card, Chips, Field, H2, Intro, Label, Pill, Row, Screen, Section, Sheet, Small, TextCol } from '@/components/ui';
import { fmtWhen, money } from '@/lib/dates';
import { carryText } from '@/lib/talk';
import { friendlyError } from '@/lib/errors';
import { neededWith } from '@/lib/financeRules';
import { uid } from '@/lib/id';
import { clip } from '@/lib/limits';
import { agreedBoundaryCount, isApprover } from '@/lib/scores';
import { cleanPactLines, currentPact, hasSignedLatest, PACT_LINES, pactSaveOutcome, samePactBody, signers, type PactBase } from '@/lib/together';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import { PACT_ANSWER_KINDS, type PactBody, type ScriptKind } from '@/types';

const SCRIPT_KINDS: ScriptKind[] = ['money', 'housing', 'ride', 'bills', 'legal', 'use', 'help', 'other'];

/** The Family Pact: one living agreement, re-signed by everyone after every change. */
export default function PactScreen() {
  const { t } = useTranslation('together');
  const { state, me, member, mode, update, save: saveEdit, poll, readGen } = useFamily();
  // Who can vote on money (as on the Finances screen): approvers still in the family, with an account when synced.
  const approverCount = state.members.filter((m) => !m.left && isApprover(m) && (mode !== 'synced' || !!m.userId)).length;
  const { loved, lovedName, helper, demo } = useTogether();
  const pact = currentPact(state);
  const [editing, setEditing] = useState<PactBody | null>(null);
  const openedAs = useRef<string | null>(null);
  if (openedAs.current === null && editing) openedAs.current = JSON.stringify(editing);
  // The pact the sheet was opened from (null: none, from Start), and whether another helper's save got there first.
  const [base, setBase] = useState<PactBase>(null);
  const [stale, setStale] = useState(false);
  // Why the last save didn't go through (the server refused it; the store undid it and the sheet opened again).
  const [failed, setFailed] = useState<string | null>(null);
  // After a refused save: the version that save put on screen (the server may have it after all: an answer lost on the
  // way back), and, while no read has been put on screen since, the store's read count then. Until a read shows, the
  // pact on screen may be that refused edit, kept by the store with another edit on top, which the server never had:
  // a save built on it changes no row (or, with the same text, sends nothing), so none is sent until a read shows.
  const [attempt, setAttempt] = useState<PactBase | undefined>(undefined);
  const [refusedAt, setRefusedAt] = useState<number | null>(null);
  // A save on its way: Save, Edit and Start wait for it, so only one result at a time touches the sheet. `flight` is
  // read at once (a second tap before the screen draws again); `busy` draws the buttons.
  const [flight] = useState(() => ({ on: false }));
  const [busy, setBusy] = useState(false);
  const open = (p: typeof pact) => {
    if (flight.on) return;
    setStale(false);
    setFailed(null);
    setAttempt(undefined);
    setRefusedAt(null);
    setBase(p ? { version: p.version, body: p.body } : null);
    openedAs.current = null;
    setEditing(p ? { ...p.body, will: [...p.body.will], wont: [...p.body.wont], answers: { ...p.body.answers } } : template());
  };
  // Asks first when there's work in it: a stray tap outside the sheet would lose the draft.
  const closeEditor = () => {
    if (JSON.stringify(editing) === openedAs.current) return setEditing(null);
    void confirmLeave().then((leave) => {
      if (leave) setEditing(null);
    });
  };
  const [scriptOpen, setScriptOpen] = useState(false);
  const [sKind, setSKind] = useState<ScriptKind>('money');
  const [situation, setSituation] = useState('');
  const [words, setWords] = useState('');
  // A function, so a $ in the name ($&, $$) is written as typed.
  const name = (s: string) => s.replace(/\{\{name\}\}/g, () => lovedName);
  // Only members who can answer (with an account) count, as on the Boundaries screen.
  const agreedBoundaries = agreedBoundaryCount(state);
  const who = signers(state, demo);
  const iSigned = hasSignedLatest(state, me.id);
  const canSign = !!pact && who.some((p) => p.id === me.id);

  const template = (): PactBody => ({
    goal: t('pact.templateGoal', { name: lovedName }),
    will: (t('pact.templateWill', { returnObjects: true }) as string[]).map(name),
    wont: (t('pact.templateWont', { returnObjects: true }) as string[]).map(name),
    answers: Object.fromEntries(PACT_ANSWER_KINDS.map((k) => [k, t(`pact.templateAnswers.${k}`)])),
    invitation: loved ? t('pact.templateInvitation', { name: lovedName }) : t('pact.templateInvitationNoName'),
  });
  const save = async () => {
    if (!editing || flight.on) return;
    const body: PactBody = {
      goal: clip(editing.goal.trim(), 300),
      will: cleanPactLines(editing.will),
      wont: cleanPactLines(editing.wont),
      answers: Object.fromEntries(PACT_ANSWER_KINDS.map((k) => [k, clip((editing.answers[k] ?? '').trim(), 300)]).filter(([, v]) => v)),
      invitation: clip(editing.invitation.trim(), 600),
    };
    type Cur = ReturnType<typeof currentPact>;
    const same = (p: Cur, b: PactBase) => (b === null ? !p : !!p && p.version === b.version && samePactBody(p.body, b.body));
    // The pact on screen is this sheet's own: the one it was opened on, or this sheet's refused save that reached the
    // server after all. Anything else is another helper's (or one they started).
    const ownOf = (p: Cur): { b: PactBase } | undefined => (same(p, base) ? { b: base } : attempt !== undefined && same(p, attempt) ? { b: attempt } : undefined);
    const unread = refusedAt !== null && readGen() === refusedAt;
    const cur = currentPact(state);
    if (!unread) {
      const own = ownOf(cur);
      if (!own) {
        // Another helper saved (or started a pact) since this sheet opened: saving would erase that. Show theirs, so
        // this edit can be made again on top of it.
        open(cur);
        setStale(true);
        return;
      }
      // Nothing changed from the pact on screen: no new version for everyone to sign again. Right after a stale save
      // that is the other helper's version, so the sheet stays open with its note: nothing of this edit was saved.
      if (pactSaveOutcome(cur, own.b, body) === 'unchanged') return stale ? undefined : close();
    }
    const now = new Date().toISOString();
    const draft = editing;
    const lastFailure = failed;
    let from: PactBase = null;
    let shown: PactBase = null;
    let wrote = false;
    let held = false;
    let unchanged = false;
    let theirs: Cur;
    setEditing(null);
    flight.on = true;
    setBusy(true);
    let refused: string | null = null;
    let readsBefore = 0;
    try {
      // A read first, so the pact on screen is the server's again.
      if (unread) await Promise.resolve(poll()).catch(() => {});
      const stillUnread = unread && readGen() === refusedAt;
      readsBefore = readGen();
      refused = await saveEdit((s) => {
        const live = currentPact(s);
        if (stillUnread) {
          held = true;
          return s;
        }
        const own = ownOf(live);
        if (!own) {
          theirs = live;
          return s;
        }
        if (pactSaveOutcome(live, own.b, body) === 'unchanged') {
          unchanged = true;
          return s;
        }
        from = own.b;
        wrote = true;
        shown = { version: live ? live.version + 1 : 1, body };
        // The server sets the real version; showing the next one right away makes it clear everyone signs again.
        return { ...s, pacts: live ? [{ ...live, body, version: live.version + 1, updatedBy: me.id, updatedAt: now }] : [{ id: uid(), body, version: 1, updatedBy: me.id, updatedAt: now }] };
      });
    } finally {
      flight.on = false;
      setBusy(false);
    }
    if (held) {
      // No read could show the server's pact yet: nothing sent. The sheet stays open with the draft and the note.
      setEditing(draft);
      setFailed(lastFailure ?? friendlyError(null));
    } else if (unchanged) {
      // The read showed the server already has this text (a save whose answer was lost): nothing to send.
      close();
    } else if (!wrote) {
      // Another helper's save came in just before this one went out: nothing was saved; show theirs to redo it on.
      open(theirs!);
      setStale(true);
    } else if (refused) {
      // The server refused it: open the sheet again with this draft, on the pact it was built on. A read-back put on
      // screen with the refusal already shows the server's copy; otherwise the next Save reads first.
      setBase(from);
      setAttempt(shown);
      setRefusedAt(readGen() !== readsBefore ? null : readsBefore);
      setEditing(draft);
      setStale(false);
      setFailed(friendlyError(refused));
    } else close();
  };
  const close = () => {
    setEditing(null);
    setAttempt(undefined);
    setRefusedAt(null);
    setFailed(null);
  };

  const sign = () =>
    update((s) => {
      const cur = currentPact(s);
      if (!cur) return s;
      const mine = s.signatures.find((x) => x.memberId === me.id);
      const next = { id: mine?.id ?? uid(), memberId: me.id, version: cur.version, signedAt: new Date().toISOString() };
      return { ...s, signatures: mine ? s.signatures.map((x) => (x.id === mine.id ? next : x)) : [...s.signatures, next] };
    });
  // One add per tap: a second tap before the form clears would add the same thing twice.
  const once = useOncePerRender();
  const addScript = once(() => {
    if (!situation.trim() || !words.trim()) return;
    update((s) => ({ ...s, scripts: [...s.scripts, { id: uid(), kind: sKind, situation: clip(situation.trim(), 300), words: clip(words.trim(), 600), createdBy: me.id, createdAt: new Date().toISOString() }] }));
    setSituation('');
    setWords('');
    setScriptOpen(false);
  });
  const edit = (lines: 'will' | 'wont', i: number, v: string) => editing && setEditing({ ...editing, [lines]: editing[lines].map((x, j) => (j === i ? v : x)) });

  return (
    <Screen>
      <Stack.Screen options={{ title: t('pact.title') }} />
      <Intro icon="ribbon" color={colors.plum}>{helper ? t('pact.intro') : t('pact.forYou')}</Intro>

      {!pact ? (
        <Card style={{ gap: space(3) }}>
          <Body>{helper ? t('pact.empty') : t('pact.emptyForYou')}</Body>
          {helper ? <Button icon="create" title={t('pact.start')} disabled={busy} onPress={() => open(undefined)} /> : null}
        </Card>
      ) : (
        <>
          <Card style={{ gap: space(3.5) }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Small>{t('pact.version', { version: pact.version, when: fmtWhen(pact.updatedAt) })}</Small>
              {helper ? <Button small kind="ghost" icon="create-outline" title={busy ? t('common:actions.saving') : t('pact.edit')} disabled={busy} onPress={() => open(pact)} /> : null}
            </Row>
            {pact.body.goal ? (
              <View style={{ gap: 4 }}>
                <Label>{t('pact.goal')}</Label>
                <H2 style={{ fontSize: 18, lineHeight: 25, color: colors.plumDeep }}>{pact.body.goal}</H2>
              </View>
            ) : null}
            <Lines title={t('pact.will')} lines={pact.body.will} icon="checkmark-circle" color={colors.sage} />
            <Lines title={t('pact.wont')} lines={pact.body.wont} icon="close-circle" color={colors.coral} />
            {PACT_ANSWER_KINDS.some((k) => pact.body.answers[k]) ? (
              <View style={{ gap: space(2) }}>
                <Label>{t('pact.answers', { name: lovedName })}</Label>
                {PACT_ANSWER_KINDS.filter((k) => pact.body.answers[k]).map((k) => (
                  <View key={k} style={{ gap: 2 }}>
                    <Small style={{ fontWeight: '800', color: colors.ink }}>{t(`ask.kinds.${k}`)}</Small>
                    <Body>{pact.body.answers[k]}</Body>
                  </View>
                ))}
              </View>
            ) : null}
            {pact.body.invitation ? (
              <Card tint={colors.bridgeSoft} style={{ gap: 4 }}>
                <Label>{t('pact.invitation', { name: lovedName })}</Label>
                <Body style={{ fontStyle: 'italic' }}>“{pact.body.invitation}”</Body>
              </Card>
            ) : null}
          </Card>

          <Section title={t('pact.signatures')}>
            <Card style={{ gap: space(2.5) }}>
              {who.map((p) => {
                const sig = state.signatures.find((x) => x.memberId === p.id);
                const ok = sig?.version === pact.version;
                return (
                  <Row wrap key={p.id}>
                    <Avatar member={p} size={28} />
                    {/* A first name needs little room: "Signed" shares its line where both fit (iPhone SE, Easy view),
                        and a longer tag ("Signed an earlier version") still goes to the next line. */}
                    <TextCol min={64}><Body>{p.name}</Body></TextCol>
                    <Pill text={ok ? t('pact.signed') : sig ? t('pact.oldVersion') : t('pact.notSigned')} color={ok ? colors.sage : colors.sunrise} icon={ok ? 'checkmark' : 'time'} />
                  </Row>
                );
              })}
            </Card>
            {canSign ? (
              iSigned ? (
                <Pill text={t('pact.youSigned', { version: pact.version })} color={colors.sage} icon="ribbon" />
              ) : (
                <Button icon="ribbon" title={t('pact.sign', { version: pact.version })} onPress={sign} />
              )
            ) : null}
          </Section>
        </>
      )}

      <Section title={t('pact.alsoAgreed')}>
        <Link icon="shield-checkmark" title={t('pact.boundaries')} sub={t('pact.boundariesSub', { count: agreedBoundaries })} href="/tools/boundaries" />
        <Link icon="wallet" title={t('pact.moneyRules')} sub={t('pact.moneyRulesSub', { cap: money(state.financeRules.monthlyCap), count: neededWith(state.financeRules, approverCount) })} href="/tools/finances" />
        <Link icon="git-branch" title={t('pact.relapsePlan')} href="/tools/relapse-plan" />
      </Section>

      {helper ? (
        <Section title={t('words.title')} action={<Button small kind="ghost" icon="add" title={t('words.add')} onPress={() => setScriptOpen(true)} />}>
          <Small>{t('words.intro')}</Small>
          {state.scripts.length === 0 ? <Small>{t('words.empty')}</Small> : null}
          {state.scripts.map((w) => (
            <Card key={w.id} style={{ gap: space(2) }}>
              <Row wrap style={{ justifyContent: 'space-between' }}>
                <Pill text={t(`words.kinds.${w.kind}`)} color={colors.plum} />
                {w.createdBy ? <Small style={{ flexShrink: 1 }}>{member(w.createdBy)?.name}</Small> : null}
              </Row>
              <Small style={{ fontWeight: '700', color: colors.ink }}>{w.situation}</Small>
              <Body style={{ fontStyle: 'italic' }}>“{w.words}”</Body>
              <Row style={{ justifyContent: 'space-between' }}>
                <Button small kind="secondary" icon="chatbubbles" title={t('words.practice')} onPress={() => router.push({ pathname: '/tools/rehearse', params: { topic: carryText(clip(`${w.situation}: “${w.words}”`, 600)) } })} />
                <ConfirmButton title={t('common:actions.delete')} message={t('common:actions.confirmDelete')} icon="trash-outline" onConfirm={() => update((s) => ({ ...s, scripts: s.scripts.filter((x) => x.id !== w.id) }))} />
              </Row>
            </Card>
          ))}
        </Section>
      ) : null}

      <Sheet visible={!!editing} onClose={closeEditor} title={t('pact.title')}>
        {editing ? (
          <>
            <Field label={t('pact.goal')} placeholder={t('pact.goalPlaceholder', { name: lovedName })} value={editing.goal} onChangeText={(v) => setEditing({ ...editing, goal: v })} multiline maxLength={300} />
            {(['will', 'wont'] as const).map((k) => (
              <View key={k} style={{ gap: 6 }}>
                <Label>{t(`pact.${k}`)}</Label>
                {editing[k].map((line, i) => (
                  <Field key={i} accessibilityLabel={`${t(`pact.${k}`)} ${i + 1}`} value={line} onChangeText={(v) => edit(k, i, v)} maxLength={200} />
                ))}
                {editing[k].length < PACT_LINES ? (
                  <Button small kind="ghost" icon="add" title={t('pact.addLine')} onPress={() => setEditing({ ...editing, [k]: [...editing[k], ''] })} />
                ) : (
                  <Small>{t('pact.full', { count: PACT_LINES })}</Small>
                )}
              </View>
            ))}
            <Label>{t('pact.answers', { name: lovedName })}</Label>
            {PACT_ANSWER_KINDS.map((k) => (
              <Field key={k} label={t(`ask.kinds.${k}`)} placeholder={t('pact.answerPlaceholder')} value={editing.answers[k] ?? ''} onChangeText={(v) => setEditing({ ...editing, answers: { ...editing.answers, [k]: v } })} maxLength={300} />
            ))}
            <Field label={t('pact.invitation', { name: lovedName })} placeholder={t('pact.invitationPlaceholder', { name: lovedName })} value={editing.invitation} onChangeText={(v) => setEditing({ ...editing, invitation: v })} multiline maxLength={600} />
            {stale ? <Small style={{ color: colors.coralDeep }}>{t('common:errors.savedByAnother')}</Small> : null}
            {failed ? <Small style={{ color: colors.coralDeep }}>{failed}</Small> : null}
            <Button icon="ribbon" title={busy ? t('common:actions.saving') : t('pact.save')} disabled={busy || !editing.goal.trim()} onPress={save} />
          </>
        ) : null}
      </Sheet>

      <Sheet visible={scriptOpen} onClose={() => setScriptOpen(false)} title={t('words.add')}>
        <Label>{t('words.kind')}</Label>
        <Chips options={SCRIPT_KINDS} value={sKind} onChange={setSKind} labels={Object.fromEntries(SCRIPT_KINDS.map((k) => [k, t(`words.kinds.${k}`)]))} />
        <Field label={t('words.situation')} placeholder={t('words.situationPlaceholder', { name: lovedName })} value={situation} onChangeText={setSituation} maxLength={300} />
        <Field label={t('words.wordsLabel')} placeholder={t('words.wordsPlaceholder')} value={words} onChangeText={setWords} multiline maxLength={600} />
        <Button title={t('common:actions.save')} disabled={!situation.trim() || !words.trim()} onPress={addScript} />
      </Sheet>
    </Screen>
  );
}

function Lines({ title, lines, icon, color }: { title: string; lines: string[]; icon: 'checkmark-circle' | 'close-circle'; color: string }) {
  if (!lines.length) return null;
  return (
    <View style={{ gap: space(1.5) }}>
      <Label>{title}</Label>
      {lines.map((l, i) => (
        <Row key={i} style={{ alignItems: 'flex-start' }}>
          <Ionicons name={icon} size={18} color={color} />
          <Body style={{ flex: 1 }}>{l}</Body>
        </Row>
      ))}
    </View>
  );
}

function Link({ icon, title, sub, href }: { icon: 'shield-checkmark' | 'wallet' | 'git-branch'; title: string; sub?: string; href: '/tools/boundaries' | '/tools/finances' | '/tools/relapse-plan' }) {
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push(href)}>
      <Card style={{ flexDirection: 'row', alignItems: 'center', gap: space(3) }}>
        <Ionicons name={icon} size={20} color={colors.plum} />
        <View style={{ flex: 1 }}>
          <Body style={{ fontWeight: '700' }}>{title}</Body>
          {sub ? <Small>{sub}</Small> : null}
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.muted} />
      </Card>
    </Pressable>
  );
}
