import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';
import { Button, Row, Small } from '@/components/ui';
import { calendarDetails, invitation, type Invite } from '@/lib/programCalendar';
import { uid } from '@/lib/id';

export function CalendarInvite(event: Invite) {
  const { t } = useTranslation('partners');
  const [error, fail] = useState<'calendarDenied' | 'openError' | null>(null);
  const [busy, wait] = useState(false);
  const run = async (share: boolean) => {
    wait(true);
    fail(null);
    const title = t('privateEvent');
    try {
      if (Platform.OS === 'web') {
        const a = document.createElement('a');
        a.href = URL.createObjectURL(new Blob([invitation(event, title)], { type: 'text/calendar;charset=utf-8' }));
        a.download = 'appointment.ics';
        a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      } else if (share) {
        const fs = await import('expo-file-system/legacy');
        const sharing = await import('expo-sharing');
        if (!fs.cacheDirectory || !(await sharing.isAvailableAsync())) throw new Error();
        const path = fs.cacheDirectory + uid() + '.ics';
        await fs.writeAsStringAsync(path, invitation(event, title));
        try {
          await sharing.shareAsync(path, { mimeType: 'text/calendar', UTI: 'com.apple.ical.ics' });
        } finally {
          await fs.deleteAsync(path, { idempotent: true });
        }
      } else {
        const calendar = await import('expo-calendar/legacy');
        // Expo's native editor checks calendar permission only on iOS before 17.
        if (Platform.OS === 'ios' && Number.parseInt(String(Platform.Version), 10) < 17) {
          const permission = await calendar.requestCalendarPermissionsAsync();
          if (!permission.granted) {
            fail('calendarDenied');
            return;
          }
        }
        await calendar.createEventInCalendarAsync(calendarDetails(event, title));
      }
    } catch {
      fail('openError');
    } finally {
      wait(false);
    }
  };
  return (
    <>
      <Row wrap>
        <Button
          small
          kind="secondary"
          disabled={busy}
          icon="calendar"
          title={t(Platform.OS === 'web' ? 'download' : 'addCalendar')}
          onPress={() => run(false)}
        />
        {Platform.OS !== 'web' ? (
          <Button small kind="ghost" disabled={busy} title={t('invite')} onPress={() => run(true)} />
        ) : null}
      </Row>
      <Small>{t(error ?? (event.url ? 'calendarNote' : 'calendarLocal'))}</Small>
    </>
  );
}
