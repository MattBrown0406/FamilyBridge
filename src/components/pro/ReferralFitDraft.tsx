import { InterventionGroups } from '@/components/pro/InterventionGroups';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text } from 'react-native';
import { Button, Card, Small } from '@/components/ui';
import { readStarter, suggestedStep, type PlanStep, type StarterTopic } from '@/lib/starterTopics';
import { supabase } from '@/lib/supabase';
import { colors, space } from '@/theme';

// Mounted only in a live professional's Tasks tab. The default task form remains
// the sole write path. No automatic assignment, updates to family data or AI calls.
export function ReferralFitDraft({
  link,
  hasDraft,
  fill,
}: {
  link: string;
  hasDraft: boolean;
  fill: (title: string, guidance: string, due: 'tomorrow' | 'in3' | 'week') => void;
}) {
  const { t } = useTranslation('pro');
  const [confirmUnlink, askUnlink] = useState(false);
  const [open, show] = useState(false);
  const [busy, wait] = useState(false);
  const [error, fail] = useState(false);
  const [code, setCode] = useState('');
  const [pending, hold] = useState(false);
  const [expires, until] = useState('');
  const [choices, select] = useState<Partial<Record<StarterTopic, PlanStep>>>({});
  const [topics, setTopics] = useState<StarterTopic[]>([]);
  const previewExpires = useRef('');
  const lock = useRef(false);
  function resetPreview() {
    if (timer.current) clearTimeout(timer.current);
    previewExpires.current = '';
    select({});
    setTopics([]);
    setCode('');
    until('');
    hold(false);
  }
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);
  function refreshWhenIdle() {
    if (!alive.current) return;
    // A topic selection or dismissal can still be awaiting its server check.
    if (lock.current) timer.current = setTimeout(refreshWhenIdle, 1000);
    else void run('read');
  }
  async function run(action: 'issue' | 'clear' | 'read') {
    if (!supabase || lock.current) return;
    lock.current = true;
    wait(true);
    fail(false);
    try {
      const { data, error } = await supabase.rpc('family_starter', { p_link: link, p_action: action });
      if (!alive.current) return;
      if (error || !data) throw Error();
      const list = readStarter(data.topics);
      if (timer.current) clearTimeout(timer.current);
      const changed = previewExpires.current !== data.expires;
      if (!list.length || changed) select({});
      previewExpires.current = data.expires || '';
      setTopics(list);
      until(data.expires || '');
      const active = !!data.expires && !list.length;
      hold(active);
      if (action === 'issue') setCode(data.code);
      else if (!active || changed) setCode('');
      // Recheck before the user moves a draft into the editable form. This is
      // a transient preview. Hide it if access cannot be verified again.
      if (action === 'issue' || data.expires)
        timer.current = setTimeout(refreshWhenIdle, 30000);
    } catch {
      fail(true);
      resetPreview();
    } finally {
      lock.current = false;
      wait(false);
    }
  }
  async function unlink() {
    if (!supabase || lock.current || !confirmUnlink) return;
    lock.current = true;
    wait(true);
    // A lost response can mean the account was already unlinked.
    resetPreview();
    try {
      const { data, error } = await supabase.rpc('unlink_referralfit');
      if (!alive.current) return;
      if (error || data !== true) throw Error();
      show(false);
    } catch {
      fail(true);
    } finally {
      lock.current = false;
      askUnlink(false);
      wait(false);
    }
  }
  async function dismiss(topic: StarterTopic) {
    if (!supabase || lock.current || !expires) return;
    lock.current = true;
    wait(true);
    fail(false);
    try {
      const { data, error } = await supabase.rpc('dismiss_rf_task', {
        p_link: link,
        p_topic: topic,
        p_expires: expires,
      });
      if (!alive.current) return;
      if (error || !data) throw Error();
      setTopics(readStarter(data.topics));
      until(data.expires || '');
    } catch {
      resetPreview();
      fail(true);
    } finally {
      lock.current = false;
      wait(false);
    }
  }
  async function choose(topic: StarterTopic) {
    if (!supabase || lock.current || hasDraft) return;
    lock.current = true;
    wait(true);
    try {
      const { data, error } = await supabase.rpc('family_starter', { p_link: link, p_action: 'read' });
      if (!alive.current) return;
      if (error || data?.expires !== expires || !readStarter(data?.topics).includes(topic)) throw Error();
      const kind = choices[topic] ?? suggestedStep(topic);
      fill(
        t(`starter.tasks.${topic}`),
        t(`starter.plan.${kind}Guide`),
        kind === 'checkin' ? 'week' : kind === 'boundary' ? 'tomorrow' : 'in3',
      );
    } catch {
      fail(true);
      resetPreview();
    } finally {
      lock.current = false;
      wait(false);
    }
  }
  if (!open)
    return (
      <Button
        small
        kind="secondary"
        title={t('starter.open')}
        onPress={() => {
          show(true);
          void run('read');
        }}
      />
    );
  return (
    <Card style={{ gap: space(3) }}>
      <Small>{t('starter.help')}</Small>
      {!topics.length && !pending && !code && !busy && !error && (
        <InterventionGroups link={link} onAttached={() => void run('read')} />
      )}
      {error && <Small style={{ color: colors.coralDeep }}>{t('starter.error')}</Small>}
      {!!code && (
        <Text selectable style={{ fontSize: 16, color: colors.ink }}>
          {code}
        </Text>
      )}
      {pending && !code && <Small>{t('starter.pending')}</Small>}
      {topics.length ? (
        <>
          <Small>{t('starter.plan.heading')}</Small>
          <Small>{t('starter.plan.intro')}</Small>
          <Small>{t('starter.review')}</Small>
          {hasDraft && <Small>{t('starter.existing')}</Small>}
          {topics.map((topic, index) => (
            <Card key={topic} style={{ gap: space(2) }}>
              <Small>
                {index + 1} / {topics.length}
              </Small>
              {(['goal', 'boundary', 'checkin'] as const).map((kind) => (
                <Button
                  key={kind}
                  small
                  disabled={busy || hasDraft}
                  kind={(choices[topic] ?? suggestedStep(topic)) === kind ? 'primary' : 'secondary'}
                  title={t(`starter.plan.${kind}`)}
                  onPress={() => select((old) => ({ ...old, [topic]: kind }))}
                />
              ))}
              <Small>{t(`starter.plan.${choices[topic] ?? suggestedStep(topic)}Guide`)}</Small>
              <Button
                small
                kind="secondary"
                disabled={busy || hasDraft}
                title={t(`starter.tasks.${topic}`)}
                onPress={() => void choose(topic)}
              />
              <Button
                small
                kind="ghost"
                disabled={busy}
                title={t('starter.skip')}
                onPress={() => void dismiss(topic)}
              />
            </Card>
          ))}
        </>
      ) : (
        !error && (
          <Button
            small
            disabled={busy}
            title={t(code || pending ? 'starter.replace' : 'starter.issue')}
            onPress={() => void run('issue')}
          />
        )
      )}
      {!error && <ProgressPermission link={link} />}
      {confirmUnlink ? (
        <>
          <Small>{t('starter.unlinkWarning')}</Small>
          <Button
            small
            kind="secondary"
            disabled={busy}
            title={t('starter.unlinkConfirm')}
            onPress={() => void unlink()}
          />
          <Button small kind="ghost" disabled={busy} title={t('starter.cancel')} onPress={() => askUnlink(false)} />
        </>
      ) : (
        <Button small kind="ghost" disabled={busy} title={t('starter.unlink')} onPress={() => askUnlink(true)} />
      )}
      <Button small kind="secondary" disabled={busy} title={t('starter.refresh')} onPress={() => void run('read')} />
      {(error || pending || code || topics.length > 0) && (
        <Button small kind="ghost" disabled={busy} title={t('starter.clear')} onPress={() => void run('clear')} />
      )}
      <Button
        small
        disabled={busy}
        kind="ghost"
        title={t('starter.close')}
        onPress={() => {
          resetPreview();
          show(false);
          askUnlink(false);
        }}
      />
    </Card>
  );
}

