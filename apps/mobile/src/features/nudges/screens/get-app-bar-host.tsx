import { useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { GetAppBar } from '@/ui/components/get-app-bar';
import { useTheme } from '@/ui/theme';
import { size } from '@/ui/tokens';

import { GetAppQrPopover } from '../components/get-app-qr-popover';
import type { GetAppBarViewModel } from '../view-models/get-app-bar.types';
import { useGetAppBar } from '../view-models/use-get-app-bar';

// The bar's own height, kept empty (PC6B-37).
const RESERVED: ViewStyle = { height: size.getAppBar };

/**
 * The announcement bar above the shell, drawn from a view-model value: the bar with its QR popover
 * while it shows; an empty band of the bar's height where a closed bar still holds its place on a
 * page the app took over from the server; nothing otherwise. Closing is a cut.
 */
export function GetAppBarHostView({ vm }: { vm: GetAppBarViewModel }): JSX.Element | null {
  const theme = useTheme();
  const button = useRef<HostInstance>(null);
  if (vm.showing) {
    return (
      <>
        <GetAppBar
          text={vm.text}
          shortText={vm.shortText}
          buttonLabel={vm.buttonLabel}
          onGetApp={vm.onGetApp}
          onClose={vm.onClose}
          testID="appbar.bar"
          partTestIDs={{ getApp: 'appbar.get-app', close: 'appbar.close' }}
          buttonRef={button}
        />
        <GetAppQrPopover state={vm.qr} anchor={button} testID="appbar.qr" />
      </>
    );
  }
  if (vm.reserveSlot) {
    return (
      <View
        testID="appbar.reserved"
        aria-hidden={true}
        accessibilityElementsHidden={true}
        importantForAccessibility="no-hide-descendants"
        style={[RESERVED, { backgroundColor: theme.color.bg }]}
      />
    );
  }
  return null;
}

/** What the root layout hands the shell as its top bar on the web. */
export function GetAppBarHost(): JSX.Element | null {
  const vm = useGetAppBar();
  return <GetAppBarHostView vm={vm} />;
}
