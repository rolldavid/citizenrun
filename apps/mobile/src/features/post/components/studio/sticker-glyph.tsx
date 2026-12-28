import type { JSX } from 'react';
import Svg, { Circle, Path } from 'react-native-svg';

import { useTheme } from '@/ui/theme';
import { rule, size } from '@/ui/tokens';
import type { ResolvedTone } from '@/ui/tone';

const EDGE = 24;

/** A sticker whose corner comes up, with a face on it. */
export function StickerGlyph({ tone }: { tone: ResolvedTone }): JSX.Element {
  const { color } = useTheme();
  const ink =
    tone === 'inverse'
      ? color.inverseText
      : tone === 'disabled'
        ? color.disabledText
        : color.onMediaControl;
  const line = { stroke: ink, strokeWidth: rule.tab, fill: 'none' } as const;
  return (
    <Svg
      width={size.icon.standard}
      height={size.icon.standard}
      viewBox={`0 0 ${String(EDGE)} ${String(EDGE)}`}
      aria-hidden={true}
    >
      <Path
        d="M20.5 12.5V8a4.5 4.5 0 0 0-4.5-4.5H8A4.5 4.5 0 0 0 3.5 8v8A4.5 4.5 0 0 0 8 20.5h4.5Z"
        strokeLinejoin="round"
        {...line}
      />
      <Path d="M12.5 20.5V17a4.5 4.5 0 0 1 4.5-4.5h3.5" strokeLinejoin="round" {...line} />
      <Circle cx="8.6" cy="9.2" r="1.2" fill={ink} />
      <Circle cx="14" cy="9.2" r="1.2" fill={ink} />
    </Svg>
  );
}
