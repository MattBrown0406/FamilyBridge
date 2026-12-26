import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, View } from 'react-native';
import { Body, Button, Label, Row, Small } from '@/components/ui';
import { dayKey, fmtDayYear, fmtTime } from '@/lib/dates';
import { supabase } from '@/lib/supabase';
import { space } from '@/theme';
import type { InfoRelease } from '@/types';

const topics = ['attendance', 'progress', 'appointments', 'discharge', 'tests'] as const;
type Topic = (typeof topics)[number];
type Update = {
  topic: Topic;
  at?: string;
  end: string;
  notice: string;
  scope: { provider: string; signer: string; purpose: string };
};
const when = (iso: string) => fmtDayYear(dayKey(new Date(iso))) + ' · ' + fmtTime(iso);

// Never add this response to the family store, offline queue, analytics or documents.
export function PrivateUpdates({ release }: { release: InfoRelease }) {
  const { t, i18n } = useTranslation('documents');
  const [item, setItem] = useState<Update>();
  const [busy, setBusy] = useState(false);
  const [failed, fail] = useState(false);
  const sequence = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hide = useCallback(() => {
    sequence.current++;
    clearTimeout(timer.current);
    setItem(undefined);
    setBusy(false);
    fail(false);
  }, []);
  useFocusEffect(
    useCallback(() => {
      const listener = AppState.addEventListener('change', (s) => {
        if (s !== 'active') hide();
      });
      return () => {
        listener.remove();
        hide();
      };
    }, [hide]),
  );
  const open = async (topic: Topic) => {
    hide();
    const request = sequence.current;
    const started = Date.now();
    setBusy(true);
    try {
      if (!supabase) throw new Error();
      const { data, error } = await supabase.functions.invoke('clinical-updates', {
        body: { release: release.id, topic },
      });
      if (sequence.current !== request) return;
      if (
        error ||
        data?.available !== true ||
        data.topic !== topic ||
        !data.notice ||
        data.scope?.topic !== topic ||
        !data.scope.provider ||
        !data.scope.purpose ||
        !data.scope.signer ||
        !Number.isFinite(Date.parse(data.end)) ||
        !Number.isFinite(data.displayMs)
      )
        throw new Error();
      const remaining = Math.min(30000, data.displayMs) - (Date.now() - started);
      if (remaining <= 0 || AppState.currentState !== 'active') throw new Error();
      setItem({ topic, at: data.at, end: data.end, notice: data.notice, scope: data.scope });
      timer.current = setTimeout(hide, remaining);
    } catch {
      if (sequence.current === request) fail(true);
    } finally {
      if (sequence.current === request) setBusy(false);
    }
  };
  const allowed = topics.filter((topic) => release.info.includes(topic));
  if (!allowed.length) return null;
  return (
    <View style={{ gap: space(1.5) }}>
      <Label>{t('privateUpdates.title')}</Label>
      <Small>{t('privateUpdates.intro')}</Small>
      {item ? (
        <>
          <Body>{t('privateUpdates.' + item.topic)}</Body>
          {item.at ? <Body>{when(item.at)}</Body> : null}
          <Small>
            {t('privateUpdates.scope', {
              provider: item.scope.provider,
              topic: t('release.info.' + item.topic),
              signer: item.scope.signer,
              purpose: item.scope.purpose,
              end: when(item.end),
            })}
          </Small>
          <Small>{item.notice}</Small>
          {i18n.language.startsWith('es') ? <Small>{t('privateUpdates.notice')}</Small> : null}
          <Button small kind="secondary" title={t('privateUpdates.hide')} onPress={hide} />
        </>
      ) : (
        <Row wrap>
          {allowed.map((topic) => (
            <Button
              key={topic}
              small
              kind="secondary"
              disabled={busy}
              title={t('release.info.' + topic)}
              onPress={() => open(topic)}
            />
          ))}
        </Row>
      )}
      {busy || failed ? <Small>{t(busy ? 'privateUpdates.checking' : 'privateUpdates.closed')}</Small> : null}
    </View>
  );
}
