import { assertNever } from '@citizenrun/shared';

import type { OfficeEntry, PersonEntry, UserEntry } from '@/lib/view-models/common.types';
import { navigateTo } from '@/lib/navigation';

import type { ExploreSearch } from '../view-models/explore.types';

// The rows a search shows, in their order. The list draws them, and Enter in the field opens the first.

export type SearchHead = 'places' | 'offices' | 'people' | 'accounts';

export type SearchRow =
  | { kind: 'head'; id: SearchHead }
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

/** The rows in their order: each section's head, then its rows; a section with no rows has no head. */
function rowsOf(search: ExploreSearch): SearchRow[] {
  const rows: SearchRow[] = [];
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

/** What a search shows: the kinds it found, the kind chosen among them, and that kind's rows. */
export function shownRows(
  search: ExploreSearch,
  choice: string,
): {
  all: readonly SearchRow[];
  kinds: readonly SearchHead[];
  selected: SearchHead | 'all';
  shown: readonly SearchRow[];
} {
  const all = rowsOf(search);
  const kinds = all.flatMap((row) => (row.kind === 'head' ? [row.id] : []));
  const mixed = search.status === 'ready' && kinds.length > 1;
  const selected = mixed ? (kinds.find((kind) => kind === choice) ?? 'all') : 'all';
  return {
    all,
    kinds,
    selected,
    shown: selected === 'all' ? all : all.filter((row) => row.kind === RESULT_KIND[selected]),
  };
}

export function keyOfRow(row: SearchRow): string {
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

/** A head opens nothing, and nor does a person with no page. */
function opens(row: SearchRow): boolean {
  return row.kind !== 'head' && (row.kind !== 'person' || row.entry.href !== null);
}

/** Whether what a search shows belongs to what is in the field now, and not to what was there before. */
export function isAnswered(search: ExploreSearch, text: string): boolean {
  const asked = text.trim();
  return asked !== '' && search.answeredText === asked;
}

/** The first result for the text in the field; null while its answer is on its way or has none to open. */
export function firstResult(search: ExploreSearch, choice: string, text: string): SearchRow | null {
  if (search.status !== 'ready' || !isAnswered(search, text)) return null;
  return shownRows(search, choice).shown.find(opens) ?? null;
}

/** What a result is called. */
export function nameOfRow(row: SearchRow): string {
  switch (row.kind) {
    case 'head':
      return '';
    case 'place':
      return row.label;
    case 'office':
      return row.entry.office.title;
    case 'person':
      return row.entry.person.name;
    case 'account':
      return row.entry.user.name ?? `@${row.entry.user.handle}`;
    default:
      return assertNever(row);
  }
}

/** Opens a result as a press on its row does. */
export function openResult(search: ExploreSearch, row: SearchRow): void {
  switch (row.kind) {
    case 'head':
      return;
    case 'place':
      search.onSelectPlace(row.id);
      return;
    case 'office':
      search.onOpenOffice(row.entry.office.id);
      return;
    case 'person':
    case 'account':
      if (row.entry.href !== null) navigateTo(row.entry.href);
      return;
    default:
      assertNever(row);
  }
}
