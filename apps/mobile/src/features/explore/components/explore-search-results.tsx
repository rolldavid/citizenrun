import type { CardContext } from '@citizenrun/cards';
import { assertNever } from '@citizenrun/shared';
import { useMemo } from 'react';
import type { JSX, ReactNode } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import { hasFinePointer } from '@/lib/pointer';
import type { OfficeEntry, UserEntry } from '@/lib/view-models/common.types';
import { ChipRow } from '@/ui/components/chip-row';
import { DeadlineLine } from '@/ui/components/deadline-line';
import { FollowButton } from '@/ui/components/follow-button';
import { keepTogether } from '@/ui/components/keep-together';
import { List } from '@/ui/components/list';
import { ListRow, RowNameContext, RowTintContext } from '@/ui/components/list-row';
import { ListEdgeRoom } from '@/ui/components/list-side-room';
import { Notice } from '@/ui/components/notice';
import { OfficeTile } from '@/ui/components/office-tile';
import { PersonRow } from '@/ui/components/person-row';
import { ROW_ROOM } from '@/ui/components/row-room';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { WordSpace } from '@/ui/components/word-space';
import { presentOfficeRow, presentPersonRow } from '@/ui/present';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

import type { ExploreSearch, FoundPerson } from '../view-models/explore.types';

import { EXPLORE_TEST_IDS } from './explore-test-ids';
import type { ExploreFieldState } from './explore-search-row';
import { firstResult, keyOfRow, shownRows } from './search-rows';
import type { SearchHead, SearchRow } from './search-rows';
import { errorSentence, useExploreT } from './use-explore-t';

export type ExploreSearchResultsProps = {
  search: ExploreSearch;
  field: ExploreFieldState;
  ctx: CardContext;
};

const FILL: ViewStyle = { flex: 1, minHeight: 0 };
const EXAMPLES: ViewStyle = {
  paddingVertical: space.x4,
  paddingHorizontal: ROW_ROOM.content.paddingHorizontal,
  gap: space.x2,
};
const EXAMPLES_AREA: ViewStyle = { marginHorizontal: ROW_ROOM.area.marginHorizontal };
const FILTERS: ViewStyle = { paddingTop: space.x2, paddingBottom: space.x1 };
const RESULT: ViewStyle = { paddingTop: space.x2 };
// A head stands a step below the rows before it.
const HEAD: ViewStyle = { paddingTop: space.x4 };
const STATE: ViewStyle = { paddingTop: space.x4 };
/** A handle as it is written. */
const AT = '@';

/** The room a result stands in; `next` marks the one that Enter in the search field opens. */
function Result({ next, children }: { next: boolean; children: ReactNode }): JSX.Element {
  return (
    <View style={RESULT}>
      <RowTintContext.Provider value={next}>{children}</RowTintContext.Provider>
    </View>
  );
}

/** A place among the results: a press shows its offices. */
function PlaceResult({ label, onOpen }: { label: string; onOpen: () => void }): JSX.Element {
  return (
    <ListRow
      size="regular"
      form="floating"
      leading={<OfficeTile illustration={null} icon="pin" size="md" decorative={true} />}
      title={label}
      trailing={{ kind: 'chevron' }}
      onPress={onOpen}
      testID={EXPLORE_TEST_IDS.searchPlace}
    />
  );
}

/**
 * An office among the results, with the parts of an office row. It is pressed, not followed as a
 * link, so the press is recorded before the office's page opens (D-406).
 */
function OfficeResult({
  entry,
  ctx,
  onOpen,
}: {
  entry: OfficeEntry;
  ctx: CardContext;
  onOpen: (officeId: string) => void;
}): JSX.Element {
  const { t } = useExploreT();
  const { office } = entry;
  const row = useMemo(() => presentOfficeRow(office, t, ctx), [office, t, ctx]);
  // The name says what the row prints, in the order it is drawn.
  const said = [row.title, row.line, row.deadline === null ? null : row.flag, row.deadline]
    .filter((part): part is string => part !== null && part !== '')
    .join('. ');
  return (
    <RowNameContext.Provider value={said}>
      <ListRow
        size="regular"
        form="floating"
        // The title names the office.
        leading={<OfficeTile illustration={row.illustration} size="md" decorative={true} />}
        title={row.title}
        subtitle={
          <View>
            <WordSpace />
            <Text role="caption" tone="secondary">
              {keepTogether(row.line)}
            </Text>
            {row.deadline === null ? null : (
              <>
                <WordSpace />
                <DeadlineLine text={row.deadline} flagLabel={row.flag} />
              </>
            )}
          </View>
        }
        trailing={{ kind: 'chevron' }}
        onPress={() => {
          onOpen(office.id);
        }}
        testID={EXPLORE_TEST_IDS.searchResult}
      />
    </RowNameContext.Provider>
  );
}

