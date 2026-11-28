import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { DisplayValue } from '@/ui/display-value';
import { elevationStyle } from '@/ui/elevation';
import type { IconName } from '@/ui/icons';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { radius, size, space, textScale } from '@/ui/tokens';

import { WordSpace } from './fact-row';
import { GradientFill } from './gradient-fill';
import { Icon } from './icon';
import { Pressable } from './pressable';
import { Tag } from './tag';
import { Text } from './text';

export type FactTileProps = {
  /** "Term", "Pays": drawn in capitals. */
  label: string;
  icon?: IconName | null;
  value: DisplayValue;
  valueRole: 'numeral' | 'heading';
  /** The date or the reason, under the value. */
  line: string | null;
  /**
   * Look only. 'plain': half a row. 'wide': across both columns. 'wash': on the wash gradient with
   * no shadow, for a section's one large figure. 'split': wide, with the days-left block at its right.
   */
  form?: 'plain' | 'wide' | 'wash' | 'split';
  /** 'split' only: the count and its words ("12", "days left"), beside the date the tile states. */
  daysLeft?: { count: string; words: string } | null;
  /** Opens the value's source: the whole tile is then one target. */
  onPress?: () => void;
  /** Required with `onPress`. */
  testID?: string;
};

/** The padding of a tile and the room between two tiles: between two steps of the space scale. */
const TILE_PADDING = space.x3 + space.pip;
const TILE_GAP = space.x2 + space.pip;

const TILES: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: TILE_GAP };
const TILE: ViewStyle = { borderRadius: radius.row, padding: TILE_PADDING, minWidth: 0 };
// Half a row less the room between: two stand side by side and a third starts the next row.
const HALF: ViewStyle = { flexGrow: 1, flexShrink: 1, flexBasis: '40%' };
const WHOLE: ViewStyle = { flexGrow: 1, flexShrink: 1, flexBasis: '100%' };
const WASH_GROUND: ViewStyle = {
  position: 'absolute',
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  borderRadius: radius.row,
  overflow: 'hidden',
};
const LABEL: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x1 };
const LABEL_WORDS: ViewStyle = { flexShrink: 1, minWidth: 0 };
const VALUE: ViewStyle = { marginTop: space.x1, alignItems: 'flex-start' };
const LINE: ViewStyle = { marginTop: space.x1 };
const SPLIT: ViewStyle = { flexDirection: 'row', alignItems: 'center', gap: space.x3 };
const SPLIT_WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const DAYS: ViewStyle = {
  minWidth: size.input,
  borderRadius: radius.tile,
  paddingVertical: space.x2,
  paddingHorizontal: space.x3,
  alignItems: 'center',
};

/** A row of fact tiles: two side by side with the tile gap between them, and the rows the same apart. */
export function FactTiles({ children }: { children: React.ReactNode }): JSX.Element {
  return <View style={TILES}>{children}</View>;
}

/**
 * The days-left block: the count over its words on the coral tint, beside a deadline's date and
 * never without it.
 */
export function DaysLeftBlock({ count, words }: { count: string; words: string }): JSX.Element {
  const theme = useTheme();
  return (
    <View style={[DAYS, { backgroundColor: theme.color.tintCoral }]}>
      <Text role="numeralHeading" tone="onTintCoral" tabular align="center">
        {count}
      </Text>
      <Text role="caption" tone="onTintCoral" align="center">
        {words}
      </Text>
    </View>
  );
}

/**
 * C-FactTile: one fact as a tile: term, pay, seats up. A label in capitals with its icon, the value
 * and one line with its date or reason. The tile itself says "about" before an estimate, at full
 * contrast, and draws the unknown tag where the value is not known; it never fades a value and
 * never leaves a dash. Two stand in a row inside `FactTiles`; at large text they stack. With
 * `onPress` the tile is one target that opens the value's source.
 */
export function FactTile({
  label,
  icon = null,
  value,
  valueRole,
  line,
  form = 'plain',
  daysLeft = null,
  onPress,
  testID,
}: FactTileProps): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const { t } = useTranslation('common');
  if (__DEV__ && onPress !== undefined && testID === undefined) {
    throw new Error('A pressable fact tile needs a testID.');
  }
  if (__DEV__ && form === 'split' && line === null) {
    throw new Error('A days-left block never stands without its date.');
  }
  const stacked = Math.max(layout.fontScale, theme.textScale) >= textScale.tightFrom;
  const wash = form === 'wash';
  const whole = stacked || form === 'wide' || form === 'split';
  const drawn =
    value.text === null ? null : value.about ? t('aboutValue', { value: value.text }) : value.text;
  // The one large figure steps down a size at large text, so it stays inside its tile on a phone.
  const numeral = wash ? (stacked ? 'numeralDisplay' : 'numeralHero') : 'numeralTitle';

  const facts = (
    <>
      <View style={LABEL}>
        {icon === null ? null : <Icon name={icon} size="small" tone="secondary" />}
        <View style={LABEL_WORDS}>
          <Text role="eyebrow" tone="secondary">
            {label}
          </Text>
        </View>
      </View>
      <WordSpace />
      <View style={VALUE}>
        {drawn === null ? (
          <Tag variant="unknown" />
        ) : (
          <Text role={valueRole === 'numeral' ? numeral : 'heading'}>{drawn}</Text>
        )}
      </View>
      {line === null ? null : (
        <View style={LINE}>
          <Text role="caption" tone="secondary">
            {line}
          </Text>
        </View>
      )}
    </>
  );
  const inside =
    form === 'split' && daysLeft !== null ? (
      <View style={SPLIT}>
        <View style={SPLIT_WORDS}>{facts}</View>
        <DaysLeftBlock {...daysLeft} />
      </View>
    ) : (
      facts
    );
  const placed = whole ? WHOLE : HALF;
  const ground = (fill: string): ViewStyle[] => [
    TILE,
    wash ? {} : elevationStyle(theme.name, 'raised'),
    { backgroundColor: fill },
  ];
  const paint = wash ? (
    <View style={WASH_GROUND}>
      <GradientFill gradient="wash" />
    </View>
  ) : null;

  if (onPress === undefined) {
    return (
      <View style={[placed, ...ground(theme.color.surface)]} testID={testID}>
        {paint}
        {inside}
      </View>
    );
  }
  return (
    <View style={placed}>
      <Pressable
        role="button"
        label={t('ui.factRow.label', { label, value: drawn ?? t('notKnownYet') })}
        feedback="move"
        hover="none"
        radius={radius.row}
        testID={testID ?? ''}
        onPress={onPress}
      >
        {({ hovered, pressed }) => (
          <View
            style={ground(
              pressed ? theme.color.pressedBg : hovered ? theme.color.hoverBg : theme.color.surface,
            )}
          >
            {wash && !hovered && !pressed ? paint : null}
            {inside}
          </View>
        )}
      </Pressable>
    </View>
  );
}
