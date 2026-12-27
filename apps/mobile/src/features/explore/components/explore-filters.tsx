import { assertNever, formatMoney } from '@citizenrun/shared';
import type { Level, TFunction } from '@citizenrun/shared';
import { useRef, useState } from 'react';
import type { JSX, Ref } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';
import Animated from 'react-native-reanimated';

import { Chip } from '@/ui/components/chip';
import { FilterSheet } from '@/ui/components/filter-sheet';
import type { FilterSheetProps } from '@/ui/components/filter-sheet';
import { KeyGroup } from '@/ui/components/key-group';
import type { KeyGroupKey } from '@/ui/components/key-group';
import { LevelMark } from '@/ui/components/level-mark';
import { Pressable } from '@/ui/components/pressable';
import { SegmentedControl } from '@/ui/components/segmented-control';
import { Switch } from '@/ui/components/switch';
import { Text } from '@/ui/components/text';
import { useKeptForm } from '@/ui/components/use-kept-form';
import { elevationStyle } from '@/ui/elevation';
import { useFade } from '@/ui/motion';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { useTight } from '@/ui/shells/use-tight';
import { useTheme } from '@/ui/theme';
import { radius, size, space, textScale } from '@/ui/tokens';

import { levelWord } from '../map/level-words';
import {
  EXPLORE_KINDS,
  levelIsOnMap,
  listsOfficesOnly,
  settledFilters,
} from '../view-models/explore.build';
import { DEFAULT_EXPLORE_FILTERS } from '../view-models/explore.types';
import type { ExploreFilters as Filters, ExploreReadyData } from '../view-models/explore.types';

import { ExploreControlButton } from './explore-control-button';
import { useExploreMapParts } from './explore-map-loader';
import { EXPLORE_TEST_IDS } from './explore-test-ids';
import { presentApplyLabel, presentFilterButtonLabel, presentKind } from './present-explore';
import type { ExploreScope } from './present-explore';
import { useExploreT } from './use-explore-t';

/** One chip of a section: its id ends the chip's testID. A level's chip carries its mark. */
type Choice = { id: string; label: string; level?: Level };

/** A value a filter can take, under the id its chip is known by. */
type Step<T> = { id: string; value: T };

const ANY = 'any';
const ALL_LEVELS = 'all';

const PAY_STEPS: readonly Step<Filters['minPayCents']>[] = [
  { id: ANY, value: null },
  { id: '10000', value: 1000000 },
  { id: '40000', value: 4000000 },
  { id: '80000', value: 8000000 },
];
const DEADLINE_STEPS: readonly Step<Filters['deadlineWithin']>[] = [
  { id: ANY, value: null },
  { id: '30', value: 30 },
  { id: '90', value: 90 },
];
const VOTE_STEPS: readonly Step<Filters['voteWithin']>[] = [
  { id: ANY, value: null },
  { id: '30', value: 30 },
  { id: '90', value: 90 },
  { id: '180', value: 180 },
];
const OPEN_STEPS: readonly Step<boolean>[] = [
  { id: ANY, value: false },
  { id: 'known', value: true },
];
const SCOPES: readonly ExploreScope[] = ['mine', 'state', 'nation'];

const CHIPS: ViewStyle = { flexDirection: 'row', flexWrap: 'wrap', gap: space.x2 };
const NOTE: ViewStyle = { paddingTop: space.x2 };
/** The levels from the widest to the smallest, as the map's control has them. */
const LEVELS: readonly Level[] = ['federal', 'state', 'county', 'local', 'special'];
const COVER: ViewStyle = { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0 };
const LEVEL_CHIP: ViewStyle = { borderRadius: radius.full };
const LEVEL_BODY: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x2,
  minHeight: size.chipSmall,
  paddingLeft: space.x2,
  paddingRight: space.x3,
};

