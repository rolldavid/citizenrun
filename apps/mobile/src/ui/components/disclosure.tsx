import { useState } from 'react';
import type { JSX, ReactNode } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { Icon } from './icon';
import { Pressable } from './pressable';
import type { PressableProps } from './pressable';
import { ROW_OUTSET } from './row-room';
import { Text } from './text';

type Labels = { open: string; close: string };
const CONTROL: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  minHeight: size.target,
  borderRadius: radius.card,
  paddingHorizontal: space.x3,
  paddingVertical: space.x2,
};
// On the page's ground: a line whose words stand on the column's own edge, as a source line's do.
const QUIET: ViewStyle = { ...CONTROL, paddingHorizontal: 0 };
const LABEL: ViewStyle = { flex: 1, minWidth: 0 };
const DETAIL: ViewStyle = { marginTop: space.x4 };
const QUIET_DETAIL: ViewStyle = { marginTop: space.x2 };

/**
 * Keep the control ahead of the detail so it remains reachable by keyboard. The quiet form is one line
 * on the page's ground with no fill, for what few people ask for.
 */
export function Disclosure({
  labels,
  icon,
  quiet = false,
  controlRef,
  testID,
  children,
}: {
  labels: Labels;
  icon: 'layers' | 'coins' | 'clock' | 'info';
  /** Look only. Default false. */
  quiet?: boolean;
  /** Reaches the control, for a detail that gives the focus back to it. */
  controlRef?: PressableProps['ref'];
  testID: string;
  children: ReactNode;
}): JSX.Element {
  const [expanded, setExpanded] = useState(false);
  const theme = useTheme();
  const label = expanded ? labels.close : labels.open;
  const tone = quiet ? 'secondary' : 'brand';
  return (
    <View>
      <Pressable
        role="button"
        label={label}
        state={{ expanded }}
        onPress={() => {
          setExpanded((value) => !value);
        }}
        {...(quiet
          ? { hover: 'fill', feedback: 'fill', outset: ROW_OUTSET }
          : { radius: radius.card })}
        {...(controlRef === undefined ? {} : { ref: controlRef })}
        testID={testID}
      >
        <View style={quiet ? QUIET : [CONTROL, { backgroundColor: theme.color.tintBlue }]}>
          <Icon name={icon} size="medium" tone={tone} />
          <View style={LABEL}>
            <Text role="label" tone={quiet ? 'primary' : 'brand'}>
              {label}
            </Text>
          </View>
          <Icon name={expanded ? 'minus' : 'chevronDown'} size="medium" tone={tone} />
        </View>
      </Pressable>
      {expanded ? <View style={quiet ? QUIET_DETAIL : DETAIL}>{children}</View> : null}
    </View>
  );
}
