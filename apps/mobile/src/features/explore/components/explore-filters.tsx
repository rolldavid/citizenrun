import { assertNever, formatMoney } from '@citizenrun/shared';
import type { Issue, TFunction } from '@citizenrun/shared';
import { useRef, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { Chip } from '@/ui/components/chip';
import { FilterSheet } from '@/ui/components/filter-sheet';
import type { FilterSheetProps } from '@/ui/components/filter-sheet';
import { IssueChip } from '@/ui/components/issue-chip';
import { KeyGroup } from '@/ui/components/key-group';
import type { KeyGroupKey } from '@/ui/components/key-group';
import { RadioGroup } from '@/ui/components/radio-group';
import { Switch } from '@/ui/components/switch';
import { Text } from '@/ui/components/text';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useEscapeListener } from '@/ui/shortcuts';
import { space } from '@/ui/tokens';

import { DEFAULT_EXPLORE_FILTERS } from '../view-models/explore.types';
import type { ExploreFilters as Filters, ExploreReadyData } from '../view-models/explore.types';

import { EXPLORE_TEST_IDS } from './explore-test-ids';
import {
  EXPLORE_SORTS,
  MINE_CHIP_ID,
  presentApplyLabel,
  presentChips,
  presentSortOption,
} from './present-explore';
import type { ExploreScope } from './present-explore';
import { useExploreT } from './use-explore-t';

/** One chip of a section: its id ends the chip's testID. An issue's chip carries the issue. */
type Choice = { id: string; label: string; issue?: Issue };

/** A value a filter can take, under the id its chip is known by. */
type Step<T> = { id: string; value: T };

const ANY = 'any';

const PAY_STEPS: readonly Step<Filters['minPayCents']>[] = [
  { id: ANY, value: null },
  { id: '10000', value: 1000000 },
  { id: '40000', value: 4000000 },
  { id: '80000', value: 8000000 },
];
const HOURS_STEPS: readonly Step<Filters['maxHours']>[] = [
  { id: ANY, value: null },
  { id: '10', value: 10 },
  { id: '20', value: 20 },
  { id: '40', value: 40 },
];
const DEADLINE_STEPS: readonly Step<Filters['deadlineWithin']>[] = [
  { id: ANY, value: null },
  { id: '30', value: 30 },
  { id: '90', value: 90 },
];
const IMPACT_STEPS: readonly Step<Filters['minImpact']>[] = [
  { id: ANY, value: null },
  { id: '25', value: 25 },
  { id: '51', value: 51 },
];
const EASE_STEPS: readonly Step<Filters['minEase']>[] = [
  { id: ANY, value: null },
  { id: '34', value: 34 },
  { id: '67', value: 67 },
];
const SCOPES: readonly ExploreScope[] = ['mine', 'state', 'nation'];

const CHIPS: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: space.x2 };
const NOTE: ViewStyle = { paddingTop: space.x2 };
// The panel stands at the top of its row and is never higher than it: the slot is as high as the
// row, and the panel gives way inside it.
const PANEL_SLOT: ViewStyle = { alignSelf: 'stretch', minHeight: 0 };

/** The step an arrow key takes through a section's chips: on to the next, or back to the one before. */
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

/**
 * The chips of one section, as one choice: a single Tab stop with the arrow keys inside. A press on
 * the chosen chip leaves it chosen.
 */
function ChoiceChips({
  label,
  choices,
  selectedId,
  onSelect,
  testID,
}: {
  label: string;
  choices: readonly Choice[];
  /** Null while none is chosen. */
  selectedId: string | null;
  onSelect: (id: string) => void;
  testID: string;
}): JSX.Element {
  const targets = useRef<(ViewInstance | null)[]>([]);
  // The one chip in the Tab order: the chosen one, or the first.
  const stop = Math.max(
    choices.findIndex((choice) => choice.id === selectedId),
    0,
  );
  const choose = (id: string): void => {
    if (id !== selectedId) onSelect(id);
  };
  const onKeyDown = (event: KeyGroupKey): void => {
    const step = stepOf(event.key);
    if (step === null) return;
    event.preventDefault();
    const index = stop + step;
    const next = choices[index];
    if (next === undefined) return;
    choose(next.id);
    targets.current[index]?.focus();
  };

  return (
    <KeyGroup role="radiogroup" accessibilityLabel={label} testID={testID} onKeyDown={onKeyDown}>
      <View style={CHIPS}>
        {choices.map((choice, index) => {
          const shared = {
            size: 'sm',
            role: 'radio',
            selected: choice.id === selectedId,
            focusable: index === stop,
            ref: (target: ViewInstance | null): void => {
              targets.current[index] = target;
            },
            onPress: (): void => {
              choose(choice.id);
            },
            testID: `${testID}-${choice.id}`,
          } as const;
          return choice.issue === undefined ? (
            <Chip key={choice.id} label={choice.label} {...shared} />
          ) : (
            <IssueChip
              key={choice.id}
              issueId={choice.issue.id}
              name={choice.label}
              label={choice.issue.name}
              {...shared}
            />
          );
        })}
      </View>
    </KeyGroup>
  );
}

