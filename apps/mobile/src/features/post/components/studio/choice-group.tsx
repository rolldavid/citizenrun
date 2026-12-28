import { useRef } from 'react';
import type { JSX, ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { KeyGroup } from '@/ui/components/key-group';
import type { KeyGroupKey } from '@/ui/components/key-group';
import { Pressable } from '@/ui/components/pressable';
import type { PressableProps } from '@/ui/components/pressable';
import { playHaptic } from '@/ui/haptic';
import { rule, space } from '@/ui/tokens';

export type Choice<Id extends string> = { id: Id; label: string };

/** The step an arrow key takes along the choices. */
function stepOf(key: string): 1 | -1 | null {
  if (key === 'ArrowRight' || key === 'ArrowDown') return 1;
  if (key === 'ArrowLeft' || key === 'ArrowUp') return -1;
  return null;
}

/** Room round a row that scrolls, so that the outline of the chosen one is not cut at its edge. */
const OUTLINE_ROOM = rule.focus + rule.focusGap;
const ROW: ViewStyle = {
  flexDirection: 'row',
  paddingVertical: OUTLINE_ROOM,
  marginVertical: 0,
};

/**
 * One choice of several that are drawn and not named in words: fonts, colors, backgrounds. A radio
 * group with one Tab stop: the arrow keys move the choice and the focus with it. With no choice made
 * and none to be made it is a group of buttons.
 */
export function ChoiceGroup<Id extends string>({
  label,
  options,
  value,
  onChange,
  asButtons = false,
  layout,
  gap,
  inset = 0,
  inner = 0,
  corner,
  drawn,
  optionStyle,
  children,
  testID,
}: {
  label: string;
  options: readonly Choice<Id>[];
  value: Id | null;
  onChange: (id: Id) => void;
  /** True: a press does something in place of choosing. */
  asButtons?: boolean;
  /** 'wrap': as many to a row as fit. 'row': one row that scrolls across, to the edges of its place. */
  layout: 'wrap' | 'row';
  gap: number;
  /** How far the row's place is inset from what it scrolls to. */
  inset?: number;
  /** The room before the first and after the last of a row, inside its place. */
  inner?: number;
  corner: number;
  drawn?: PressableProps['drawn'];
  optionStyle?: ViewStyle;
  children: (option: Choice<Id>, chosen: boolean) => ReactNode;
  testID: string;
}): JSX.Element {
  const cells = useRef<(ViewInstance | null)[]>([]);
  const at = options.findIndex((option) => option.id === value);
  const stop = Math.max(at, 0);

  const onKeyDown = (event: KeyGroupKey): void => {
    const step = asButtons ? null : stepOf(event.key);
    if (step === null) return;
    event.preventDefault();
    const next = options[stop + step];
    if (next === undefined) return;
    playHaptic('selection');
    onChange(next.id);
    cells.current[stop + step]?.focus();
  };

  const cellsDrawn = options.map((option, index) => {
    const chosen = option.id === value;
    return (
      <View key={option.id} style={optionStyle}>
        <Pressable
          ref={(cell) => {
            cells.current[index] = cell;
          }}
          role={asButtons ? 'button' : 'radio'}
          label={option.label}
          {...(asButtons ? {} : { state: { checked: chosen } })}
          focusable={asButtons || index === stop}
          radius={corner}
          feedback="move"
          haptic="selection"
          {...(drawn === undefined ? {} : { drawn })}
          onPress={() => {
            if (asButtons || !chosen) onChange(option.id);
          }}
          picture={children(option, chosen)}
          testID={`${testID}-${option.id}`}
        />
      </View>
    );
  });

  const body =
    layout === 'wrap' ? (
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap }}>{cellsDrawn}</View>
    ) : (
      <ScrollView
        horizontal={true}
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
        style={{ marginHorizontal: -inset, marginVertical: -OUTLINE_ROOM }}
        contentContainerStyle={[ROW, { gap, paddingHorizontal: Math.max(inset + inner, space.x1) }]}
      >
        {cellsDrawn}
      </ScrollView>
    );
  return asButtons ? (
    <View role="group" aria-label={label} testID={testID}>
      {body}
    </View>
  ) : (
    <KeyGroup role="radiogroup" accessibilityLabel={label} testID={testID} onKeyDown={onKeyDown}>
      {body}
    </KeyGroup>
  );
}
