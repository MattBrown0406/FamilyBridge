import { useEffect, useRef, useState } from 'react';
import { Platform, ScrollView, type ScrollViewInstance, StyleSheet, Text, View } from 'react-native';
import { colors, radius } from '@/theme';
import { ChoicePressable } from '@/components/ChoicePressable';
import { revealOffset, type TabSpot } from '@/lib/revealTab';

/** A mouse (or trackpad) is what this browser is used with. Never on a phone app; a phone's browser answers no. */
const finePointer = () => Platform.OS === 'web' && typeof window !== 'undefined' && !!window.matchMedia?.('(pointer: fine)').matches;

/** Whether the tabs wrap onto more lines (a mouse can't swipe a row sideways); follows a tablet's mouse coming and going. */
function useWrapped(): boolean {
  const [wrapped, setWrapped] = useState(finePointer);
  useEffect(() => {
    if (Platform.OS !== 'web' || typeof window === 'undefined' || !window.matchMedia) return;
    const q = window.matchMedia('(pointer: fine)');
    const on = () => setWrapped(q.matches);
    q.addEventListener?.('change', on);
    return () => q.removeEventListener?.('change', on);
  }, []);
  return wrapped;
}

/** Horizontal section switcher; badges show counts that need attention. */
export function Segmented<T extends string>({ options, value, onChange, labels, badges }: {
  options: readonly T[];
  value: T;
  onChange: (v: T) => void;
  labels: Record<T, string>;
  badges?: Partial<Record<T, number>>;
}) {
  // The website's demo is a phone-sized frame used with a mouse, which can't swipe a row sideways, and a tab the
  // tour opens may be one that starts out of sight: there the tabs wrap onto more lines instead. The same on any
  // computer: a family's file has 13 tabs, and in a row the last ones (Tasks, Messages, Notes, Sessions) couldn't be
  // reached with a mouse at all.
  const mouse = useWrapped();
  const wrapped = process.env.EXPO_PUBLIC_DEMO_SITE === '1' || mouse;

  // In a row (a phone, a tablet): the chosen tab is brought into view when the row first shows (a file opened from
  // Messages starts on a tab that is off to the right) and whenever the choice changes.
  const row = useRef<ScrollViewInstance>(null);
  const spots = useRef(new Map<string, TabSpot>());
  const seen = useRef({ width: 0, scrolled: 0 });
  const shownFor = useRef<string | null>(null);
  const reveal = (animated: boolean) => {
    const spot = spots.current.get(value);
    if (!spot || !seen.current.width) return;
    shownFor.current = value;
    // The row's content ends where its last measured tab ends.
    let contentEnd = 0;
    for (const t of spots.current.values()) contentEnd = Math.max(contentEnd, t.x + t.width);
    const x = revealOffset(spot, seen.current.scrolled, seen.current.width, undefined, contentEnd);
    if (x === null) return;
    seen.current.scrolled = x;
    row.current?.scrollTo({ x, animated });
  };
  // The first time, once the row and the tab have been measured (below), without the slide.
  const measured = () => {
    if (shownFor.current !== value) reveal(shownFor.current !== null);
  };
  const placed = (o: string, at: { x: number; width: number }, chosen: boolean) => {
    spots.current.set(o, { x: at.x, width: at.width });
    if (chosen) measured();
  };
  useEffect(() => {
    if (!wrapped && shownFor.current !== null) reveal(true);
    // Only the choice moves the row: `reveal` reads the rest as it is now.
  }, [value, wrapped]);

  const tabs = options.map((o) => {
    const on = o === value;
    const b = badges?.[o] ?? 0;
    return (
      <ChoicePressable key={o} accessibilityRole="tab" aria-selected={on} onPress={() => onChange(o)} onLayout={wrapped ? undefined : (e) => placed(o, e.nativeEvent.layout, on)} style={[styles.seg, on && styles.segOn, on && { backgroundColor: colors.bridgeDeep, borderColor: colors.bridgeDeep }]}>
        <Text style={[styles.text, on && styles.textOn]}>{labels[o]}</Text>
        {b > 0 ? (
          <View style={[styles.badge, on && { backgroundColor: '#fff' }]}>
            <Text style={[styles.badgeText, on && { color: colors.bridgeDeep }]}>{b}</Text>
          </View>
        ) : null}
      </ChoicePressable>
    );
  });
  if (wrapped) return <View role="tablist" style={[styles.row, styles.wrap]}>{tabs}</View>;
  return (
    <ScrollView
      ref={row}
      role="tablist"
      horizontal
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}
      onLayout={(e) => {
        seen.current.width = e.nativeEvent.layout.width;
        measured();
      }}
      onScroll={(e) => {
        seen.current.scrolled = e.nativeEvent.contentOffset.x;
      }}
      scrollEventThrottle={64}
    >
      {tabs}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  row: { gap: 6, paddingVertical: 2 },
  wrap: { flexDirection: 'row', flexWrap: 'wrap' },
  seg: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 8, borderRadius: radius.pill, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line },
  segOn: { backgroundColor: colors.bridgeDeep, borderColor: colors.bridgeDeep },
  text: { fontWeight: '700', color: colors.ink, fontSize: 13 },
  textOn: { color: '#fff' },
  badge: { minWidth: 18, minHeight: 18, borderRadius: 9, backgroundColor: colors.coralDeep, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 5 },
  badgeText: { color: '#fff', fontSize: 11, fontWeight: '800' },
});
