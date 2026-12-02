import { Ionicons } from '@expo/vector-icons';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Pill, Row, Small } from '@/components/ui';
import { fmtTime, relTime } from '@/lib/dates';
import { LIMITS, limitTyped, overLimit } from '@/lib/limits';
import { CrisisNotice } from '@/components/safety/CrisisNotice';
import { looksLikeCrisis } from '@/lib/coach';
import { useCrisisCheck } from '@/lib/crisisCheck';
import { moderate } from '@/lib/moderation';
import { restoreDraft } from '@/lib/refusedDraft';
import type { Draft } from '@/lib/tabDrafts';
import { colors, radius, space } from '@/theme';
import type { CareMessage } from '@/types';
import { isFormerStaff, serverNowMs } from '@/store/careMap';

/**
 * Family ↔ professional conversation. Used by both sides; `mineIs` decides which bubbles are "mine".
 * The same respect filter as family chat applies (and is enforced again on the server), except where `unfiltered` says
 * the server lets the message through.
 */
export function Thread({ messages, mineIs, nameOf, onSend, placeholder, empty, disabled, unfiltered, badge, composerNote, composerTop, draft }: {
  messages: CareMessage[];
  mineIs: 'family' | 'pro';
  nameOf: (m: CareMessage) => string;
  /** Resolves 'refused' when the server refused the message (and the store took it back): what was typed returns. */
  onSend: (text: string) => void | Promise<'saved' | 'refused'>;
  placeholder: string;
  empty: string;
  /** The conversation has closed (e.g. a 24-hour session ran out): read-only, but anything typed stays. */
  disabled?: boolean;
  /**
   * The server skips the respect filter for these messages (a family member writing to a crisis line, section 34): a
   * family reporting danger has to be able to quote the threat, so the client doesn't stop it either.
   */
  unfiltered?: boolean;
  /** A line under a message, for what a reader should know about it (who it's kept from). */
  badge?: (m: CareMessage) => string | null;
  /** A line above the composer: who the next message reaches. */
  composerNote?: string | null;
  /** Above that line: the practice's choice of who the next message reaches. */
  composerTop?: ReactNode;
  /** What's typed, when it's kept above this (a tab's own state goes when another tab is picked). */
  draft?: Draft;
}) {
  const { t } = useTranslation('careTeam');
  const ownDraft = useState('');
  const [text, setText] = draft ?? ownDraft;
  const [blocked, setBlocked] = useState<string[] | null>(null);
  const [tooLong, setTooLong] = useState(false);
  const [notSent, setNotSent] = useState(false);
  const [crisis, setCrisis] = useState(false);
  // The model's crisis check, after the instant word check (src/lib/crisisCheck.ts): shows help, never holds a message.
  const aiCrisis = useCrisisCheck();
  const sorted = [...messages].sort((a, b) => a.at.localeCompare(b.at));

  const send = async () => {
    const body = text.trim();
    if (!body || disabled) return;
    // Over the database's 4000 characters: keep the text and say so.
    if (overLimit(body, LIMITS.message)) return setTooLong(true);
    // A family writing to a practice that "usually replies within 8h" may be in danger now, sent or filtered.
    const danger = mineIs === 'family' && looksLikeCrisis(body);
    if (danger) setCrisis(true);
    else if (mineIs === 'family') aiCrisis(body, () => setCrisis(true));
    // Words of danger go through (they're sent as urgent, which the server lets through): they often quote a threat.
    const r = unfiltered || danger ? null : moderate(body);
    if (r?.level === 'block') {
      setBlocked(r.reasons);
      return;
    }
    setText('');
    setBlocked(null);
    setNotSent(false);
    const outcome = await Promise.resolve(onSend(body)).catch(() => 'refused' as const);
    if (outcome === 'refused') {
      setText((now) => restoreDraft(now, body));
      setNotSent(true);
    }
  };

  // Care messages carry the server's times, so "5 min ago" is counted on its clock (serverClock.ts).
  const serverNow = new Date(serverNowMs());
  return (
    <View style={{ gap: space(3) }}>
      {sorted.length === 0 ? <Small style={{ textAlign: 'center', paddingVertical: space(4) }}>{empty}</Small> : null}
      {sorted.map((m) => {
        const mine = mineIs === 'pro' ? !!m.senderStaffId : !!m.senderMemberId;
        return (
          <View key={m.id} style={{ alignItems: mine ? 'flex-end' : 'flex-start', gap: 2 }}>
            <Row wrap style={{ gap: 6, justifyContent: mine ? 'flex-end' : 'flex-start' }}>
              <Small style={{ fontWeight: '700', fontSize: 12, flexShrink: 1 }}>{isFormerStaff(m.senderStaffId) ? t('common:formerStaff') : nameOf(m)}</Small>
              {m.urgent ? <Pill text={t('urgent')} color={colors.coral} icon="alert-circle" /> : null}
            </Row>
            <View style={[styles.bubble, mine ? [styles.mine, { backgroundColor: colors.bridgeDeep }] : styles.theirs]}>
              <Text style={{ color: mine ? '#fff' : colors.ink, fontSize: 15, lineHeight: 21 }}>{m.text}</Text>
            </View>
            <Small style={{ fontSize: 11 }}>
              {relTime(m.at, serverNow)} · {fmtTime(m.at)}
            </Small>
            {badge?.(m) ? <Small style={{ fontSize: 11, color: colors.plumDeep }}>{badge(m)}</Small> : null}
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
      {crisis ? <CrisisNotice onDismiss={() => setCrisis(false)} /> : null}
      {notSent ? <Small style={{ color: colors.coralDeep }}>{t('notSentKept')}</Small> : null}
      {composerTop}
      {composerNote ? <Small style={{ color: colors.ink }}>{composerNote}</Small> : null}
      <View style={styles.composer}>
        <TextInput
          value={text}
          onChangeText={(v) => {
            setText(limitTyped(text, v, LIMITS.message));
            if (blocked) setBlocked(null);
            setTooLong(false);
            setNotSent(false);
          }}
          placeholder={placeholder}
          placeholderTextColor="#9AA5B1"
          style={styles.input}
          multiline
          editable={!disabled}
        />
        <Pressable accessibilityRole="button" accessibilityLabel={t('common:actions.send')} aria-disabled={disabled || !text.trim()} onPress={send} disabled={disabled || !text.trim()} style={[styles.send, { backgroundColor: colors.bridge }, (disabled || !text.trim()) && { opacity: 0.4 }]}>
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
