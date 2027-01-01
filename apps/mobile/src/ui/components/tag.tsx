import { BRAND } from '@citizenrun/shared';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useTheme } from '@/ui/theme';
import { radius, rule, space } from '@/ui/tokens';

import { useLargerText } from './crowded-beside';
import { Text } from './text';

export type TagProps = {
  /** With `variant="unknown"` the label defaults to "not known yet". */
  label?: string;
  variant: 'outline' | 'solid' | 'unknown';
  /** What a screen reader says in place of the label, where one word alone does not tell its meaning. */
  said?: string;
};

// Every tag keeps the room of the unknown tag's outline, in its own fill, so the three are one size.
const BOX: ViewStyle = {
  alignSelf: 'flex-start',
  maxWidth: '100%',
  borderWidth: rule.control,
  borderRadius: radius.full,
  paddingVertical: space.tagPadding[0],
  paddingHorizontal: space.tagPadding[1],
};

/**
 * C-Tag: the state of a person or a filing, and "not known yet". An eyebrow in a soft filled pill
 * with no edge: neutral on the well, or on the blue tint for a verified filing. Only a value
 * nobody knows keeps an outline, dashed, so that state has a cue that is not color. It is never a
 * target, never tilted and never in Run red or coral. It is one line; with larger text, and always
 * where it says that a value is not known, words wider than the room they have wrap in the pill, so
 * none is cut.
 */
export function Tag({ label, variant, said }: TagProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation('common');
  const wraps = useLargerText() || variant === 'unknown';
  const oneLine = wraps ? {} : { numberOfLines: 1 };
  const words = label ?? (variant === 'unknown' ? t('notKnownYet') : '');
  if (__DEV__ && words.toLowerCase().includes(BRAND.displayName.toLowerCase())) {
    throw new Error('A tag never carries the product name.');
  }
  const solid = variant === 'solid';
  const look: ViewStyle = solid
    ? { borderColor: theme.color.tintBlue, backgroundColor: theme.color.tintBlue }
    : variant === 'unknown'
      ? { borderColor: theme.color.rule, borderStyle: 'dashed' }
      : { borderColor: theme.color.well, backgroundColor: theme.color.well };
  return (
    <View
      style={[BOX, look]}
      {...(said === undefined
        ? {}
        : { accessible: true, role: 'img' as const, 'aria-label': said })}
    >
      <Text role="eyebrow" tone={solid ? 'onTintBlue' : 'primary'} {...oneLine}>
        {words}
      </Text>
    </View>
  );
}
