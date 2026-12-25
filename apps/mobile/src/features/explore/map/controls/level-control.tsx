// MAP-level-switch: the five levels of government as radios on one bar, which is also the map's
// key (D-1087). Each cell shows the level's glyph on its tint, its word, and a sample of its
// district line, so a level is told by its shape, its word and its line as well as its color.
// The chosen cell takes the level's tint, an outline in the level's color and the checked state.
import { useRef } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { LevelMark } from '@/ui/components/level-mark';
import { Pressable } from '@/ui/components/pressable';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { playHaptic } from '@/ui/haptic';
import { useTheme } from '@/ui/theme';
import { level as levelColor, radius, rule, size, space } from '@/ui/tokens';

import type { MapLevel } from '../layer-ids';
import { useLevelWord } from '../level-words';

import { LevelLineSample } from './level-line-sample';

export type LevelControlProps = {
  level: MapLevel;
  /** The levels this tile version draws, in the order of LEVEL_ORDER. */
  levels: readonly MapLevel[];
  /** False on a map too narrow for five words: only the chosen cell shows its word. */
  words: boolean;
  /** The levels whose districts start at a closer zoom than the map stands at. */
  waiting: readonly MapLevel[];
  onLevelChange: (level: MapLevel) => void;
};

const TEST_ID = 'explore.level';
const BAR_INSET = space.x1 - rule.hairline;
const CELL_RADIUS = radius.control - BAR_INSET;
const BAR: ViewStyle = {
  flexDirection: 'row',
  // A map too narrow for the five cells in a row (beside an open filter panel) sets them in two.
  flexWrap: 'wrap',
  alignSelf: 'flex-start',
  maxWidth: '100%',
  columnGap: space.pip,
  padding: BAR_INSET,
  paddingRight: BAR_INSET - rule.hairline,
  borderRadius: radius.control,
};
// The bar is as wide as its cells, to the last fraction of a pixel, and a phone rounds that sum: a
// hairline of its inset stands in the row, so the last cell always has the room it asked for.
const ROOM: ViewStyle = { width: rule.hairline, height: 0, marginLeft: -space.pip };
const CELL: ViewStyle = {
  minWidth: size.segmented,
  height: size.segmented,
  alignItems: 'center',
  justifyContent: 'center',
  gap: space.pip,
  paddingHorizontal: space.x2 - rule.control,
  borderRadius: CELL_RADIUS,
  borderWidth: rule.control,
};
const CELL_TOP: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x1 + space.pip,
};

function stepOf(key: string): 1 | -1 | null {
  switch (key) {
    case 'ArrowRight':
    case 'ArrowDown':
      return 1;
    case 'ArrowLeft':
    case 'ArrowUp':
      return -1;
    default:
      return null;
  }
}

export function LevelControl({
  level,
  levels,
  words,
  waiting,
  onLevelChange,
}: LevelControlProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation(['explore']);
  const wordOf = useLevelWord();
  const cells = useRef<(ViewInstance | null)[]>([]);
  const light = theme.name === 'light';
  const stop = Math.max(levels.indexOf(level), 0);
  return (
    <View
      role="radiogroup"
      aria-label={t('explore:map.levelSwitchLabel')}
      testID={TEST_ID}
      style={[BAR, { backgroundColor: theme.color.surface }, elevationStyle(theme.name, 'card')]}
      onKeyDown={(event) => {
        const { key, altKey, ctrlKey, metaKey } = event.nativeEvent;
        // A key held with Alt, Ctrl or the command key is a shortcut of the browser or the system.
        if (altKey || ctrlKey || metaKey) return;
        const step = stepOf(key);
        if (step === null) return;
        event.preventDefault();
        const index = stop + step;
        const next = levels[index];
        if (next === undefined) return;
        playHaptic('selection');
        onLevelChange(next);
        cells.current[index]?.focus();
      }}
    >
      {levels.map((each, index) => {
        const chosen = each === level;
        const word = wordOf(each);
        const tone = levelColor[each];
        return (
          <Pressable
            key={each}
            ref={(cell) => {
              cells.current[index] = cell;
            }}
            role="radio"
            label={waiting.includes(each) ? t('explore:map.levelZoomIn', { level: word }) : word}
            state={{ checked: chosen }}
            focusable={index === stop}
            radius={CELL_RADIUS}
            drawn={{ width: size.segmented, height: size.segmented }}
            testID={`${TEST_ID}-${each}`}
            {...(chosen
              ? { feedback: 'none' as const }
              : {
                  feedback: 'fill' as const,
                  hover: 'fill' as const,
                  haptic: 'selection' as const,
                  onPress: () => {
                    onLevelChange(each);
                  },
                })}
          >
            <View
              style={[
                CELL,
                chosen
                  ? {
                      backgroundColor: light ? tone.tintLight : tone.tintDark,
                      borderColor: light ? tone.light : tone.dark,
                    }
                  : { borderColor: 'transparent' },
              ]}
            >
              <View style={CELL_TOP}>
                <LevelMark level={each} size="row" />
                {words || chosen ? (
                  <Text role="label" tone={chosen ? 'primary' : 'secondary'} hidden={true}>
                    {word}
                  </Text>
                ) : null}
              </View>
              <LevelLineSample level={each} />
            </View>
          </Pressable>
        );
      })}
      <View style={ROOM} />
    </View>
  );
}
