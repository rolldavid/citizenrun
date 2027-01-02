// The derived rows of one local body (PIPE-records-legistar steps 2 and 4; PIPE-records-select
// rule 4; PIPE-version-match rule 5): roll calls with final action by the client's action table
// and every other action `unknown`, listed as written; measures; the selection; the versions tied
// to the matter's text at the action with their tag documents; and service. Lists only: no row
// carries a direction or a count (L-19). Pure: no clock, network or bucket.
import { isAttendanceOnly, localOption } from '../sources/legistar-model.ts';
import type { MemberOption } from '../sources/legistar-model.ts';
import { CHICAGO_ELMS_BASE } from '../sources/chicago-elms.ts';
import { MONTGOMERY_MD_RESOURCE_URL } from '../sources/montgomery-md-votes.ts';
import { CIVICCLERK_TENANTS, civicclerkUrl } from '../sources/civicclerk.ts';
import { legistarUrl } from '../sources/legistar.ts';
import { SOCRATA_SETS } from '../sources/socrata-votes.ts';
import { aliasNameKey } from '../lib/data-files-records.ts';
import type { LocalSalienceFile, RecordsBodyEntry } from '../lib/data-files.ts';
import { localWindowFrom } from './local-client.ts';
import type { ClientSnapshot, LegistarClientEntry, OfficeRecord } from './local-client.ts';
import { contestOf, decideRollCalls, yesRelationOf } from './motion-rules.ts';
import { cleanText, cutChars } from './openstates-build.ts';
import {
  RecordsMeasureRowSchema,
  RecordsMemberServiceRowSchema,
  RecordsRollCallRowSchema,
  RecordsVersionRowSchema,
  SelectionRowSchema,
  VersionMapRowSchema,
  localMeasureKey,
  localRollCallKey,
} from './rows.ts';
import type {
  LocalSourceItemRow,
  LocalSourceVoteRow,
  RecordsMeasureRow,
  RecordsMemberServiceRow,
} from './rows.ts';
import { selectLocalMeasures } from './select.ts';
import type {
  ClassifiedRollCall,
  IngestRollCall,
  RollCallRow,
  SelectionRow,
  VersionMapRow,
  VersionRow,
} from './types.ts';
import { tieLocalVersions } from './versions.ts';

export type LocalBodyRows = {
  readonly rollCalls: readonly RollCallRow[];
  readonly measures: readonly RecordsMeasureRow[];
  readonly versions: readonly VersionRow[];
  readonly versionMap: readonly VersionMapRow[];
  readonly selection: readonly SelectionRow[];
  /** Keyed by the source name (`aliasNameKey`) until the stage links names to people. */
  readonly service: readonly RecordsMemberServiceRow[];
  readonly tagDocuments: readonly { sha256: string; text: string }[];
  readonly counts: Readonly<Record<string, number>>;
  /** Vote values the table does not know, as written (trimmed); never a name. */
  readonly unknownValues: readonly string[];
};

const TITLE_MAX = 2000; // T-measures
const IDENTIFIER_MAX = 80; // T-measures
const MOTION_MAX = 1000;
const QUESTION_MAX = 300;
const RESULT_MAX = 200;
const ROLL_NUMBER_MAX = 40;
const UNKNOWN_VALUE_MAX = 80;
const UNKNOWN_VALUES_MAX = 50;
const ELLIPSIS = '…';

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Record<string, number>, key: string, by = 1): void {
  counts[key] = (counts[key] ?? 0) + by;
}

/**
 * A value over `max` code points cut at the last space at or before code point `max - 1`, ending
 * with `…`; a value with no space there is cut at `max - 1`. `cut` is true when cut.
 */
export function cutAtSpace(value: string, max: number): { text: string; cut: boolean } {
  const points = Array.from(value);
  if (points.length <= max) {
    return { text: value, cut: false };
  }
  const head = points.slice(0, max - 1).join('');
  const space = head.lastIndexOf(' ');
  const kept = (space > 0 ? head.slice(0, space) : head).trimEnd();
  return { text: `${kept}${ELLIPSIS}`, cut: true };
}

/** An item's order: its meeting date, then its id as a number. */
function itemOrder(a: LocalSourceItemRow, b: LocalSourceItemRow): number {
  return byteOrder(a.event_date, b.event_date) || Number(a.item_id) - Number(b.item_id);
}

