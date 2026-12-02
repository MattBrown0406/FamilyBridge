import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Pill, Row, Small, TextCol } from '@/components/ui';
import { dayKey, fmtDay } from '@/lib/dates';
import { journeySteps } from '@/store/careMap';
import { colors, space } from '@/theme';
import type { FamilyCare } from '@/types';

/** The family's path through care — intervention, treatment, sober living, IOP… — oldest first. */
export function CareJourney({ care }: { care: FamilyCare }) {
  const { t } = useTranslation('careTeam');
  // Ongoing care, plus the ended care an SOS session with that practice later took over.
  const steps = journeySteps(care.links);
  if (!steps.length) return null;
  const org = (id: string) => care.orgs.find((o) => o.id === id);
  return (
    <View style={{ gap: 0 }}>
      {steps.map((l, i) => {
        const o = org(l.orgId);
        const current = l.current;
        const state = current ? 'current' : l.endedBy === 'practice' ? 'completed' : l.endedBy === 'handoff' ? 'handedOff' : 'disconnected';
        const color = current ? colors.bridge : state === 'completed' ? colors.sage : colors.muted;
        return (
          <Row key={l.id} style={{ alignItems: 'stretch', gap: space(3) }}>
            <View style={{ alignItems: 'center', width: 16 }}>
              <View style={{ width: 14, height: 14, borderRadius: 7, backgroundColor: current ? color : colors.card, borderWidth: 3, borderColor: color, marginTop: 3 }} />
              {i < steps.length - 1 ? <View style={{ flex: 1, width: 2, backgroundColor: colors.line }} /> : null}
            </View>
            <View style={{ flex: 1, gap: 3, paddingBottom: space(4) }}>
              <Row wrap style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                <TextCol><Small style={{ fontWeight: '800', color: colors.ink, fontSize: 15 }}>{o?.brandName || o?.name || t('unknownPractice')}</Small></TextCol>
                <Pill text={t(`journey.${state}`)} color={color} />
              </Row>
              <Small>
                {t(`kinds.${o?.kind ?? 'other'}`)} · {fmtDay(dayKey(new Date(l.createdAt)))} – {l.endedAt ? fmtDay(dayKey(new Date(l.endedAt))) : t('journey.now')}
              </Small>
              {l.endNote ? <Small style={{ color: colors.ink }}>“{l.endNote}”</Small> : null}
            </View>
          </Row>
        );
      })}
    </View>
  );
}
