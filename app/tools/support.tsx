import { Ionicons } from '@expo/vector-icons';
import { router, Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Linking, View } from 'react-native';
import { callNumber } from '@/components/callNumber';
import { Body, Button, Card, H2, Intro, Row, Screen, Section, Small } from '@/components/ui';
import { carryingALot } from '@/lib/together';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

// Free, well-known support for family members (the links are to each group's own meeting finder).
const GROUPS = [
  { key: 'alanon', url: 'https://al-anon.org/al-anon-meetings/' },
  { key: 'naranon', url: 'https://www.nar-anon.org/find-a-meeting' },
  { key: 'smart', url: 'https://www.smartrecovery.org/family/' },
] as const;

/** Support for family members themselves: groups, a counselor of your own, and crisis lines. */
export default function Support() {
  const { t } = useTranslation('together');
  const { state, me } = useFamily();
  const heavy = carryingALot(state, me.id);
  // The person in recovery, here from an old link: these groups are for relatives. Their own meetings are in Find a
  // Meeting, and the crisis lines below are for anyone.
  const mine = me.role === 'recovery';

  return (
    <Screen>
      <Stack.Screen options={{ title: t('support.title') }} />
      <Intro icon="heart" color={colors.coral}>{t(mine ? 'support.introMine' : 'support.intro')}</Intro>
      {mine ? <Button kind="secondary" icon="search" title={t('support.findMeeting')} onPress={() => router.push('/tools/meeting-finder')} /> : null}
      {heavy && !mine ? (
        <Card tint={colors.coralSoft} style={{ gap: 4 }}>
          <H2 style={{ fontSize: 16 }}>{t('support.carrying')}</H2>
          <Body>{t('support.carryingBody')}</Body>
        </Card>
      ) : null}

      {mine ? null : (
      <Section title={t('support.groups')}>
        {GROUPS.map((g) => (
          <Card key={g.key} style={{ gap: space(2) }}>
            <H2 style={{ fontSize: 16 }}>{t(`support.${g.key}.name`)}</H2>
            <Small style={{ color: colors.ink }}>{t(`support.${g.key}.desc`)}</Small>
            <Button small kind="secondary" icon="open-outline" title={t('support.open')} onPress={() => Linking.openURL(g.url).catch(() => {})} />
          </Card>
        ))}
        <Card style={{ gap: space(2) }}>
          <H2 style={{ fontSize: 16 }}>{t('support.counselor.name')}</H2>
          <Small style={{ color: colors.ink }}>{t('support.counselor.desc')}</Small>
        </Card>
      </Section>
      )}

      <Section title={t('support.crisis')}>
        <Card tint={colors.coralSoft} style={{ gap: space(2) }}>
          <Row>
            <Ionicons name="call" size={18} color={colors.coral} />
            <Body style={{ flex: 1 }}>{t('support.call911')}</Body>
          </Row>
          <Row>
            <Ionicons name="chatbubble" size={18} color={colors.coral} />
            <Body style={{ flex: 1 }}>{t('support.call988')}</Body>
          </Row>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Button small kind="danger" icon="call" title="911" onPress={() => callNumber('911')} />
            <Button small kind="secondary" icon="call" title="988" onPress={() => callNumber('988')} />
          </View>
        </Card>
      </Section>
    </Screen>
  );
}