/** A level as a small chip with its mark: a choice among the levels. */
function LevelChip({
  level,
  label,
  selected,
  focusable,
  target,
  onPress,
  testID,
}: {
  level: Level;
  label: string;
  selected: boolean;
  focusable: boolean;
  target: Ref<ViewInstance>;
  onPress: () => void;
  testID: string;
}): JSX.Element {
  const theme = useTheme();
  const chosen = useFade(selected);
  return (
    <View
      style={[
        LEVEL_CHIP,
        // The panel is a surface, so a level nobody chose is filled with the well.
        { backgroundColor: theme.color.well },
        selected ? elevationStyle(theme.name, 'brand') : null,
      ]}
    >
      <Pressable
        ref={target}
        role="radio"
        label={label}
        state={{ checked: selected }}
        haptic="selection"
        feedback="fill"
        hover="fill"
        radius={radius.full}
        drawn={{ width: size.target, height: size.chipSmall }}
        focusable={focusable}
        testID={testID}
        onPress={onPress}
      >
        <View style={LEVEL_BODY}>
          <Animated.View
            style={[COVER, LEVEL_CHIP, { backgroundColor: theme.color.selectedBg }, chosen]}
            pointerEvents="none"
          />
          <LevelMark level={level} />
          <Text role="label" tone={selected ? 'onBrand' : 'primary'}>
            {label}
          </Text>
        </View>
      </Pressable>
    </View>
  );
}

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
            onSurface: true,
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
          return choice.level === undefined ? (
            <Chip key={choice.id} label={choice.label} {...shared} />
          ) : (
            <LevelChip
              key={choice.id}
              level={choice.level}
              label={choice.label}
              selected={shared.selected}
              focusable={shared.focusable}
              target={shared.ref}
              onPress={shared.onPress}
              testID={shared.testID}
            />
          );
        })}
      </View>
    </KeyGroup>
  );
}

/**
 * One choice of a few short steps, as one track in equal cells: what belongs together stands together,
 * on one line. Where the text is too large for a line of cells the steps are chips, which wrap.
 */