/**
 * A person among the results: the picture, or the initials, the name, and under it the office they
 * hold or run for, on one line, where the result says so. The row is a link to the person's page,
 * where Follow is, so it carries no control of its own.
 */
function PersonResult({ entry, ctx }: { entry: FoundPerson; ctx: CardContext }): JSX.Element {
  const { t } = useExploreT();
  const row = useMemo(
    () =>
      presentPersonRow(
        {
          kind: 'person',
          entry,
          office: entry.office,
          testID: EXPLORE_TEST_IDS.searchPerson,
        },
        t,
        ctx,
      ),
    [entry, t, ctx],
  );
  return <PersonRow {...row} cutLine={true} />;
}

/**
 * An account among the results: its avatar, its name and its handle, and a link to its page. A
 * small Follow stands at the row's end, a target of its own, where the viewer may follow the
 * account; the viewer's own row and a visitor's rows have none.
 */
function AccountResult({ entry, ctx }: { entry: UserEntry; ctx: CardContext }): JSX.Element {
  const { t } = useExploreT();
  const { user, onToggleFollow } = entry;
  const row = useMemo(
    () =>
      presentPersonRow(
        { kind: 'account', user, href: entry.href, testID: EXPLORE_TEST_IDS.searchAccount },
        t,
        ctx,
      ),
    [user, entry.href, t, ctx],
  );
  return (
    <PersonRow
      {...row}
      stackHandle={true}
      action={
        onToggleFollow === null ? null : (
          <FollowButton
            size="sm"
            following={user.viewer.following}
            onToggle={onToggleFollow}
            subject={user.name ?? AT + user.handle}
            itemKey={`user:${user.id}`}
            testID={`${EXPLORE_TEST_IDS.searchAccount}-follow`}
          />
        )
      }
    />
  );
}

/** Searches to try, one row each. A press takes the same way as typing: it opens no result and no place. */
function Examples({
  search,
  field,
}: Pick<ExploreSearchResultsProps, 'search' | 'field'>): JSX.Element[] {
  const { t } = useExploreT();
  const examples = [
    { id: 'school', title: t('explore:search.school'), illustration: 'school-board' },
    { id: 'council', title: t('explore:search.council'), illustration: 'city-council' },
    { id: 'rates', title: t('explore:search.rates'), illustration: null },
  ];
  return examples
    .filter(({ title }) => title.toLowerCase() !== field.text.trim().toLowerCase())
    .map(({ id, title, illustration }) => (
      <ListRow
        key={id}
        size="regular"
        form="floating"
        title={title}
        leading={
          illustration === null ? (
            <OfficeTile illustration={null} icon="search" size="md" />
          ) : (
            <OfficeTile illustration={illustration} size="md" />
          )
        }
        trailing={{ kind: 'chevron' }}
        onPress={() => {
          field.onText(title);
          search.onQueryChange(title);
        }}
        testID={`${EXPLORE_TEST_IDS.searchExample}-${id}`}
      />
    ));
}

function NoMatches({
  search,
  field,
}: Pick<ExploreSearchResultsProps, 'search' | 'field'>): JSX.Element {
  const { t } = useExploreT();
  return (
    <ScrollView
      style={EXAMPLES_AREA}
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={EXAMPLES}
      showsVerticalScrollIndicator={false}
    >
      <Text role="heading" testID={EXPLORE_TEST_IDS.searchEmpty}>
        {t('explore:search.empty')}
      </Text>
      <SectionHeader label={t('explore:search.try')} />
      <Examples search={search} field={field} />
    </ScrollView>
  );
}

