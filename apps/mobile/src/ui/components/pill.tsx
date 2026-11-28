import { BRAND } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { IconName } from '@/ui/icons';
import { useTheme } from '@/ui/theme';
import { radius, space } from '@/ui/tokens';

import { Icon } from './icon';
import { IssueTile } from './issue-tile';
import { OnGradientSurface } from './pressable';
import { Text } from './text';

export type PillProps = {
  label: string;
  /** An issue whose round tile stands at the pill's left. At most one of `issueId` and `icon`. */
  issueId?: string | null;
  /** An icon at the pill's left. At most one of `issueId` and `icon`. */
  icon?: IconName | null;
};

const PILL: ViewStyle = {
  alignSelf: 'flex-start',
  flexDirection: 'row',
  alignItems: 'center',
  maxWidth: '100%',
  borderRadius: radius.full,
  paddingVertical: space.x1,
  paddingHorizontal: space.x3,
};
// A tile is round, so it stands as far from the pill's end as from its top.
const WITH_TILE: ViewStyle = { paddingLeft: space.x1, columnGap: space.x2 };
const WITH_ICON: ViewStyle = { columnGap: space.x1 };
const WORDS: ViewStyle = { flexShrink: 1 };

/**
 * C-Pill: a short white label on a gradient surface: a hero's lead issue, a featured card's day
 * count. An eyebrow in the hero ink on a white pill, with a round issue tile or a small icon at its
 * left. The tile takes its light-theme pair in both themes, so no issue color touches the
 * gradient. It is never a target and never off a gradient surface.
 */
export function Pill({ label, issueId = null, icon = null }: PillProps): JSX.Element {
  const theme = useTheme();
  if (__DEV__ && label.toLowerCase().includes(BRAND.displayName.toLowerCase())) {
    throw new Error('A pill never carries the product name.');
  }
  if (__DEV__ && issueId !== null && icon !== null) {
    throw new Error('A pill takes an issue or an icon, never both.');
  }
  return (
    <View
      style={[
        PILL,
        issueId !== null ? WITH_TILE : icon !== null ? WITH_ICON : null,
        { backgroundColor: theme.color.onHero },
      ]}
    >
      {issueId !== null ? (
        // The pill is white in both themes: what stands on it reads its light-theme values.
        <OnGradientSurface>
          <IssueTile issueId={issueId} size="chipSmall" />
        </OnGradientSurface>
      ) : icon !== null ? (
        <Icon name={icon} size="small" tone="heroInk" />
      ) : null}
      <View style={WORDS}>
        <Text role="eyebrow" tone="heroInk" numberOfLines={1}>
          {label}
        </Text>
      </View>
    </View>
  );
}
