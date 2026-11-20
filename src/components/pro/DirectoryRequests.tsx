import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Body, Button, Card, Field, Pill, Row, Section, Small } from '@/components/ui';
import { useBusy } from '@/components/useBusy';
import { relTime } from '@/lib/dates';
import { answerRequest, practiceRequests, type DirectoryRequest, type RequestStatus } from '@/lib/directory';
import { limitTyped } from '@/lib/limits';
import { LISTING_MAX, mayAnswer, readAnswers, sortRequests } from '@/lib/listingRules';
import { serverNowMs } from '@/lib/serverClock';
import { isFormerStaff } from '@/store/careMap';
import { useFamily } from '@/store/FamilyStore';
import { usePro } from '@/store/ProStore';
import { colors, space } from '@/theme';

const STATUS_LOOK: Record<RequestStatus, { color: string; icon: 'mail-unread' | 'checkmark-circle' | 'close-circle' | 'arrow-undo' }> = {
  sent: { color: colors.sunrise, icon: 'mail-unread' },
  accepted: { color: colors.sage, icon: 'checkmark-circle' },
  declined: { color: colors.coral, icon: 'close-circle' },
  withdrawn: { color: colors.muted, icon: 'arrow-undo' },
};

/** The Messages tab's "Requests from families": families who found the practice's professionals in the directory. */
export function DirectoryRequests() {
  const { t } = useTranslation('listing');
  const { mode } = useFamily();
  const { pro, staffName } = usePro();
  const live = mode === 'pro';
  const orgId = pro?.org.id;
  const [read, setRead] = useState<{ orgId: string; list: DirectoryRequest[] } | null>(null);
  const [readErr, setReadErr] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [msg, setMsg] = useState<{ id: string; ok: boolean; text: string } | null>(null);
  const { busy, guard } = useBusy();
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!live || !orgId) return;
    const mine = ++seq.current;
    try {
      const list = await practiceRequests(orgId);
      if (mine !== seq.current) return;
      setRead({ orgId, list });
      setReadErr(null);
    } catch (e) {
      if (mine === seq.current) setReadErr(e instanceof Error ? e.message : String(e));
    }
  }, [live, orgId]);
  useFocusEffect(
    useCallback(() => {
      void load();
      return () => {
        seq.current++;
      };
    }, [load]),
  );
  const answer = (r: DirectoryRequest, accept: boolean) =>
    guard(async () => {
      setMsg(null);
      try {
        await answerRequest(r.id, accept, (notes[r.id] ?? '').trim());
        setMsg({ id: r.id, ok: true, text: accept ? t('requests.acceptedNow') : t('requests.declinedNow') });
        setNotes(({ [r.id]: _, ...rest }) => rest);
      } catch (e) {
        setMsg({ id: r.id, ok: false, text: e instanceof Error ? e.message : String(e) });
      }
      await load();
    });

  if (!pro) return null;
  if (!live) {
    return (
      <Section title={t('requests.title')}>
        <Small>{t('requests.demo')}</Small>
      </Section>
    );
  }
  const list = read && read.orgId === orgId ? sortRequests(read.list) : null;
  // Nothing yet and nothing waiting: the section stays out of the way of the family conversations.
  if (list && !list.length && !readErr) return null;
  const serverNow = new Date(serverNowMs());
  const sentTo = (id: string) => (id === pro.meId ? t('common:you') : isFormerStaff(id) ? t('common:formerStaff') : staffName(id) || t('common:formerStaff'));

  return (
    <Section title={t('requests.title')}>
      {readErr ? (
        <Card tint={colors.coralSoft} style={{ gap: space(2) }}>
          <Small style={{ color: colors.ink }}>{readErr}</Small>
          <Button small kind="secondary" title={t('common:actions.tryAgain')} onPress={() => void load()} />
        </Card>
      ) : null}
      {list?.map((r) => {
        const a = readAnswers(r.answers);
        const canAnswer = r.status === 'sent' && mayAnswer(r, pro.meId, pro.staff);
        const look = STATUS_LOOK[r.status] ?? STATUS_LOOK.withdrawn;
        return (
          <Card key={r.id} style={{ gap: space(2), borderColor: r.status === 'sent' ? colors.sunrise : colors.line }}>
            <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Body style={{ fontWeight: '800' }}>{r.familyName || t('requests.aFamily')}</Body>
                <Small>{t('requests.from', { name: r.askerName || t('requests.someone'), state: r.state })}</Small>
              </View>
              <Small>{relTime(r.createdAt, serverNow)}</Small>
            </Row>
            <Row style={{ flexWrap: 'wrap', gap: 6 }}>
              <Pill text={t(`requests.status.${r.status}`)} color={look.color} icon={look.icon} />
              <Pill text={t('requests.sentTo', { name: sentTo(r.staffId) })} color={colors.bridge} icon="person" />
            </Row>
            {a.stage ? <Small style={{ color: colors.ink }}>{t('requests.stage', { stage: t(`stages.${a.stage}`) })}</Small> : null}
            {a.help.length ? <Small style={{ color: colors.ink }}>{t('requests.help', { help: a.help.map((h) => t(`help.${h}`)).join(', ') })}</Small> : null}
            {a.prefs.length ? <Small style={{ color: colors.ink }}>{t('requests.prefs', { prefs: a.prefs.map((p) => t(`prefs.${p}`)).join(', ') })}</Small> : null}
            {r.message ? <Body>{r.message}</Body> : null}
            {r.answerNote && r.status !== 'sent' ? <Small style={{ color: colors.ink }}>{t('requests.yourNote', { note: r.answerNote })}</Small> : null}
            {r.status === 'accepted' ? <Small style={{ color: colors.sageDeep }}>{t('requests.canConnect', { code: r.connectCode ?? pro.org.connectCode ?? '' })}</Small> : null}
            {canAnswer ? (
              <>
                <Field
                  label={t('requests.note')}
                  value={notes[r.id] ?? ''}
                  onChangeText={(v) => setNotes((x) => ({ ...x, [r.id]: limitTyped(x[r.id] ?? '', v, LISTING_MAX.answerNote) }))}
                  placeholder={t('requests.notePlaceholder')}
                  multiline
                />
                <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                  <Button small kind="success" icon="checkmark" title={t('requests.accept')} disabled={busy} onPress={() => answer(r, true)} />
                  <ConfirmButton kind="danger" icon="close" title={t('requests.decline')} message={t('requests.declineConfirm')} disabled={busy} onConfirm={() => answer(r, false)} />
                </Row>
                <Small>{t('requests.acceptExplain')}</Small>
              </>
            ) : r.status === 'sent' ? (
              <Small>{t('requests.notYours', { name: sentTo(r.staffId) })}</Small>
            ) : null}
            {msg?.id === r.id ? <Small style={{ color: msg.ok ? colors.sageDeep : colors.coralDeep }}>{msg.text}</Small> : null}
          </Card>
        );
      })}
    </Section>
  );
}
