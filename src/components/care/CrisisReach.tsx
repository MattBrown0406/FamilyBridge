import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import { Body, Button, Card, Field, H2, Row, Small } from '@/components/ui';
import { isLinkLive } from '@/store/careMap';
import { useCare } from '@/store/useCare';
import { colors, space } from '@/theme';

const openThread = (orgId: string) => router.push({ pathname: '/tools/professional/[orgId]', params: { orgId } });

/**
 * SOS → human help from inside the app.
 * - Connected to a professional: send them an urgent message.
 * - Not connected: start a 24-hour messaging session with FamilyBridge's crisis line (the founder).
 */
export function CrisisReach() {
  const { t } = useTranslation('crisis');
  const { care, sendUrgent, crisisStatus, startCrisis } = useCare();
  const [composeFor, setComposeFor] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<'plus' | 'notConfigured' | 'error' | null>(null);

  const live = care.links.filter((l) => isLinkLive(l));
  const ongoing = live.filter((l) => l.kind !== 'crisis');
  const crisis = live.find((l) => l.kind === 'crisis');
  const orgName = (id: string) => care.orgs.find((o) => o.id === id)?.name ?? '';
  const leadName = (id: string) => {
    const l = live.find((x) => x.orgId === id);
    return care.staff.find((s) => s.id === l?.leadStaffId)?.name ?? orgName(id);
  };

  // 1) Families working with a professional: one tap to reach them, marked urgent.
  if (ongoing.length) {
    return (
      <Card tint={colors.bridgeSoft} style={styles.card}>
        <Row>
          <Ionicons name="briefcase" size={20} color={colors.bridgeDeep} />
          <H2 style={{ flex: 1, fontSize: 16 }}>{t('sos.careTeamTitle')}</H2>
        </Row>
        {ongoing.map((l) =>
          composeFor === l.orgId ? (
            <View key={l.id} style={{ gap: space(2) }}>
              <Field value={text} onChangeText={setText} multiline accessibilityLabel={t('sos.messageLabel')} />
              <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                <Button
                  icon="alert-circle"
                  kind="danger"
                  title={t('sos.sendUrgent')}
                  disabled={!text.trim()}
                  onPress={() => {
                    sendUrgent(l.orgId, text.trim());
                    setComposeFor(null);
                    setSentTo(l.orgId);
                  }}
                />
                <Button kind="ghost" title={t('common:actions.cancel')} onPress={() => setComposeFor(null)} />
              </Row>
            </View>
          ) : sentTo === l.orgId ? (
            <View key={l.id} style={{ gap: space(2) }}>
              <Row>
                <Ionicons name="checkmark-circle" size={20} color={colors.sage} />
                <Body style={{ flex: 1 }}>{t('sos.sent', { name: orgName(l.orgId) })}</Body>
              </Row>
              <Button kind="secondary" icon="chatbubbles" title={t('sos.openConversation')} onPress={() => openThread(l.orgId)} />
            </View>
          ) : (
            <Button
              key={l.id}
              icon="chatbubble-ellipses"
              title={t('sos.messageLead', { name: leadName(l.orgId) })}
              onPress={() => {
                setText(t('sos.urgentDefault'));
                setComposeFor(l.orgId);
              }}
            />
          ),
        )}
        <Small style={{ color: colors.ink }}>{t('sos.careTeamNote', { name: orgName(ongoing[0].orgId) })}</Small>
      </Card>
    );
  }

  // 2) A 24-hour crisis session is already open.
  if (crisis) {
    const hours = Math.max(1, Math.ceil((new Date(crisis.expiresAt ?? 0).getTime() - Date.now()) / 3600e3));
    return (
      <Card tint={colors.plumSoft} style={styles.card}>
        <Row>
          <Ionicons name="time" size={20} color={colors.plum} />
          <H2 style={{ flex: 1, fontSize: 16 }}>{t('sos.sessionOpen', { count: hours })}</H2>
        </Row>
        <Small style={{ color: colors.ink }}>{t('sos.sessionOpenBody')}</Small>
        <Button icon="chatbubbles" title={t('sos.openConversation')} onPress={() => openThread(crisis.orgId)} />
      </Card>
    );
  }

  // 3) No professional: the founder's 24-hour crisis messaging session.
  const begin = async () => {
    setBusy(true);
    setNote(null);
    const status = await crisisStatus();
    if (!status.configured) {
      setNote('notConfigured');
    } else if (status.requiresPlus && !status.premium) {
      setNote('plus');
    } else {
      const r = await startCrisis();
      if (r.orgId) openThread(r.orgId);
      else setNote(r.error === 'plus-required' ? 'plus' : r.error === 'not-configured' ? 'notConfigured' : 'error');
    }
    setBusy(false);
  };

  return (
    <Card tint={colors.plumSoft} style={styles.card}>
      <Row>
        <Ionicons name="person-circle" size={22} color={colors.plum} />
        <Text style={styles.title}>{t('sos.founderTitle')}</Text>
      </Row>
      <Body>{t('sos.founderBody')}</Body>
      <Button icon="chatbubbles" title={busy ? t('common:actions.oneMoment') : t('sos.founderButton')} disabled={busy} onPress={begin} />
      {note === 'plus' ? (
        <View style={{ gap: 6 }}>
          <Small style={{ color: colors.ink }}>{t('sos.plusNeeded')}</Small>
          <Button small kind="secondary" icon="star" title={t('sos.seePlus')} onPress={() => router.push('/tools/subscription')} />
        </View>
      ) : null}
      {note === 'notConfigured' ? <Small style={{ color: colors.coral }}>{t('sos.notConfigured')}</Small> : null}
      {note === 'error' ? <Small style={{ color: colors.coral }}>{t('sos.error')}</Small> : null}
      <Small>{t('sos.founderFine')}</Small>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: space(3), marginTop: space(2) },
  title: { flex: 1, fontSize: 17, fontWeight: '800', color: colors.ink },
});
