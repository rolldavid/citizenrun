import { useState } from 'react';
import type { JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { elevationStyle } from '@/ui/elevation';
import { usePressMotion } from '@/ui/motion';
import { useTheme } from '@/ui/theme';
import { radius, size, space } from '@/ui/tokens';

import { WordSpace } from './fact-row';
import { OverTarget, TouchTold, UNTOUCHED } from './list-row';
import { Pressable } from './pressable';
import { SectionHeader } from './section-header';
import { Text } from './text';

type LedgerItem = {
  id: string;
  /** Whole days until filing closes. */
  daysLeft: number;
  office: string;
  /** The place and the closing date: "Alder · closes Fri, Nov 20". */
  line: string;
  href: string;
};

export type DeadlineLedgerProps = {
  /** The module's head, translated: "Deadlines near you". */
  title: string;
  items: readonly LedgerItem[];
  /** The caution line under the list, as its caller passes it. */
  caution: string;
  testID: string;
};

// C-DeadlineLedger
export const DEADLINE_LEDGER_MAX_ROWS = 5;

const ROWS: ViewStyle = { rowGap: space.x2 };
const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  minHeight: size.target,
  paddingVertical: space.x2,
  paddingHorizontal: space.rowPadding,
  borderRadius: radius.row,
};
// The day column: the count at the middle of a tile that grows with a long count and large text.
const DAY: ViewStyle = {
  minWidth: size.dayColumn,
  minHeight: size.dayColumn,
  paddingHorizontal: space.x1,
  alignItems: 'center',
  justifyContent: 'center',
  borderRadius: radius.tile,
};
// The room the day tile takes in the row: as large as the tile, with nothing of it seen.
const ROOM: ViewStyle = { marginRight: space.x3, opacity: 0 };
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const CAUTION: ViewStyle = { marginTop: space.x2 };

/** The day column of a row: the count at the middle of its tile, on the fill given. */
function DayTile({ count, fill }: { count: string; fill?: string }): JSX.Element {
  return (
    <View style={[DAY, fill === undefined ? null : { backgroundColor: fill }]}>
      {/* The row's name carries the count, so a screen reader skips the bare numeral. */}
      <Text role="numeralTitle" tabular={true} hidden={true}>
        {count}
      </Text>
    </View>
  );
}

/**
 * One office: its day count in the day column, then its name over the place and the closing date.
 * The row's name says the count last and the row draws it first, so the count is drawn over the
 * link and not in it: the link holds the tile's room, and the words it prints are the words its
 * name begins with. The tile takes no press, so the link under it does.
 */
function LedgerRow({ item, testID }: { item: LedgerItem; testID: string }): JSX.Element {
  const theme = useTheme();
  const { t } = useTranslation('common');
  // The tile lies outside the link, so the row is moved from outside it and the two move as one.
  const [touch, tell] = useState(UNTOUCHED);
  const press = usePressMotion('control', touch.pressed);
  const count = String(item.daysLeft);
  return (
    <Animated.View style={press.style}>
      <Pressable
        role="link"
        href={item.href}
        // One sentence: the office, its date, then the count the row draws first.
        label={t('ui.ledger.row', { count: item.daysLeft, office: item.office, line: item.line })}
        // A row card has a ground of its own, so it paints its fills itself.
        hover="none"
        feedback="none"
        radius={radius.row}
        testID={testID}
      >
        {({ hovered, pressed }) => (
          <>
            <TouchTold hovered={hovered} pressed={pressed} tell={tell} />
            <View
              style={[
                ROW,
                elevationStyle(theme.name, 'raised'),
                {
                  backgroundColor: pressed
                    ? theme.color.pressedBg
                    : hovered
                      ? theme.color.hoverBg
                      : theme.color.surface,
                },
              ]}
            >
              <View
                style={ROOM}
                aria-hidden={true}
                accessibilityElementsHidden={true}
                importantForAccessibility="no-hide-descendants"
              >
                <DayTile count={count} />
              </View>
              <View style={WORDS}>
                <Text role="label">{item.office}</Text>
                <WordSpace />
                <Text role="caption" tone="secondary">
                  {item.line}
                </Text>
              </View>
            </View>
          </>
        )}
      </Pressable>
      <OverTarget left={space.rowPadding}>
        <DayTile count={count} fill={theme.color.tintBlue} />
      </OverTarget>
    </Animated.View>
  );
}

/**
 * C-DeadlineLedger: the filing deadlines near the viewer, in the desktop right column. A head,
 * then one row card for each office, five at most: a plain day count in its column beside the
 * office and the line that carries its closing date, so no count stands without its date. Under
 * the list is the one caution line its caller passes. No ring, no flag and no color say how near a
 * date is: the count does. Without items it draws nothing.
 */
export function DeadlineLedger({
  title,
  items,
  caution,
  testID,
}: DeadlineLedgerProps): JSX.Element | null {
  const drawn = items.slice(0, DEADLINE_LEDGER_MAX_ROWS);
  if (drawn.length === 0) {
    return null;
  }
  return (
    <View testID={testID}>
      <SectionHeader label={title} level={2} />
      <View style={ROWS}>
        {drawn.map((item) => (
          <LedgerRow key={item.id} item={item} testID={`${testID}-${item.id}`} />
        ))}
      </View>
      <View style={CAUTION}>
        <Text role="caption" tone="secondary">
          {caution}
        </Text>
      </View>
    </View>
  );
}
