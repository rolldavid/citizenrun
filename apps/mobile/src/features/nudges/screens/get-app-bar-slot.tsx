import { lazy, Suspense } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useTheme } from '@/ui/theme';
import { size } from '@/ui/tokens';

import { useGetAppBar } from '../view-models/use-get-app-bar';

// The bar's drawing, its QR popover and the store badges load on demand, so they stay off every
// route's first load (D-1058); the band below holds the bar's place until they arrive.
const HostView = lazy(() =>
  import('./get-app-bar-host').then((host) => ({ default: host.GetAppBarHostView })),
);

const BAND: ViewStyle = { height: size.getAppBar };

/** The band of the bar's height that stands for it while its drawing loads. */
function Band(): JSX.Element {
  const theme = useTheme();
  return (
    <View
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
      style={[BAND, { backgroundColor: theme.color.bg }]}
    />
  );
}

/** What the root layout hands the shell as its top bar on the web: GetAppBarHost, drawn on demand. */
export function GetAppBarSlot(): JSX.Element | null {
  const vm = useGetAppBar();
  if (!vm.showing && !vm.reserveSlot) {
    return null;
  }
  return (
    <Suspense fallback={<Band />}>
      <HostView vm={vm} />
    </Suspense>
  );
}
