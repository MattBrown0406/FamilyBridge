import type { ComponentProps } from 'react';
import { Platform, Pressable, type GestureResponderEvent } from 'react-native';

type PressableProps = ComponentProps<typeof Pressable>;

/**
 * Space for a tab, radio or checkbox on the web. react-native-web's press responder takes Space only for buttons, so
 * these answered Enter alone; this calls onPress on Space (not on a held key's repeats) and stops the page scrolling.
 * Nothing on a phone, where there is no keyboard focus to press.
 */
export function spaceKey(onPress: PressableProps['onPress'], disabled?: boolean | null): object {
  if (Platform.OS !== 'web' || !onPress) return {};
  return {
    onKeyDown: (e: { key?: string; repeat?: boolean; preventDefault?: () => void }) => {
      if ((e.key !== ' ' && e.key !== 'Spacebar') || disabled) return;
      e.preventDefault?.();
      if (!e.repeat) onPress(e as unknown as GestureResponderEvent);
    },
  };
}

/** A Pressable for a tab, radio or checkbox: the same on a phone, and Space chooses it on the web too. */
export function ChoicePressable(props: PressableProps) {
  return <Pressable {...props} {...spaceKey(props.onPress, props.disabled)} />;
}
