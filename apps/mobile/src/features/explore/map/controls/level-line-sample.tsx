// A sample of a level's district line in its own style (solid, dashes, dots, dash and dot), as the
// level control and the key show it: the line style tells the levels apart where color cannot.
import type { JSX } from 'react';
import Svg, { Line, Rect } from 'react-native-svg';

import { useTheme } from '@/ui/theme';
import { level, levelLine, mapStyle, radius } from '@/ui/tokens';

import type { MapLevel } from '../layer-ids';

export type LevelLineSampleProps = {
  level: MapLevel;
  /** True draws the line over the level's fill, as the map draws the chosen level. */
  filled?: boolean;
};

export function LevelLineSample({ level: id, filled = false }: LevelLineSampleProps): JSX.Element {
  const theme = useTheme();
  const light = theme.name === 'light';
  const { width } = mapStyle.keySwatch;
  const height = filled ? mapStyle.keySwatch.height : mapStyle.keySampleHeight;
  const style = levelLine[id];
  const round = style.cap === 'round';
  // A round cap reaches half a width past each end of its line.
  const inset = round ? style.width / 2 : 0;
  return (
    <Svg width={width} height={height} viewBox={`0 0 ${String(width)} ${String(height)}`}>
      {filled ? (
        <Rect
          width={width}
          height={height}
          rx={radius.small / 2}
          fill={light ? level[id].fillLight : level[id].fillDark}
        />
      ) : null}
      <Line
        x1={inset}
        y1={height / 2}
        x2={width - inset}
        y2={height / 2}
        stroke={light ? level[id].light : level[id].dark}
        strokeWidth={style.width}
        strokeLinecap={round ? 'round' : 'butt'}
        {...(style.dash.length === 0 ? {} : { strokeDasharray: style.dash.join(' ') })}
      />
    </Svg>
  );
}
