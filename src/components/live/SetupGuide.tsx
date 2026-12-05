import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { Body, Card, Label, Row, Small } from '@/components/ui';
import { colors, space } from '@/theme';

/** Opened by itself the first time Live Coaching is opened on this device; after that, a tap away. */
const SEEN_KEY = 'familybridge:liveGuideSeen';

const list = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []);

/** What to expect: the earbud line (second) only where cues can be spoken. */
const expect = (items: string[], ear: string | null) => (ear ? [...items.slice(0, 1), ear, ...items.slice(1)] : items);

function Steps({ title, items, numbered = true }: { title: string; items: string[]; numbered?: boolean }) {
  return (
    <View style={{ gap: space(2) }}>
      <Label>{title}</Label>
      {items.map((item, i) => (
        // One item for VoiceOver ("1. Put your earbuds in…"), not the number and the step apart; a bullet isn't read.
        <View key={i} accessible accessibilityLabel={numbered ? `${i + 1}. ${item}` : item}>
          <Row style={{ alignItems: 'flex-start', gap: space(2) }}>
            <Body style={{ width: 20, color: colors.plumDeep, fontWeight: '800' }}>{numbered ? `${i + 1}` : '•'}</Body>
            <Body style={{ flex: 1 }}>{item}</Body>
          </Row>
        </View>
      ))}
    </View>
  );
}

/**
 * "How to set it up" on Live Coaching: the steps for the conversation chosen (in person, or a phone call on speaker),
 * the earbuds (where cues can be spoken), and what to expect once it's listening.
 */
export function LiveSetupGuide({ setting, earbuds }: { setting: 'phone' | 'in_person'; earbuds: boolean }) {
  const { t } = useTranslation('live');
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let on = true;
    AsyncStorage.getItem(SEEN_KEY)
      .then((v) => {
        if (!on || v === 'yes') return;
        setOpen(true);
        AsyncStorage.setItem(SEEN_KEY, 'yes').catch(() => {});
      })
      .catch(() => {});
    return () => {
      on = false;
    };
  }, []);
  return (
    <Card tint={colors.plumSoft} style={{ gap: space(3) }}>
      <Pressable accessibilityRole="button" aria-expanded={open} onPress={() => setOpen(!open)}>
        <Row style={{ justifyContent: 'space-between', gap: space(2) }}>
          <Row style={{ flex: 1, gap: space(2) }}>
            <Ionicons name="help-circle" size={22} color={colors.plum} />
            <Body style={{ flex: 1, fontWeight: '800' }}>{t('guide.title')}</Body>
          </Row>
          <Row style={{ gap: 4 }}>
            <Small style={{ color: colors.plumDeep, fontWeight: '700' }}>{open ? t('guide.hide') : t('guide.show')}</Small>
            <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.plum} />
          </Row>
        </Row>
      </Pressable>
      {open ? (
        <View style={{ gap: space(4) }}>
          <Steps title={t(`guide.${setting}.title`)} items={list(t(`guide.${setting}.steps`, { returnObjects: true }))} />
          {earbuds ? (
            <View style={{ gap: space(2) }}>
              <Steps title={t('guide.ear.title')} items={list(t('guide.ear.steps', { returnObjects: true }))} />
              <Small style={{ color: colors.ink }}>{t('guide.ear.wired')}</Small>
            </View>
          ) : null}
          <Steps title={t('guide.expect.title')} items={expect(list(t('guide.expect.items', { returnObjects: true })), earbuds ? t('guide.expect.earItem') : null)} numbered={false} />
        </View>
      ) : null}
    </Card>
  );
}
