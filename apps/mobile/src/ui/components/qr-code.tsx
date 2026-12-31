import { useMemo } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import Svg, { Path, Rect } from 'react-native-svg';

import { useTheme } from '@/ui/theme';
import { color, size } from '@/ui/tokens';

export type QrCodeProps = {
  /** The code's modules, row by row, true for a dark one, with no quiet zone round them. */
  matrix: readonly (readonly boolean[])[];
  /** The accessible name. */
  label: string;
  /**
   * A long code that another phone's app reads: half as large again, and dark on light in every theme,
   * since not every reader takes a light one.
   */
  large?: boolean;
};

/** The modules of clear ground the standard asks for on each side of a code. */
const QUIET_ZONE = 4;

export const QR_LARGE = size.qrCode * 1.5;
// Hard edges on the web, where a module is seldom a whole number of pixels wide: a soft edge
// leaves hairlines between modules that some cameras read badly. The drawing library's types leave
// the attribute out and its web build writes it; a phone draws the one path in one pass.
const CRISP = { shapeRendering: 'crispEdges' } as const;

/**
 * The outline of every dark module, as one path: each run of dark modules along a row is one
 * rectangle a module high, moved in by the quiet zone.
 */
function qrPath(matrix: readonly (readonly boolean[])[]): string {
  const runs: string[] = [];
  matrix.forEach((row, y) => {
    let start = -1;
    for (let x = 0; x <= row.length; x += 1) {
      const dark = row[x] === true;
      if (dark && start < 0) {
        start = x;
      } else if (!dark && start >= 0) {
        const length = x - start;
        runs.push(
          `M${String(start + QUIET_ZONE)} ${String(y + QUIET_ZONE)}h${String(length)}v1h-${String(length)}z`,
        );
        start = -1;
      }
    }
  });
  return runs.join('');
}

/**
 * C-QrCode: a real QR code, drawn where it is shown. Square modules in `text` on `surface`, with
 * the quiet zone round them, as one path with hard edges so a camera reads it. Nothing stands in
 * its middle and no module is rounded. It is loaded on demand, by a dynamic import of this file,
 * and is no part of `@/ui` (D-164).
 */
export function QrCode({ matrix, label, large = false }: QrCodeProps): JSX.Element {
  const theme = useTheme();
  const ink = large ? color.light : theme.color;
  const edge = large ? QR_LARGE : size.qrCode;
  const d = useMemo(() => qrPath(matrix), [matrix]);
  const side = matrix.length + QUIET_ZONE * 2;
  return (
    // `accessible` makes the code one element for the phone's screen reader.
    <View style={{ width: edge, height: edge }} accessible={true} role="img" aria-label={label}>
      <View
        aria-hidden={true}
        accessibilityElementsHidden={true}
        importantForAccessibility="no-hide-descendants"
      >
        <Svg width={edge} height={edge} viewBox={`0 0 ${String(side)} ${String(side)}`}>
          <Rect width={side} height={side} fill={ink.surface} />
          <Path d={d} fill={ink.text} {...CRISP} />
        </Svg>
      </View>
    </View>
  );
}
