import { useLayoutEffect, useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { HostInstance } from 'react-native';

import { GetAppCard } from '@/ui/components/get-app-card';

import { GetAppQrPopover } from '../components/get-app-qr-popover';
import type { GetAppCardViewModel } from '../view-models/nudge.types';
import { useGetAppCard } from '../view-models/use-get-app-card';

/**
 * The get-the-app card of Home's right column, drawn from a view-model value, or nothing while
 * another prompt to get the app is on screen. The card is small, so its QR popover stands by the
 * card itself.
 */
export function GetAppCardSlotView({ vm }: { vm: GetAppCardViewModel }): JSX.Element | null {
  const card = useRef<HostInstance>(null);
  const { show, onShown } = vm;
  // The card is on screen: the registry counts that once per visit.
  useLayoutEffect(() => {
    if (show) {
      onShown();
    }
  }, [show, onShown]);
  if (!show) {
    return null;
  }
  return (
    <View ref={card}>
      <GetAppCard
        text={vm.text}
        buttonLabel={vm.buttonLabel}
        onPress={vm.onPress}
        testID="nudge.right_rail"
      />
      <GetAppQrPopover state={vm.qr} anchor={card} testID="nudge.right_rail-qr" />
    </View>
  );
}

/** The slot Home places as the last module of its right column. */
export function GetAppCardSlot(): JSX.Element | null {
  const vm = useGetAppCard();
  return <GetAppCardSlotView vm={vm} />;
}