/**
 * What a search found, under a head for each run of one kind: places, then the offices, people and
 * accounts in the API's order. A place moves the map to it; an office, a person and an account open
 * their pages. While the search runs the list draws its skeleton rows.
 */
export function ExploreSearchResults({
  search,
  ctx,
  field,
}: ExploreSearchResultsProps): JSX.Element {
  const { t } = useExploreT();
  const { breakpoint, gutter } = useBreakpoint();
  const { kind: choice, onKind: setChoice } = field;
  const {
    all: rows,
    kinds,
    selected,
    shown,
  } = useMemo(() => shownRows(search, choice), [search, choice]);
  const mixed = search.status === 'ready' && kinds.length > 1;
  const first = hasFinePointer() ? firstResult(search, choice, field.text) : null;
  const next = first === null ? null : keyOfRow(first);

  if (search.status === 'error') {
    return (
      <View style={STATE}>
        <Notice
          kind="error"
          text={errorSentence('internal', t)}
          action={{
            label: t('common:ui.retry'),
            onPress: search.onRetry,
            testID: EXPLORE_TEST_IDS.searchRetry,
          }}
        />
      </View>
    );
  }
  // Nothing was asked yet: the field has focus and too little text.
  if (search.status === 'idle' && rows.length === 0) {
    return (
      <ScrollView
        style={EXAMPLES_AREA}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={EXAMPLES}
        showsVerticalScrollIndicator={false}
      >
        <Examples search={search} field={field} />
      </ScrollView>
    );
  }

  const head = (id: SearchHead, again = 0): string => {
    switch (id) {
      case 'places':
        return t('explore:search.places');
      case 'offices':
        return again > 0 ? t('explore:search.moreOffices') : t('explore:search.offices');
      case 'people':
        return again > 0 ? t('explore:search.morePeople') : t('explore:search.people');
      case 'accounts':
        return t('explore:search.accounts');
      default:
        return assertNever(id);
    }
  };

  return (
    <View style={FILL}>
      {mixed ? (
        <View style={[FILTERS, breakpoint === 'compact' ? { marginHorizontal: -gutter } : null]}>
          <ChipRow
            chips={[
              { kind: 'plain', id: 'all', label: t('explore:search.all') },
              ...kinds.map((id) => ({ kind: 'plain' as const, id, label: head(id) })),
            ]}
            label={t('explore:search.kinds')}
            selectedId={selected}
            onSelect={setChoice}
            moreLabel={t('explore:chips.more')}
            testID={EXPLORE_TEST_IDS.searchKinds}
          />
        </View>
      ) : null}
      <ListEdgeRoom room={-ROW_ROOM.area.marginVertical}>
        <List<SearchRow>
          key={selected}
          items={shown}
          keyOf={keyOfRow}
          typeOf={(row) => row.kind}
          status={search.status === 'loading' ? 'loading' : 'ready'}
          loadingShape="row"
          inset={0}
          empty={<NoMatches search={search} field={field} />}
          renderItem={(row) => {
            switch (row.kind) {
              case 'head':
                return (
                  <View style={HEAD}>
                    <SectionHeader label={head(row.id, row.again)} />
                  </View>
                );
              case 'place':
                return (
                  <Result next={keyOfRow(row) === next}>
                    <PlaceResult
                      label={row.label}
                      onOpen={() => {
                        search.onSelectPlace(row.id);
                      }}
                    />
                  </Result>
                );
              case 'office':
                return (
                  <Result next={keyOfRow(row) === next}>
                    <OfficeResult entry={row.entry} ctx={ctx} onOpen={search.onOpenOffice} />
                  </Result>
                );
              case 'person':
                return (
                  <Result next={keyOfRow(row) === next}>
                    <PersonResult entry={row.entry} ctx={ctx} />
                  </Result>
                );
              case 'account':
                return (
                  <Result next={keyOfRow(row) === next}>
                    <AccountResult entry={row.entry} ctx={ctx} />
                  </Result>
                );
              default:
                return assertNever(row);
            }
          }}
          testID={EXPLORE_TEST_IDS.searchResults}
        />
      </ListEdgeRoom>
    </View>
  );
}
