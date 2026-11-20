import { Ionicons } from '@expo/vector-icons';
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, TextInput, View } from 'react-native';
import { Avatar, Button, Intro, Row, Small } from '@/components/ui';
import { releaseStatus } from '@/lib/chatRelease';
import { dayKey, fmtDay, fmtTime } from '@/lib/dates';
import { uid } from '@/lib/id';
import { LIMITS, limitTyped, overLimit } from '@/lib/limits';
import { moderate } from '@/lib/moderation';
import { restoreDraft } from '@/lib/refusedDraft';
import type { Draft } from '@/lib/tabDrafts';
import { useFamily } from '@/store/FamilyStore';
import { usePro } from '@/store/ProStore';
import type { CaseRow } from '@/store/useCaseload';
import { colors, radius, space, textColor } from '@/theme';
import type { ChatMessage } from '@/types';
import { isFormerMember, isFormerStaff } from '@/store/careMap';
import { pauseNoticeText } from '@/lib/pauseNotice';

/** A practice observing a family's own chat (when shared) — and replying in it, clearly labeled. */
export function ProChat({ row, draft, replying, onReplying }: { row: CaseRow; draft?: Draft; replying?: [ChatMessage | null, Dispatch<SetStateAction<ChatMessage | null>>]; onReplying?: () => void }) {
  const { t } = useTranslation('pro');
  const { mode } = useFamily();
  const { pro, update, poll, staffName } = usePro();
  const ownDraft = useState('');
  const [text, setText] = draft ?? ownDraft;
  const ownReply = useState<ChatMessage | null>(null);
  const [replyTo, setReplyTo] = replying ?? ownReply;
  const [warn, setWarn] = useState<string | null>(null);
  const f = row.c.family;
  const shared = row.c.link.scopes.chat;
  const familyId = row.c.link.familyId;

  // Family chat isn't pushed to practices in real time; re-read this family while this tab is open. poll(), not refresh():
  // a timer's read must wait for one already running rather than replace it.
  useEffect(() => {
    if (mode !== 'pro' || !shared) return;
    const id = setInterval(() => poll(familyId), 20000);
    return () => clearInterval(id);
  }, [mode, shared, poll, familyId]);

  if (!pro) return null;
  if (!shared) return <Intro icon="lock-closed">{t('chat.notShared')}</Intro>;

  const messages = [...f.chat].sort((a, b) => a.at.localeCompare(b.at));
  const member = (id: string) => f.members.find((m) => m.id === id);
  const label = (m: ChatMessage) =>
    m.senderStaffId
      ? m.senderStaffId === pro.meId
        ? t('common:you')
        : isFormerStaff(m.senderStaffId)
          ? m.orgId === pro.org.id ? t('common:formerStaff') : t('chat.otherPractice')
          : staffName(m.senderStaffId) || t('chat.otherPractice')
      : member(m.memberId)?.name ?? (isFormerMember(m.memberId) ? t('common:formerMember') : '');

  const send = async () => {
    const body = text.trim();
    if (!body) return;
    // Over the database's 4000 characters: keep the text and say so.
    if (overLimit(body, LIMITS.message)) return setWarn(t('common:errors.tooLong', { max: LIMITS.message }));
    if (moderate(body).level === 'block') return setWarn(t('chat.blocked'));
    const msg: ChatMessage = { id: uid(), memberId: 'system', senderStaffId: pro.meId, orgId: pro.org.id, text: body, at: new Date().toISOString(), kind: 'message', replyTo: replyTo?.id };
    const replying = replyTo;
    setText('');
    setReplyTo(null);
    setWarn(null);
    const outcome = await update((s) => ({ ...s, cases: s.cases.map((c) => (c.link.id === row.c.link.id ? { ...c, family: { ...c.family, chat: [...c.family.chat, msg] } } : c)) }));
    if (outcome === 'refused') {
      setText((now) => restoreDraft(now, body));
      setReplyTo((now) => now ?? replying);
      setWarn(t('notSavedKept'));
    }
  };

  // A family the practice pays for shares by each person's release: say whose messages arrive and whose don't.
  const who = row.c.link.licensed ? releaseStatus(f.members, f.chatReleases, row.c.link.orgId) : null;
  const names = (ms: { name: string }[]) => ms.map((m) => m.name).join(', ');
  return (
    <View style={{ gap: space(3) }}>
      <Small>{t('chat.intro', { family: f.familyName })}</Small>
      {who ? (
        <View style={{ gap: 2 }}>
          <Small>{t('chatRelease.byRelease', { family: f.familyName })}</Small>
          {who.shared.length ? <Small style={{ color: colors.ink }}>{t('chatRelease.shared', { names: names(who.shared) })}</Small> : <Small>{t('chatRelease.nobody')}</Small>}
          {who.declined.length ? <Small>{t('chatRelease.declined', { names: names(who.declined) })}</Small> : null}
          {who.waiting.length ? <Small>{t('chatRelease.waiting', { names: names(who.waiting) })}</Small> : null}
        </View>
      ) : null}
      {messages.length === 0 ? <Small>{t('chat.empty')}</Small> : null}
      {messages.map((m, i) => {
        const prev = messages[i - 1];
        const day = !prev || dayKey(new Date(prev.at)) !== dayKey(new Date(m.at));
        const dayLabel = day ? <Text style={{ textAlign: 'center', color: colors.muted, fontSize: 12, fontWeight: '700', marginTop: space(2) }}>{fmtDay(dayKey(new Date(m.at)))}</Text> : null;
        if (!m.senderStaffId && m.memberId === 'system')
          return (
            <View key={m.id}>
              {dayLabel}
              <Row style={{ backgroundColor: colors.plumSoft, borderRadius: radius.sm, padding: 8, gap: 6 }}>
                <Ionicons name="hand-left" size={14} color={colors.plum} />
                <Small style={{ flex: 1, color: colors.plumDeep }}>{m.kind === 'pause' ? pauseNoticeText(m, f.members, t) : m.text}</Small>
              </Row>
            </View>
          );
        const mine = m.senderStaffId === pro.meId;
        const who = member(m.memberId);
        const quoted = m.replyTo ? f.chat.find((x) => x.id === m.replyTo) : undefined;
        return (
          <View key={m.id}>
            {dayLabel}
            <Pressable onPress={() => { setReplyTo(m); onReplying?.(); }} accessibilityRole="button" accessibilityHint={t('chat.tapToReply')}>
              <Row style={{ alignItems: 'flex-end', flexDirection: mine ? 'row-reverse' : 'row' }}>
                {!mine ? (
                  m.senderStaffId ? (
                    <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: colors.bridgeDeep, alignItems: 'center', justifyContent: 'center' }}>
                      <Ionicons name="briefcase" size={14} color="#fff" />
                    </View>
                  ) : (
                    <Avatar member={who} size={28} />
                  )
                ) : null}
                <View style={{ maxWidth: '80%', gap: 2, alignItems: mine ? 'flex-end' : 'flex-start' }}>
                  <Small style={{ fontWeight: '700', color: m.senderStaffId ? colors.bridgeDeep : who ? textColor(who.color) : colors.ink }}>
                    {label(m)}
                    {who?.role === 'recovery' ? ` · ${t('chat.lovedOne')}` : ''}
                  </Small>
                  <View style={{ maxWidth: '100%', backgroundColor: mine ? colors.bridgeDeep : m.senderStaffId ? colors.bridgeSoft : colors.card, borderRadius: 16, borderWidth: mine ? 0 : 1, borderColor: colors.line, paddingHorizontal: 12, paddingVertical: 8 }}>
                    {quoted ? (
                      <View style={{ borderLeftWidth: 3, borderLeftColor: mine ? '#ffffff88' : colors.line, paddingLeft: 8, marginBottom: 6 }}>
                        <Small numberOfLines={2} style={{ color: mine ? '#fff' : colors.ink }}>
                          {label(quoted)}: {quoted.text}
                        </Small>
                      </View>
                    ) : null}
                    <Text style={{ color: mine ? '#fff' : colors.ink, fontSize: 15, lineHeight: 20 }}>{m.text}</Text>
                  </View>
                  <Small style={{ fontSize: 11 }}>{fmtTime(m.at)}</Small>
                </View>
              </Row>
            </Pressable>
          </View>
        );
      })}

      <View style={{ gap: space(2), backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: space(3) }}>
        {replyTo ? (
          <Row style={{ backgroundColor: colors.bg, borderRadius: radius.sm, padding: 8 }}>
            <Ionicons name="return-down-forward" size={14} color={colors.muted} />
            <Small numberOfLines={1} style={{ flex: 1, color: colors.ink }}>
              {t('chat.replyingTo', { name: label(replyTo) })}: {replyTo.text}
            </Small>
            <Pressable accessibilityRole="button" onPress={() => setReplyTo(null)} accessibilityLabel={t('common:actions.cancel')} hitSlop={8}>
              <Ionicons name="close" size={16} color={colors.muted} />
            </Pressable>
          </Row>
        ) : null}
        <TextInput
          value={text}
          onChangeText={(v) => setText(limitTyped(text, v, LIMITS.message))}
          multiline
          placeholder={t('chat.placeholder')}
          placeholderTextColor="#9AA5B1"
          style={{ minHeight: 60, fontSize: 15, color: colors.ink, textAlignVertical: 'top' }}
        />
        {warn ? <Small style={{ color: colors.coralDeep }}>{warn}</Small> : null}
        <Row style={{ justifyContent: 'space-between' }}>
          <Small style={{ flex: 1 }}>{t('chat.visibleNote')}</Small>
          <Button small icon="send" title={t('chat.post')} disabled={!text.trim()} onPress={send} />
        </Row>
      </View>
    </View>
  );
}
