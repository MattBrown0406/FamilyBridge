import { Stack } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, Linking, Platform, Switch, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { Body, Button, Card, H2, Label, Row, Screen, Section, Small } from '@/components/ui';
import { ConfirmButton } from '@/components/ConfirmButton';
import { reviewChanges, reviewQueue } from '@/data/editReview';
import { onEditsChange } from '@/data/writeQueue';
import { fmtWhen } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { useNotificationPrivacy, changePrivacy } from '@/lib/notificationPrivacy';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

export default function Device() {
  const { t } = useTranslation('common', { keyPrefix: 'device' });
  const { session, state, mode, save, refresh, waitingToSend, member } = useFamily();
  const client = useQueryClient();
  const privacy = useNotificationPrivacy();
  const [androidStatus, setAndroidStatus] = useState<'off' | 'local' | 'allowed' | 'unknown'>('unknown');
  const [reminderOff, setReminderOff] = useState(false);
  const [settingsFailed, setSettingsFailed] = useState(false);
  useEffect(() => {
    if (Platform.OS !== 'android' || mode === 'demo') return;
    let revision = 0;
    const check = async () => {
      const read = ++revision;
      try {
        const { androidNotificationStatus, remindersBlocked } = await import('@/lib/androidChannel');
        const [next, blocked] = await Promise.all([androidNotificationStatus(), remindersBlocked()]);
        if (read === revision) {
          setAndroidStatus(next);
          setReminderOff(blocked);
        }
      } catch {
        if (read === revision) {
          setAndroidStatus('unknown');
          setReminderOff(false);
        }
      }
    };
    void check();
    const sub = AppState.addEventListener('change', state => { if (state === 'active') void check(); });
    return () => { revision++; sub.remove(); };
  }, [mode]);
  const [, rerender] = useState(0);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  useEffect(() => onEditsChange(() => rerender((n) => n + 1)), []);
  const uid = mode === 'synced' ? session?.user.id : undefined;
  const entries = reviewQueue(uid, state.familyId);
  const run = async (task: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError('');
    try { await task(); } catch { setError(t('retryFailed')); }
    finally { setBusy(false); lock.current = false; }
  };
  const applyPrivacy = (value: boolean) => void changePrivacy(value, uid);
  const summary = (r?: Record<string, unknown>) => {
    if (!r) return t('absent');
    const person = typeof r.memberId === 'string' ? member(r.memberId)?.name : '';
    const steps = Array.isArray(r.steps) ? r.steps.map((s) => (s.done ? '✓ ' : '○ ') + s.text).join(', ') : '';
    const med = state.medications.find((m) => m.id === r.medId);
    return [person, med?.name, r.title, r.text, r.name, r.dose, Array.isArray(r.times) && r.times.join(', '), r.day, r.date, r.time,
      typeof r.at === 'string' && fmtWhen(r.at), r.status && t('status.' + r.status),
      r.mood !== undefined && t('mood', { mood: r.mood, stress: r.stress }),
      r.craving != null && t('craving', { value: r.craving }),
      typeof r.shareWithFamily === 'boolean' && t(r.shareWithFamily ? 'sharedMed' : 'privateMed'),
      r.note, r.takeaway, r.why, steps, r.provider, r.type, r.verification, r.purpose, r.dueDay, r.refillDate,
      Array.isArray(r.selfCare) && r.selfCare.join(', ')]
      .filter(Boolean).join(' · ') || t('entry');
  };
  return <Screen>
    <Stack.Screen options={{ title: t('title') }} />
    <Section title={t('review')}>
      <Card style={{ gap: space(2) }}>
        <H2>{entries.length ? t('changes', { count: entries.length }) : t('clear')}</H2>
        <Small>{t('auto')}</Small>
        {entries.length ? <Button kind="secondary" icon="refresh" title={t('retry')} disabled={busy} onPress={() => run(async () => {
          void client.resumePausedMutations();
          await refresh();
        })} /> : null}
        {error ? <Small style={{ color: colors.coralDeep }}>{error}</Small> : null}
      </Card>
      {entries.map(({ edit, refused, paused, retrying, dismiss }) => {
        const { details, blocked, result } = reviewChanges(state, edit);
        return <Card key={edit.id} style={{ gap: space(2) }}>
          <Label>{t(refused ? 'refused' : retrying ? 'retrying' : paused ? 'waiting' : 'sending')}</Label>
          <Small>{fmtWhen(edit.queuedAt)}</Small>
          {details.map((d, i) => <View key={i} style={{ gap: 4 }}>
            <H2>{t('lists.' + d.list)}</H2>
            <Body>{t(d.local ? 'mine' : 'remove')} · {summary(d.local ?? d.before)}</Body>
            {refused ? <Small>{t('current')} · {summary(d.current)}</Small> : null}
          </View>)}
          {refused ? <>
            <Small>{t(blocked ? 'blocked' : 'compare')}</Small>
            {!blocked && !busy && !waitingToSend && result !== state ? <ConfirmButton title={t('useMine')} message={t('confirm')} onConfirm={() => run(async () => {
              let stale = false;
              const reason = await save((latest) => {
                if (latest !== state) { stale = true; return latest; }
                return result;
              });
              if (stale || reason) return setError(reason ? friendlyError(reason) : t('retryFailed'));
              dismiss();
            })} /> : null}
            <Button kind="secondary" title={t('keep')} disabled={busy} onPress={dismiss} />
          </> : null}
        </Card>;
      })}
    </Section>
    <Section title={t('notifications')}>
      {Platform.OS === 'android' && mode !== 'demo' ? (
        <Card style={{ gap: space(2) }}>
          <Small>{t(`android.${androidStatus}`)}</Small>
          {reminderOff ? <Small>{t('android.reminderOff')}</Small> : null}
          <Button kind="secondary" title={t('android.settings')} onPress={() => {
            setSettingsFailed(false);
            void Linking.openSettings().catch(() => setSettingsFailed(true));
          }} />
          {settingsFailed ? <Small>{t('android.manual')}</Small> : null}
        </Card>
      ) : null}
      <Card style={{ gap: space(2) }}>
        <Row>
          <View style={{ flex: 1 }}><H2>{t('private')}</H2></View>
          <Switch accessibilityLabel={t('private')} value={!!privacy.enabled} disabled={privacy.busy || privacy.enabled === null} onValueChange={applyPrivacy} />
        </Row>
        <Small>{t('description')}</Small>
        {privacy.enabled ? <Card tint={colors.bridgeSoft}><Label>FamilyBridge</Label><Body>{t('privateBody')}</Body></Card> : null}
        {Platform.OS === 'web' || mode === 'demo' ? <Small>{t('demo')}</Small> : null}
        {privacy.failed || privacy.scheduleFailed ? <>
          <Small style={{ color: colors.coralDeep }}>{t('failed')}</Small>
          <Button title={t('retry')} disabled={privacy.busy} onPress={() => applyPrivacy(!!privacy.enabled)} />
        </> : null}
      </Card>
    </Section>
  </Screen>;
}
