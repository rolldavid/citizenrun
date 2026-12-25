import { useState } from 'react';
import type { JSX, Ref } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { size, space, textScale } from '@/ui/tokens';

import { Button } from './button';
import { WordSpace } from './fact-row';
import { FigureCard } from './figure-head';
import { FigureSet } from './figure-set';
import type { SetFigure } from './figure-set';
import { Link } from './link';
import { OutsideKinds } from './outside-totals';
import type { OutsideKind } from './outside-totals';
import { Rule } from './rule';
import { SectionHeader } from './section-header';
import { SourceLine } from './source-line';
import type { SourceLineProps } from './source-line';
import { Text } from './text';

/** One campaign period on record. */
export type MoneyHistoryEntryProps = {
  id: string;
  /** The period and the level it was run at. */
  heading: string;
  /** The amount raised; null where a line says that it is not known, or why there is none. */
  amount: string | null;
  /** Said of the period the page already shows in full, whose entry is its head alone; else null. */
  shownAbove: string | null;
  /** The office of the period, with its page where it has one. */
  office: { title: string; href: string; testID: string } | null;
  /** What the amount is and the days it covers, or why there is none; then what qualifies it. */
  lines: readonly string[];
  /** Small donors, gifts and the average, those that are known. */
  figures: readonly SetFigure[];
  /** Which gifts the average is of. */
  covered: string | null;
  outside: readonly OutsideKind[];
  /** Whose money the outside spending is, over it. */
  outsideLabel: string;
  /** The line in the place of a total nobody reported or nobody could check. */
  outsideNone: string | null;
  source: SourceLineProps | null;
  testID: string;
};

export type MoneyHistoryProps = {
  title: string;
  /** What the figures under it are of; only the sentences a period needs. */
  notes: readonly string[];
  /** In the order sent. */
  entries: readonly MoneyHistoryEntryProps[];
  showAll: string;
  showFewer: string;
  toggleTestID: string;
  /** A control elsewhere on the page moves the focus here. */
  frame?: Ref<ViewInstance>;
  testID: string;
};

/** How many periods stand before "Show all". */
const FIRST = 4;

const NOTE: ViewStyle = { marginBottom: space.x3 };
const LIST: ViewStyle = { gap: space.x2 };
const HEAD: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'baseline',
  justifyContent: 'space-between',
  gap: space.x3,
};
const HEAD_STACKED: ViewStyle = { gap: space.x1, alignItems: 'flex-start' };
const NAME: ViewStyle = { flexShrink: 1, minWidth: 0 };
const AMOUNT: ViewStyle = { flexShrink: 0 };
const LINE: ViewStyle = { marginTop: space.x1 };
const PART: ViewStyle = { marginTop: space.x3 };
// The page the office's name opens, on a line as high as a target.
const OFFICE: ViewStyle = { minHeight: size.target, justifyContent: 'center' };
// What others spent stands apart from what the campaign raised.
const OTHERS: ViewStyle = { marginTop: space.x3, gap: space.x3 };
// A view that takes focus from code is no control, so it draws no ring of its own.
const FRAME: ViewStyle = { outlineStyle: 'solid', outlineWidth: 0 };
const MORE: ViewStyle = { marginTop: space.x2, alignItems: 'flex-start' };

/** One period: its head with the amount at the right, then all that is known of it. */
function Entry({ entry }: { entry: MoneyHistoryEntryProps }): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const stacked = Math.max(layout.fontScale, theme.textScale) >= textScale.tightFrom;
  const { amount, shownAbove, office, lines, figures, covered, outside, outsideNone, source } =
    entry;
  return (
    <View testID={entry.testID}>
      <FigureCard>
        <View style={stacked ? HEAD_STACKED : HEAD}>
          <View style={NAME}>
            <Text role="label" selectable={true}>
              {entry.heading}
            </Text>
          </View>
          {amount === null ? null : <WordSpace />}
          {amount === null ? null : (
            <View style={AMOUNT}>
              <Text role="numeralHeading" tabular={true}>
                {amount}
              </Text>
            </View>
          )}
        </View>
        {office === null ? null : (
          <View style={OFFICE}>
            <Text role="caption">
              <Link href={office.href} testID={office.testID}>
                {office.title}
              </Link>
            </Text>
          </View>
        )}
        {lines.map((line) => (
          <View key={line} style={LINE}>
            <Text role="caption" tone="secondary" selectable={true}>
              {line}
            </Text>
          </View>
        ))}
        {figures.length === 0 ? null : (
          <View style={PART}>
            <FigureSet figures={figures} />
          </View>
        )}
        {covered === null ? null : (
          <View style={LINE}>
            <Text role="caption" tone="secondary" selectable={true}>
              {covered}
            </Text>
          </View>
        )}
        {outside.length === 0 ? null : (
          <View style={OTHERS}>
            <Rule variant="soft" />
            <Text role="caption" tone="secondary">
              {entry.outsideLabel}
            </Text>
            <OutsideKinds kinds={outside} />
          </View>
        )}
        {outsideNone === null ? null : (
          <View style={PART}>
            <Text role="caption" tone="secondary" selectable={true}>
              {outsideNone}
            </Text>
          </View>
        )}
        {shownAbove === null ? null : (
          <View style={LINE}>
            <Text role="caption" tone="secondary">
              {shownAbove}
            </Text>
          </View>
        )}
        {source === null ? null : <SourceLine {...source} />}
      </FigureCard>
    </View>
  );
}

/**
 * C-MoneyHistory: every campaign period on record, in the order given, each a card that reads the
 * same way: the period and its level with the amount at the right, the office, what the amount is,
 * then small donors and gifts, then what others spent, under a rule and a label of its own, and the
 * official page. The period the page shows above is its head alone. Periods are never added up or
 * set against each other. The first few stand open and one button lists the rest.
 */
export function MoneyHistory({
  title,
  notes,
  entries,
  showAll,
  showFewer,
  toggleTestID,
  frame,
  testID,
}: MoneyHistoryProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const shown = open ? entries : entries.slice(0, FIRST);
  return (
    <View
      testID={testID}
      {...(frame === undefined
        ? {}
        : { ref: frame, role: 'region' as const, 'aria-label': title, tabIndex: -1, style: FRAME })}
    >
      <SectionHeader label={title} level={3} />
      {notes.length === 0 ? null : (
        <View style={NOTE}>
          {notes.map((note) => (
            <Text key={note} role="caption" tone="secondary">
              {note}
            </Text>
          ))}
        </View>
      )}
      <View role="list" aria-label={title} style={LIST}>
        {shown.map((entry) => (
          <View key={entry.id} role="listitem">
            <Entry entry={entry} />
          </View>
        ))}
      </View>
      {entries.length <= FIRST ? null : (
        <View style={MORE}>
          <Button
            variant="secondary"
            size="sm"
            label={open ? showFewer : showAll}
            onPress={() => {
              setOpen(!open);
            }}
            testID={toggleTestID}
          />
        </View>
      )}
    </View>
  );
}
