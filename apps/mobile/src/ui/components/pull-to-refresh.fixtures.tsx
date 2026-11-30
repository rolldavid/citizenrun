import type { JSX } from 'react';
import { View } from 'react-native';
import { makeMutable } from 'react-native-reanimated';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { size } from '@/ui/tokens';
import type { ColorToken } from '@/ui/tokens';

import type { InteractionPreviewState } from './pressable';
import type { PullToRefreshProps } from './pull-to-refresh';
import { Text } from './text';

const refresh = (): void => undefined;

/** The offset of a list at its top: no specimen scrolls. */
const AT_TOP = makeMutable(0);

const OFFICES = ['County Clerk', 'County Sheriff', 'County Assessor'] as const;

/** Three rows of an invented list, at the screen's gutter. */
function Rows(): JSX.Element {
  const { gutter } = useBreakpoint();
  return (
    <View>
      {OFFICES.map((name) => (
        <View
          key={name}
          style={{
            minHeight: size.listRowMin,
            justifyContent: 'center',
            paddingHorizontal: gutter,
          }}
        >
          <Text role="body">{name}</Text>
        </View>
      ))}
    </View>
  );
}

const BASE = {
  onRefresh: refresh,
  refreshing: false,
  scrollOffset: AT_TOP,
  children: <Rows />,
} as const;

export const STATES = {
  rest: { ...BASE, previewDistance: 0, testID: 'gallery.pull-to-refresh-rest' },
  pulling: {
    ...BASE,
    previewDistance: size.pullThreshold / 2,
    testID: 'gallery.pull-to-refresh-pulling',
  },
  armed: {
    ...BASE,
    previewDistance: size.pullThreshold,
    testID: 'gallery.pull-to-refresh-armed',
  },
  refreshing: {
    ...BASE,
    previewDistance: size.pullThreshold,
    refreshing: true,
    testID: 'gallery.pull-to-refresh-refreshing',
  },
} as const satisfies Readonly<Record<string, PullToRefreshProps>>;

export const PREVIEW: Readonly<Partial<Record<keyof typeof STATES, InteractionPreviewState>>> = {};

export const GROUND: Readonly<Partial<Record<keyof typeof STATES, ColorToken>>> = {};
