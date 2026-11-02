import { Ionicons } from '@expo/vector-icons';
import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { ConfirmButton } from '@/components/ConfirmButton';
import { useTogether } from '@/components/together/useTogether';
import { Avatar, Body, Button, Card, Chips, Field, H2, Intro, Label, Pill, Row, Screen, Section, Sheet, Small } from '@/components/ui';
import { fmtWhen, money } from '@/lib/dates';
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
  const { state, me, member, mode, update, save: saveEdit, poll } = useFamily();
  // Who can vote on money (as on the Finances screen): approvers still in the family, with an account when synced.
  const approverCount = state.members.filter((m) => !m.left && isApprover(m) && (mode !== 'synced' || !!m.userId)).length;
  const { lovedName, helper, demo } = useTogether();
  const pact = currentPact(state);
  const [editing, setEditing] = useState<PactBody | null>(null);
  // The pact the sheet was opened from (null: none, from Start), and whether another helper's save got there first.
  const [base, setBase] = useState<PactBase>(null);
  const [stale, setStale] = useState(false);
  // Why the last save didn't go through (the server refused it; the store undid it and the sheet opened again).
  const [failed, setFailed] = useState<string | null>(null);
  // After a refused save, the version it put on screen: the store went back to `base` unless another edit was on top
  // of the refused one, when that version stays. The next Save builds on whichever is there.
  const [retryBase, setRetryBase] = useState<PactBase | undefined>(undefined);
  // A save on its way: Save, Edit and Start wait for it, so only one result at a time touches the sheet. `flight` is
  // read at once (a second tap before the screen draws again); `busy` draws the buttons.
  const [flight] = useState(() => ({ on: false }));
  const [busy, setBusy] = useState(false);
  const open = (p: typeof pact) => {
    if (flight.on) return;
    setStale(false);
    setFailed(null);
    setRetryBase(undefined);
    setBase(p ? { version: p.version, body: p.body } : null);
    setEditing(p ? { ...p.body, will: [...p.body.will], wont: [...p.body.wont], answers: { ...p.body.answers } } : template());
  };
  const [scriptOpen, setScriptOpen] = useState(false);
  const [sKind, setSKind] = useState<ScriptKind>('money');
  const [situation, setSituation] = useState('');
  const [words, setWords] = useState('');
  const name = (s: string) => s.replace(/\{\{name\}\}/g, lovedName);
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
    invitation: t('pact.templateInvitation', { name: lovedName }),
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
    const shownNow = currentPact(state);
    // The store still shows a refused save (another edit was on top of it). The server never had that version, so a
    // save built on it changes no row, and the draft can't be called unchanged against it: read the family first,
    // then build on the pact the sheet was opened on, once that is back. If the read can't bring it back yet, nothing
    // is sent: the sheet stays open with the draft and the first failure's note, and the next Save tries again.
    const kept = retryBase !== undefined && shownNow && retryBase && shownNow.version === retryBase.version && samePactBody(shownNow.body, retryBase.body) ? retryBase : undefined;
    const from = base;
    const outcome = kept ? 'save' : pactSaveOutcome(shownNow, from, body);
    if (outcome === 'stale') {
      // Another helper saved (or started a pact) since this sheet opened: saving would erase that. Show theirs, so
      // this edit can be made again on top of it.
      open(currentPact(state));
      setStale(true);
      return;
    }
    // Nothing changed from what the sheet started with: no new version for everyone to sign again. Right after a
    // stale save that is the other helper's version, so the sheet stays open with its note: nothing of this edit
    // was saved, and closing it as if it were would hide that.
    if (outcome === 'unchanged') return stale ? undefined : setEditing(null);
    const now = new Date().toISOString();
    const draft = editing;
    let wrote = false;
    let theirs: ReturnType<typeof currentPact> | null = null;
    let onKept = false;
    let shown: PactBase = null;
    const lastFailure = failed;
    setEditing(null);
    flight.on = true;
    setBusy(true);
    let refused: string | null = null;
    try {
      if (kept) await Promise.resolve(poll?.()).catch(() => {});
      refused = await saveEdit((s) => {
        const cur = currentPact(s);
        onKept = !!kept && !!cur && cur.version === kept.version && samePactBody(cur.body, kept.body);
        if (onKept) return s;
        const now2 = pactSaveOutcome(cur, from, body);
        if (now2 === 'stale') theirs = cur ?? null;
        if (now2 !== 'save') return s;
        wrote = true;
        shown = { version: cur ? cur.version + 1 : 1, body };
        // The server sets the real version; showing the next one right away makes it clear everyone signs again.
        return { ...s, pacts: cur ? [{ ...cur, body, version: cur.version + 1, updatedBy: me.id, updatedAt: now }] : [{ id: uid(), body, version: 1, updatedBy: me.id, updatedAt: now }] };
      });
    } finally {
      flight.on = false;
      setBusy(false);
    }
    if (wrote && refused) {
      // The server refused it: open the sheet again with this draft so it can be saved again, built on the pact the
      // store shows by then. `base` stays the one from before the first refused save (the store goes back to it);
      // `retryBase` is this one, if another edit kept it on screen.
      setRetryBase(shown);
      setEditing(draft);
      setStale(false);
      setFailed(friendlyError(refused));
    } else if (onKept) {
      // Still the refused copy on screen: nothing sent. The sheet stays open on it (retryBase), with the draft.
      setEditing(draft);
      setFailed(lastFailure ?? friendlyError(null));
    } else if (wrote || theirs === null) setRetryBase(undefined);
    else {
      // Another helper's save came in just before this one went out: nothing was saved; show theirs to redo it on.
      open(theirs);
      setStale(true);
    }
  };
  const sign = () =>
    update((s) => {
      const cur = currentPact(s);
      if (!cur) return s;
      const mine = s.signatures.find((x) => x.memberId === me.id);
      const next = { id: mine?.id ?? uid(), memberId: me.id, version: cur.version, signedAt: new Date().toISOString() };
      return { ...s, signatures: mine ? s.signatures.map((x) => (x.id === mine.id ? next : x)) : [...s.signatures, next] };
    });
  const addScript = () => {
    if (!situation.trim() || !words.trim()) return;
    update((s) => ({ ...s, scripts: [...s.scripts, { id: uid(), kind: sKind, situation: clip(situation.trim(), 300), words: clip(words.trim(), 600), createdBy: me.id, createdAt: new Date().toISOString() }] }));
    setSituation('');
    setWords('');
    setScriptOpen(false);
  };
  const edit = (lines: 'will' | 'wont', i: number, v: string) => editing && setEditing({ ...editing, [lines]: editing[lines].map((x, j) => (j === i ? v : x)) });

  return (
    <Screen>
      <Stack.Screen options={{ title: t('pact.title') }} />
      <Intro icon="ribbon" color={colors.plum}>{helper ? t('pact.intro') : t('pact.forYou')}</Intro>

      {!pact ? (
        <Card style={{ gap: space(3) }}>
          <Body>{t('pact.empty')}</Body>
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
                <H2 style={{ fontSize: 18, lineHeight: 25, color: colors.plum }}>{pact.body.goal}</H2>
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
                  <Row key={p.id}>
                    <Avatar member={p} size={28} />
                    <Body style={{ flex: 1 }}>{p.name}</Body>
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
              <Row style={{ justifyContent: 'space-between' }}>
                <Pill text={t(`words.kinds.${w.kind}`)} color={colors.plum} />
                {w.createdBy ? <Small>{member(w.createdBy)?.name}</Small> : null}
              </Row>
              <Small style={{ fontWeight: '700', color: colors.ink }}>{w.situation}</Small>
              <Body style={{ fontStyle: 'italic' }}>“{w.words}”</Body>
              <Row style={{ justifyContent: 'space-between' }}>
                <Button small kind="secondary" icon="chatbubbles" title={t('words.practice')} onPress={() => router.push({ pathname: '/tools/rehearse', params: { topic: clip(`${w.situation}: “${w.words}”`, 600) } })} />
                <ConfirmButton title={t('common:actions.delete')} message={t('common:actions.confirmDelete')} icon="trash-outline" onConfirm={() => update((s) => ({ ...s, scripts: s.scripts.filter((x) => x.id !== w.id) }))} />
              </Row>
            </Card>
          ))}
        </Section>
      ) : null}

      <Sheet visible={!!editing} onClose={() => setEditing(null)} title={t('pact.title')}>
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
            {stale ? <Small style={{ color: colors.coral }}>{t('common:errors.savedByAnother')}</Small> : null}
            {failed ? <Small style={{ color: colors.coral }}>{failed}</Small> : null}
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
