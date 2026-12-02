import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { useTogether } from '@/components/together/useTogether';
import { Body, Card, H2, type IconName, Pill, Row, Section, Small, TextCol } from '@/components/ui';
import { familyShifts, type Shift, type ShiftKey, type Trajectory } from '@/lib/shifts';
import { useFamily } from '@/store/FamilyStore';
import { colors, space, textColor } from '@/theme';

const ICON: Record<ShiftKey, IconName> = {
  meetingsDown: 'people', meetingsUp: 'people', checkInsStopped: 'heart-dislike', moodDown: 'sad', moodUp: 'happy',
  stressUp: 'pulse', stressDown: 'pulse', cravingUp: 'flame', cravingDown: 'flame', dosesDown: 'medical', dosesUp: 'medical',
  missedAppointments: 'calendar', boundariesSlipping: 'shield', boundariesHolding: 'shield-checkmark', moneyUp: 'wallet', familyQuiet: 'chatbubbles',
};
const PERCENT: ShiftKey[] = ['dosesDown', 'dosesUp'];
const TRAJECTORY_COLOR: Record<Trajectory, string> = { improving: colors.sage, steady: colors.bridge, softening: colors.sunrise, slipping: colors.coral, unknown: colors.muted };
/** A count as people say it: "3", "2.5". */
const plain = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));

/**
 * What changed lately: the last two weeks next to the four before, from what the family already logs. Plain
 * arithmetic, no AI, free for every family. Helpers only: the person in recovery never sees it.
 */
export function ShiftsCard() {
  const { t } = useTranslation('shifts');
  const { state, me } = useFamily();
  const { lovedName } = useTogether();
  if (me.role === 'recovery' || me.role === 'professional') return null;
  const report = familyShifts(state);
  const tint = TRAJECTORY_COLOR[report.trajectory];
  const numbers = (s: Shift) => (PERCENT.includes(s.key) ? { from: `${Math.round(s.from)}%`, to: `${Math.round(s.to)}%` } : { from: plain(s.from), to: plain(s.to) });

  return (
    <Section title={t('title')}>
      <Card style={{ gap: space(2) }}>
        <Row wrap style={{ justifyContent: 'space-between' }}>
          <TextCol><H2 style={{ fontSize: 16 }}>{t(`trajectory.${report.trajectory}.title`)}</H2></TextCol>
          <Pill text={t(`trajectory.${report.trajectory}.pill`)} color={tint} />
        </Row>
        <Small style={{ color: colors.ink }}>{t(`trajectory.${report.trajectory}.body`, { name: lovedName })}</Small>
      </Card>
      {report.shifts.map((s) => {
        const color = s.tone === 'better' ? colors.sage : s.size === 'notable' ? colors.coral : colors.sunrise;
        return (
          <Card key={s.key} style={{ gap: space(1.5) }}>
            <Row wrap style={{ alignItems: 'flex-start' }}>
              <Ionicons name={ICON[s.key]} size={20} color={color} />
              <TextCol style={{ gap: 2 }}>
                <Body style={{ fontWeight: '700' }}>{t(`items.${s.key}.title`, { name: lovedName })}</Body>
                <Small style={{ color: colors.ink }}>{t(`items.${s.key}.detail`, { name: lovedName, ...numbers(s) })}</Small>
              </TextCol>
              <Pill text={t(`size.${s.tone === 'better' ? 'better' : s.size}`)} color={color} />
            </Row>
            <Small style={{ color: textColor(colors.plum) }}>{t(`items.${s.key}.prompt`, { name: lovedName })}</Small>
          </Card>
        );
      })}
      <Small>{t('how')}</Small>
    </Section>
  );
}
