// MAP-legend: the key of the levels, for a map too narrow for the level control to say its five
// words (D-1087). A button that opens the list: each level's line over its fill, its glyph and its
// word, and "zoom in" where a level's districts start closer than the map stands.
import { useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { Button } from '@/ui/components/button';
import { LevelMark } from '@/ui/components/level-mark';
import { Text } from '@/ui/components/text';
import { elevationStyle } from '@/ui/elevation';
import { useTheme } from '@/ui/theme';
import { mapStyle, radius, space } from '@/ui/tokens';

import type { MapLevel } from '../layer-ids';
import { useLevelWord } from '../level-words';

import { LevelLineSample } from './level-line-sample';

export type LevelKeyProps = {
  /** The levels this tile version draws, in the order of LEVEL_ORDER. */
  levels: readonly MapLevel[];
  /** The levels whose districts start at a closer zoom than the map stands at. */
  waiting: readonly MapLevel[];
  disabled: boolean;
};

const TEST_ID = 'explore.map-key';
const STACK: ViewStyle = { alignItems: 'flex-start', gap: space.x2 };
const RAISED: ViewStyle = { borderRadius: radius.control };
const LIST: ViewStyle = {
  minWidth: mapStyle.legendMinWidth,
  gap: space.x2,
  padding: space.x3,
  borderRadius: radius.control,
};
const ROW: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x2 };
const WORDS: ViewStyle = {
  flexDirection: 'row',
  flexWrap: 'wrap',
  columnGap: space.x1 + space.pip,
};

export function LevelKey({ levels, waiting, disabled }: LevelKeyProps): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation(['explore']);
  const wordOf = useLevelWord();
  const [open, setOpen] = useState(false);
  return (
    <View
      style={STACK}
      pointerEvents="box-none"
      onKeyDown={(event) => {
        const { key, altKey, ctrlKey, metaKey, shiftKey } = event.nativeEvent;
        if (!open || key !== 'Escape' || altKey || ctrlKey || metaKey || shiftKey) return;
        // The key closes the list and goes no further: the selection and the wide map stay.
        event.preventDefault();
        event.stopPropagation();
        setOpen(false);
      }}
    >
      {open ? (
        <View
          testID={`${TEST_ID}-list`}
          role="list"
          aria-label={t('explore:map.keyTitle')}
          style={[
            LIST,
            { backgroundColor: theme.color.surface },
            elevationStyle(theme.name, 'card'),
          ]}
        >
          {levels.map((each) => {
            const far = waiting.includes(each);
            return (
              <View key={each} role="listitem" style={ROW}>
                <LevelLineSample level={each} filled={true} />
                <LevelMark level={each} size="row" />
                <View style={WORDS}>
                  <Text role="label" tone={far ? 'secondary' : 'primary'}>
                    {wordOf(each)}
                  </Text>
                  {far ? (
                    <Text role="caption" tone="secondary">
                      {t('explore:map.keyZoomIn')}
                    </Text>
                  ) : null}
                </View>
              </View>
            );
          })}
        </View>
      ) : null}
      <View style={[RAISED, elevationStyle(theme.name, 'card')]}>
        <Button
          variant="secondary"
          size="sm"
          label={t('explore:map.keyTitle')}
          selected={open}
          disabled={disabled}
          onPress={() => {
            setOpen((before) => !before);
          }}
          testID={TEST_ID}
        />
      </View>
    </View>
  );
}
