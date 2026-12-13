import { router, Stack } from 'expo-router';
import { useEffect, useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, Switch, View } from 'react-native';
import { parseAmount } from '@/components/amount';
import { useAiConsent } from '@/components/AiConsent';
import { ConfirmButton } from '@/components/ConfirmButton';
import { MoneyCheckNote } from '@/components/MoneyCheckNote';
import { MoneyFile } from '@/components/MoneyFile';
import { MoneyTimeline } from '@/components/MoneyTimeline';
import { ReceiptAttach, sampleCheck } from '@/components/ReceiptAttach';
import { Avatar, Body, Button, Card, Chips, Empty, Field, H2, Intro, Label, MemberPicker, Pill, Progress, Row, Screen, Section, Sheet, Small, Stat, TextCol } from '@/components/ui';
import { withNewRow } from '@/lib/newRow';
import { friendlyError } from '@/lib/errors';
import { money, relTime } from '@/lib/dates';
import { startingRules, approvalsNeeded, MAX_APPROVALS, neededWith, parseApprovals } from '@/lib/financeRules';
import { uid } from '@/lib/id';
import { centsAmount } from '@/lib/limits';
import { loadMoneyLocks } from '@/lib/moneyLocks';
import { MONEY_TYPES, PROOF_SOURCES, approvalBlockedBy, earlierRowLock, myMoneyLock, owingRequest, sendsForThem, proofRequired, receiptScreenshotOk, receiptState, receiptsOn, requesterMustAct, type MoneyLock } from '@/lib/moneyTypes';
import { checkWithRetry, markSaving, pickMoneyFile, uploadReceipt, type PickedFile } from '@/lib/receipts';
import { canManageFamily, moneyApprovers, moneyThisMonth, recoveryMember } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { FinanceRequest, MoneyCategory, PayMethod } from '@/types';

// The kinds of help, in the order offered (supabase/functions/_shared/moneyTypes.ts: what each one takes).
const CATS: readonly MoneyCategory[] = MONEY_TYPES;
const PAY: readonly PayMethod[] = ['vendor', 'reimburse', 'cash'];