function ProgressPermission({ link }: { link: string }) {
  const { t } = useTranslation('pro');
  const [status, set] = useState<{ code?: string; expires?: string; paired?: boolean }>(),
    [busy, wait] = useState(false),
    [error, fail] = useState(false);
  const lock = useRef(false);
  // A pairing code is valid for ten minutes. A paired grant lasts longer
  // than the native timer limit, so only schedule the short code expiry.
  useEffect(() => {
    if (!status?.code || !status.expires) return;
    const timer = setTimeout(
      () => set((current) => (current === status ? undefined : current)),
      Math.max(0, Date.parse(status.expires) - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [status]);
  async function run(action: 'read' | 'issue' | 'stop') {
    if (lock.current || !supabase) return;
    lock.current = true;
    wait(true);
    fail(false);
    try {
      const { data, error } = await supabase.rpc('manage_rf_progress', {
        p_link: link,
        p_action: action,
        p_authorized: action === 'issue',
      });
      if (error || !data) throw Error();
      set(data);
    } catch {
      set(undefined);
      fail(true);
    } finally {
      lock.current = false;
      wait(false);
    }
  }
  return (
    <Card style={{ gap: space(2) }}>
      <Small>{t('starter.progressHelp')}</Small>
      {error && <Small>{t('starter.error')}</Small>}
      {status?.code && (
        <Text selectable style={{ color: colors.ink }}>
          {status.code}
        </Text>
      )}
      {status?.expires && (
        <Small>
          {t(status.paired ? 'starter.paired' : 'starter.pending')} · {new Date(status.expires).toLocaleString()}
        </Small>
      )}
      {status && !status.expires && (
        <Button small disabled={busy} title={t('starter.authorize')} onPress={() => void run('issue')} />
      )}
      {(status?.expires || error) && (
        <Button small kind="secondary" disabled={busy} title={t('starter.revoke')} onPress={() => void run('stop')} />
      )}
      <Button small kind="secondary" disabled={busy} title={t('starter.progress')} onPress={() => void run('read')} />
    </Card>
  );
}
