import { Ionicons } from '@expo/vector-icons';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Button, Pill, Row, Small } from '@/components/ui';
import { fmtTime, relTime } from '@/lib/dates';
import { LIMITS, limitTyped, overLimit } from '@/lib/limits';
import { moderate } from '@/lib/moderation';
import { colors, radius, space } from '@/theme';
import type { CareMessage } from '@/types';
import { isFormerStaff, serverNowMs } from '@/store/careMap';

/**
 * Family ↔ professional conversation. Used by both sides; `mineIs` decides which bubbles are "mine".
 * The same respect filter as family chat applies (and is enforced again on the server), except where `unfiltered` says
 * the server lets the message through.
 */
/** What a send came to: nothing (or null) when it went through, or a refusal and, when known, why. */
export type SendOutcome = { refused: true; reason?: string } | null | void;

/** How many of the latest messages show at first, and how many more each "Show earlier" adds. */
export const THREAD_PAGE = 50;

export function Thread({ messages, mineIs, nameOf, onSend, placeholder, empty, disabled, unfiltered }: {
  messages: CareMessage[];
  mineIs: 'family' | 'pro';
  nameOf: (m: CareMessage) => string;
  /** Resolves once the store answers: the box clears only when the message went through. */
  onSend: (text: string) => SendOutcome | Promise<SendOutcome>;
  placeholder: string;
  empty: string;
  /** The conversation has closed (e.g. a 24-hour session ran out): read-only, but anything typed stays. */
  disabled?: boolean;
  /**
   * The server skips the respect filter for these messages (a family member writing to a crisis line, section 34): a
   * family reporting danger has to be able to quote the threat, so the client doesn't stop it either.
   */
  unfiltered?: boolean;
}) {
  const { t } = useTranslation('careTeam');
  const [text, setText] = useState('');
  const [blocked, setBlocked] = useState<string[] | null>(null);
  const [tooLong, setTooLong] = useState(false);
  // A send waits for the store: the box keeps the text, with the reason, when it's refused.
  const [sending, setSending] = useState(false);
  const sendingNow = useRef(false);
  const [notSent, setNotSent] = useState<{ reason?: string } | null>(null);
  const sorted = [...messages].sort((a, b) => a.at.localeCompare(b.at));
  // A long thread opens on its latest messages, right above the box (and a sent one joins them): earlier ones come
  // back a page at a time, so the newest are never a long scroll down the page.
  const [limit, setLimit] = useState(THREAD_PAGE);
  const shown = sorted.slice(-limit);
  const earlier = sorted.length - shown.length;

  const send = async () => {
    const body = text.trim();
    if (!body || disabled || sendingNow.current) return;
    // Over the database's 4000 characters: keep the text and say so.
    if (overLimit(body, LIMITS.message)) return setTooLong(true);
    const r = unfiltered ? null : moderate(body);
    if (r?.level === 'block') {
      setBlocked(r.reasons);
      return;
    }
    setBlocked(null);
    setNotSent(null);
    sendingNow.current = true;
    setSending(true);
    const sentText = text;
    const out = await Promise.resolve(onSend(body)).catch((e: unknown) => ({ refused: true as const, reason: e instanceof Error ? e.message : undefined }));
    sendingNow.current = false;
    setSending(false);
    if (out?.refused) {
      setNotSent({ reason: out.reason });
      return;
    }
    // Cleared only if nothing more was typed while it was saving.
    setText((v) => (v === sentText ? '' : v));
  };

  // Care messages carry the server's times, so "5 min ago" is counted on its clock (serverClock.ts).
  const serverNow = new Date(serverNowMs());
  return (
    <View style={{ gap: space(3) }}>
      {sorted.length === 0 ? <Small style={{ textAlign: 'center', paddingVertical: space(4) }}>{empty}</Small> : null}
      {earlier > 0 ? <Button small kind="ghost" icon="chevron-up" title={t('showEarlier', { count: Math.min(earlier, THREAD_PAGE) })} onPress={() => setLimit((n) => n + THREAD_PAGE)} /> : null}
      {shown.map((m) => {
        const mine = mineIs === 'pro' ? !!m.senderStaffId : !!m.senderMemberId;
        return (
          <View key={m.id} style={{ alignItems: mine ? 'flex-end' : 'flex-start', gap: 2 }}>
            <Row style={{ gap: 6 }}>
              <Small style={{ fontWeight: '700', fontSize: 12 }}>{isFormerStaff(m.senderStaffId) ? t('common:formerStaff') : nameOf(m)}</Small>
              {m.urgent ? <Pill text={t('urgent')} color={colors.coral} icon="alert-circle" /> : null}
            </Row>
            <View style={[styles.bubble, mine ? [styles.mine, { backgroundColor: colors.bridgeDeep }] : styles.theirs]}>
              <Text style={{ color: mine ? '#fff' : colors.ink, fontSize: 15, lineHeight: 21 }}>{m.text}</Text>
            </View>
            <Small style={{ fontSize: 11 }}>
              {relTime(m.at, serverNow)} · {fmtTime(m.at)}
            </Small>
          </View>
        );
      })}
      {blocked ? (
        <View style={styles.blocked}>
          <Ionicons name="hand-left" size={16} color={colors.coral} />
          <Small style={{ flex: 1, color: colors.ink }}>
            {t('blocked')} {blocked.map((r) => t(`moderation:reasons.${r}`)).join(' · ')}
          </Small>
        </View>
      ) : null}
      {tooLong ? <Small style={{ color: colors.coralDeep }}>{t('common:errors.tooLong', { max: LIMITS.message })}</Small> : null}
      {notSent ? <Small style={{ color: colors.coralDeep }}>{[t('notSent'), notSent.reason].filter(Boolean).join(' ')}</Small> : null}
      <View style={styles.composer}>
        <TextInput
          value={text}
          onChangeText={(v) => {
            setText(limitTyped(text, v, LIMITS.message));
            if (blocked) setBlocked(null);
            setTooLong(false);
            setNotSent(null);
          }}
          placeholder={placeholder}
          placeholderTextColor="#9AA5B1"
          style={styles.input}
          multiline
          editable={!disabled}
        />
        <Pressable accessibilityRole="button" accessibilityLabel={t('common:actions.send')} aria-disabled={disabled || sending || !text.trim()} onPress={send} disabled={disabled || sending || !text.trim()} style={[styles.send, { backgroundColor: colors.bridge }, (disabled || sending || !text.trim()) && { opacity: 0.4 }]}>
          <Ionicons name="arrow-up" size={20} color="#fff" />
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bubble: { maxWidth: '86%', paddingHorizontal: 14, paddingVertical: 10, borderRadius: 18 },
  mine: { backgroundColor: colors.bridgeDeep, borderBottomRightRadius: 4 },
  theirs: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderBottomLeftRadius: 4 },
  blocked: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', backgroundColor: colors.coralSoft, padding: space(3), borderRadius: radius.md },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: radius.lg, padding: 6 },
  input: { flex: 1, minHeight: 40, maxHeight: 140, paddingHorizontal: 10, paddingTop: 10, paddingBottom: 10, fontSize: 15, color: colors.ink },
  send: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.bridge, alignItems: 'center', justifyContent: 'center' },
});
