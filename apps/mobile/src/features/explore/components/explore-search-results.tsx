import type { CardContext } from '@citizenrun/cards';
import { assertNever } from '@citizenrun/shared';
import { useMemo } from 'react';
import type { JSX } from 'react';
import { View } from 'react-native';
import type { ViewStyle } from 'react-native';

import type { OfficeEntry, UserEntry } from '@/lib/view-models/common.types';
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
import { space } from '@/ui/tokens';

import type { ExploreSearch } from '../view-models/explore.types';

import { EXPLORE_TEST_IDS } from './explore-test-ids';
import { errorSentence } from './present-explore';
import { useExploreT } from './use-explore-t';

export type ExploreSearchResultsProps = { search: ExploreSearch; ctx: CardContext };

type Head = 'places' | 'offices' | 'accounts';

type Row =
  | { kind: 'head'; id: Head }
  | { kind: 'place'; id: string; label: string }
  | { kind: 'office'; entry: OfficeEntry }
  | { kind: 'account'; entry: UserEntry };

const FILL: ViewStyle = { flex: 1 };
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
            <Text role="caption" tone="secondary" numberOfLines={1}>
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

/**
 * What a search found, by section: places, then offices, then accounts. A place moves the map to
 * it; an office and an account open their pages. While the search runs the list draws its skeleton
 * rows.
 */
export function ExploreSearchResults({ search, ctx }: ExploreSearchResultsProps): JSX.Element {
  const { t } = useExploreT();
  const rows = useMemo(() => rowsOf(search), [search]);

  if (search.status === 'error') {
    return (
      <View style={STATE}>
        <Notice kind="error" text={errorSentence('internal', t)} />
      </View>
    );
  }
  // Nothing was asked yet: the field has focus and too little text.
  if (search.status === 'idle' && rows.length === 0) {
    return <View style={FILL} />;
  }

  const head = (id: Head): string => {
    switch (id) {
      case 'places':
        return t('explore:search.places');
      case 'offices':
        return t('explore:search.offices');
      case 'accounts':
        return t('explore:search.accounts');
      default:
        return assertNever(id);
    }
  };

  return (
    <List<Row>
      items={rows}
      keyOf={keyOf}
      typeOf={(row) => row.kind}
      status={search.status === 'loading' ? 'loading' : 'ready'}
      loadingShape="row"
      empty={
        <View style={STATE}>
          <Text role="body" testID={EXPLORE_TEST_IDS.searchEmpty}>
            {t('explore:search.empty')}
          </Text>
        </View>
      }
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
            return <OfficeResult entry={row.entry} ctx={ctx} onOpen={search.onOpenOffice} />;
          case 'account':
            return <AccountResult entry={row.entry} ctx={ctx} />;
          default:
            return assertNever(row);
        }
      }}
      testID={EXPLORE_TEST_IDS.searchResults}
    />
  );
}