/** Says that a filter on a fact leaves out the offices whose value nobody knows. */
function UnknownNote(): JSX.Element {
  const { t } = useExploreT();
  return (
    <View style={NOTE}>
      <Text role="caption" tone="secondary">
        {t('explore:filters.unknownNote')}
      </Text>
    </View>
  );
}

/** The id of the step that holds `value`; null when none does. */
function stepIdOf<T>(steps: readonly Step<T>[], value: T): string | null {
  return steps.find((step) => step.value === value)?.id ?? null;
}

function scopeLabel(scope: ExploreScope, t: TFunction): string {
  switch (scope) {
    case 'mine':
      return t('explore:filterOption.whereMine');
    case 'state':
      return t('explore:filterOption.whereState');
    case 'nation':
      return t('explore:filterOption.whereNation');
    default:
      return assertNever(scope);
  }
}

function impactLabel(value: Filters['minImpact'], t: TFunction): string {
  switch (value) {
    case null:
      return t('explore:filterOption.any');
    case 25:
      return t('explore:filterOption.impactMedium');
    case 51:
      return t('explore:filterOption.impactHigh');
    default:
      return assertNever(value);
  }
}

function easeLabel(value: Filters['minEase'], t: TFunction): string {
  switch (value) {
    case null:
      return t('explore:filterOption.any');
    case 34:
      return t('explore:filterOption.easeAverage');
    case 67:
      return t('explore:filterOption.easeEasy');
    default:
      return assertNever(value);
  }
}

/** The nine sections, in their order, editing `filters` through `change`. */
function sectionsOf(
  data: ExploreReadyData,
  filters: Filters,
  change: (next: Filters) => void,
  t: TFunction,
  locale: string,
): FilterSheetProps['sections'] {
  /** A section of chips over the steps of one filter. */
  const steps = <T,>(
    label: string,
    all: readonly Step<T>[],
    value: T,
    labelOf: (value: T) => string,
    set: (value: T) => Filters,
    testID: string,
    note: boolean,
  ): JSX.Element => (
    <View>
      <ChoiceChips
        label={label}
        choices={all.map((step) => ({ id: step.id, label: labelOf(step.value) }))}
        selectedId={stepIdOf(all, value)}
        onSelect={(id) => {
          const step = all.find((each) => each.id === id);
          if (step !== undefined) change(set(step.value));
        }}
        testID={testID}
      />
      {note ? <UnknownNote /> : null}
    </View>
  );

  const issueChoices: Choice[] = presentChips(data.issues, data.viewerIssueIds, t).map((chip) => {
    const issue =
      chip.kind === 'issue' ? data.issues.find((each) => each.id === chip.issueId) : undefined;
    return issue === undefined
      ? { id: chip.id, label: chip.label }
      : { id: chip.id, label: chip.label, issue };
  });
  // Without a location the client knows no district and no state: the whole country alone is offered.
  const scopes = data.hasLocation ? SCOPES : SCOPES.filter((scope) => scope === 'nation');

  const labels = {
    sort: t('explore:filters.sort'),
    issue: t('explore:filters.issue'),
    where: t('explore:filters.where'),
    minPay: t('explore:filters.minPay'),
    fitsDayJob: t('explore:filters.fitsDayJob'),
    hours: t('explore:filters.hours'),
    deadline: t('explore:filters.deadline'),
    impact: t('explore:filters.impact'),
    ease: t('explore:filters.ease'),
  };

  return [
    {
      id: 'sort',
      label: labels.sort,
      content: (
        <RadioGroup
          label={labels.sort}
          labelHidden={true}
          value={filters.sort}
          options={EXPLORE_SORTS.map((sort) => ({
            value: sort,
            label: presentSortOption(sort, t),
          }))}
          onChange={(value) => {
            const sort = EXPLORE_SORTS.find((each) => each === value);
            if (sort !== undefined) change({ ...filters, sort });
          }}
          testID={EXPLORE_TEST_IDS.sort}
        />
      ),
    },
    {
      id: 'issue',
      label: labels.issue,
      content: (
        // The issue is the chip row's own choice: it is taken at once, at every width.
        <ChoiceChips
          label={labels.issue}
          choices={issueChoices}
          selectedId={data.selectedIssueId ?? MINE_CHIP_ID}
          onSelect={(id) => {
            data.onSelectIssue(id === MINE_CHIP_ID ? null : id);
          }}
          testID={EXPLORE_TEST_IDS.filterIssue}
        />
      ),
    },
    {
      id: 'where',
      label: labels.where,
      content: (
        <ChoiceChips
          label={labels.where}
          choices={scopes.map((scope) => ({ id: scope, label: scopeLabel(scope, t) }))}
          selectedId={filters.scope}
          onSelect={(id) => {
            const scope = scopes.find((each) => each === id);
            if (scope !== undefined) change({ ...filters, scope });
          }}
          testID={EXPLORE_TEST_IDS.filterWhere}
        />
      ),
    },
    {
      id: 'minPay',
      label: labels.minPay,
      content: steps(
        labels.minPay,
        PAY_STEPS,
        filters.minPayCents,
        (cents) => (cents === null ? t('explore:filterOption.any') : formatMoney(cents, locale)),
        (minPayCents) => ({ ...filters, minPayCents }),
        EXPLORE_TEST_IDS.filterMinPay,
        true,
      ),
    },
    {
      id: 'fitsDayJob',
      label: labels.fitsDayJob,
      content: (
        <Switch
          value={filters.fitsDayJob}
          onChange={(fitsDayJob) => {
            change({ ...filters, fitsDayJob });
          }}
          label={t('explore:filterOption.fitsDayJob')}
          testID={EXPLORE_TEST_IDS.filterFitsDayJob}
        />
      ),
    },
    {
      id: 'hours',
      label: labels.hours,
      content: steps(
        labels.hours,
        HOURS_STEPS,
        filters.maxHours,
        (hours) =>
          hours === null
            ? t('explore:filterOption.any')
            : t('explore:filterOption.hours', { count: hours }),
        (maxHours) => ({ ...filters, maxHours }),
        EXPLORE_TEST_IDS.filterHours,
        true,
      ),
    },
    {
      id: 'deadline',
      label: labels.deadline,
      content: steps(
        labels.deadline,
        DEADLINE_STEPS,
        filters.deadlineWithin,
        (days) =>
          days === null
            ? t('explore:filterOption.anyTime')
            : t('explore:filterOption.within', { count: days }),
        (deadlineWithin) => ({ ...filters, deadlineWithin }),
        EXPLORE_TEST_IDS.filterDeadline,
        false,
      ),
    },
    {
      id: 'impact',
      label: labels.impact,
      content: steps(
        labels.impact,
        IMPACT_STEPS,
        filters.minImpact,
        (value) => impactLabel(value, t),
        (minImpact) => ({ ...filters, minImpact }),
        EXPLORE_TEST_IDS.filterImpact,
        true,
      ),
    },
    {
      id: 'ease',
      label: labels.ease,
      content: steps(
        labels.ease,
        EASE_STEPS,
        filters.minEase,
        (value) => easeLabel(value, t),
        (minEase) => ({ ...filters, minEase }),
        EXPLORE_TEST_IDS.filterEase,
        true,
      ),
    },
  ];
}

