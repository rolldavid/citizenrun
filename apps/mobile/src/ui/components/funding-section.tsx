import { useRef, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { focusTarget } from '@/ui/focus';
import { playHaptic } from '@/ui/haptic';
import { rule, size, space } from '@/ui/tokens';

import { Button } from './button';
import { FundingFooter } from './funding-footer';
import { FundingGroup, FundingPeriod } from './funding-period';
import type { FundingPeriodProps } from './funding-period';
import { useLineTarget } from './line-target';
import { Link } from './link';
import { MoneyHistory } from './money-history';
import type { MoneyHistoryProps } from './money-history';
import { Rule } from './rule';
import { useScreenScrollTo } from './screen';
import { SectionHeader } from './section-header';
import { SegmentedControl } from './segmented-control';
import { Select } from './select';
import { Skeleton } from './skeleton';
import { SourceLine } from './source-line';
import type { SourceLineProps } from './source-line';
import { Text } from './text';

export type FundingSectionProps = {
  /** The section's heading. */
  title: string;
  /** The link to how the section is counted. */
  method: { label: string; href: string };
  scope?: {
    label: string;
    value: string;
    options: readonly { value: string; label: string }[];
    /** The system the selected scope is filed with, worded; null when none is named. */
    system: string | null;
    onChange: (value: string) => void;
  };
  /**
   * The reports filed with the state about the person: a group of the scope, not of a period. It
   * follows the period's groups, and stands alone where no period is drawn.
   */
  lobbying?: FundingPeriodProps['groups'][number] | null;
  /** The requested scope is waiting for its periods. */
  periodLoading: boolean;
  /** The one line of a person with no covered period; then no period is drawn. */
  coverageLine: string | null;
  /** The page behind that line. */
  coverageLink?: SourceLineProps | null;
  /** The line that says when the seat is next elected. */
  seatLine: string | null;
  /** The periods, newest first, each with its label. */
  periods: readonly { cycle: number; label: string }[];
  /** The accessible name of the period control. */
  periodsLabel: string;
  selectedCycle: number | null;
  onSelectCycle: (cycle: number) => void;
  /** The selected period. */
  period: FundingPeriodProps | null;
  /** Every period on record, of every scope: it does not change with the scope or the period. */
  history?: MoneyHistoryProps | null;
  /** The way to that list, under the amounts of the selected period; null for none. */
  historyLink?: { label: string; testID: string } | null;
  notShown: { text: string; href: string } | null;
  /** The fixed footer line. */
  footer: string;
  /** The note that stands when a line was left out. */
  newerLines: string | null;
  /** The ids of the parts that are siblings of the section's own id. */
  partTestIDs: { method: string; scope: string; period: string; notShown: string; footer: string };
  headingLevel: 2;
  testID: string;
};

/** The maximum number of periods or scopes shown side by side. */
const MOST_CELLS = 4;
const CONTROL_LABEL_MAX = 14; // 06a C-SegmentedControl

// One column, no wider than a column of long-form text.
const SECTION: ViewStyle = { alignSelf: 'stretch', width: '100%', maxWidth: size.longForm };
const AFTER_HEADER: ViewStyle = { marginTop: space.x3 };
const BLOCK: ViewStyle = { marginTop: space.x4 };
const HISTORY: ViewStyle = { marginTop: space.x6 };
// At its own width, at the start of the column.
const NOT_SHOWN = { role: 'caption', tone: 'secondary' } as const;
const CONTROL: ViewStyle = { marginTop: space.x3, alignItems: 'flex-start' };
const SELECT: ViewStyle = { alignSelf: 'stretch', maxWidth: size.rightColumn };
// The line under the scope control, as wide as the column whatever the control's own width.
const SYSTEM: ViewStyle = { alignSelf: 'stretch', marginTop: space.x2 };
// A polite announcement for a change of period or scope.
const SAID: ViewStyle = {
  position: 'absolute',
  width: rule.hairline,
  height: rule.hairline,
  overflow: 'hidden',
};

/**
 * C-FundingSection: the frame of a person's Funding section. The heading with the link to how it is
 * counted, the scope with the system it is filed with, the coverage or seat line, the period
 * control, the selected period with a way to the list of all, the scope's own group, every period on
 * record, the not-shown line
 * and the fixed footer, in one column. The period control is nothing for one period,
 * cells side by side for two to four short names, and a list for more or longer ones. Choosing a period moves no focus
 * and is said as a status. The section has no total of its own and never picks a period.
 */
export function FundingSection({
  title,
  method,
  scope,
  lobbying,
  periodLoading,
  coverageLine,
  coverageLink = null,
  seatLine,
  periods,
  periodsLabel,
  selectedCycle,
  onSelectCycle,
  period,
  history = null,
  historyLink = null,
  notShown,
  footer,
  newerLines,
  partTestIDs,
  headingLevel,
  testID,
}: FundingSectionProps): JSX.Element {
  const notShownTarget = useLineTarget('caption', 'text');
  // Announce the requested scope only once its periods have arrived.
  const [said, setSaid] = useState<string | null>(null);
  const readyScope = periodLoading ? null : scope?.value;
  const [lastScope, setLastScope] = useState(readyScope);
  if (readyScope !== lastScope) {
    setLastScope(readyScope);
    setSaid(scope?.options.find((option) => option.value === readyScope)?.label ?? null);
  }
  const historyFrame = useRef<ViewInstance>(null);
  const scrollTo = useScreenScrollTo();
  const goToHistory = (): void => {
    const target = historyFrame.current;
    if (target === null) return;
    focusTarget(target);
    scrollTo?.(target);
  };
  const options = periods.map(({ cycle, label }) => ({ value: String(cycle), label }));
  const choose = (value: string): void => {
    const chosen = periods.find(({ cycle }) => String(cycle) === value);
    if (chosen === undefined) {
      return;
    }
    setSaid(chosen.label);
    onSelectCycle(chosen.cycle);
  };

  return (
    <View
      role="region"
      aria-label={title}
      aria-busy={periodLoading || undefined}
      style={SECTION}
      testID={testID}
    >
      <SectionHeader
        label={title}
        level={headingLevel}
        trailing={
          <Button
            variant="quiet"
            size="sm"
            label={method.label}
            href={method.href}
            testID={partTestIDs.method}
          />
        }
      />
      {scope === undefined ? null : (
        <View style={CONTROL}>
          {scope.options.length >= 2 &&
          scope.options.length <= MOST_CELLS &&
          scope.options.every(({ label }) => label.length <= CONTROL_LABEL_MAX) ? (
            <SegmentedControl
              label={scope.label}
              value={scope.value}
              options={scope.options}
              onChange={scope.onChange}
              testID={partTestIDs.scope}
            />
          ) : (
            <View style={SELECT}>
              <Select
                label={scope.label}
                value={scope.value}
                options={scope.options}
                wrapValue={true}
                placeholder={scope.label}
                onChange={(value) => {
                  playHaptic('selection');
                  scope.onChange(value);
                }}
                testID={partTestIDs.scope}
              />
            </View>
          )}
          {scope.system === null ? null : (
            <View style={SYSTEM} testID={`${partTestIDs.scope}-system`}>
              <Text role="caption" tone="secondary" selectable={true}>
                {scope.system}
              </Text>
            </View>
          )}
        </View>
      )}
      {periodLoading ? (
        <View style={{ marginTop: space.x3, gap: space.x3 }}>
          <Skeleton shape="line" lines={3} />
          <Rule variant="soft" />
          <Skeleton shape="line" lines={3} />
          <Rule variant="soft" />
          <Skeleton shape="line" lines={3} />
        </View>
      ) : (
        <>
          {coverageLine !== null ? (
            <View style={AFTER_HEADER}>
              <Text role="body" selectable={true}>
                {coverageLine}
              </Text>
              {coverageLink === null ? null : <SourceLine {...coverageLink} />}
            </View>
          ) : seatLine !== null ? (
            <View style={AFTER_HEADER}>
              <Text role="caption" tone="secondary">
                {seatLine}
              </Text>
            </View>
          ) : null}
          {periods.length < 2 ? null : periods.length <= MOST_CELLS &&
            periods.every(({ label }) => label.length <= CONTROL_LABEL_MAX) ? (
            <View style={CONTROL}>
              <SegmentedControl
                label={periodsLabel}
                value={selectedCycle === null ? '' : String(selectedCycle)}
                options={options}
                onChange={choose}
                testID={partTestIDs.period}
              />
            </View>
          ) : (
            <View style={CONTROL}>
              <View style={SELECT}>
                <Select
                  label={periodsLabel}
                  value={selectedCycle === null ? null : String(selectedCycle)}
                  options={options}
                  placeholder={periodsLabel}
                  onChange={(value) => {
                    // The cells play this themselves; a list does not.
                    playHaptic('selection');
                    choose(value);
                  }}
                  testID={partTestIDs.period}
                />
              </View>
            </View>
          )}
          {period !== null ? (
            <View style={BLOCK}>
              <FundingPeriod
                {...period}
                {...(history === null || historyLink === null
                  ? {}
                  : { historyLink: { ...historyLink, onPress: goToHistory } })}
                {...(lobbying === null || lobbying === undefined
                  ? {}
                  : { scopeGroups: [...(period.scopeGroups ?? []), lobbying] })}
              />
            </View>
          ) : lobbying === null || lobbying === undefined ? null : (
            <View style={BLOCK}>
              <FundingGroup group={lobbying} />
            </View>
          )}
          {history === null ? null : (
            <View style={HISTORY}>
              <MoneyHistory {...history} frame={historyFrame} />
            </View>
          )}
          {notShown === null ? null : (
            <View style={BLOCK}>
              <Link
                href={notShown.href}
                line={NOT_SHOWN}
                drawn={notShownTarget}
                testID={partTestIDs.notShown}
              >
                {notShown.text}
              </Link>
            </View>
          )}
        </>
      )}
      <View style={BLOCK}>
        <FundingFooter text={footer} note={newerLines} testID={partTestIDs.footer} />
      </View>
      {/* A change of scope or period is said to a screen reader as a status that waits its turn. */}
      <View style={SAID} role="status" aria-live="polite" pointerEvents="none">
        {said === null ? null : <Text role="caption">{said}</Text>}
      </View>
    </View>
  );
}
