import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Body, Card, type IconName, Pill, Small, TextCol } from '@/components/ui';
import { colors, radius, space, textColor } from '@/theme';

/**
 * A section of a hub that summarizes what is there and opens its full screen (Our plan's sections, What's going on's
 * cards). The whole card opens it; "Open" says so.
 */
export function HubCard({ href, icon, color, title, sub, tint, badge, badgeColor }: { href: Href; icon: IconName; color: string; title: string; sub?: string; tint?: string; badge?: string; badgeColor?: string }) {
  const { t } = useTranslation('hubs');
  return (
    <Pressable accessibilityRole="button" accessibilityHint={t('open')} onPress={() => router.push(href)} style={({ pressed }) => ({ opacity: pressed ? 0.8 : 1 })}>
      <Card tint={tint} style={{ flexDirection: 'row', alignItems: 'center', gap: space(3) }}>
        {/* What wraps is this group (the picture, the words, a tag). "Open" stays beside it: in the wrapping row
            itself it dropped to a line of its own under the picture (Easy view, Spanish). */}
        <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', rowGap: 6, alignItems: 'center', gap: space(3) }}>
          <View style={[styles.icon, { backgroundColor: `${color}1C` }]}>
            <Ionicons name={icon} size={20} color={color} />
          </View>
          <TextCol style={{ gap: 2 }}>
            <Body style={{ fontWeight: '800' }}>{title}</Body>
            {sub ? <Small>{sub}</Small> : null}
          </TextCol>
          {badge ? <Pill text={badge} color={badgeColor ?? colors.sunrise} /> : null}
        </View>
        <Text style={[styles.open, { color: textColor(colors.bridge) }]}>{t('open')}</Text>
      </Card>
    </Pressable>
  );
}

/** A tile like the Tools tab's (ToolTile), for a hub entry that isn't a Tools entry (Plan a talk, How did it go?…). */
export function HubTile({ href, icon, color, title, blurb }: { href: Href; icon: IconName; color: string; title: string; blurb?: string }) {
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push(href)} style={({ pressed }) => [styles.tile, { opacity: pressed ? 0.75 : 1 }]}>
      <View style={[styles.tileIcon, { backgroundColor: `${color}1C` }]}>
        <Ionicons name={icon} size={22} color={color} />
      </View>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.title}>{title}</Text>
        {blurb ? <Text style={styles.blurb}>{blurb}</Text> : null}
      </View>
      <Ionicons name="chevron-forward" size={18} color={colors.muted} />
    </Pressable>
  );
}

/**
 * What doesn't fit the stage, one tap away ("More of the plan", "Everything else"). Folded, never removed: the count
 * says how much is inside.
 */
export function Fold({ title, children }: { title: string; children: ReactNode }) {
  const { t } = useTranslation('hubs');
  const [open, setOpen] = useState(false);
  return (
    <View style={{ marginTop: space(4), gap: space(3) }}>
      <Pressable accessibilityRole="button" aria-expanded={open} onPress={() => setOpen(!open)} style={({ pressed }) => [styles.fold, { opacity: pressed ? 0.75 : 1 }]}>
        <Ionicons name={open ? 'chevron-up' : 'chevron-down'} size={18} color={colors.bridgeDeep} />
        <Text style={[styles.foldText, { color: colors.bridgeDeep }]}>{open ? t('showLess') : title}</Text>
      </Pressable>
      {open ? children : null}
    </View>
  );
}

const styles = StyleSheet.create({
  icon: { width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  open: { fontSize: 13, fontWeight: '700' },
  tile: { flexDirection: 'row', alignItems: 'center', gap: space(3), backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: space(3.5) },
  tileIcon: { width: 44, height: 44, borderRadius: 13, alignItems: 'center', justifyContent: 'center' },
  title: { fontSize: 15, fontWeight: '700', color: colors.ink },
  blurb: { fontSize: 13, color: colors.muted },
  fold: { flexDirection: 'row', alignItems: 'center', gap: space(2), paddingVertical: space(3), paddingHorizontal: space(4), borderRadius: radius.pill, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card, alignSelf: 'flex-start' },
  foldText: { fontSize: 14, fontWeight: '700' },
});
