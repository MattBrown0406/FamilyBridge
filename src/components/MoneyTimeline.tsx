import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Body, Button, Label, Small } from '@/components/ui';
import { fmtWhen, money } from '@/lib/dates';
import { moneyTimeline } from '@/lib/moneyTimeline';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { FinanceRequest, Member } from '@/types';

export function MoneyTimeline({ request, voters, receipts, blocker }: {
  request: FinanceRequest; voters: Member[]; receipts: boolean; blocker?: FinanceRequest;
}) {
  const { t } = useTranslation('finances');
  const { member } = useFamily();
  const [show, setShow] = useState(false);
  const { events, next, people } = moneyTimeline(request, voters, receipts, blocker);
  const name = (id: string) => member(id)?.name || t('timeline.member');
  return <View style={{ gap: space(1.5) }}>
    <Button small kind="secondary" icon={show ? 'chevron-up' : 'time-outline'} title={t(show ? 'timeline.hide' : 'timeline.show')} onPress={() => setShow(!show)} />
    {show ? <View style={{ gap: space(2), paddingHorizontal: space(2), borderLeftWidth: 2, borderLeftColor: colors.bridge }}>
      {events.map((event, index) => <View key={index}>
        <Body>{t('timeline.events.' + event.key)}{event.person ? ' · ' + name(event.person) : ''}</Body>
        {event.at ? <Small>{fmtWhen(event.at)}</Small> : null}
        {event.note ? <Small>{event.note}</Small> : null}
      </View>)}
      <Label>{t('timeline.next')}</Label>
      <Body>{t('timeline.steps.' + next, { amount: blocker ? money(blocker.amount) : '' })}</Body>
      {!!people.length && <Small>{people.map(name).join(', ')}</Small>}
    </View> : null}
  </View>;
}