/** The votes request, meeting or dataset row an item came from, when its meeting has no page. */
function itemSourceUrl(client: string, item: LocalSourceItemRow): string | null {
  switch (item.source) {
    case 'legistar':
      return legistarUrl(client, `EventItems/${item.item_id}/Votes`, {});
    case 'civicclerk': {
      const tenant = Object.hasOwn(CIVICCLERK_TENANTS, client)
        ? CIVICCLERK_TENANTS[client]
        : undefined;
      return tenant === undefined ? null : civicclerkUrl(tenant, `Meetings/${item.event_id}`);
    }
    case 'socrata': {
      const set = Object.hasOwn(SOCRATA_SETS, client) ? SOCRATA_SETS[client] : undefined;
      if (set === undefined || item.agenda_number === null) return null;
      return `${set.resourceUrl}?${encodeURIComponent(set.columns.item)}=${encodeURIComponent(item.agenda_number)}`;
    }
    case 'chicago-elms':
      return item.event_url ?? `${CHICAGO_ELMS_BASE}/matter`;
    case 'montgomery-md-votes':
      return (
        item.event_url ??
        (item.agenda_number !== null
          ? `${MONTGOMERY_MD_RESOURCE_URL}?bill_no=${encodeURIComponent(item.agenda_number)}`
          : MONTGOMERY_MD_RESOURCE_URL)
      );
    default:
      return null;
  }
}

type Usable = { readonly item: LocalSourceItemRow; readonly options: readonly MemberOption[] };

/** The items that are roll calls, with their vote rows' options; the others counted by why. */
function usableItems(input: {
  body: RecordsBodyEntry;
  client: LegistarClientEntry;
  snapshot: ClientSnapshot;
}): { usable: Usable[]; counts: Record<string, number>; unknownValues: string[] } {
  const counts: Record<string, number> = {};
  const unknown = new Set<string>();
  const windowFrom = localWindowFrom(input.body, input.client);
  const votesOf = new Map<string, LocalSourceVoteRow[]>();
  for (const vote of input.snapshot.votes) {
    const list = votesOf.get(vote.item_id) ?? [];
    list.push(vote);
    votesOf.set(vote.item_id, list);
  }
  const usable: Usable[] = [];
  for (const item of [...input.snapshot.items].sort(itemOrder)) {
    if (item.event_date < windowFrom) {
      bump(counts, 'before_window');
      continue;
    }
    if (item.action_name === null) {
      bump(counts, 'no_action');
      continue;
    }
    if (item.matter_id === null) {
      bump(counts, 'no_matter');
      continue;
    }
    const votes = votesOf.get(item.item_id) ?? [];
    if (votes.length === 0) {
      bump(counts, 'voice_vote');
      continue;
    }
    const options: MemberOption[] = [];
    let known = true;
    for (const vote of votes) {
      const option = localOption(vote.value);
      if (option === null) {
        known = false;
        unknown.add(cutChars(vote.value.trim(), UNKNOWN_VALUE_MAX));
      } else {
        options.push(option);
      }
    }
    if (!known) {
      bump(counts, 'vote_value_unknown');
      continue;
    }
    if (isAttendanceOnly(options)) {
      bump(counts, 'attendance_only');
      continue;
    }
    usable.push({ item, options });
  }
  return {
    usable,
    counts,
    unknownValues: [...unknown].sort(byteOrder).slice(0, UNKNOWN_VALUES_MAX),
  };
}

function rollCallOf(
  body: RecordsBodyEntry,
  client: string,
  usable: Usable,
  checkedAt: string,
): IngestRollCall | null {
  const { item, options } = usable;
  const action = item.action_name ?? '';
  const sourceUrl = item.event_url ?? itemSourceUrl(client, item);
  if (sourceUrl === null || item.matter_id === null) {
    return null;
  }
  const count = (wanted: readonly MemberOption[]) =>
    options.filter((option) => wanted.includes(option)).length;
  const title = item.matter_title === null ? null : cutAtSpace(item.matter_title, TITLE_MAX).text;
  return {
    source_key: localRollCallKey(client, item.item_id),
    body_key: body.key,
    session: item.event_date.slice(0, 4),
    roll_number: cutChars(item.agenda_number ?? item.item_id, ROLL_NUMBER_MAX),
    vote_date: item.event_date,
    motion_text: cutChars(action, MOTION_MAX),
    question: cutChars(action, QUESTION_MAX),
    procedure: [],
    measure_key: localMeasureKey(client, item.matter_id),
    measure_type: 'local_matter',
    measure_title: title,
    yes_count: count(['yes']),
    no_count: count(['no']),
    present_count: count(['present', 'abstain']),
    not_voting_count: count(['absent', 'excused', 'not_voting']),
    party_tallies: null,
    tally_only: false,
    result: cutChars(item.result_text ?? action, RESULT_MAX),
    passed: item.passed,
    source_url: sourceUrl,
    cross_check: item.source,
    checked_at: checkedAt,
  };
}

