import { router, Stack } from 'expo-router';
import { useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Switch, View } from 'react-native';
import { parseAmount } from '@/components/amount';
import { ConfirmButton } from '@/components/ConfirmButton';
import { ReceiptAttach } from '@/components/ReceiptAttach';
import { Avatar, Body, Button, Card, Chips, Empty, Field, H2, Intro, Label, MemberPicker, Pill, Progress, Row, Screen, Section, Sheet, Small, Stat } from '@/components/ui';
import { withNewRow } from '@/lib/newRow';
import { friendlyError } from '@/lib/errors';
import { money, relTime } from '@/lib/dates';
import { DEFAULT_FINANCE_RULES, approvalsNeeded, MAX_APPROVALS, neededWith, parseApprovals } from '@/lib/financeRules';
import { uid } from '@/lib/id';
import { centsAmount } from '@/lib/limits';
import { canManageFamily, moneyApprovers, moneyThisMonth, recoveryMember } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { FinanceRequest, PayMethod } from '@/types';

const CATS = ['rent', 'transport', 'phone', 'food', 'medical', 'legal', 'other'] as const;
const PAY: readonly PayMethod[] = ['vendor', 'reimburse', 'cash'];

export default function Finances() {
  const { t } = useTranslation('finances');
  const { state, me, member, mode, update, save } = useFamily();
  const PAY_LABEL = Object.fromEntries(PAY.map((p) => [p, t(`pay.${p}`)])) as Record<PayMethod, string>;
  const CAT_LABEL = Object.fromEntries(CATS.map((c) => [c, t(`categories.${c}`)])) as Record<(typeof CATS)[number], string>;
  const rules = state.financeRules;
  const [open, setOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [amountErr, setAmountErr] = useState(false);
  const [purpose, setPurpose] = useState('');
  // Nothing preselected: an untouched default files a rent request under Transport.
  const [cat, setCat] = useState<(typeof CATS)[number] | null>(null);
  const [catErr, setCatErr] = useState(false);
  const requestId = useRef<string | null>(null);
  const [sending, setSending] = useState(false);
  const [sendFailed, setSendFailed] = useState<string | null>(null);
  const startingRules = (r: typeof DEFAULT_FINANCE_RULES) => r.monthlyCap === DEFAULT_FINANCE_RULES.monthlyCap && r.noCash === DEFAULT_FINANCE_RULES.noCash && r.requireReceipt === DEFAULT_FINANCE_RULES.requireReceipt && r.approvalsNeeded === DEFAULT_FINANCE_RULES.approvalsNeeded;
  const [pay, setPay] = useState<PayMethod>('vendor');
  // null until picked: the default is worked out at render, so it follows the real family once it loads.
  const [requesterPick, setRequester] = useState<string | null>(null);
  // Only approvers with an account can vote (a no-account placeholder never can), matching the server.
  const approvers = moneyApprovers(state.members, mode !== 'synced');
  // Money rules are for parents/partners (or, while no parent/partner has an account, others — not the person in recovery).
  const canEditRules = mode !== 'synced' || canManageFamily(me, state.members);
  // Someone logs a request for themselves, the person in recovery, or a no-account member — never as another
  // parent/partner (that would take away their vote; the server enforces this too).
  const approverIds = approvers.map((a) => a.id);
  const askers = state.members.filter((m) => m.id === me.id || (!m.left && (mode !== 'synced' || (!approverIds.includes(m.id) && (m.role === 'recovery' || !m.userId))))).map((m) => m.id);
  const lovedOneId = recoveryMember(state)?.id;
  const requester = requesterPick && askers.includes(requesterPick) ? requesterPick : lovedOneId && askers.includes(lovedOneId) ? lovedOneId : me.id;
  type RulesDraft = { cap: string; approvals: string; noCash: boolean; receipt: boolean };
  const [draft, setDraft] = useState<RulesDraft | null>(null);
  const [base, setBase] = useState<RulesDraft | null>(null);
  const openRules = () => {
    const now = { cap: String(rules.monthlyCap), approvals: String(Math.min(approvalsNeeded(rules), MAX_APPROVALS)), noCash: rules.noCash, receipt: rules.requireReceipt };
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
      if (Object.keys(patch).length) update((s) => ({ ...s, financeRules: { ...s.financeRules, ...patch } }));
    }
    setRulesOpen(false);
  };
  const spent = moneyThisMonth(state);
  const pending = state.financeRequests.filter((r) => r.status === 'pending');
  const history = state.financeRequests.filter((r) => r.status !== 'pending').sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const submit = () => {
    if (!purpose.trim()) return;
    // The column takes 0.01 to 99,999,999.99: anything else keeps what was typed and says so.
    const n = centsAmount(parseAmount(amount));
    if (n === null) return setAmountErr(true);
    if (!cat) return setCatErr(true);
    if (sending) return;
    // One id across tries: a save can land and lose its answer, and a second row would be a second request to vote on.
    // A different request after that (the first shows in the list): its own row, not a change to the first.
    const landed = state.financeRequests.find((x) => x.id === requestId.current);
    if (landed && (landed.amount !== n || landed.purpose !== purpose.trim() || landed.category !== cat || landed.payTo !== pay)) requestId.current = null;
    const req: FinanceRequest = { id: (requestId.current ??= uid()), requesterId: requester, amount: n, purpose: purpose.trim(), category: cat, payTo: pay, status: 'pending', votes: {}, receiptConfirmed: false, createdAt: new Date().toISOString() };
    setSendFailed(null);
    setSending(true);
    // The sheet stays until the answer, as the pause sheet does: a refused save keeps what was typed and says why.
    void save((s) => {
      const list = withNewRow(s.financeRequests, req, { first: true, keep: ['status', 'votes', 'receiptConfirmed', 'createdAt'] });
      return list === s.financeRequests ? s : { ...s, financeRequests: list };
    }).then((refused) => {
      setSending(false);
      if (refused) return setSendFailed(friendlyError(refused));
      requestId.current = null;
      setOpen(false);
      setAmount('');
      setPurpose('');
      setCat(null);
      setPay('vendor');
      setRequester(null);
    });
  };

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
    }
    setOpen(true);
  };

  const vote = (id: string, v: 'yes' | 'no') =>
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
        return { ...r, votes, status, decidedAt: status !== 'pending' ? new Date().toISOString() : undefined };
      }),
    }));

  const confirmReceipt = (id: string) => update((s) => ({ ...s, financeRequests: s.financeRequests.map((r) => (r.id === id ? { ...r, receiptConfirmed: true } : r)) }));

  const ruleFlags = (r: FinanceRequest) => {
    const flags: string[] = [];
    if (r.payTo === 'cash' && rules.noCash) flags.push(t(startingRules(rules) ? 'flags.cashSuggested' : 'flags.cash'));
    if (spent + r.amount > rules.monthlyCap) flags.push(t('flags.overLimit', { limit: money(rules.monthlyCap) }));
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
      <Progress value={rules.monthlyCap ? spent / rules.monthlyCap : 0} color={spent > rules.monthlyCap ? colors.coral : colors.sage} />

      <Row style={{ flexWrap: 'wrap' }}>
        <Button title={t('newRequest')} icon="add" onPress={openSheet} style={{ flex: 1 }} />
        {canEditRules ? <Button title={t('moneyRules')} icon="options" kind="secondary" onPress={openRules} style={{ flex: 1 }} /> : null}
      </Row>
      {/* The first thing a parent on her own tries: a request of her own has nobody to decide it. */}
      {mode === 'synced' && askers.length === 1 && approvers.every((a) => a.id === me.id) ? (
        <Card tint={colors.sunriseSoft} style={{ gap: space(2) }}>
          <Small style={{ color: colors.ink }}>{t('alone.body')}</Small>
          <Button small kind="secondary" icon="person-add" title={t('alone.action')} onPress={() => router.push('/tools/family')} />
        </Card>
      ) : null}

      <Section title={t('needsDecision')}>
        {pending.length === 0 ? <Empty icon="checkmark-done" title={t('empty.title')} body={t('empty.body')} /> : null}
        {pending.map((r) => {
          const who = member(r.requesterId);
          const canVote = approvers.some((a) => a.id === me.id) && r.requesterId !== me.id;
          const flags = ruleFlags(r);
          return (
            <Card key={r.id} style={{ gap: space(2.5) }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Row style={{ flex: 1, minWidth: 0 }}>
                  <Avatar member={who} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <H2>{money(r.amount)}</H2>
                    <Small>
                      {who?.name} · {relTime(r.createdAt)}
                    </Small>
                  </View>
                </Row>
                <Pill text={PAY_LABEL[r.payTo]} color={r.payTo === 'cash' ? colors.coral : colors.bridge} />
              </Row>
              <Body>{r.purpose}</Body>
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
                  <Button small kind="success" icon="checkmark" title={r.votes[me.id] === 'yes' ? t('vote.youApproved') : t('vote.approve')} onPress={() => vote(r.id, 'yes')} />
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
            <Row style={{ justifyContent: 'space-between' }}>
              {/* Shrinks (and wraps) so the status pill stays on screen at large text. */}
              <Body style={{ fontWeight: '700', flex: 1, minWidth: 0 }}>
                {money(r.amount)} · {CAT_LABEL[r.category] ?? r.category}
              </Body>
              <Pill text={r.status === 'approved' ? t('status.approved') : t('status.declined')} color={r.status === 'approved' ? colors.sage : colors.coral} />
            </Row>
            <Small>
              {r.purpose} · {member(r.requesterId)?.name} · {relTime(r.createdAt)}
            </Small>
            {r.status === 'approved' && rules.requireReceipt ? <ReceiptAttach request={r} /> : null}
          </Card>
        ))}
      </Section>

      <Sheet visible={open} onClose={() => { if (!sending) setOpen(false); }} title={t('sheet.title')}>
        <Label>{t('sheet.whoAsking')}</Label>
        <MemberPicker value={requester} onChange={setRequester} only={askers} />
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
        <Label>{t('sheet.category')}</Label>
        <Chips options={CATS} value={cat} onChange={(c) => { setCat(c); setCatErr(false); }} labels={CAT_LABEL} />
        {catErr ? <Small style={{ color: colors.coralDeep }}>{t('sheet.pickCategory')}</Small> : null}
        <Label>{t('sheet.howPaid')}</Label>
        <Chips options={PAY} value={pay} onChange={setPay} labels={PAY_LABEL} />
        {pay === 'cash' && rules.noCash ? <Small style={{ color: colors.coralDeep }}>{t(startingRules(rules) ? 'sheet.noCashSuggested' : 'sheet.noCashWarning')}</Small> : null}
        {sendFailed ? <Small style={{ color: colors.coralDeep }}>{sendFailed}</Small> : null}
        <Button title={sending ? t('common:actions.oneMoment') : t('sheet.send')} onPress={submit} disabled={sending || !amount || !purpose.trim()} />
      </Sheet>

      <Sheet visible={rulesOpen} onClose={() => setRulesOpen(false)} title={t('moneyRules')}>
        {draft ? (
          <>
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
            <Button title={t('common:actions.save')} onPress={saveRules} disabled={invalidCap || invalidApprovals} />
          </>
        ) : null}
      </Sheet>
    </Screen>
  );
}
