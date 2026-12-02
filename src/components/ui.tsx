import { Ionicons } from '@expo/vector-icons';
import { useEffect, useRef, type ComponentProps, type ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type TextInputProps,
  type ViewStyle,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space, textColor, type } from '@/theme';
import type { Member } from '@/types';
import { ChoicePressable } from '@/components/ChoicePressable';
import { useEasyView } from '@/components/EasyView';
import { easyText, TEXT_COLUMN_LEAD, textColumnBasis } from '@/lib/easyView';
import { unsplitParts } from '@/lib/unsplit';

/**
 * Easy view makes text bigger everywhere these pieces are used, from one value (useEasyView().scale), on top of the
 * phone's own text size (React Native's Text follows it; nothing here caps it). Never smaller: off, nothing changes.
 */
function useGrow() {
  const { scale } = useEasyView();
  return (...styles: StyleProp<any>[]) => (scale > 1 ? easyText(StyleSheet.flatten(styles), scale) : null);
}

export type IconName = ComponentProps<typeof Ionicons>['name'];

/** How near the end of a conversation still counts as being at the end. */
const END_SLACK = 160;

/**
 * endKey: a conversation at the bottom of the screen. It opens at the end, and goes back there when this changes.
 * followKey: its message count. A new message moves the screen only for someone already at the end, not one reading back.
 */
export function Screen({ children, scroll = true, pad = true, endKey, followKey }: { children: ReactNode; scroll?: boolean; pad?: boolean; endKey?: string | number; followKey?: number }) {
  const body = pad ? <View style={s.pad}>{children}</View> : children;
  const scroller = useRef<any>(null);
  const toEnd = useRef(false);
  useEffect(() => {
    if (endKey === undefined) return;
    toEnd.current = true;
    scroller.current?.scrollToEnd?.({ animated: false });
  }, [endKey]);
  const atEnd = useRef(true);
  useEffect(() => {
    if (endKey === undefined || followKey === undefined || !atEnd.current) return;
    toEnd.current = true;
    scroller.current?.scrollToEnd?.({ animated: false });
  }, [followKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <SafeAreaView style={s.screen} edges={['left', 'right']}>
      {scroll ? (
        <KeyboardAwareScrollView
          ref={scroller}
          contentContainerStyle={s.scrollContent}
          keyboardShouldPersistTaps="handled"
          bottomOffset={24}
          scrollEventThrottle={100}
          onScroll={({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }: any) => {
            atEnd.current = contentSize.height - contentOffset.y - layoutMeasurement.height < END_SLACK;
          }}
          onContentSizeChange={() => {
            if (!toEnd.current) return;
            toEnd.current = false;
            scroller.current?.scrollToEnd?.({ animated: false });
          }}
        >
          <View style={s.maxWidth}>{body}</View>
        </KeyboardAwareScrollView>
      ) : (
        <View style={[s.maxWidth, { flex: 1 }]}>{body}</View>
      )}
    </SafeAreaView>
  );
}

export function Card({ children, style, tint }: { children: ReactNode; style?: StyleProp<ViewStyle>; tint?: string }) {
  return <View style={[s.card, tint ? { backgroundColor: tint, borderColor: 'transparent' } : null, style]}>{children}</View>;
}

export function H1({ children }: { children: ReactNode }) {
  const grow = useGrow();
  return <Text style={[type.h1, grow(type.h1)]}>{children}</Text>;
}
export function H2({ children, style }: { children: ReactNode; style?: object }) {
  const grow = useGrow();
  return <Text style={[type.h2, style, grow(type.h2, style)]}>{children}</Text>;
}
export function Body({ children, style, numberOfLines }: { children: ReactNode; style?: object; numberOfLines?: number }) {
  const grow = useGrow();
  return (
    <Text style={[type.body, style, grow(type.body, style)]} numberOfLines={numberOfLines}>
      {children}
    </Text>
  );
}
export function Small({ children, style, numberOfLines }: { children: ReactNode; style?: object; numberOfLines?: number }) {
  const grow = useGrow();
  return (
    <Text style={[type.small, style, grow(type.small, style)]} numberOfLines={numberOfLines}>
      {children}
    </Text>
  );
}
export function Label({ children, style }: { children: ReactNode; style?: object }) {
  const grow = useGrow();
  return <Text style={[type.label, style, grow(type.label, style)]}>{children}</Text>;
}

export function Section({ title, action, children }: { title: string; action?: ReactNode; children: ReactNode }) {
  return (
    <View style={{ marginTop: space(6) }}>
      <View style={s.sectionHead}>
        <Label>{title}</Label>
        {action}
      </View>
      <View style={{ gap: space(3) }}>{children}</View>
    </View>
  );
}

type BtnKind = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success';
export function Button({
  title,
  onPress,
  kind = 'primary',
  icon,
  small,
  disabled,
  style,
  accessibilityLabel,
}: {
  title: string;
  onPress: () => void;
  kind?: BtnKind;
  icon?: IconName;
  small?: boolean;
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
  /** What a screen reader says when the title alone doesn't (a bare "+" or "−"). */
  accessibilityLabel?: string;
}) {
  const palette: Record<BtnKind, { bg: string; fg: string; text?: string; border?: string }> = {
    // text: the label's color where it differs from the icon's (the deep variant, so it is readable).
    primary: { bg: colors.bridge, fg: '#fff' },
    secondary: { bg: colors.card, fg: colors.bridgeDeep, border: colors.line },
    ghost: { bg: 'transparent', fg: colors.bridge },
    danger: { bg: colors.coralSoft, fg: colors.coral, text: colors.coralDeep },
    success: { bg: colors.sageSoft, fg: colors.sage, text: colors.sageDeep },
  };
  const p = palette[kind];
  const grow = useGrow();
  const { on: easy } = useEasyView();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        s.btn,
        small && s.btnSmall,
        // Easy view: bigger to tap (never smaller than a screen asked for).
        easy && { minHeight: small ? 48 : 56 },
        { backgroundColor: p.bg, borderColor: p.border ?? 'transparent', opacity: disabled ? 0.4 : pressed ? 0.8 : 1 },
        style,
      ]}
    >
      {icon ? <Ionicons name={icon} size={(small ? 15 : 18) * (easy ? 1.25 : 1)} color={p.fg} /> : null}
      <Text style={[s.btnText, small && { fontSize: 13 }, grow(s.btnText, small && { fontSize: 13 }), { color: p.text ?? p.fg }]}>{title}</Text>
    </Pressable>
  );
}

