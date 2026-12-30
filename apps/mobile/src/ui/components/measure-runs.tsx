import { useLayoutEffect, useRef } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { LayoutChangeEvent, ViewInstance, ViewStyle } from 'react-native';

import { widthOfHost } from '@/ui/host-height';
import type { TypeRole } from '@/ui/typography';

import { Text } from './text';

// Out of the layout and never seen: each run set at its own width on one line.
const MEASURE: ViewStyle = {
  position: 'absolute',
  top: 0,
  left: 0,
  height: 0,
  overflow: 'hidden',
  flexDirection: 'row',
};
const RUN: ViewStyle = { position: 'absolute', top: 0, left: 0 };

/** The words of a text, as a line breaks between them. */
export function wordsOf(text: string): string[] {
  return text.split(/\s+/).filter((word) => word !== '');
}

export type MeasureRunsProps = {
  role: TypeRole;
  /** Each text to measure, set on one line. */
  runs: readonly string[];
  /** The width of the run at `index` once it is laid out. */
  onRun: (index: number, width: number) => void;
};

/** One run: its width is known before the first paint where the platform can tell. */
function MeasuredRun({
  role,
  run,
  onWidth,
}: {
  role: TypeRole;
  run: string;
  onWidth: (width: number) => void;
}): JSX.Element {
  const view = useRef<ViewInstance>(null);
  const say = useRef(onWidth);
  useLayoutEffect(() => {
    say.current = onWidth;
  }, [onWidth]);
  useLayoutEffect(() => {
    const width = widthOfHost(view.current);
    if (width !== null) say.current(width);
  }, []);
  return (
    <View
      ref={view}
      style={RUN}
      onLayout={(event: LayoutChangeEvent) => {
        onWidth(event.nativeEvent.layout.width);
      }}
    >
      <Text role={role} numberOfLines={1}>
        {run}
      </Text>
    </View>
  );
}

/**
 * Sets each run on one line out of sight and reports its width, so a part can tell what fits before
 * it decides how to draw: a button whether its long label stands on one line, a credit how wide its
 * longest word is. Nothing here is seen, pressed or read.
 */
export function MeasureRuns({ role, runs, onRun }: MeasureRunsProps): JSX.Element {
  return (
    <View
      style={MEASURE}
      pointerEvents="none"
      aria-hidden={true}
      accessibilityElementsHidden={true}
      importantForAccessibility="no-hide-descendants"
    >
      {runs.map((run, index) => (
        <MeasuredRun
          key={`${String(index)}-${run}`}
          role={role}
          run={run}
          onWidth={(width) => {
            onRun(index, width);
          }}
        />
      ))}
    </View>
  );
}
