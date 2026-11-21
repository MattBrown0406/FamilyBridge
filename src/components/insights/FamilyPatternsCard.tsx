import { Ionicons } from '@expo/vector-icons';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Body, Card, type IconName, Row, Section, Small } from '@/components/ui';
import { fmtDay } from '@/lib/dates';
import { familyPatterns, type FamilyPattern } from '@/lib/familyPatterns';
import { familyMembers, recoveryMember } from '@/lib/scores';
import i18n from '@/i18n';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { FamilyState } from '@/types';

/** The helpers whose logs count: everyone in the family but the person in recovery and any professional entry. */
export function patternHelperIds(state: FamilyState): string[] {
  return familyMembers(state).filter((m) => m.role !== 'recovery' && m.role !== 'professional').map((m) => m.id);
}

const cap = (s: string) => (s ? s[0].toUpperCase() + s.slice(1) : s);

/** One pattern in the person's language: what was seen, and a suggestion. */
export function patternText(t: TFunction, p: FamilyPattern, nameOf: (id: string) => string, loved: string | null): { icon: IconName; text: string; tip: string } {
  switch (p.kind) {
    case 'askedAround': {
      const after = p.hours < 24 ? t('insights:patterns.hoursAfter', { count: p.hours }) : t('insights:patterns.daysAfter', { count: Math.round(p.hours / 24) });
      const text = t('insights:patterns.askedAround', { second: nameOf(p.secondId), first: nameOf(p.firstId), what: t(`insights:patterns.what.${p.askKind}`), after }) + t('insights:patterns.askedAroundTimes', { count: p.times });
      return { icon: 'swap-horizontal', text, tip: t('insights:patterns.askedAroundTip') };
    }
    case 'sharedSign':
      return { icon: 'eye', text: t('insights:patterns.sharedSign', { count: p.memberIds.length, sign: p.sign }), tip: loved ? t('insights:patterns.sharedSignTip', { name: loved }) : t('insights:patterns.sharedSignTipOther') };
    case 'helpMentioned':
      return { icon: 'hand-left', text: t('insights:patterns.helpMentioned', { count: p.times, name: loved ?? t('insights:lovedOne'), day: fmtDay(p.lastDay) }), tip: t('insights:patterns.helpMentionedTip') };
    case 'calmerBy':
      return {
        icon: 'leaf',
        text: t('insights:patterns.calmerBy', { best: t(`insights:patterns.channel.${p.best}`), worstCap: cap(t(`insights:patterns.channel.${p.worst}`)), bestCalm: p.bestCalm, bestOf: p.bestOf, worstCalm: p.worstCalm, worstOf: p.worstOf }),
        tip: t('insights:patterns.calmerByTip'),
      };
  }
}

/** Patterns across the family, on Family Insights (helpers only; the screen already keeps the person in recovery out). */
export function FamilyPatternsCard() {
  const { t } = useTranslation('insights');
  const { state } = useFamily();
  const loved = recoveryMember(state);
  const members = familyMembers(state);
  const nameOf = (id: string) => members.find((m) => m.id === id)?.name ?? t('patterns.someone');
  const found = familyPatterns({ asks: state.asks, observations: state.observations, conversations: state.conversations, helperIds: patternHelperIds(state) });
  return (
    <Section title={t('patterns.title')}>
      <Small>{loved ? t('patterns.why', { name: loved.name }) : t('patterns.whyOther')}</Small>
      {found.length ? (
        found.map((p, i) => {
          const x = patternText(t, p, nameOf, loved?.name ?? null);
          return (
            <Card key={`${p.kind}-${i}`} style={{ gap: space(1.5) }}>
              <Row style={{ alignItems: 'flex-start', gap: space(2) }}>
                <Ionicons name={x.icon} size={18} color={colors.plum} style={{ marginTop: 2 }} />
                <View style={{ flex: 1, gap: 4 }}>
                  <Body style={{ fontWeight: '700' }}>{x.text}</Body>
                  <Small style={{ color: colors.ink }}>{x.tip}</Small>
                </View>
              </Row>
            </Card>
          );
        })
      ) : (
        <Small>{t('patterns.none')}</Small>
      )}
    </Section>
  );
}

/** The same patterns, in English, for the AI Coach's picture of the family (helpers only), so its advice fits them. */
export function patternsForCoach(state: FamilyState): string | null {
  const found = familyPatterns({ asks: state.asks, observations: state.observations, conversations: state.conversations, helperIds: patternHelperIds(state) });
  if (!found.length) return null;
  const en = i18n.getFixedT('en');
  const members = familyMembers(state);
  const loved = recoveryMember(state);
  const nameOf = (id: string) => members.find((m) => m.id === id)?.name ?? 'Someone';
  return `Patterns in what our family logged: ${found.map((p) => patternText(en, p, nameOf, loved?.name ?? null).text).join(' ')}`;
}