export function IconButton({ icon, onPress, color = colors.bridge, label }: { icon: IconName; onPress: () => void; color?: string; label: string }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} hitSlop={10} style={({ pressed }) => [s.iconBtn, { opacity: pressed ? 0.6 : 1 }]}>
      <Ionicons name={icon} size={22} color={color} />
    </Pressable>
  );
}

export function Pill({ text, color = colors.bridge, bg, icon }: { text: string; color?: string; bg?: string; icon?: IconName }) {
  const grow = useGrow();
  return (
    <View style={[s.pill, { backgroundColor: bg ?? `${color}1A` }]}>
      {icon ? <Ionicons name={icon} size={12} color={color} /> : null}
      <Text style={[s.pillText, grow(s.pillText), { color: textColor(color) }]}>{text}</Text>
    </View>
  );
}

/**
 * A link, an email address or a code that is too long for its line: on the web it breaks only after a "/", "@" or
 * "." (each part stays whole), never in the middle of a code or a name ("…/connect/HARB" then "OR24"). Goes inside a
 * Text; copied or selected, it is still the one unbroken string. A phone's own line breaking is left as it is.
 */
const NO_BREAK = Platform.OS === 'web' ? ({ whiteSpace: 'nowrap' } as object) : null;
export function Unsplit({ text }: { text: string }) {
  return (
    <>
      {unsplitParts(text).map((part, i) => (
        <Text key={i} style={NO_BREAK}>
          {part}
        </Text>
      ))}
    </>
  );
}

export function Chips<T extends string>({ options, value, onChange, labels, disabled }: { options: readonly T[]; value: T | null; onChange: (v: T) => void; labels?: Partial<Record<T, string>>; disabled?: boolean }) {
  const grow = useGrow();
  const { on: easy } = useEasyView();
  return (
    <View role="radiogroup" style={[s.chips, disabled && { opacity: 0.5 }]}>
      {options.map((o) => {
        const on = o === value;
        return (
          <ChoicePressable key={o} accessibilityRole="radio" aria-checked={on} aria-disabled={!!disabled} disabled={disabled} onPress={() => onChange(o)} style={[s.chip, easy && s.chipEasy, on && s.chipOn, on && { backgroundColor: colors.bridge, borderColor: colors.bridge }]}>
            <Text style={[s.chipText, grow(s.chipText), on && { color: '#fff' }]}>{labels?.[o] ?? o}</Text>
          </ChoicePressable>
        );
      })}
    </View>
  );
}

export function MultiChips<T extends string>({ options, values, onToggle, labels }: { options: readonly T[]; values: readonly T[]; onToggle: (v: T) => void; labels?: Partial<Record<T, string>> }) {
  const grow = useGrow();
  const { on: easy } = useEasyView();
  return (
    <View style={s.chips}>
      {options.map((o) => {
        const on = values.includes(o);
        return (
          <ChoicePressable key={o} accessibilityRole="checkbox" aria-checked={on} onPress={() => onToggle(o)} style={[s.chip, easy && s.chipEasy, on && s.chipOn, on && { backgroundColor: colors.bridge, borderColor: colors.bridge }]}>
            <Text style={[s.chipText, grow(s.chipText), on && { color: '#fff' }]}>{labels?.[o] ?? o}</Text>
          </ChoicePressable>
        );
      })}
    </View>
  );
}