/**
 * Explore's filters and sorts. On a phone and a tablet the sheet edits a copy of the filters, which
 * the foot's button applies; each change asks for the count that button shows. On a desktop the
 * panel applies each change at once. The issue is the chip row's choice and is taken at once at
 * every width.
 */
export function ExploreFilters({
  data,
  dialog = false,
}: {
  data: ExploreReadyData;
  dialog?: boolean;
}): JSX.Element | null {
  const { t, locale } = useExploreT();
  const expanded = useBreakpoint().breakpoint === 'expanded';
  const { filters, filtersOpen } = data;
  /** What the sheet's controls show until the foot's button applies it. */
  const [pending, setPending] = useState<Filters>(filters);
  const [seenOpen, setSeenOpen] = useState(filtersOpen);
  if (seenOpen !== filtersOpen) {
    setSeenOpen(filtersOpen);
    // Each time the sheet opens it starts from the filters in force.
    if (filtersOpen) setPending(filters);
  }
  // The panel is no overlay, so Escape is the screen's to give it.
  useEscapeListener(data.onCloseFilters, expanded && !dialog && filtersOpen);

  const change = (next: Filters): void => {
    if (expanded) {
      data.onApplyFilters(next);
      return;
    }
    setPending(next);
    data.onPendingFiltersChange(next);
  };

  const sheet = (
    <FilterSheet
      dialog={dialog}
      open={filtersOpen}
      onClose={data.onCloseFilters}
      title={t('explore:filters.title')}
      sections={sectionsOf(data, expanded ? filters : pending, change, t, locale)}
      applyLabel={presentApplyLabel(expanded ? data.total : data.pendingTotal, t)}
      onApply={() => {
        // Desktop choices are already live, including in a narrow desktop dialog.
        if (!expanded) data.onApplyFilters(pending);
        data.onCloseFilters();
      }}
      clearLabel={t('explore:filters.clear')}
      onClear={() => {
        setPending(DEFAULT_EXPLORE_FILTERS);
        data.onClearFilters();
      }}
      testID={EXPLORE_TEST_IDS.filter}
    />
  );
  if (!expanded || dialog) {
    return sheet;
  }
  return filtersOpen ? <View style={PANEL_SLOT}>{sheet}</View> : null;
}
