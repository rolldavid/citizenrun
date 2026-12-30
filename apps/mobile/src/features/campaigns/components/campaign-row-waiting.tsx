import { typeRoles } from '@citizenrun/shared';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Skeleton } from '@/ui/components/skeleton';
import { elevationStyle } from '@/ui/elevation';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { size, space } from '@/ui/tokens';

import {
  ACTION,
  ACTIONS_UNDER,
  BODY,
  BODY_WIDE,
  CARD,
  SAID,
  SAID_WIDE,
  WORDS,
} from './campaign-row-shape';

const WAITING_PICTURE: ViewStyle = {
  width: size.avatar.md,
  height: size.avatar.md,
  alignItems: 'center',
  justifyContent: 'center',
};
// As high as the three lines of a row, so nothing moves when the rows arrive.
const WAITING_WORDS: ViewStyle = {
  ...WORDS,
  justifyContent: 'center',
  minHeight:
    typeRoles.eyebrow.lineHeight +
    typeRoles.bodyStrong.lineHeight +
    typeRoles.caption.lineHeight +
    2 * space.pip,
};

/** A row on its way: the card, the picture and the lines where the row will have them. */
export function CampaignRowWaiting(): JSX.Element {
  const theme = useTheme();
  const compact = useBreakpoint().breakpoint === 'compact';
  return (
    <View
      style={[
        CARD,
        elevationStyle(theme.name, 'raised'),
        { backgroundColor: theme.color.surface },
        compact ? BODY : BODY_WIDE,
      ]}
      testID="campaigns.waiting"
    >
      <View style={compact ? SAID : SAID_WIDE}>
        <View style={WAITING_PICTURE}>
          <Skeleton shape="circle" />
        </View>
        <View style={WAITING_WORDS}>
          <Skeleton shape="line" lines={2} />
        </View>
      </View>
      {compact ? (
        <View style={ACTIONS_UNDER}>
          <View style={ACTION}>
            <Skeleton shape="block" height={size.button} />
          </View>
          <View style={ACTION}>
            <Skeleton shape="block" height={size.button} />
          </View>
        </View>
      ) : null}
    </View>
  );
}
