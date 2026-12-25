import { useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { HostInstance, ViewStyle } from 'react-native';

import { Nudge } from '@/ui/components/nudge';

import { GetAppQrPopover } from '../components/get-app-qr-popover';
import type { InlineNudgeId, NudgeViewModel } from '../view-models/nudge.types';
import { useNudge } from '../view-models/use-nudge';

/** Each inline nudge's id on the page, written out so every one can be found by its name. */
const NUDGE_TEST_IDS = {
  after_run: 'nudge.after_run',
  after_follow_office: 'nudge.after_follow_office',
  messages_inbox: 'nudge.messages_inbox',
  after_post: 'nudge.after_post',
  activity_empty: 'nudge.activity_empty',
} as const satisfies Record<InlineNudgeId, string>;

function isInlineNudgeId(id: string): id is InlineNudgeId {
  return Object.hasOwn(NUDGE_TEST_IDS, id);
}

/**
 * A screen's one nudge slot, drawn from a view-model value. It stands in the flow of the screen
 * that places it and never over what the screen holds; empty, it draws nothing and keeps no height.
 * The close button removes it with a cut.
 */
export function NudgeSlotView({
  vm,
  room = null,
}: {
  vm: NudgeViewModel;
  /** The room the screen keeps round the nudge, taken only while there is one. */
  room?: ViewStyle | null;
}): JSX.Element | null {
  const button = useRef<HostInstance>(null);
  if (vm === null || !isInlineNudgeId(vm.id)) {
    return null;
  }
  const testID = NUDGE_TEST_IDS[vm.id];
  return (
    <View style={room}>
      <Nudge
        text={vm.text}
        buttonLabel={vm.buttonLabel}
        onPress={vm.onPress}
        onDismiss={vm.onDismiss}
        testID={testID}
        partTestIDs={{ close: 'nudge.dismiss' }}
        buttonRef={button}
      />
      <GetAppQrPopover state={vm.qr} anchor={button} testID={`${testID}-qr`} />
    </View>
  );
}

/**
 * The slot a screen places once, where its nudge belongs. The screen names its one nudge and says
 * whether its own data allows it; whether the nudge shows is the registry's answer.
 */
export function NudgeSlot({
  slot,
  eligible,
  room = null,
}: {
  slot: InlineNudgeId;
  eligible: boolean;
  /** The room the screen keeps round the nudge, taken only while there is one. */
  room?: ViewStyle | null;
}): JSX.Element | null {
  const vm = useNudge(slot, eligible);
  return <NudgeSlotView vm={vm} room={room} />;
}