export function Field({ label, ...props }: TextInputProps & { label?: string }) {
  const grow = useGrow();
  return (
    <View style={{ gap: space(1.5) }}>
      {label ? <Label>{label}</Label> : null}
      <TextInput placeholderTextColor="#9AA5B1" {...props} accessibilityLabel={props.accessibilityLabel ?? label} style={[s.input, props.multiline && { minHeight: 80, textAlignVertical: 'top' }, props.style, grow(s.input, props.style)]} />
    </View>
  );
}

/** The member's color as the circle (its deep shade where it has one, so the white initial is AA readable). */
export function Avatar({ member, size = 34 }: { member?: Member; size?: number }) {
  const initial = member?.name?.[0]?.toUpperCase() ?? '?';
  return (
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: textColor(member?.color ?? colors.muted), alignItems: 'center', justifyContent: 'center' }}>
      <Text style={{ color: '#fff', fontWeight: '800', fontSize: size * 0.42 }}>{initial}</Text>
    </View>
  );
}

export function Progress({ value, color = colors.bridge, height = 8 }: { value: number; color?: string; height?: number }) {
  const v = Math.max(0, Math.min(1, value));
  return (
    <View style={{ height, borderRadius: height, backgroundColor: colors.line, overflow: 'hidden' }}>
      <View style={{ width: `${v * 100}%`, height: '100%', backgroundColor: color, borderRadius: height }} />
    </View>
  );
}

export function Empty({ icon, title, body }: { icon: IconName; title: string; body: string }) {
  return (
    <Card style={{ alignItems: 'center', paddingVertical: space(8), gap: space(2) }}>
      <Ionicons name={icon} size={30} color={colors.muted} />
      <H2>{title}</H2>
      <Small style={{ textAlign: 'center' }}>{body}</Small>
    </Card>
  );
}

/** Whether `id` is still a choice in a MemberPicker. A picker's starting value can come from demo data
 *  shown before the real family loads, so screens check their picked id against this at render. */
export function isPickable(members: Member[], id: string, includeProfessionals = false): boolean {
  return members.some((m) => m.id === id && !m.left && (includeProfessionals || m.role !== 'professional'));
}

export function MemberPicker({ value, onChange, includeProfessionals = false, only }: { value: string; onChange: (id: string) => void; includeProfessionals?: boolean; only?: string[] }) {
  const { state } = useFamily();
  // People who were removed keep their history but aren't a choice any more.
  const list = state.members.filter((m) => !m.left && (includeProfessionals || m.role !== 'professional') && (!only || only.includes(m.id)));
  return (
    <View role="radiogroup" style={s.chips}>
      {list.map((m) => {
        const on = m.id === value;
        return (
          <ChoicePressable key={m.id} accessibilityRole="radio" aria-checked={on} accessibilityLabel={m.name} onPress={() => onChange(m.id)} style={[s.memberChip, on && { borderColor: m.color, backgroundColor: `${m.color}14` }]}>
            <Avatar member={m} size={22} />
            <Text style={[s.chipText, on && { color: textColor(m.color) }]}>{m.name}</Text>
          </ChoicePressable>
        );
      })}
    </View>
  );
}

