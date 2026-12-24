import { render } from '@testing-library/react';
import type { JSX } from 'react';
import { View } from 'react-native';
import {
  GestureDetector,
  GestureHandlerRootView,
  usePanGesture,
} from 'react-native-gesture-handler';
import { describe, expect, it } from 'vitest';

import { useTouchAction } from './touch-action';

function Area({ turn }: { turn: number }): JSX.Element {
  const pan = usePanGesture(
    useTouchAction('pan-y', { runOnJS: true, minDistance: 5 + turn, onUpdate: () => undefined }),
  );
  return (
    <GestureHandlerRootView>
      <GestureDetector gesture={pan} touchAction="pan-y">
        <View testID="area" />
      </GestureDetector>
    </GestureHandlerRootView>
  );
}

describe('useTouchAction', () => {
  it('the page still scrolls under a gesture after its options have changed', async () => {
    const view = render(<Area turn={0} />);
    const action = (): string => view.getByTestId('area').style.touchAction;
    await Promise.resolve();
    expect(action()).toBe('pan-y');
    view.rerender(<Area turn={1} />);
    await Promise.resolve();
    expect(action()).toBe('pan-y');
  });
});
