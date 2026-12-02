import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { callNumber } from '@/components/callNumber';
import { Avatar, Body, Button, Card, H2, type IconName, Pill, Row, Small, TextCol } from '@/components/ui';
import { fmtDayYear } from '@/lib/dates';
import { kitStatus, type KitStatus } from '@/lib/safety';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';
import type { Situation } from '@/types';

/** "What's happening right now?" icons. */
export const SITUATION_ICON: Record<Situation, IconName> = {
  unresponsive: 'pulse',
  suicide: 'heart-dislike',
  angry: 'warning',
  intoxicated: 'wine',
  money: 'cash',
  found: 'search',
  missing: 'help-circle',
  lying: 'chatbox-ellipses',
  usingAgain: 'refresh-circle',
  refusesHelp: 'hand-right',
  wantsHelp: 'sunny',
  leavingTreatment: 'exit',
};

export type EmergencyLine = 'call911' | 'call988' | 'samhsa' | 'dv' | 'poison';
const LINES: Record<EmergencyLine, { url: string; icon: IconName; color: string }> = {
  // Deep fills: white text (and the subtitle) on them is AA readable.
  call911: { url: 'tel:911', icon: 'call', color: colors.coralDeep },
  call988: { url: 'tel:988', icon: 'chatbubble-ellipses', color: colors.plum },
  samhsa: { url: 'tel:18006624357', icon: 'medkit', color: colors.bridge },
  dv: { url: 'tel:18007997233', icon: 'shield', color: colors.sunriseDeep },
  poison: { url: 'tel:18002221222', icon: 'alert-circle', color: colors.sunriseDeep },
};

/** Big one-tap emergency lines (the same ones as Crisis & Safety). */
export function EmergencyButtons({ lines }: { lines: EmergencyLine[] }) {
  const { t } = useTranslation('crisis');
  return (
    <View style={{ gap: space(2) }}>
      {lines.map((id) => (
        <Pressable key={id} accessibilityRole="button" onPress={() => callNumber(LINES[id].url)}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(3), backgroundColor: LINES[id].color, borderRadius: radius.md, padding: space(4) }}>
            <Ionicons name={LINES[id].icon} size={24} color="#fff" />
            <View style={{ flex: 1 }}>
              <Text style={{ color: '#fff', fontWeight: '800', fontSize: 17 }}>{t(`lines.${id}.title`)}</Text>
              <Text style={{ color: 'rgba(255,255,255,0.9)', fontSize: 13 }}>{t(`lines.${id}.sub`)}</Text>
            </View>
            <Ionicons name="chevron-forward" size={20} color="#fff" />
          </View>
        </Pressable>
      ))}
    </View>
  );
}

const OVERDOSE_STEPS = ['check', 'call', 'naloxone', 'breathing', 'secondDose', 'stay'] as const;
/** What to do for a suspected opioid overdose (the Crisis & Safety steps). */
export function OverdoseSteps() {
  const { t } = useTranslation('crisis');
  return (
    <Card style={{ gap: 10 }}>
      <H2 style={{ fontSize: 17 }}>{t('overdose.title')}</H2>
      <Small>{t('overdose.signs')}</Small>
      {OVERDOSE_STEPS.map((step, i) => (
        <View key={step} style={{ flexDirection: 'row', gap: 10 }}>
          <H2 style={{ color: colors.coralDeep, fontSize: 15, width: 18 }}>{i + 1}</H2>
          <Body style={{ flex: 1 }}>{t(`overdose.steps.${step}`)}</Body>
        </View>
      ))}
      <Small>{t('overdose.goodSamaritan')}</Small>
    </Card>
  );
}

export const KIT_STATUS_COLOR: Record<KitStatus, string> = { ok: colors.sage, expiring: colors.sunrise, expired: colors.coral, noDate: colors.muted };

/** Where the family's naloxone is, who has it, and whether it's still good. */
export function NaloxoneWhere({ showManage = true }: { showManage?: boolean }) {
  const { t } = useTranslation('safety');
  const { state, member } = useFamily();
  const kits = state.naloxoneKits;
  return (
    <Card tint={colors.sageSoft} style={{ gap: space(2.5) }}>
      <Row>
        <Ionicons name="medkit" size={20} color={colors.sage} />
        <H2 style={{ flex: 1, fontSize: 17 }}>{t('naloxone.whereTitle')}</H2>
      </Row>
      {kits.length ? (
        kits.map((k) => {
          const status = kitStatus(k);
          const holder = k.holderId ? member(k.holderId) : undefined;
          return (
            <Row wrap key={k.id} style={{ alignItems: 'flex-start' }}>
              {holder ? <Avatar member={holder} size={26} /> : <Ionicons name="location" size={22} color={colors.sage} />}
              <TextCol style={{ gap: 2 }}>
                <Body style={{ fontWeight: '700' }}>{k.location || t('naloxone.noLocation')}</Body>
                <Small>{holder ? t('naloxone.heldBy', { name: holder.name }) : t('naloxone.noHolder')}</Small>
              </TextCol>
              <Pill text={status === 'noDate' ? t('naloxone.status.noDate') : t(`naloxone.status.${status}`, { day: fmtDayYear(k.expiresOn!) })} color={KIT_STATUS_COLOR[status]} />
            </Row>
          );
        })
      ) : (
        <Body>{t('naloxone.noneYet')}</Body>
      )}
      {showManage ? <Button small kind="secondary" icon="add-circle" title={kits.length ? t('naloxone.manage') : t('naloxone.addFirst')} onPress={() => router.push('/tools/naloxone')} /> : null}
    </Card>
  );
}
