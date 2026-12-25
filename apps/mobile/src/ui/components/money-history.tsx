import { useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTheme } from '@/ui/theme';
import { space, textScale } from '@/ui/tokens';

import { Button } from './button';
import { WordSpace } from './fact-row';
import { FigureCard } from './figure-head';
import { FigureSet } from './figure-set';
import type { SetFigure } from './figure-set';
import { Link } from './link';
import { OutsideKinds } from './outside-totals';
import type { OutsideKind } from './outside-totals';
import { SectionHeader } from './section-header';
import { SourceLine } from './source-line';
import type { SourceLineProps } from './source-line';
import { Tag } from './tag';
import { Text } from './text';

/** One campaign period on record. */
export type MoneyHistoryEntryProps = {
  id: string;
  /** The period and the level it was run at. */
  heading: string;
  /** The amount raised; null reads "not known yet". */
  amount: string | null;
  /** False for a period no report covers: then no amount and no tag is drawn. */
  hasAmount: boolean;
  /** The office of the period, with its page where it has one. */
  office: { title: string; href: string; testID: string } | null;
  /** What the amount is and the days it covers, or why there is none; then what qualifies it. */
  lines: readonly string[];
  /** Small donors, gifts and the average, those that are known. */
  figures: readonly SetFigure[];
  /** Which gifts the average is of. */
  covered: string | null;
  outside: readonly OutsideKind[];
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
const MORE: ViewStyle = { marginTop: space.x2, alignItems: 'flex-start' };

/** One period: its head with the amount at the right, then all that is known of it. */
function Entry({ entry }: { entry: MoneyHistoryEntryProps }): JSX.Element {
  const theme = useTheme();
  const layout = useBreakpoint();
  const stacked = Math.max(layout.fontScale, theme.textScale) >= textScale.tightFrom;
  const { amount, hasAmount, office, lines, figures, covered, outside, outsideNone, source } =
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
          {hasAmount ? <WordSpace /> : null}
          {!hasAmount ? null : (
            <View style={AMOUNT}>
              {amount === null ? (
                <Tag variant="unknown" />
              ) : (
                <Text role="numeralHeading" tabular={true}>
                  {amount}
                </Text>
              )}
            </View>
          )}
        </View>
        {office === null ? null : (
          <View style={LINE}>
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
          <View style={PART}>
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
        {source === null ? null : <SourceLine {...source} />}
      </FigureCard>
    </View>
  );
}

/**
 * C-MoneyHistory: every campaign period on record, in the order given, each a card that reads the
 * same way: the period and its level with the amount at the right, the office, what the amount is,
 * then small donors, gifts and outside spending, and the official page. Periods are never added up
 * or set against each other. The first few stand open and one button lists the rest.
 */
export function MoneyHistory({
  title,
  notes,
  entries,
  showAll,
  showFewer,
  toggleTestID,
  testID,
}: MoneyHistoryProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const shown = open ? entries : entries.slice(0, FIRST);
  return (
    <View testID={testID}>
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
