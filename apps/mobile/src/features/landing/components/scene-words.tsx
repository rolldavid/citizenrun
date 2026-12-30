import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';
import type { SharedValue } from 'react-native-reanimated';

import { useWorkletStyle } from '@/ui/motion';

import type { Frame } from '../scene/story';
import type { LandingOpen, LandingStepId } from '../view-models/landing.types';

import { LandingStep } from './landing-step';

/** By step: its number in the story, which counts them all, also those that are closed. */
export const STEP_NUMBER: Record<LandingStepId, number> = {
  explore: 1,
  offices: 2,
  campaigns: 3,
  chats: 4,
  activity: 5,
};

const COVER: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  pointerEvents: 'none',
};
const WORDS: ViewStyle = { position: 'absolute' };

function Words({
  id,
  open,
  frame,
  box,
  onHeight,
}: {
  id: LandingStepId;
  open: LandingOpen;
  frame: SharedValue<Frame | null>;
  box: { left: number; width: number; top: number; isCentered: boolean };
  onHeight: (id: LandingStepId, height: number) => void;
}): JSX.Element {
  const step = STEP_NUMBER[id];
  const drawn = useWorkletStyle(() => {
    'worklet';
    const words = frame.get()?.words[step];
    return words === undefined || words.o === 0
      ? { opacity: 0 }
      : { opacity: words.o, transform: [{ translateY: words.y }] };
  }, [frame, step]);
  return (
    <Animated.View
      onLayout={(event) => {
        onHeight(id, event.nativeEvent.layout.height);
      }}
      style={[WORDS, { left: box.left, width: box.width, top: box.top }, drawn]}
    >
      <LandingStep id={id} open={open} isPicture align={box.isCentered ? 'center' : 'start'} />
    </Animated.View>
  );
}

/** The words of the steps over the moving scene, each where its picture is. Readers have the page's own. */
export function SceneWords({
  steps,
  ...rest
}: {
  steps: readonly LandingStepId[];
  open: LandingOpen;
  frame: SharedValue<Frame | null>;
  box: { left: number; width: number; top: number; isCentered: boolean };
  onHeight: (id: LandingStepId, height: number) => void;
}): JSX.Element {
  return (
    <View
      style={COVER}
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    >
      {steps.map((id) => (
        <Words key={id} id={id} {...rest} />
      ))}
    </View>
  );
}