export default function Finances() {
  const { t, i18n } = useTranslation('finances');
  const { state, me, member, mode, update, save, poll } = useFamily();
  const ai = useAiConsent();
  const PAY_LABEL = Object.fromEntries(PAY.map((p) => [p, t(`pay.${p}`)])) as Record<PayMethod, string>;
  const CAT_LABEL = Object.fromEntries(CATS.map((c) => [c, t(`categories.${c}`)])) as Record<MoneyCategory, string>;
  const rules = state.financeRules;
  const [open, setOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [amountErr, setAmountErr] = useState(false);
  const [purpose, setPurpose] = useState('');
  // Nothing preselected: an untouched default files a rent request under Transport.
  const [cat, setCat] = useState<MoneyCategory | null>(null);
  const [catErr, setCatErr] = useState(false);
  // The bill, for the kinds that need it (picked here, uploaded when the request is sent).
  const [proof, setProof] = useState<PickedFile | null>(null);
  const [proofErr, setProofErr] = useState<string | null>(null);
  // The bill already uploaded for this request id, so a retry after a lost answer doesn't upload it again.
  const uploadedProof = useRef<{ id: string; uri: string; path: string } | null>(null);
  const requestId = useRef<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sendFailed, setSendFailed] = useState<string | null>(null);
  const [pay, setPay] = useState<PayMethod>('vendor');
  // null until picked: the default is worked out at render, so it follows the real family once it loads.
  const [requesterPick, setRequester] = useState<string | null>(null);
  // Only approvers with an account can vote (a no-account placeholder never can), matching the server.
  const approvers = moneyApprovers(state.members, mode !== 'synced');
  // Money rules are for parents/partners (or, while no parent/partner has an account, others — not the person in recovery).
  // The demo goes by the same rule (everyone counted as having an account): seen as the person in recovery, no rules to edit.
  const canEditRules = canManageFamily(me, state.members, mode !== 'synced');
  // Someone logs a request for themselves, the person in recovery, or a no-account member — never as another
  // parent/partner (that would take away their vote; the server enforces this too).
  const approverIds = approvers.map((a) => a.id);
  // (The demo's members have no accounts at all: there only the person in recovery is logged for, as in a family where
  // everyone has one, so seen as the person in recovery nobody asks "as" a parent.)
  const askers = state.members.filter((m) => m.id === me.id || (!m.left && !approverIds.includes(m.id) && (m.role === 'recovery' || (mode === 'synced' && !m.userId)))).map((m) => m.id);
  const lovedOneId = recoveryMember(state)?.id;
  const requester = requesterPick && askers.includes(requesterPick) ? requesterPick : lovedOneId && askers.includes(lovedOneId) ? lovedOneId : me.id;
  // The receipt that keeps the person asking from asking again (the server refuses the request too). It holds for whoever
  // logs it as well, unless a parent or partner: someone who owes a receipt can't log one for a member with no account.
  const iApproveMoney = approvers.some((a) => a.id === me.id);
  const noAccount = (id: string) => sendsForThem(state.members.find((m) => m.id === id));
  // Whenever the sender isn't a parent or partner (their own request too): what they logged for someone with no
  // account counts, as on the server.
  const loggerOwing = !iApproveMoney ? myMoneyLock(state.financeRequests, me.id, state.members, approverIds, rules) : undefined;
  // The lock follows the person: a receipt owed from before someone was removed and joined again is on their earlier
  // row, which only the server can tie to them (money_locks). Asked for when the receipts on this phone change; with no
  // answer (an older server, no signal) the phone's own rules stand alone, and the server still refuses at Send.
  const [serverLocks, setServerLocks] = useState<MoneyLock[] | null>(null);
  const locksKey = mode !== 'synced' || !receiptsOn(rules) ? '' : [state.familyId, state.members.filter((m) => !m.left).map((m) => m.id).join(','), state.financeRequests.filter((r) => r.status === 'approved' && r.receiptOwed).map((r) => `${r.id}:${receiptState(r)}`).join(',')].join('|');
  useEffect(() => {
    if (!locksKey) return setServerLocks(null);
    let live = true;
    void loadMoneyLocks(state.familyId).then((locks) => { if (live) setServerLocks(locks); });
    return () => { live = false; };
  }, [locksKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // `asSender` false: a request someone else logs for them, which only a receipt owed on a request of their own stops.
  const earlier = (memberId: string, asSender = true) => (receiptsOn(rules) ? earlierRowLock(state.financeRequests, memberId, serverLocks, asSender) : undefined);
  // The receipt that stops this request, whose it reads as (`mine`), and, for one from an earlier row, whose lock it is.
  const owingInfo = ((): { r: FinanceRequest; mine: boolean; who?: string } | undefined => {
    const own = owingRequest(state.financeRequests, requester, rules) ?? loggerOwing;
    if (own) return { r: own, mine: own === loggerOwing || requester === me.id };
    // As the server's insert check: what the person asked for owes on their own requests stops it whoever sends; what
    // they owe only as the sender of someone else's (logged for a member with no account) stops it when they send it.
    const theirs = earlier(requester, requester === me.id);
    if (theirs) return { r: theirs, mine: requester === me.id, who: requester };
    const mine = !iApproveMoney ? earlier(me.id) : undefined;
    return mine ? { r: mine, mine: true, who: me.id } : undefined;
  })();
  const owing = owingInfo?.r;
  const needsProof = proofRequired(cat, rules);
  type RulesDraft = { cap: string; approvals: string; noCash: boolean; receipt: boolean; proof: boolean };
  const [draft, setDraft] = useState<RulesDraft | null>(null);
  const [base, setBase] = useState<RulesDraft | null>(null);
  const openRules = () => {
    const now = { cap: String(rules.monthlyCap), approvals: String(Math.min(approvalsNeeded(rules), MAX_APPROVALS)), noCash: rules.noCash, receipt: rules.requireReceipt, proof: rules.proofForBills !== false };
    setDraft(now);
    setBase(now);
    setRulesOpen(true);
  };
  // Only what was changed here is saved, so another parent's change made meanwhile isn't undone.
  const capText = draft?.cap.trim() ?? '';
  const invalidCap = draft?.cap !== base?.cap && capText !== '' && (!/^\d+$/.test(capText) || !Number.isSafeInteger(Number(capText)));
  const approvalsText = draft?.approvals.trim() ?? '';
  const invalidApprovals = approvalsText !== '' && (!/^\d+$/.test(approvalsText) || Number(approvalsText) < 1 || Number(approvalsText) > MAX_APPROVALS);
  const saveRules = () => {
    if (invalidCap || invalidApprovals) return;
    if (draft && base) {
      const patch: Partial<typeof rules> = {};
      // A field left empty keeps what it was: empty isn't a limit of $0.
      if (draft.cap !== base.cap && capText) patch.monthlyCap = Number(capText);
      // 1 to 10 (a typo like 3000000000 can't lock every request out of approval).
      if (draft.approvals !== base.approvals && /\d/.test(draft.approvals)) patch.approvalsNeeded = parseApprovals(draft.approvals);
      if (draft.noCash !== base.noCash) patch.noCash = draft.noCash;
      if (draft.receipt !== base.receipt) patch.requireReceipt = draft.receipt;
      if (draft.proof !== base.proof) patch.proofForBills = draft.proof;
      if (Object.keys(patch).length) update((s) => ({ ...s, financeRules: { ...s.financeRules, ...patch } }));
    }
    setRulesOpen(false);
  };
  const spent = moneyThisMonth(state);
  const pending = state.financeRequests.filter((r) => r.status === 'pending');
  const history = state.financeRequests.filter((r) => r.status !== 'pending').sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const submit = async () => {
    if (!purpose.trim()) return;
    // The column takes 0.01 to 99,999,999.99: anything else keeps what was typed and says so.
    const n = centsAmount(parseAmount(amount));
    if (n === null) return setAmountErr(true);
    if (!cat) return setCatErr(true);
    if (sending || owing) return;
    if (needsProof && !proof) return setProofErr(t('sheet.proof.missing'));
    // One id across tries: a save can land and lose its answer, and a second row would be a second request to vote on.
    // A different request after that (the first shows in the list): its own row, not a change to the first.
    const landed = state.financeRequests.find((x) => x.id === requestId.current);
    if (landed && (landed.amount !== n || landed.purpose !== purpose.trim() || landed.category !== cat || landed.payTo !== pay)) requestId.current = null;
    const id = (requestId.current ??= uid());
    setSendFailed(null);
    setProofErr(null);
    setSending(true);
    // The bill goes up first: the request is saved pointing at it (the server checks it is this request's own file).
    let proofPath: string | undefined;
    if (needsProof && proof) {
      if (mode !== 'synced') proofPath = proof.uri;
      else if (uploadedProof.current?.id === id && uploadedProof.current.uri === proof.uri) proofPath = uploadedProof.current.path;
      else {
        const fid = state.familyId;
        const path = fid ? await uploadReceipt(fid, id, proof.uri, () => true, { ext: proof.ext, contentType: proof.contentType, proof: true }).catch(() => null) : null;
        if (!path) {
          setSending(false);
          return setProofErr(t('sheet.proof.uploadFailed'));
        }
        uploadedProof.current = { id, uri: proof.uri, path };
        proofPath = path;
      }
    }
    const req: FinanceRequest = {
      id, requesterId: requester, amount: n, purpose: purpose.trim(), category: cat, payTo: pay, status: 'pending', votes: {}, receiptConfirmed: false, createdAt: new Date().toISOString(),
      // Who logged it (the server sets this itself; kept here for the demo and until the next read).
      loggedBy: me.id,
      ...(proofPath ? { proofPath, proofFileType: proof?.contentType } : {}),
      // The demo's stand-in for the AI's check of the bill: a sample, marked as one.
      ...(proofPath && mode !== 'synced' ? { proofCheck: sampleCheck({ amount: n }) } : {}),
    };
    // The sheet stays until the answer, as the pause sheet does: a refused save keeps what was typed and says why.
    // While it saves, the bill isn't asked about (the server has no row for it yet).
    markSaving(id, true);
    void save((s) => {
      const list = withNewRow(s.financeRequests, req, { first: true, keep: ['status', 'votes', 'receiptConfirmed', 'createdAt'] });
      return list === s.financeRequests ? s : { ...s, financeRequests: list };
    }).then((refused) => {
      markSaving(id, false);
      setSending(false);
      if (refused) return setSendFailed(friendlyError(refused));
      requestId.current = null;
      // The AI reads the bill on the server; its note shows with the next read ("not checked by AI" if it can't).
      if (proofPath && mode === 'synced') void checkWithRetry(id, 'proof', proofPath).then((asked) => { if (asked) void poll({ afterWrite: true }); });
      setOpen(false);
      setAmount('');
      setPurpose('');
      setCat(null);
      setPay('vendor');
      setRequester(null);
      setProof(null);
    });
  };

  const pickProof = async (source: (typeof PROOF_SOURCES)[number]) => {
    setProofErr(null);
    const picked = await pickMoneyFile(source).catch((e) => {
      const m = e instanceof Error ? e.message : '';
      setProofErr(m === 'camera-denied' ? t('receipts:cameraDenied') : m === 'too-large' ? t('receipts:tooLarge') : m === 'unsupported' ? t('receipts:fileOnly') : null);
      return null;
    });
    if (picked) setProof(picked);
  };

  /** "Nov 20": the day a request was approved, in the lock's message. */
  const onDay = (iso: string) => new Date(iso).toLocaleDateString(i18n?.language === 'es' ? 'es-US' : 'en-US', { month: 'short', day: 'numeric' });
  // The day it was asked: the day History lists the request under (the day it was approved, a day later, named a
  // request nobody could find there).
  const lockValues = (r: FinanceRequest) => ({ amount: money(r.amount), type: (CAT_LABEL[r.category] ?? r.category).toLowerCase(), date: onDay(r.createdAt), name: member(r.requesterId)?.name ?? '' });
  /** `who`: only for a lock from an earlier row (earlierRowLock): the member, on their current row, it holds. */
  const lockText = (r: FinanceRequest, mine: boolean, who?: string) => {
    const o = lockValues(r);
    // From before they joined again (the request is on their earlier row): only a parent can clear it, so it says that
    // instead of "send the receipt" (which the server would refuse from their new row).
    if (who) return mine ? t('lock.mineEarlier', o) : t('lock.rejoinOwed', { ...o, name: member(who)?.name ?? o.name });
    return mine ? t(requesterMustAct(r) ? 'lock.mine' : 'lock.mineWaiting', o) : t(requesterMustAct(r) ? 'lock.other' : 'lock.otherWaiting', o);
  };
  // A bill or receipt whose AI check never came back (the app closed, no signal, the function failed before saving
  // "not checked"): asked for again, once per file per session, a few at a time. Only by the person who sent it (the one
  // who asked, or whoever logs for someone with no account) and only with AI turned on: another phone's AI choice
  // must never show up on their receipt. The one exception is a file on this person's own request: with their AI off
  // the answer is "not checked by AI" whoever asks (the server looks at the requester's own choice), so asking for it
  // saves that and tells the parents, instead of the file waiting on a check that never comes. The same goes for the
  // bill of a request this person logged (they sent that file): with their AI off the server saves "not checked by AI",
  // as the note under the bill said it would.
  const unchecked = mode !== 'synced' ? [] : state.financeRequests.flatMap((r) => {
    const mine = r.requesterId === me.id || (noAccount(r.requesterId) && r.loggedBy === me.id);
    const ask = mine && (ai.granted || r.requesterId === me.id);
    const askBill = ask || r.loggedBy === me.id;
    const out: { id: string; kind: 'proof' | 'receipt'; path: string }[] = [];
    if (askBill && r.proofPath && (!r.proofCheck || (r.proofCheck.path && r.proofCheck.path !== r.proofPath))) out.push({ id: r.id, kind: 'proof', path: r.proofPath });
    if (ask && r.status === 'approved' && r.receiptOwed && r.receiptPath && (!r.receiptCheck || (r.receiptCheck.path && r.receiptCheck.path !== r.receiptPath))) out.push({ id: r.id, kind: 'receipt', path: r.receiptPath });
    return out;
  }).slice(0, 5);
  const uncheckedKey = unchecked.map((u) => `${u.id}:${u.kind}:${u.path}`).join('|');
  useEffect(() => {
    if (!unchecked.length) return;
    void Promise.all(unchecked.map((u) => checkWithRetry(u.id, u.kind, u.path))).then((asked) => { if (asked.some(Boolean)) void poll({ afterWrite: true }); });
  }, [uncheckedKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Who can't ask again yet: me, and (for a parent) anyone else in the family.
  const iApprove = approvers.some((a) => a.id === me.id);
  const locked = state.members
    .filter((m) => !m.left && (m.id === me.id || iApprove))
    .map((m) => {
      const r = myMoneyLock(state.financeRequests, m.id, state.members, approverIds, rules);
      // `early`: owed from before they joined again (only the server ties that request to them).
      return r ? { m, r, early: false } : { m, r: earlier(m.id), early: true };
    })
    .filter((x): x is { m: typeof x.m; r: FinanceRequest; early: boolean } => !!x.r);

  // Back on the list after a lost answer: it saved, so the form starts fresh and the next request gets its own id.
  const openSheet = () => {
    setSendFailed(null);
    if (state.financeRequests.some((x) => x.id === requestId.current)) {
      requestId.current = null;
      setAmount('');
      setPurpose('');
      setCat(null);
      setPay('vendor');
      setRequester(null);
      setProof(null);
    }
    setProofErr(null);
    setOpen(true);
  };

  const vote = (id: string, v: 'yes' | 'no') => {
    // No yes while the person who asked still owes a receipt (the server refuses it too).
    const asked = state.financeRequests.find((x) => x.id === id);
    if (v === 'yes' && asked && approvalBlockedBy(state.financeRequests, asked, state.members, approverIds, rules)) return;
    update((s) => ({
      ...s,
      financeRequests: s.financeRequests.map((r) => {
        if (r.id !== id) return r;
        const votes = { ...r.votes, [me.id]: v };
        const eligible = approvers.filter((a) => a.id !== r.requesterId);
        const yes = eligible.filter((a) => votes[a.id] === 'yes').length;
        const no = eligible.filter((a) => votes[a.id] === 'no').length;
        const needed = neededWith(s.financeRules, eligible.length);
        const status = yes >= needed ? 'approved' : no > eligible.length - needed ? 'declined' : 'pending';
        // Approved now: a receipt is owed while "Receipt required" is on (the server sets this itself).
        const receiptOwed = status === 'approved' && r.status !== 'approved' ? receiptsOn(s.financeRules) : r.receiptOwed;
        return { ...r, votes, status, decidedAt: status !== 'pending' ? new Date().toISOString() : undefined, ...(receiptOwed !== undefined ? { receiptOwed } : {}) };
      }),
    }));
  };

  const ruleFlags = (r: FinanceRequest) => {
    const flags: string[] = [];
    if (r.payTo === 'cash' && rules.noCash) flags.push(t(startingRules(rules) ? 'flags.cashSuggested' : 'flags.cash'));
    if (Math.round(spent * 100) + Math.round(r.amount * 100) > Math.round(rules.monthlyCap * 100)) flags.push(t('flags.overLimit', { limit: money(rules.monthlyCap) }));
    return flags;
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      <Intro icon="wallet" color={colors.sage}>
        {t('intro')}
      </Intro>

      <Row style={{ flexWrap: 'wrap' }}>
        <Stat label={t('stats.thisMonth')} value={money(spent)} sub={t(startingRules(rules) ? 'stats.ofSuggested' : 'stats.ofLimit', { limit: money(rules.monthlyCap) })} color={spent > rules.monthlyCap ? colors.coral : colors.sage} icon="stats-chart" />
        <Stat label={t('stats.awaitingVote')} value={`${pending.length}`} sub={t('stats.approvalsNeeded', { count: neededWith(rules, approvers.length) })} color={colors.sunrise} icon="hourglass" />
      </Row>
      <Progress value={rules.monthlyCap ? spent / rules.monthlyCap : spent > 0 ? 1 : 0} color={spent > rules.monthlyCap ? colors.coral : colors.sage} />

      <Row style={{ flexWrap: 'wrap' }}>
        {/* Side by side where each has room for its words; on a narrow phone (iPhone SE, Easy view) one above the other. */}
        <Button title={t('newRequest')} icon="add" onPress={openSheet} style={{ flex: 1, minWidth: 150 }} />
        {canEditRules ? <Button title={t('moneyRules')} icon="options" kind="secondary" onPress={openRules} style={{ flex: 1, minWidth: 150 }} /> : null}
      </Row>
      {/* The first thing a parent on her own tries: a request of her own has nobody to decide it. */}
      {mode === 'synced' && askers.length === 1 && approvers.every((a) => a.id === me.id) ? (
        <Card tint={colors.sunriseSoft} style={{ gap: space(2) }}>
          <Small style={{ color: colors.ink }}>{t('alone.body')}</Small>
          <Button small kind="secondary" icon="person-add" title={t('alone.action')} onPress={() => router.push('/tools/family')} />
        </Card>
      ) : null}

      {/* A receipt still owed: nobody asks again until it's sent and accepted, or a parent unlocks new requests. */}
      {locked.map(({ m, r, early }) => (
        <Card key={m.id} tint={colors.sunriseSoft} style={{ gap: space(2) }}>
          <Small style={{ color: colors.ink }}>{lockText(r, m.id === me.id, early ? m.id : undefined)}</Small>
        </Card>
      ))}

      <Section title={t('needsDecision')}>
        {pending.length === 0 ? <Empty icon="checkmark-done" title={t('empty.title')} body={t('empty.body')} /> : null}
        {pending.map((r) => {
          const who = member(r.requesterId);
          const canVote = approvers.some((a) => a.id === me.id) && r.requesterId !== me.id;
          // The person who asked still owes a receipt: a parent can't approve this until it's accepted or unlocked.
          const stillOwed = approvalBlockedBy(state.financeRequests, r, state.members, approverIds, rules);
          const flags = ruleFlags(r);
          return (
            <Card key={r.id} style={{ gap: space(2.5) }}>
              <Row wrap style={{ justifyContent: 'space-between' }}>
                <TextCol row>
                  <Avatar member={who} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <H2>{money(r.amount)}</H2>
                    <Small>
                      {who?.name} · {relTime(r.createdAt)}
                    </Small>
                  </View>
                </TextCol>
                <Pill text={PAY_LABEL[r.payTo]} color={r.payTo === 'cash' ? colors.coral : colors.bridge} />
              </Row>
              <Body>{r.purpose}</Body>
              <MoneyTimeline request={r} voters={approvers} receipts={rules.requireReceipt} blocker={stillOwed} />
              {r.loggedBy && r.loggedBy !== r.requesterId && member(r.loggedBy) ? <Small>{t('loggedBy', { name: member(r.loggedBy)?.name })}</Small> : null}
              {stillOwed && canVote ? <Small style={{ color: colors.coralDeep }}>{t('lock.voteWarning', lockValues(stillOwed))}</Small> : null}
              {r.proofPath ? (
                <>
                  <MoneyFile path={r.proofPath} type={r.proofFileType} label={t('receipts:openBill')} pill={{ text: t('proofOnRequest'), color: colors.bridge, icon: 'document-text' }} />
                  <MoneyCheckNote request={r} check={r.proofCheck} kind="proof" />
                </>
              ) : null}
              {flags.map((f) => (
                <Pill key={f} text={f} color={colors.coral} icon="alert-circle" />
              ))}
              <Row style={{ flexWrap: 'wrap', gap: 6 }}>
                {approvers.filter((a) => a.id !== r.requesterId).map((a) => (
                  <Pill key={a.id} text={`${a.name}: ${r.votes[a.id] === 'yes' ? t('vote.yes') : r.votes[a.id] === 'no' ? t('vote.no') : '…'}`} color={r.votes[a.id] === 'yes' ? colors.sage : r.votes[a.id] === 'no' ? colors.coral : colors.muted} />
                ))}
              </Row>
              {canVote ? (
                // Wraps at large text, so Decline stays on the card and tappable.
                <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                  <Button small kind="success" icon="checkmark" title={r.votes[me.id] === 'yes' ? t('vote.youApproved') : t('vote.approve')} disabled={!!stillOwed} onPress={() => vote(r.id, 'yes')} />
                  <Button small kind="danger" icon="close" title={r.votes[me.id] === 'no' ? t('vote.youDeclined') : t('vote.decline')} onPress={() => vote(r.id, 'no')} />
                </Row>
              ) : (
                <Small>{r.requesterId !== me.id ? t('vote.onlyParents') : mode === 'synced' && approvers.every((a) => a.id === r.requesterId) ? t('vote.noOneYet') : t('vote.waiting')}</Small>
              )}
              {/* The one who asked can take a pending request back (the server allows it), so one no one can vote on
                  doesn't wait here forever. */}
              {r.requesterId === me.id ? (
                <ConfirmButton
                  title={t('withdraw.button')}
                  message={t('withdraw.confirm')}
                  confirmTitle={t('withdraw.button')}
                  icon="arrow-undo"
                  onConfirm={() => update((s) => ({ ...s, financeRequests: s.financeRequests.filter((x) => !(x.id === r.id && x.status === 'pending')) }))}
                />
              ) : null}
            </Card>
          );
        })}
      </Section>

      <Section title={t('history')}>
        {history.map((r) => (
          <Card key={r.id} style={{ gap: 6 }}>
            <Row wrap style={{ justifyContent: 'space-between' }}>
              {/* Keeps its room: at large text the status pill goes to the next line, and the amount stays whole. */}
              <TextCol>
                <Body style={{ fontWeight: '700' }}>
                  {money(r.amount)} · {CAT_LABEL[r.category] ?? r.category}
                </Body>
              </TextCol>
              <Pill text={r.status === 'approved' ? t('status.approved') : t('status.declined')} color={r.status === 'approved' ? colors.sage : colors.coral} />
            </Row>
            <Small>
              {r.purpose} · {member(r.requesterId)?.name} · {relTime(r.createdAt)}
              {r.loggedBy && r.loggedBy !== r.requesterId && member(r.loggedBy) ? ` · ${t('loggedBy', { name: member(r.loggedBy)?.name })}` : ''}
            </Small>
            <MoneyTimeline request={r} voters={approvers} receipts={rules.requireReceipt} />
            {r.status === 'approved' && r.proofPath ? <MoneyFile path={r.proofPath} type={r.proofFileType} label={t('receipts:openBill')} pill={{ text: t('proofOnRequest'), color: colors.bridge, icon: 'document-text' }} /> : null}
            {r.status === 'approved' && rules.requireReceipt ? <ReceiptAttach request={r} /> : null}
          </Card>
        ))}
      </Section>

      <Sheet visible={open} onClose={() => { if (!sending) setOpen(false); }} title={t('sheet.title')}>
        <Label>{t('sheet.whoAsking')}</Label>
        <MemberPicker value={requester} onChange={setRequester} only={askers} />
        {owingInfo ? <Small style={{ color: colors.coralDeep }}>{lockText(owingInfo.r, owingInfo.mine, owingInfo.who)}</Small> : null}
        <Label>{t('sheet.category')}</Label>
        <Chips options={CATS} value={cat} onChange={(c) => { setCat(c); setCatErr(false); setProofErr(null); }} labels={CAT_LABEL} />
        {catErr ? <Small style={{ color: colors.coralDeep }}>{t('sheet.pickCategory')}</Small> : null}
        {needsProof ? (
          <Card tint={colors.sunriseSoft} style={{ gap: space(2) }}>
            <Body style={{ fontWeight: '700' }}>{t('sheet.proof.title')}</Body>
            <Small>{t('sheet.proof.body')}</Small>
            {proof ? (
              proof.ext === 'pdf' ? <Pill text={t('sheet.proof.pdf')} color={colors.sage} icon="document-text" /> : <Pill text={t('sheet.proof.added')} color={colors.sage} icon="checkmark-circle" />
            ) : null}
            <Row style={{ flexWrap: 'wrap', gap: 8 }}>
              {PROOF_SOURCES.filter((src) => src !== 'camera' || Platform.OS !== 'web').map((src) => (
                <Button key={src} small kind="secondary" icon={src === 'camera' ? 'camera' : src === 'library' ? 'image' : 'document'} title={proof && src === 'library' ? t('sheet.proof.change') : t(`sheet.proof.${src}`)} disabled={sending} onPress={() => pickProof(src)} />
              ))}
            </Row>
            {mode === 'synced' && !ai.granted ? <Small>{t('sheet.proof.aiOff')}</Small> : null}
            {proofErr ? <Small style={{ color: colors.coralDeep }}>{proofErr}</Small> : null}
          </Card>
        ) : cat && receiptsOn(rules) ? (
          <Small>{t(receiptScreenshotOk(cat) ? 'sheet.receiptLater.screenshot' : Platform.OS === 'web' ? 'sheet.receiptLater.cameraWeb' : 'sheet.receiptLater.camera')}</Small>
        ) : null}
        <Field
          label={t('sheet.amount')}
          value={amount}
          onChangeText={(v) => {
            setAmount(v);
            setAmountErr(false);
          }}
          keyboardType="decimal-pad"
          placeholder="$0"
        />
        {amountErr ? <Small style={{ color: colors.coralDeep }}>{t('common:errors.amountRange')}</Small> : null}
        <Field label={t('sheet.purpose')} value={purpose} onChangeText={setPurpose} placeholder={t('sheet.purposePlaceholder')} />
        <Label>{t('sheet.howPaid')}</Label>
        <Chips options={PAY} value={pay} onChange={setPay} labels={PAY_LABEL} />
        {pay === 'cash' && rules.noCash ? <Small style={{ color: colors.coralDeep }}>{t(startingRules(rules) ? 'sheet.noCashSuggested' : 'sheet.noCashWarning')}</Small> : null}
        {sendFailed ? <Small style={{ color: colors.coralDeep }}>{sendFailed}</Small> : null}
        <Button title={sending ? t('common:actions.oneMoment') : t('sheet.send')} onPress={submit} disabled={sending || !amount || !purpose.trim() || !!owing} />
      </Sheet>

      <Sheet visible={rulesOpen} onClose={() => setRulesOpen(false)} title={t('moneyRules')}>
        {draft ? (
          <>
            {state.financeRulesChangedBy && member(state.financeRulesChangedBy) && state.financeRulesChangedAt ? (
              <Small>{t('rules.changedBy', { name: member(state.financeRulesChangedBy)?.name, date: onDay(state.financeRulesChangedAt) })}</Small>
            ) : null}
            <Field label={t('rules.monthlyLimit')} value={draft.cap} keyboardType="number-pad" onChangeText={(v) => setDraft({ ...draft, cap: v })} />
            {invalidCap ? <Small style={{ color: colors.coralDeep }}>{t('rules.invalidCap')}</Small> : null}
            <Field label={t('rules.approvalsNeeded')} value={draft.approvals} keyboardType="number-pad" onChangeText={(v) => setDraft({ ...draft, approvals: v })} />
            {invalidApprovals ? <Small style={{ color: colors.coralDeep }}>{t('rules.invalidApprovals', { max: MAX_APPROVALS })}</Small> : null}
            <Row style={{ justifyContent: 'space-between' }}>
              <Body style={{ flex: 1 }}>{t('rules.noCash')}</Body>
              <Switch accessibilityLabel={t('rules.noCash')} value={draft.noCash} onValueChange={(v) => setDraft({ ...draft, noCash: v })} />
            </Row>
            <Row style={{ justifyContent: 'space-between' }}>
              <Body style={{ flex: 1 }}>{t('rules.requireReceipt')}</Body>
              <Switch accessibilityLabel={t('rules.requireReceipt')} value={draft.receipt} onValueChange={(v) => setDraft({ ...draft, receipt: v })} />
            </Row>
            <Row style={{ justifyContent: 'space-between' }}>
              <Body style={{ flex: 1 }}>{t('rules.proofForBills')}</Body>
              <Switch accessibilityLabel={t('rules.proofForBills')} value={draft.proof} onValueChange={(v) => setDraft({ ...draft, proof: v })} />
            </Row>
            <Button title={t('common:actions.save')} onPress={saveRules} disabled={invalidCap || invalidApprovals} />
          </>
        ) : null}
      </Sheet>
    </Screen>
  );
}
