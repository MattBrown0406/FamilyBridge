import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { useTogether } from '@/components/together/useTogether';
import { Body, Card, type IconName, Label, Row } from '@/components/ui';
import { trackFor, weekSummary } from '@/lib/together';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

/** This week at a glance, for the family meeting: asks, boundaries, wins, where you're split, the lesson. */
export function WeekSummaryCard() {
  const { t } = useTranslation('together');
  const { t: tp } = useTranslation('program');
  const { state } = useFamily();
  const { lovedName, current, demo, helper } = useTogether();
  const w = weekSummary(state, current, demo);
  const lines: { icon: IconName; color: string; text: string }[] = [];
  // Asks, held lines, splits and signatures are the helpers' (the database holds them back; the demo doesn't). Everyone can
  // see the family's wins.
  if (helper && w.asks.total) lines.push({ icon: 'hand-left', color: colors.plum, text: t('meeting.asks', { count: w.asks.total, together: w.asks.together }) });
  if (helper && w.held) lines.push({ icon: 'thumbs-up', color: colors.sage, text: t('meeting.held', { count: w.held }) });
  if (helper && w.slipped) lines.push({ icon: 'refresh', color: colors.coral, text: t('meeting.slipped', { count: w.slipped }) });
  if (w.wins) lines.push({ icon: 'trophy', color: colors.sunrise, text: t('meeting.wins', { count: w.wins }) });
  if (helper && w.split) lines.push({ icon: 'git-compare', color: colors.sunrise, text: t('meeting.split', { topic: t(`check.q.${w.split.key}.text`, { name: lovedName }) }) });
  if (helper && w.unsigned) lines.push({ icon: 'ribbon', color: colors.plum, text: t('meeting.unsigned', { count: w.unsigned }) });
  if (helper) lines.push({ icon: 'school', color: colors.bridge, text: t('meeting.lesson', { title: tp(`tracks.${trackFor(state.stage)}.lessons.${w.lesson}.title`, { name: lovedName }) }) });
  if (!lines.length) return null;
  return (
    <Card style={{ gap: space(2.5) }}>
      <Label>{t('meeting.thisWeek')}</Label>
      {lines.map((l, i) => (
        <Row key={i} style={{ alignItems: 'flex-start' }}>
          <View style={{ width: 22, alignItems: 'center' }}>
            <Ionicons name={l.icon} size={17} color={l.color} />
          </View>
          <Body style={{ flex: 1 }}>{l.text}</Body>
        </Row>
      ))}
    </Card>
  );
}
