import { assertNever, nameMatch } from '@citizenrun/shared';

import type { OfficeEntry, UserEntry } from '@/lib/view-models/common.types';
import { districtTitle } from '@/lib/view-models/district-title';
import { navigateTo } from '@/lib/navigation';

import type { ExploreSearch, FoundPerson, SearchKind } from '../view-models/explore.types';

// The rows a search shows, in their order. The list draws them, and Enter in the field opens the first.

export type SearchHead = 'places' | 'offices' | 'people' | 'accounts';

export type SearchRow =
  /** `again`: how many heads of its kind stand above it. */
  | { kind: 'head'; id: SearchHead; again: number }
  | { kind: 'place'; id: string; label: string }
  | { kind: 'office'; entry: OfficeEntry }
  | { kind: 'person'; entry: FoundPerson }
  | { kind: 'account'; entry: UserEntry };

const HEADS: readonly SearchHead[] = ['places', 'offices', 'people', 'accounts'];

const RESULT_KIND = {
  places: 'place',
  offices: 'office',
  people: 'person',
  accounts: 'account',
} as const;

/** Whether the answer starts with a person whose name holds every word of the text it belongs to. */
function personLeads({ order, people, answeredText }: ExploreSearch): boolean {
  const [first] = people;
  return (
    order[0] === 'people' &&
    first !== undefined &&
    answeredText !== null &&
    nameMatch(first.person.name, answeredText) !== null
  );
}

/**
 * The rows in the API's order, with a head over each run of one kind: offices may come first, then a
 * few people, then more offices. The places go before them, but after a person whom the text names.
 */
function rowsOf(search: ExploreSearch): SearchRow[] {
  const places = search.places.map(({ id, label }): SearchRow => ({
    kind: 'place',
    id,
    label: districtTitle(label),
  }));
  const left: Record<SearchKind, SearchRow[]> = {
    offices: search.offices.map((entry) => ({ kind: 'office', entry })),
    people: search.people.map((entry) => ({ kind: 'person', entry })),
    accounts: search.users.map((entry) => ({ kind: 'account', entry })),
  };
  const runs: { id: SearchHead; rows: SearchRow[] }[] = [];
  const add = (id: SearchHead, rows: readonly SearchRow[]): void => {
    if (rows.length === 0) return;
    const last = runs.at(-1);
    if (last?.id === id) last.rows.push(...rows);
    else runs.push({ id, rows: [...rows] });
  };
  for (const kind of search.order) add(kind, left[kind].splice(0, 1));
  for (const kind of ['offices', 'people', 'accounts'] as const) add(kind, left[kind]);
  if (places.length > 0) {
    runs.splice(personLeads(search) ? 1 : 0, 0, { id: 'places', rows: places });
  }
  return runs.flatMap(({ id, rows }, at): SearchRow[] => {
    const again = runs.slice(0, at).filter((run) => run.id === id).length;
    return [{ kind: 'head', id, again }, ...rows];
  });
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
  const kinds = HEADS.filter((id) => all.some((row) => row.kind === 'head' && row.id === id));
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
      return `head:${row.id}:${String(row.again)}`;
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
