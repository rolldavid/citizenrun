import { GOOGLE_MARK } from '@citizenrun/shared';
import type { JSX } from 'react';
import { Path, Svg } from 'react-native-svg';

/** Google's mark in its own colors; no state of a button changes them. */
export function GoogleMark({ size }: { size: number }): JSX.Element {
  const box = `0 0 ${String(GOOGLE_MARK.side)} ${String(GOOGLE_MARK.side)}`;
  return (
    <Svg width={size} height={size} viewBox={box}>
      {GOOGLE_MARK.parts.map(({ d, fill }) => (
        <Path key={fill} d={d} fill={fill} />
      ))}
    </Svg>
  );
}