/**
 * The roll calls of a local body's snapshot (12b step 2): an item is one when it is dated in the
 * body's window, has an action name and a matter, has a vote row (a voice vote records none), maps
 * every vote value through `localOption` (else it is dropped whole, `vote_value_unknown`, and each
 * unknown value listed as written) and is not attendance only (a Legistar roll call is attendance).
 */
export function localRollCalls(input: {
  body: RecordsBodyEntry;
  client: LegistarClientEntry;
  snapshot: ClientSnapshot;
  checkedAt: string;
}): {
  rollCalls: IngestRollCall[];
  counts: Readonly<Record<string, number>>;
  unknownValues: string[];
} {
  const { usable, counts, unknownValues } = usableItems(input);
  const rollCalls: IngestRollCall[] = [];
  for (const entry of usable) {
    const row = rollCallOf(input.body, input.client.client, entry, input.checkedAt);
    if (row === null) {
      bump(counts, 'no_source_url');
      continue;
    }
    rollCalls.push(row);
  }
  return { rollCalls, counts, unknownValues };
}

/** An action name as compared with the action table: trimmed, inner spaces collapsed, lower case. */
function actionKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * Final action (12b step 2): `passage` (`for_measure`) when the action name equals an
 * `action_rules` entry's (compared trimmed, spaces collapsed, without case) and the pass flag is
 * set, `rule_id` `action:<index>`; every other action `unknown`, never final. The contest is rule 1's.
 */
export function classifyLocal(
  client: LegistarClientEntry,
  rollCalls: readonly IngestRollCall[],
): ClassifiedRollCall[] {
  const rules = new Map<string, number>();
  client.action_rules.forEach((rule, index) => {
    const key = actionKey(rule.action_name);
    if (!rules.has(key)) rules.set(key, index);
  });
  return rollCalls.map((row): ClassifiedRollCall => {
    const index = rules.get(actionKey(row.question));
    const final = index !== undefined && row.passed !== null;
    const kind = final ? 'passage' : 'unknown';
    return {
      ...row,
      kind,
      yes_relation: yesRelationOf(kind),
      fast_track_statute: null,
      rule_id: final ? `action:${String(index)}` : null,
      contest: contestOf(row.yes_count, row.no_count),
    };
  });
}

/**
 * Every derived row of one local body: roll calls (classified, tied and decided), the measures,
 * the selection (rule 4), the versions with their tag documents, the version map and service
 * (Legistar: the head pass's office records; CivicClerk and Socrata: each name's first and last
 * vote), each row parsed with its schema and sorted by key.
 */
