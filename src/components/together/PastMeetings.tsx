import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Avatar, Body, Card, Row, Section, Small } from '@/components/ui';
import { fmtWhen } from '@/lib/dates';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

/** Meetings the family has held: the topic, who was there and what they decided. */
export function PastMeetings() {
  const { t } = useTranslation('together');
  const { state, member } = useFamily();
  const past = [...state.familyMeetings].sort((a, b) => b.heldAt.localeCompare(a.heldAt)).slice(0, 8);
  if (!past.length) return null;
  return (
    <Section title={t('meeting.past')}>
      {past.map((m) => (
        <Card key={m.id} style={{ gap: space(2) }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Small>{fmtWhen(m.heldAt)}</Small>
            <Row style={{ gap: 2 }}>
              {m.attendees.map((id) => <Avatar key={id} member={member(id)} size={20} />)}
            </Row>
          </Row>
          {m.topic ? <Body style={{ fontWeight: '700' }}>{m.topic}</Body> : null}
          {m.decisions.map((d, i) => (
            <View key={i} style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
              <Ionicons name="checkmark-circle" size={16} color={colors.sage} />
              <Small style={{ flex: 1, color: colors.ink }}>{d}</Small>
            </View>
          ))}
        </Card>
      ))}
    </Section>
  );
}