function StepChoice(props: Parameters<typeof ChoiceChips>[0]): JSX.Element {
  const { label, choices, selectedId, onSelect, testID } = props;
  const tight = useTight();
  const large = useTheme().textScale >= textScale.tightFrom;
  if (tight || large || selectedId === null) return <ChoiceChips {...props} />;
  return (
    <SegmentedControl
      label={label}
      value={selectedId}
      options={choices.map((choice) => ({ value: choice.id, label: choice.label }))}
      onChange={onSelect}
      ground="surface"
      fill={true}
      testID={testID}
    />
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

/**
 * What the grid shows: offices, candidates and posts, each on or off, one at least on. A filter and
 * an order are on offices alone, so while one is set the offices are the only choice.
 */
function ShowChoices({
  label,
  filters,
  change,
}: {
  label: string;
  filters: Filters;
  change: (next: Filters) => void;
}): JSX.Element {
  const { t } = useExploreT();
  const officesOnly = listsOfficesOnly(filters);
  const { show } = filters;
  const isOn = (kind: (typeof EXPLORE_KINDS)[number]): boolean =>
    officesOnly ? kind === 'office' : show[kind];
  const kinds = officesOnly ? EXPLORE_KINDS.filter((kind) => kind === 'office') : EXPLORE_KINDS;
  return (
    <View>
      <View role="group" aria-label={label} style={CHIPS} testID={EXPLORE_TEST_IDS.filterShow}>
        {kinds.map((kind) => (
          <Chip
            key={kind}
            size="sm"
            onSurface={true}
            role="checkbox"
            label={presentKind(kind, t)}
            selected={isOn(kind)}
            testID={`${EXPLORE_TEST_IDS.filterShow}-${kind}`}
            onPress={() => {
              const next = { ...show, [kind]: !show[kind] };
              // The last one on stays on: a grid of nothing is no choice.
              if (!officesOnly && EXPLORE_KINDS.some((each) => next[each])) {
                change({ ...filters, show: next });
              }
            }}
          />
        ))}
      </View>
      {officesOnly ? (
        <View style={NOTE}>
          <Text role="caption" tone="secondary">
            {t('explore:filters.showNote')}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

/**
 * The sections, in their order, editing `filters` through `change`. While the map's own buttons are
 * in view they alone choose the level (D-1142): the sheet then only says which one is in force.
 */
function sectionsOf(
  data: ExploreReadyData,
  levelOnMap: boolean,
  filters: Filters,
  change: (next: Filters) => void,
  t: TFunction,
  locale: string,
): FilterSheetProps['sections'] {
  const labels = {
    minPay: t('explore:filters.minPay'),
    deadline: t('explore:filters.deadline'),
    voteWithin: t('explore:filters.voteWithin'),
    openSeat: t('explore:filters.openSeat'),
    level: t('explore:filters.level'),
    where: t('explore:filters.where'),
    show: t('explore:filters.show'),
  };
  const setStep = <T,>(steps: readonly Step<T>[], id: string, set: (value: T) => Filters): void => {
    const step = steps.find((each) => each.id === id);
    if (step !== undefined) change(set(step.value));
  };
  const where: FilterSheetProps['sections'] = !data.hasLocation
    ? // With no place of their own a person is shown the whole country, and there is no choice.
      []
    : [
        {
          id: 'where',
          label: labels.where,
          content: (
            <StepChoice
              label={labels.where}
              choices={SCOPES.map((scope) => ({ id: scope, label: scopeLabel(scope, t) }))}
              selectedId={filters.scope ?? 'mine'}
              onSelect={(id) => {
                const scope = SCOPES.find((each) => each === id);
                // Their own districts are where Explore starts: choosing them is no filter.
                if (scope !== undefined) {
                  change({ ...filters, scope: scope === 'mine' ? null : scope });
                }
              }}
              testID={EXPLORE_TEST_IDS.filterWhere}
            />
          ),
        },
      ];

  const levelSection: FilterSheetProps['sections'] = !levelOnMap
    ? [
        {
          id: 'level',
          label: labels.level,
          content: (
            <ChoiceChips
              label={labels.level}
              choices={[
                { id: ALL_LEVELS, label: t('explore:map.levelAll') },
                ...LEVELS.map((level) => ({ id: level, label: levelWord(level, t), level })),
              ]}
              selectedId={filters.level ?? ALL_LEVELS}
              onSelect={(id) => {
                change({ ...filters, level: LEVELS.find((each) => each === id) ?? null });
              }}
              testID={EXPLORE_TEST_IDS.filterLevel}
            />
          ),
        },
      ]
    : filters.level === null
      ? []
      : [
          {
            id: 'level',
            label: null,
            content: (
              <Text role="caption" tone="secondary" testID={EXPLORE_TEST_IDS.filterLevelNote}>
                {t('explore:filters.levelOnMap', { level: levelWord(filters.level, t) })}
              </Text>
            ),
          },
        ];

  return [
    {
      id: 'minPay',
      label: labels.minPay,
      content: (
        <View>
          <StepChoice
            label={labels.minPay}
            choices={PAY_STEPS.map(({ id, value }) => ({
              id,
              label: value === null ? t('explore:filterOption.any') : formatMoney(value, locale),
            }))}
            selectedId={stepIdOf(PAY_STEPS, filters.minPayCents)}
            onSelect={(id) => {
              setStep(PAY_STEPS, id, (minPayCents) => ({ ...filters, minPayCents }));
            }}
            testID={EXPLORE_TEST_IDS.filterMinPay}
          />
          {filters.minPayCents === null ? null : <UnknownNote />}
        </View>
      ),
    },
    {
      id: 'fitsDayJob',
      label: null,
      content: (
        <Switch
          value={filters.fitsDayJob}
          onChange={(fitsDayJob) => {
            change({ ...filters, fitsDayJob });
          }}
          label={t('explore:filters.fitsDayJob')}
          helper={t('explore:filters.dayJobHelp')}
          testID={EXPLORE_TEST_IDS.filterFitsDayJob}
        />
      ),
    },
    {
      id: 'deadline',
      label: labels.deadline,
      content: (
        <StepChoice
          label={labels.deadline}
          choices={DEADLINE_STEPS.map(({ id, value }) => ({
            id,
            label:
              value === null
                ? t('explore:filterOption.anyTime')
                : t('explore:filters.days', { count: value }),
          }))}
          selectedId={stepIdOf(DEADLINE_STEPS, filters.deadlineWithin)}
          onSelect={(id) => {
            setStep(DEADLINE_STEPS, id, (deadlineWithin) => ({ ...filters, deadlineWithin }));
          }}
          testID={EXPLORE_TEST_IDS.filterDeadline}
        />
      ),
    },
    {
      id: 'voteWithin',
      label: labels.voteWithin,
      content: (
        <View>
          <StepChoice
            label={labels.voteWithin}
            choices={VOTE_STEPS.map(({ id, value }) => ({
              id,
              label:
                value === null
                  ? t('explore:filterOption.anyTime')
                  : t('explore:filters.days', { count: value }),
            }))}
            selectedId={stepIdOf(VOTE_STEPS, filters.voteWithin)}
            onSelect={(id) => {
              setStep(VOTE_STEPS, id, (voteWithin) => ({ ...filters, voteWithin }));
            }}
            testID={EXPLORE_TEST_IDS.filterVote}
          />
          {filters.voteWithin === null ? null : (
            <View style={NOTE}>
              <Text role="caption" tone="secondary">
                {t('explore:filters.voteNote')}
              </Text>
            </View>
          )}
        </View>
      ),
    },
    {
      id: 'openSeat',
      label: labels.openSeat,
      content: (
        <View>
          <StepChoice
            label={labels.openSeat}
            choices={OPEN_STEPS.map(({ id, value }) => ({
              id,
              label: value
                ? t('explore:filterOption.openSeatLikely')
                : t('explore:filterOption.any'),
            }))}
            selectedId={stepIdOf(OPEN_STEPS, filters.openSeat)}
            onSelect={(id) => {
              setStep(OPEN_STEPS, id, (openSeat) => ({ ...filters, openSeat }));
            }}
            testID={EXPLORE_TEST_IDS.filterOpenSeat}
          />
          {filters.openSeat ? (
            <View style={NOTE}>
              <Text role="caption" tone="secondary">
                {t('explore:filters.openSeatNote')}
              </Text>
            </View>
          ) : null}
        </View>
      ),
    },
    ...levelSection,
    ...where,
    {
      id: 'show',
      label: labels.show,
      content: <ShowChoices label={labels.show} filters={filters} change={change} />,
    },
  ];
}

/**
 * Filters: the button, with the number of filters in force, and what it opens. On a phone that is a
 * sheet, which edits a copy of the filters and applies it as it closes, whichever way it is closed. On a
 * wider screen it is a popover under the button: each change applies at once to the grid and the map
 * beside it, and the foot's button closes it. The foot counts the offices the choices leave.
 */
export function ExploreFilters({
  data,
  form,
}: {
  data: ExploreReadyData;
  form: 'labeled' | 'icon';
}): JSX.Element {
  const { t, locale } = useExploreT();
  const anchor = useRef<ViewInstance>(null);
  const { filters, filtersOpen, activeFilterCount } = data;
  const onMap = levelIsOnMap(data, useBreakpoint().breakpoint);
  // The buttons come with the map's code, which can still be on its way or fail to arrive.
  const levelOnMap = useExploreMapParts(onMap) !== null && onMap;
  const compact = useKeptForm(filtersOpen);
  /** What the sheet's controls show until it closes. */
  const [pending, setPending] = useState<Filters>(filters);
  /** The sheet holds a choice that is not in force yet. */
  const [unapplied, setUnapplied] = useState(false);
  const [seenOpen, setSeenOpen] = useState(filtersOpen);
  if (seenOpen !== filtersOpen) {
    setSeenOpen(filtersOpen);
    // Each time the sheet opens it starts from the filters in force.
    if (filtersOpen) {
      setPending(filters);
      setUnapplied(false);
    }
  }
  const shown = compact ? pending : filters;

  const change = (next: Filters): void => {
    const settled = settledFilters(next);
    if (!compact) {
      data.onApplyFilters(settled);
      return;
    }
    setPending(settled);
    setUnapplied(true);
    data.onPendingFiltersChange(settled);
  };
  /** Every way out keeps what was chosen, as on a wider screen, where each choice is in force at once. */
  const close = (): void => {
    if (compact && unapplied) data.onApplyFilters(pending);
    data.onCloseFilters();
  };

  return (
    <>
      <ExploreControlButton
        icon="filter"
        label={presentFilterButtonLabel(activeFilterCount, t)}
        form={form}
        open={filtersOpen}
        badge={activeFilterCount}
        anchor={anchor}
        testID={EXPLORE_TEST_IDS.filterOpen}
        onPress={data.onOpenFilters}
      />
      <FilterSheet
        open={filtersOpen}
        onClose={close}
        anchor={anchor}
        title={t('explore:filters.title')}
        sections={sectionsOf(data, levelOnMap, shown, change, t, locale)}
        applyLabel={presentApplyLabel(data.pendingTotal, shown.show.office, t)}
        onApply={close}
        clearLabel={t('explore:filters.clear')}
        onClear={() => {
          setPending({ ...DEFAULT_EXPLORE_FILTERS, sort: filters.sort });
          setUnapplied(false);
          data.onClearFilters();
        }}
        testID={EXPLORE_TEST_IDS.filter}
      />
    </>
  );
}
