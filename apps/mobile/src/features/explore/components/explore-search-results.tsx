import type { CardContext } from '@citizenrun/cards';
import { assertNever } from '@citizenrun/shared';
import { useMemo, useState } from 'react';
import type { JSX } from 'react';
import { ScrollView, View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { OfficeEntry, PersonEntry, UserEntry } from '@/lib/view-models/common.types';
import { ChipRow } from '@/ui/components/chip-row';
import { DeadlineLine } from '@/ui/components/deadline-line';
import { FollowButton } from '@/ui/components/follow-button';
import { Icon } from '@/ui/components/icon';
import { List } from '@/ui/components/list';
import { ListRow, RowNameContext } from '@/ui/components/list-row';
import { Notice } from '@/ui/components/notice';
import { OfficeTile } from '@/ui/components/office-tile';
import { PersonRow } from '@/ui/components/person-row';
import { SectionHeader } from '@/ui/components/section-header';
import { Text } from '@/ui/components/text';
import { presentOfficeRow, presentPersonRow } from '@/ui/present';
import { useBreakpoint } from '@/ui/shells/use-breakpoint';
import { space } from '@/ui/tokens';

import type { ExploreSearch } from '../view-models/explore.types';

import { EXPLORE_TEST_IDS } from './explore-test-ids';
import type { ExploreFieldState } from './explore-search-row';
import { errorSentence, useExploreT } from './use-explore-t';

export type ExploreSearchResultsProps = {
  search: ExploreSearch;
  field: ExploreFieldState;
  ctx: CardContext;
};

type Head = 'places' | 'offices' | 'people' | 'accounts';

type Row =
  | { kind: 'head'; id: Head }
  | { kind: 'place'; id: string; label: string }
  | { kind: 'office'; entry: OfficeEntry }
  | { kind: 'person'; entry: PersonEntry }
  | { kind: 'account'; entry: UserEntry };

const RESULT_KIND = {
  places: 'place',
  offices: 'office',
  people: 'person',
  accounts: 'account',
} as const;
const FILL: ViewStyle = { flex: 1, minHeight: 0 };
const EXAMPLES: ViewStyle = { paddingVertical: space.x4, gap: space.x2 };
const FILTERS: ViewStyle = { paddingTop: space.x2, paddingBottom: space.x1 };
const RESULT: ViewStyle = { paddingTop: space.x2 };
// A head stands a step below the rows before it.
const HEAD: ViewStyle = { paddingTop: space.x4 };
const STATE: ViewStyle = { paddingTop: space.x4 };
// Out of the row's layout, so a word space takes no room in it.
const WORD_SPACE: ViewStyle = { position: 'absolute' };

/** A handle as it is written. */
const AT = '@';

/** The rows in their order: each section's head, then its rows; a section with no rows has no head. */
function rowsOf(search: ExploreSearch): Row[] {
  const rows: Row[] = [];
  if (search.places.length > 0) {
    rows.push({ kind: 'head', id: 'places' });
    for (const place of search.places) {
      rows.push({ kind: 'place', id: place.id, label: place.label });
    }
  }
  if (search.offices.length > 0) {
    rows.push({ kind: 'head', id: 'offices' });
    for (const entry of search.offices) {
      rows.push({ kind: 'office', entry });
    }
  }
  if (search.people.length > 0) {
    rows.push({ kind: 'head', id: 'people' });
    for (const entry of search.people) {
      rows.push({ kind: 'person', entry });
    }
  }
  if (search.users.length > 0) {
    rows.push({ kind: 'head', id: 'accounts' });
    for (const entry of search.users) {
      rows.push({ kind: 'account', entry });
    }
  }
  return rows;
}

function keyOf(row: Row): string {
  switch (row.kind) {
    case 'head':
      return `head:${row.id}`;
    case 'place':
      return `place:${row.id}`;
    case 'office':
      return `office:${row.entry.office.id}`;
    case 'person':
      return `person:${row.entry.person.id}`;
    case 'account':
      return `account:${row.entry.user.id}`;
    default:
      return assertNever(row);
  }
}

/**
 * A space between two parts of what the row says: each part stands in a box of its own, with
 * nothing between them in the page's text. It draws nothing and no screen reader meets it.
 */
function WordSpace(): JSX.Element {
  return (
    <View style={WORD_SPACE}>
      <Text role="caption" hidden={true}>
        {' '}
      </Text>
    </View>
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
              {row.line}
            </Text>
            {row.deadline === null ? null : (
              <>
                <WordSpace />
                <DeadlineLine variant="row" text={row.deadline} flagLabel={row.flag} />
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
 * A person among the results: the picture, or the initials, and the name, and a link to the
 * person's page. The row is for opening that page, where Follow is, so it carries no control of
 * its own, and it says nothing the result does not hold: no office and no status.
 */
function PersonResult({ entry, ctx }: { entry: PersonEntry; ctx: CardContext }): JSX.Element {
  const { t } = useExploreT();
  const row = useMemo(
    () =>
      presentPersonRow({ kind: 'person', entry, testID: EXPLORE_TEST_IDS.searchPerson }, t, ctx),
    [entry, t, ctx],
  );
  return <PersonRow {...row} />;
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

/** Use the same input path as typing. Suggestions never open a result or select a location. */
function NoMatches({
  search,
  field,
}: Pick<ExploreSearchResultsProps, 'search' | 'field'>): JSX.Element {
  const { t } = useExploreT();
  const examples = [
    { id: 'school', title: t('explore:search.school'), illustration: 'school-board' },
    { id: 'council', title: t('explore:search.council'), illustration: 'city-council' },
    { id: 'rates', title: t('explore:search.rates'), illustration: null },
  ];
  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={EXAMPLES}
      showsVerticalScrollIndicator={false}
    >
      <Text role="heading" testID={EXPLORE_TEST_IDS.searchEmpty}>
        {t('explore:search.empty')}
      </Text>
      <SectionHeader label={t('explore:search.try')} />
      {examples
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
        ))}
    </ScrollView>
  );
}

/**
 * What a search found, by section: places, then offices, then people, then accounts. A place moves
 * the map to it; an office, a person and an account open their pages. While the search runs the
 * list draws its skeleton rows.
 */
export function ExploreSearchResults({
  search,
  ctx,
  field,
}: ExploreSearchResultsProps): JSX.Element {
  const { t } = useExploreT();
  const { breakpoint, gutter } = useBreakpoint();
  const rows = useMemo(() => rowsOf(search), [search]);

  const [choice, setChoice] = useState<string>('all');
  const [lastText, setLastText] = useState(field.text);
  if (lastText !== field.text) {
    setLastText(field.text);
    setChoice('all');
  }
  const kinds = rows.flatMap((row) => (row.kind === 'head' ? [row.id] : []));
  const mixed = search.status === 'ready' && kinds.length > 1;
  const selected = mixed ? (kinds.find((kind) => kind === choice) ?? 'all') : 'all';
  const shown =
    selected === 'all' ? rows : rows.filter((row) => row.kind === RESULT_KIND[selected]);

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
      <ScrollView contentContainerStyle={EXAMPLES} showsVerticalScrollIndicator={false}>
        <Text role="label">{t('explore:search.prompt')}</Text>
        <Text role="caption" tone="secondary">
          {t('explore:search.hint')}
        </Text>
      </ScrollView>
    );
  }

  const head = (id: Head): string => {
    switch (id) {
      case 'places':
        return t('explore:search.places');
      case 'offices':
        return t('explore:search.offices');
      case 'people':
        return t('explore:search.people');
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
      <List<Row>
        key={selected}
        items={shown}
        keyOf={keyOf}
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
                  <SectionHeader label={head(row.id)} />
                </View>
              );
            case 'place':
              return (
                <ListRow
                  size="compact"
                  leading={<Icon name="pin" size="medium" tone="secondary" />}
                  title={row.label}
                  onPress={() => {
                    search.onSelectPlace(row.id);
                  }}
                  testID={EXPLORE_TEST_IDS.searchPlace}
                />
              );
            case 'office':
              return (
                <View style={RESULT}>
                  <OfficeResult entry={row.entry} ctx={ctx} onOpen={search.onOpenOffice} />
                </View>
              );
            case 'person':
              return (
                <View style={RESULT}>
                  <PersonResult entry={row.entry} ctx={ctx} />
                </View>
              );
            case 'account':
              return (
                <View style={RESULT}>
                  <AccountResult entry={row.entry} ctx={ctx} />
                </View>
              );
            default:
              return assertNever(row);
          }
        }}
        testID={EXPLORE_TEST_IDS.searchResults}
      />
    </View>
  );
}