export function Sheet({ visible, onClose, title, children }: { visible: boolean; onClose: () => void; title: string; children: ReactNode }) {
  const { t } = useTranslation();
  return (
    <Modal visible={visible} animationType="slide" transparent onRequestClose={onClose}>
      <KeyboardAvoidingView behavior={Platform.OS === 'ios' ? 'padding' : undefined} style={s.sheetBackdrop}>
        <Pressable accessibilityRole="button" style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel={t('common:actions.close')} />
        <View style={s.sheet}>
          <View style={s.sheetHead}>
            <H2>{title}</H2>
            <IconButton icon="close" onPress={onClose} label={t('common:actions.close')} color={colors.muted} />
          </View>
          <KeyboardAwareScrollView contentContainerStyle={{ gap: space(4), paddingBottom: space(8) }} keyboardShouldPersistTaps="handled" bottomOffset={24}>
            {children}
          </KeyboardAwareScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

export function Stat({ label, value, sub, color = colors.bridge, icon }: { label: string; value: string; sub?: string; color?: string; icon?: IconName }) {
  return (
    <Card style={{ flex: 1, minWidth: 140, gap: space(1) }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        {icon ? <Ionicons name={icon} size={15} color={color} /> : null}
        {/* Beside the icon the label gives way and wraps (a phone's text doesn't shrink unless told to). */}
        <Label style={{ flexShrink: 1 }}>{label}</Label>
      </View>
      <Text style={{ fontSize: 26, fontWeight: '800', color: textColor(color) }}>{value}</Text>
      {sub ? <Small>{sub}</Small> : null}
    </Card>
  );
}

/** `wrap`: what doesn't fit beside the words (see TextCol) goes on the next line instead of squeezing them. */
export function Row({ children, style, wrap }: { children: ReactNode; style?: StyleProp<ViewStyle>; wrap?: boolean }) {
  return <View style={[{ flexDirection: 'row', alignItems: 'center', gap: space(3) }, wrap && s.rowWrap, style]}>{children}</View>;
}

/**
 * The words in a row that also holds a tag (a Pill, a small button, a phone number). A plain `flex: 1` column takes
 * only what the tag leaves: with Easy view's bigger text and Spanish's longer tags that was a sliver, and "$85" read
 * "$8 / 5", a kit's place one letter to a line (December 2). This column asks for room first (`min`, grown with Easy
 * view), so in a `<Row wrap>` the tag moves to the next line when both don't fit; a word, a name or an amount is never
 * broken in the middle. It still shrinks on a screen narrower than `min` itself.
 */
export function TextCol({ children, min, row, style }: { children: ReactNode; min?: number; row?: boolean; style?: StyleProp<ViewStyle> }) {
  const { scale } = useEasyView();
  // `row`: a picture (an avatar, an icon) and then the words, kept together on one line; the picture's room is added.
  const basis = textColumnBasis(min, scale) + (row ? TEXT_COLUMN_LEAD : 0);
  return <View style={[{ flexGrow: 1, flexShrink: 1, flexBasis: basis, minWidth: 0 }, row && s.textColRow, style]}>{children}</View>;
}

export function Intro({ icon, color = colors.bridge, children }: { icon: IconName; color?: string; children: ReactNode }) {
  return (
    <Card tint={`${color}12`} style={{ flexDirection: 'row', gap: space(3), alignItems: 'flex-start' }}>
      <Ionicons name={icon} size={20} color={color} style={{ marginTop: 1 }} />
      <Body style={{ flex: 1, color: colors.ink }}>{children}</Body>
    </Card>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  scrollContent: { paddingBottom: space(16) },
  maxWidth: { width: '100%', maxWidth: 760, alignSelf: 'center' },
  pad: { padding: space(4), gap: space(3) },
  card: { backgroundColor: colors.card, borderRadius: radius.md, padding: space(4), borderWidth: 1, borderColor: colors.line },
  sectionHead: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', columnGap: space(2), marginBottom: space(2) },
  // Never wider than its line: a long title (Spanish, Easy view) wraps inside the button instead of off the screen.
  btn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingVertical: 13, paddingHorizontal: 18, borderRadius: radius.pill, borderWidth: 1, maxWidth: '100%' },
  btnSmall: { paddingVertical: 7, paddingHorizontal: 12 },
  btnText: { fontSize: 15, fontWeight: '700', flexShrink: 1, textAlign: 'center' },
  iconBtn: { padding: 4 },
  // A tag is never wider than its line: there it wraps its own words (maxWidth here, flexShrink on the text). It does
  // not shrink for what sits beside it: a tag that gave way was squeezed narrower than its own word, and the word ran
  // out of the tag and over the text next to it (December 2). What is beside a tag wraps instead: <Row wrap>.
  pill: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 9, paddingVertical: 3, borderRadius: radius.pill, alignSelf: 'flex-start', maxWidth: '100%' },
  pillText: { fontSize: 12, fontWeight: '700', flexShrink: 1 },
  rowWrap: { flexWrap: 'wrap', rowGap: space(1.5) },
  textColRow: { flexDirection: 'row', alignItems: 'center', gap: space(3) },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { maxWidth: '100%', paddingHorizontal: 13, paddingVertical: 8, borderRadius: radius.pill, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line },
  chipOn: { backgroundColor: colors.bridge, borderColor: colors.bridge },
  chipEasy: { minHeight: 44, justifyContent: 'center', paddingHorizontal: 16, paddingVertical: 10 },
  chipText: { flexShrink: 1, fontSize: 13, fontWeight: '600', color: colors.ink },
  memberChip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingLeft: 5, paddingRight: 12, paddingVertical: 5, borderRadius: radius.pill, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.card },
  input: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: radius.sm, paddingHorizontal: 12, paddingVertical: 11, fontSize: 15, color: colors.ink },
  sheetBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(15,25,35,0.45)' },
  sheet: { backgroundColor: colors.bg, borderTopLeftRadius: radius.lg, borderTopRightRadius: radius.lg, padding: space(5), maxHeight: '90%', width: '100%', maxWidth: 760, alignSelf: 'center' },
  sheetHead: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: space(4) },
});
