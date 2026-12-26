import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking } from 'react-native';
import { ConfirmButton } from '@/components/ConfirmButton';
import { DateTimeField } from '@/components/DateTimeField';
import { Body, Button, Card, Field, H2, Label, Section, Small } from '@/components/ui';
import { addDays, fmtWhen } from '@/lib/dates';
import { uid } from '@/lib/id';
import { meetingProvider } from '@/lib/partnerPrograms';
import { useNow } from '@/lib/useNow';
import { colors, space } from '@/theme';
import { CalendarInvite } from './CalendarInvite';
import type { Panel } from './usePartner';

export function Booking({ panel, staff }: { panel: Panel; staff: boolean }) {
  const { t } = useTranslation('partners');
  const { busy, send, data } = panel;
  const [url, setUrl] = useState('');
  const [failed, fail] = useState(false);
  const [when, setWhen] = useState(() => {
    const d = addDays(new Date(), 1);
    d.setMinutes(0, 0, 0);
    return d;
  });
  const now = useNow();
  const mine = data.hosts.find((h) => h.mine && h.enabled);
  const gap = { gap: space(2) };
  if (staff ? !data.academy && !data.slots.length : !data.enrollment.alumni) return null;
  return (
    <Section title={t('booking')}>
      <Small>{t(staff ? 'staffSlots' : 'familySlots')}</Small>
      {staff && data.owner && data.academy ? (
        <Card style={gap}>
          <H2>{t('chooseStaff')}</H2>
          <Small>{t('hostNote')}</Small>
          {data.hosts.map((h) => (
            <Button
              key={h.id}
              disabled={busy}
              kind={h.enabled ? 'success' : 'secondary'}
              icon={h.enabled ? 'checkmark-circle' : 'ellipse-outline'}
              title={h.name + ' · ' + t(h.enabled ? 'allowed' : 'off')}
              onPress={() => send({ op: 'host', host: h.id, on: !h.enabled })}
            />
          ))}
        </Card>
      ) : null}
      {staff && mine ? (
        <Card style={gap}>
          <Label>{t('availability')}</Label>
          <DateTimeField label={t('time')} value={when} onChange={setWhen} minimumDate={new Date(now)} />
          <Field
            label={t('link')}
            value={url}
            autoCapitalize="none"
            autoCorrect={false}
            onChangeText={setUrl}
            maxLength={2048}
          />
          <Small>{meetingProvider(url.trim()) ?? t('providers')}</Small>
          <Button
            title={t('postSlot')}
            disabled={busy || !meetingProvider(url.trim()) || when.getTime() <= now}
            onPress={async () => {
              if (await send({ op: 'slot', host: mine.id, id: uid(), at: when.toISOString(), url: url.trim() }))
                setUrl('');
            }}
          />
        </Card>
      ) : null}
      {!data.slots.length ? <Small>{t('noSlots')}</Small> : null}
      {data.slots.map((slot) => (
        <Card key={slot.id} tint={slot.booked ? colors.sageSoft : undefined} style={gap}>
          <Label>
            {slot.host} · {t(slot.booked ? 'booked' : 'openSlot')}
          </Label>
          <H2>{fmtWhen(slot.at)}</H2>
          {slot.family ? <Body>{slot.family}</Body> : null}
          {slot.booked && slot.url && meetingProvider(slot.url) ? (
            <>
              <CalendarInvite id={slot.id} at={slot.at} url={slot.url} />
              <Button
                title={t('join', { provider: meetingProvider(slot.url) })}
                onPress={() => Linking.openURL(slot.url!).catch(() => fail(true))}
              />
            </>
          ) : null}
          {!staff && data.manager && !slot.booked ? (
            <ConfirmButton
              title={t('book')}
              kind="secondary"
              message={t('confirmSlot')}
              disabled={busy}
              onConfirm={() => send({ op: 'book', id: slot.id })}
            />
          ) : null}
          {staff || (slot.booked && data.manager) ? (
            <ConfirmButton
              title={t('cancelSlot')}
              disabled={busy}
              message={t('cancelNote')}
              onConfirm={() => send({ op: 'cancelSlot', id: slot.id })}
            />
          ) : null}
        </Card>
      ))}
      {failed ? <Small>{t('openError')}</Small> : null}
    </Section>
  );
}
