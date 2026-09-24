import { Stack } from 'expo-router';
import { useState } from 'react';
import { Switch, View } from 'react-native';
import { Avatar, Body, Button, Card, Chips, Empty, Field, H2, Intro, Label, MemberPicker, Pill, Progress, Row, Screen, Section, Sheet, Small, Stat } from '@/components/ui';
import { money, relTime } from '@/lib/dates';
import { uid } from '@/lib/id';
import { isApprover, moneyThisMonth, recoveryMember } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { FinanceRequest, PayMethod } from '@/types';

const CATS = ['rent', 'transport', 'phone', 'food', 'medical', 'legal', 'other'] as const;
const PAY: readonly PayMethod[] = ['vendor', 'reimburse', 'cash'];
const PAY_LABEL: Record<PayMethod, string> = { vendor: 'Pay vendor directly', reimburse: 'Reimburse w/ receipt', cash: 'Cash' };

export default function Finances() {
  const { state, me, member, update } = useFamily();
  const rules = state.financeRules;
  const [open, setOpen] = useState(false);
  const [rulesOpen, setRulesOpen] = useState(false);
  const [amount, setAmount] = useState('');
  const [purpose, setPurpose] = useState('');
  const [cat, setCat] = useState<(typeof CATS)[number]>('transport');
  const [pay, setPay] = useState<PayMethod>('vendor');
  const [requester, setRequester] = useState(recoveryMember(state)?.id ?? me.id);
  const approvers = state.members.filter(isApprover);
  const spent = moneyThisMonth(state);
  const pending = state.financeRequests.filter((r) => r.status === 'pending');
  const history = state.financeRequests.filter((r) => r.status !== 'pending').sort((a, b) => b.createdAt.localeCompare(a.createdAt));

  const submit = () => {
    const n = Number(amount.replace(/[^0-9.]/g, ''));
    if (!n || !purpose.trim()) return;
    const req: FinanceRequest = { id: uid(), requesterId: requester, amount: n, purpose: purpose.trim(), category: cat, payTo: pay, status: 'pending', votes: {}, receiptConfirmed: false, createdAt: new Date().toISOString() };
    update((s) => ({ ...s, financeRequests: [req, ...s.financeRequests] }));
    setOpen(false);
    setAmount('');
    setPurpose('');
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
        const needed = Math.min(s.financeRules.approvalsNeeded, eligible.length || 1);
        const status = yes >= needed ? 'approved' : no > eligible.length - needed ? 'declined' : 'pending';
        return { ...r, votes, status, decidedAt: status !== 'pending' ? new Date().toISOString() : undefined };
      }),
    }));

  const confirmReceipt = (id: string) => update((s) => ({ ...s, financeRequests: s.financeRequests.map((r) => (r.id === id ? { ...r, receiptConfirmed: true } : r)) }));

  const ruleFlags = (r: FinanceRequest) => {
    const flags: string[] = [];
    if (r.payTo === 'cash' && rules.noCash) flags.push('Cash request — your agreement says no cash');
    if (spent + r.amount > rules.monthlyCap) flags.push(`Would go over the ${money(rules.monthlyCap)} monthly limit`);
    return flags;
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Money & Requests' }} />
      <Intro icon="wallet" color={colors.sage}>
        Money is one of the easiest places for addiction to hide. Requests go to the whole family, parents decide together, and every dollar has a purpose and a receipt.
      </Intro>

      <Row style={{ flexWrap: 'wrap' }}>
        <Stat label="This month" value={money(spent)} sub={`of ${money(rules.monthlyCap)} limit`} color={spent > rules.monthlyCap ? colors.coral : colors.sage} icon="stats-chart" />
        <Stat label="Awaiting vote" value={`${pending.length}`} sub={`${rules.approvalsNeeded} approvals needed`} color={colors.sunrise} icon="hourglass" />
      </Row>
      <Progress value={rules.monthlyCap ? spent / rules.monthlyCap : 0} color={spent > rules.monthlyCap ? colors.coral : colors.sage} />

      <Row style={{ flexWrap: 'wrap' }}>
        <Button title="New request" icon="add" onPress={() => setOpen(true)} style={{ flex: 1 }} />
        <Button title="Money rules" icon="options" kind="secondary" onPress={() => setRulesOpen(true)} style={{ flex: 1 }} />
      </Row>

      <Section title="Needs a decision">
        {pending.length === 0 ? <Empty icon="checkmark-done" title="Nothing pending" body="New requests will show up here for parents to vote on." /> : null}
        {pending.map((r) => {
          const who = member(r.requesterId);
          const canVote = isApprover(me) && r.requesterId !== me.id;
          const flags = ruleFlags(r);
          return (
            <Card key={r.id} style={{ gap: space(2.5) }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Row>
                  <Avatar member={who} />
                  <View>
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
                  <Pill key={a.id} text={`${a.name}: ${r.votes[a.id] === 'yes' ? 'Yes' : r.votes[a.id] === 'no' ? 'No' : '…'}`} color={r.votes[a.id] === 'yes' ? colors.sage : r.votes[a.id] === 'no' ? colors.coral : colors.muted} />
                ))}
              </Row>
              {canVote ? (
                <Row>
                  <Button small kind="success" icon="checkmark" title={r.votes[me.id] === 'yes' ? 'You approved' : 'Approve'} onPress={() => vote(r.id, 'yes')} />
                  <Button small kind="danger" icon="close" title={r.votes[me.id] === 'no' ? 'You declined' : 'Decline'} onPress={() => vote(r.id, 'no')} />
                </Row>
              ) : (
                <Small>{r.requesterId === me.id ? 'Waiting on the family to decide.' : 'Only parents/partners vote on money.'}</Small>
              )}
            </Card>
          );
        })}
      </Section>

      <Section title="History">
        {history.map((r) => (
          <Card key={r.id} style={{ gap: 6 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Body style={{ fontWeight: '700' }}>
                {money(r.amount)} · {r.category}
              </Body>
              <Pill text={r.status === 'approved' ? 'Approved' : 'Declined'} color={r.status === 'approved' ? colors.sage : colors.coral} />
            </Row>
            <Small>
              {r.purpose} · {member(r.requesterId)?.name} · {relTime(r.createdAt)}
            </Small>
            {r.status === 'approved' && rules.requireReceipt ? (
              r.receiptConfirmed ? (
                <Pill text="Receipt confirmed" color={colors.sage} icon="receipt" />
              ) : (
                <Button small kind="secondary" icon="receipt" title="Confirm receipt / proof of payment" onPress={() => confirmReceipt(r.id)} />
              )
            ) : null}
          </Card>
        ))}
      </Section>

      <Sheet visible={open} onClose={() => setOpen(false)} title="New money request">
        <Label>Who is asking?</Label>
        <MemberPicker value={requester} onChange={setRequester} />
        <Field label="Amount" value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="$0" />
        <Field label="What is it for?" value={purpose} onChangeText={setPurpose} placeholder="Be specific — e.g. phone bill, June" />
        <Label>Category</Label>
        <Chips options={CATS} value={cat} onChange={setCat} />
        <Label>How will it be paid?</Label>
        <Chips options={PAY} value={pay} onChange={setPay} labels={PAY_LABEL} />
        {pay === 'cash' && rules.noCash ? <Small style={{ color: colors.coral }}>Heads up: your family agreed to no cash. Paying the vendor directly keeps everyone safe.</Small> : null}
        <Button title="Send to family" onPress={submit} disabled={!amount || !purpose.trim()} />
      </Sheet>

      <Sheet visible={rulesOpen} onClose={() => setRulesOpen(false)} title="Money rules">
        <Field label="Monthly limit ($)" value={String(rules.monthlyCap)} keyboardType="number-pad" onChangeText={(t) => update((s) => ({ ...s, financeRules: { ...s.financeRules, monthlyCap: Number(t.replace(/\D/g, '')) || 0 } }))} />
        <Field label="Approvals needed" value={String(rules.approvalsNeeded)} keyboardType="number-pad" onChangeText={(t) => update((s) => ({ ...s, financeRules: { ...s.financeRules, approvalsNeeded: Math.max(1, Number(t.replace(/\D/g, '')) || 1) } }))} />
        <Row style={{ justifyContent: 'space-between' }}>
          <Body>No cash — pay vendors directly</Body>
          <Switch value={rules.noCash} onValueChange={(v) => update((s) => ({ ...s, financeRules: { ...s.financeRules, noCash: v } }))} />
        </Row>
        <Row style={{ justifyContent: 'space-between' }}>
          <Body>Receipt required for every payment</Body>
          <Switch value={rules.requireReceipt} onValueChange={(v) => update((s) => ({ ...s, financeRules: { ...s.financeRules, requireReceipt: v } }))} />
        </Row>
      </Sheet>
    </Screen>
  );
}
