import { useRef, useState } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewInstance, ViewStyle } from 'react-native';

import { KeyGroup, menuRowAfterKey } from '@/ui/components/key-group';
import type { KeyGroupKey } from '@/ui/components/key-group';
import { Popover } from '@/ui/components/popover';
import { Pressable } from '@/ui/components/pressable';
import { Sheet } from '@/ui/components/sheet';
import { Text } from '@/ui/components/text';
import { useKeptForm } from '@/ui/components/use-kept-form';
import { useTheme } from '@/ui/theme';
import { radius, rule, size, space } from '@/ui/tokens';

import { sortsFor } from '../view-models/explore.build';
import type { ExploreReadyData, ExploreSort as Sort } from '../view-models/explore.types';

import { ExploreControlButton } from './explore-control-button';
import { EXPLORE_TEST_IDS } from './explore-test-ids';
import {
  presentSortGroup,
  presentSortHelp,
  presentSortOption,
  presentSortShort,
} from './present-explore';
import { useExploreT } from './use-explore-t';

const ROW: ViewStyle = {
  flexDirection: 'row',
  alignItems: 'center',
  gap: space.x3,
  paddingHorizontal: space.x3,
  paddingVertical: space.x2,
};
const WORDS: ViewStyle = { flex: 1, minWidth: 0 };
const HEADING: ViewStyle = { paddingHorizontal: space.x3, paddingTop: space.x3 };
const CIRCLE: ViewStyle = {
  width: size.radio,
  height: size.radio,
  alignItems: 'center',
  justifyContent: 'center',
  borderWidth: rule.control,
  borderRadius: radius.full,
};
const DOT: ViewStyle = { width: size.radioDot, height: size.radioDot, borderRadius: radius.full };

/** The orders with a radio mark each, under the names of their groups: Up and Down move through them, and a press chooses one. */
function SortRows({
  groups,
  chosen,
  hasIssues,
  roomy,
  onChoose,
}: {
  groups: ReturnType<typeof sortsFor>;
  chosen: Sort;
  hasIssues: boolean;
  /** Rows as high as a list's on a phone. */
  roomy: boolean;
  onChoose: (sort: Sort) => void;
}): JSX.Element {
  const { t } = useExploreT();
  const theme = useTheme();
  const rows = useRef<(ViewInstance | null)[]>([]);
  const sorts = groups.flatMap((group) => group.sorts);
  // The one row in the Tab order; the menu opens on the chosen one.
  const [active, setActive] = useState(() => Math.max(0, sorts.indexOf(chosen)));
  const entered = useRef(false);
  const onRowFocus = (index: number): void => {
    const isEntry = !entered.current;
    entered.current = true;
    if (isEntry && index !== active) {
      // The window gives its first focus to its first view that takes one, not to the Tab stop.
      queueMicrotask(() => {
        rows.current[active]?.focus();
      });
      return;
    }
    setActive(index);
  };
  const onKeyDown = (event: KeyGroupKey): void => {
    const next = menuRowAfterKey(event.key, active, sorts.length);
    if (next === null) return;
    event.preventDefault();
    setActive(next);
    rows.current[next]?.focus();
  };
  return (
    <KeyGroup
      role="radiogroup"
      accessibilityLabel={t('explore:filters.sort')}
      testID={EXPLORE_TEST_IDS.sort}
      onKeyDown={onKeyDown}
    >
      {groups.map((group) => (
        <View key={group.id}>
          <View style={HEADING}>
            <Text role="captionStrong" tone="secondary">
              {presentSortGroup(group.id, t)}
            </Text>
          </View>
          {group.sorts.map((sort) => {
            const index = sorts.indexOf(sort);
            const isChosen = sort === chosen;
            const name = presentSortOption(sort, hasIssues, t);
            const help = presentSortHelp(sort, t);
            return (
              <Pressable
                key={sort}
                ref={(row) => {
                  rows.current[index] = row;
                }}
                role="radio"
                label={help === null ? name : `${name}. ${help}`}
                state={{ checked: isChosen }}
                haptic="selection"
                hover="fill"
                feedback="fill"
                radius={radius.tile}
                focusable={index === active}
                onFocusChange={(focused) => {
                  if (focused) onRowFocus(index);
                }}
                testID={`${EXPLORE_TEST_IDS.sort}-${sort}`}
                onPress={() => {
                  onChoose(sort);
                }}
              >
                <View style={[ROW, { minHeight: roomy ? size.listRowMin : size.listRowCompact }]}>
                  <View
                    style={[
                      CIRCLE,
                      { borderColor: isChosen ? theme.color.brand : theme.color.rule },
                    ]}
                  >
                    {isChosen ? (
                      <View style={[DOT, { backgroundColor: theme.color.brand }]} />
                    ) : null}
                  </View>
                  <View style={WORDS}>
                    <Text role={isChosen ? 'bodyStrong' : 'body'}>{name}</Text>
                    {help === null ? null : (
                      <Text role="caption" tone="secondary">
                        {help}
                      </Text>
                    )}
                  </View>
                </View>
              </Pressable>
            );
          })}
        </View>
      ))}
    </KeyGroup>
  );
}

/**
 * Sort: the button that names the order in force, and the menu of orders it opens under itself, a
 * sheet on a phone. A choice applies at once and closes the menu. The order is the API's own.
 */
export function ExploreSort({
  data,
  form,
}: {
  data: ExploreReadyData;
  form: 'labeled' | 'icon';
}): JSX.Element {
  const { t } = useExploreT();
  const anchor = useRef<ViewInstance>(null);
  const [open, setOpen] = useState(false);
  const compact = useKeptForm(open);
  const hasIssues = data.viewerIssueIds.length > 0;
  const { sort } = data.filters;
  const close = (): void => {
    setOpen(false);
  };
  const title = t('explore:filters.sort');
  const rows = (
    <SortRows
      groups={sortsFor({ hasIssues, chosen: sort })}
      chosen={sort}
      hasIssues={hasIssues}
      roomy={compact}
      onChoose={(next) => {
        close();
        if (next !== sort) data.onSelectSort(next);
      }}
    />
  );
  return (
    <>
      <ExploreControlButton
        icon="sort"
        label={t('explore:sort.button', { order: presentSortOption(sort, hasIssues, t) })}
        form={form}
        open={open}
        chevron={true}
        word={presentSortShort(sort, t)}
        anchor={anchor}
        testID={EXPLORE_TEST_IDS.sortOpen}
        onPress={() => {
          setOpen(true);
        }}
      />
      {compact ? (
        <Sheet open={open} onClose={close} title={title} testID={EXPLORE_TEST_IDS.sortMenu}>
          {rows}
        </Sheet>
      ) : (
        <Popover
          open={open}
          onClose={close}
          anchor={anchor}
          placement="below-end"
          width={size.accountMenu}
          padded="rows"
          label={title}
          testID={EXPLORE_TEST_IDS.sortMenu}
        >
          {rows}
        </Popover>
      )}
    </>
  );
}