export function buildLocalBodyRows(input: {
  body: RecordsBodyEntry;
  client: LegistarClientEntry;
  snapshot: ClientSnapshot;
  salience: LocalSalienceFile;
  officeRecords: readonly OfficeRecord[];
  texts: ReadonlyMap<string, string>;
  checkedAt: string;
}): LocalBodyRows {
  const client = input.client.client;
  const { usable, counts, unknownValues } = usableItems(input);
  const ingest: IngestRollCall[] = [];
  const kept: Usable[] = [];
  for (const entry of usable) {
    const row = rollCallOf(input.body, client, entry, input.checkedAt);
    if (row === null) {
      bump(counts, 'no_source_url');
      continue;
    }
    ingest.push(row);
    kept.push(entry);
  }
  const classified = classifyLocal(input.client, ingest);

  // Each matter's items, oldest first; its whole title and identifier from its newest item.
  const byMatter = new Map<string, LocalSourceItemRow[]>();
  for (const { item } of kept) {
    const key = localMeasureKey(client, item.matter_id ?? '');
    const list = byMatter.get(key) ?? [];
    list.push(item);
    byMatter.set(key, list);
  }
  const titles = new Map<string, string>();
  const measures: RecordsMeasureRow[] = [];
  for (const [measureKey, items] of byMatter) {
    const newest = items.at(-1);
    const oldest = items[0];
    if (newest === undefined || oldest === undefined) continue;
    const titled = [...items].reverse().find((item) => item.matter_title !== null);
    const rawIdentifier = cleanText(
      newest.matter_file ?? newest.agenda_number ?? newest.matter_id ?? '',
    );
    const identifier = cutAtSpace(rawIdentifier, IDENTIFIER_MAX);
    const wholeTitle = titled?.matter_title ?? rawIdentifier;
    titles.set(measureKey, wholeTitle);
    const title = cutAtSpace(wholeTitle, TITLE_MAX);
    if (title.cut) bump(counts, 'title_cut');
    if (identifier.cut) bump(counts, 'title_cut');
    const newestRollCall = ingest.find(
      (row) => row.source_key === localRollCallKey(client, newest.item_id),
    );
    measures.push(
      RecordsMeasureRowSchema.parse({
        source_key: measureKey,
        scope: input.body.scope,
        body_key: input.body.key,
        session: oldest.event_date.slice(0, 4),
        identifier: identifier.text,
        measure_type: 'local_matter',
        title: title.text,
        source_url: newestRollCall?.source_url ?? null,
        policy_area: null,
        subjects: [],
        summary_source: null,
        summary_sha256: null,
        checked_at: input.checkedAt,
      }),
    );
  }

  const selection = selectLocalMeasures(input.body.key, classified, titles, input.salience).map(
    (row) => SelectionRowSchema.parse(row),
  );
  const tie = tieLocalVersions({
    rollCalls: classified,
    selection,
    snapshot: input.snapshot,
    titles,
    texts: input.texts,
  });
  const rollCalls = decideRollCalls(classified, tie.versionMap)
    .map((row) => RecordsRollCallRowSchema.parse(row))
    .sort((a, b) => byteOrder(a.source_key, b.source_key));

  const service = serviceRows(input, kept);
  bump(counts, 'roll_calls', rollCalls.length);
  bump(counts, 'measures', measures.length);
  bump(counts, 'selected', selection.filter((row) => row.selected).length);
  bump(counts, 'versions', tie.versions.length);
  return {
    rollCalls,
    measures: measures.sort((a, b) => byteOrder(a.source_key, b.source_key)),
    versions: tie.versions.map((row) => RecordsVersionRowSchema.parse(row)),
    versionMap: tie.versionMap.map((row) => VersionMapRowSchema.parse(row)),
    selection,
    service: service.rows,
    tagDocuments: tie.tagDocuments,
    counts: { ...counts, ...service.counts },
    unknownValues,
  };
}

/** Service by source name: office records for Legistar, else each name's first and last vote. */
function serviceRows(
  input: {
    body: RecordsBodyEntry;
    snapshot: ClientSnapshot;
    officeRecords: readonly OfficeRecord[];
  },
  kept: readonly Usable[],
): { rows: RecordsMemberServiceRow[]; counts: Record<string, number> } {
  const counts: Record<string, number> = {};
  const spans = new Map<string, { first: string; last: string | null; open: boolean }>();
  const widen = (name: string, first: string, last: string | null) => {
    const had = spans.get(name);
    if (had === undefined) {
      spans.set(name, { first, last, open: last === null });
      return;
    }
    let next: string | null = null;
    if (!had.open && had.last !== null && last !== null) {
      next = last > had.last ? last : had.last;
    }
    spans.set(name, {
      first: first < had.first ? first : had.first,
      last: next,
      open: next === null,
    });
  };
  let basis: RecordsMemberServiceRow['basis'];
  if (input.body.source === 'legistar') {
    basis = 'office_records';
    for (const record of input.officeRecords) {
      const name = aliasNameKey(cleanText(record.personName));
      if (name === '') continue;
      if (record.start === null) {
        bump(counts, 'service_no_start');
        continue;
      }
      widen(name, record.start, record.end);
    }
  } else {
    basis = 'linked_roll_calls';
    const dates = new Map(kept.map(({ item }) => [item.item_id, item.event_date]));
    for (const vote of input.snapshot.votes) {
      const date = dates.get(vote.item_id);
      if (date === undefined) continue;
      widen(aliasNameKey(vote.person_name), date, date);
    }
  }
  const rows = [...spans.entries()]
    .sort((a, b) => byteOrder(a[0], b[0]))
    .map(([name, span]) =>
      RecordsMemberServiceRowSchema.parse({
        body_key: input.body.key,
        person_key: name,
        first_day: span.first,
        last_day: span.last,
        basis,
      }),
    );
  return { rows, counts };
}
