import type { JSX, Ref } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTight } from '@/ui/shells/use-tight';
import { useTheme } from '@/ui/theme';
import { rule, space, z } from '@/ui/tokens';

import { Button, QUIET_EDGE } from './button';
import type { ButtonProps } from './button';
import { Text } from './text';

export type StickyFooterProps = {
  /** At the left: what the buttons will act on. Its helper is dropped on a tight layout. */
  info?: { line: string; helper?: string };
  /** The ink button. A disabled one says why in its label. */
  primary?: Pick<
    ButtonProps,
    'label' | 'shortLabel' | 'onPress' | 'href' | 'disabled' | 'busy' | 'testID'
  >;
  secondary?: Pick<ButtonProps, 'label' | 'onPress' | 'href' | 'testID'> & {
    variant: 'secondary' | 'quiet';
  };
  /** The ground it stands on: the page, or the surface of a sheet. Default 'page'. */
  ground?: 'page' | 'surface';
  /** Reaches a view round the secondary button, so a caller can stand something by it. */
  secondaryRef?: Ref<HostInstance>;
};

const BAR: ViewStyle = {
  zIndex: z.sticky,
  borderTopWidth: rule.hairline,
  paddingTop: space.x3,
};
const ROW: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x3 };
// A lone secondary button stands at the right.
const ROW_END: ViewStyle = { ...ROW, justifyContent: 'flex-end' };
const INFO: ViewStyle = { flex: 1 };
// The primary button takes the width the row has left.
const FILLS: ViewStyle = { flex: 1 };

/**
 * C-StickyFooter: the bar at the bottom of a flow or of a public page. `bg`, or in a sheet its `surface`, under a hairline of
 * `rule`, clear of the bottom inset. With `info` the buttons stand at the right at their own width;
 * without it the primary button fills the row, after the secondary one, as "Open in app" stands
 * before "Sign up" on a public page. Its buttons are the large size at every width. It is never
 * drawn with neither button.
 */
export function StickyFooter({
  info,
  primary,
  secondary,
  ground = 'page',
  secondaryRef,
}: StickyFooterProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const tight = useTight();
  const insets = useSafeAreaInsets();

  if (__DEV__ && primary === undefined && secondary === undefined) {
    throw new Error('StickyFooter needs a primary or a secondary action');
  }

  // First in the row, a quiet button has its words on the page's text edge.
  const leads = secondary?.variant === 'quiet' && info === undefined;
  const fills = info === undefined && primary !== undefined;
  return (
    <View
      style={[
        BAR,
        {
          backgroundColor: ground === 'page' ? theme.color.bg : theme.color.surface,
          borderTopColor: theme.color.ruleSoft,
          paddingBottom: space.x3 + insets.bottom,
          paddingLeft: layout.gutter + insets.left,
          paddingRight: layout.gutter + insets.right,
        },
      ]}
    >
      <View style={primary === undefined && info === undefined ? ROW_END : ROW}>
        {info === undefined ? null : (
          // What is picked changes as the person picks: a screen reader hears each new count.
          <View style={INFO} accessibilityLiveRegion="polite" aria-live="polite">
            <Text role="label">{info.line}</Text>
            {info.helper === undefined || tight ? null : (
              <Text role="caption" tone="secondary">
                {info.helper}
              </Text>
            )}
          </View>
        )}
        {secondary === undefined ? null : (
          <View ref={secondaryRef} style={leads ? QUIET_EDGE : null}>
            <Button {...secondary} size="lg" />
          </View>
        )}
        {primary === undefined ? null : (
          <View style={fills ? FILLS : null}>
            <Button {...primary} variant="primary" size="lg" fullWidth={fills} />
          </View>
        )}
      </View>
    </View>
  );
}
