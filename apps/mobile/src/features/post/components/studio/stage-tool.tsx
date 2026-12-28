import type { JSX, ReactNode, Ref } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { Icon } from '@/ui/components/icon';
import { Pressable } from '@/ui/components/pressable';
import type { PressableProps } from '@/ui/components/pressable';
import { Tooltip } from '@/ui/components/tooltip';
import type { IconName } from '@/ui/icons';
import { useTheme } from '@/ui/theme';
import { radius, rule, size } from '@/ui/tokens';
import type { ResolvedTone } from '@/ui/tone';

const DISC: ViewStyle = {
  width: size.target,
  height: size.target,
  borderRadius: radius.full,
  alignItems: 'center',
  justifyContent: 'center',
};

export type StageToolProps = {
  /** The accessible name, which a tooltip shows. */
  label: string;
  /** What is drawn on the disc: an icon, or a small drawing in the tone it is given. */
  glyph: IconName | ((tone: ResolvedTone) => ReactNode);
  /** 'picture': translucent, over the slide. 'ground': on the dark ground round it. */
  on: 'picture' | 'ground';
  /** True while what it opens is open: the disc turns light. */
  open?: boolean;
  disabled?: boolean;
  haptic?: PressableProps['haptic'];
  onPress: () => void;
  ref?: Ref<ViewInstance>;
  testID: string;
};

/** A tool of the stage: a round button that floats on the slide or stands under it. */
export function StageTool({
  label,
  glyph,
  on,
  open,
  disabled = false,
  haptic,
  onPress,
  ref,
  testID,
}: StageToolProps): JSX.Element {
  const theme = useTheme();
  const lit = open === true;
  const tone: ResolvedTone = disabled ? 'disabled' : lit ? 'inverse' : 'onMedia';
  const fill = lit
    ? theme.color.inverseBg
    : on === 'picture'
      ? theme.color.mediaControlBg
      : theme.color.surface;
  return (
    <Tooltip text={label}>
      <View style={{ width: size.target, height: size.target }}>
        <Pressable
          role="button"
          label={label}
          radius={radius.full}
          pressScale="icon"
          disabled={disabled}
          {...(open === undefined ? {} : { state: { expanded: open } })}
          {...(haptic === undefined ? {} : { haptic })}
          {...(ref === undefined ? {} : { ref })}
          onPress={onPress}
          picture={
            <View
              style={[
                DISC,
                { backgroundColor: fill },
                on === 'ground' && !lit
                  ? { borderWidth: rule.hairline, borderColor: theme.color.ruleSoft }
                  : null,
              ]}
            >
              {typeof glyph === 'string' ? (
                <Icon name={glyph} size="standard" tone={tone} />
              ) : (
                glyph(tone)
              )}
            </View>
          }
          testID={testID}
        />
      </View>
    </Tooltip>
  );
}
