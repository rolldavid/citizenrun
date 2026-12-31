// Colorado Secretary of State campaign finance (PIPE-money-state): the `co-tracer` state funding
// adapter. TRACER publishes one contribution file a year (`<year>_ContributionData.csv.zip`, rows
// by the year they were filed), but the Secretary of State's terms forbid automated collection, so
// this adapter never requests the host (D-989): it reads only the yearly files the owner saved,
// stored as editions of `co-tracer-contribution` (D-990), and the candidate registrations the
// owner saved, stored as `co-tracer-candidates` snapshots. A registration for the Colorado House
// or Senate names the seat; a candidate committee is that candidate's campaign when its candidate
// name is one registrant's. A row is read at its latest amendment only (a row marked amended was
// replaced). An organisation's row keeps its name as filed (the last-name column holds an entity's
// full name); an individual's row goes only into an in-memory total per filer, class and category:
// the name and ZIP code are hashed and the employer and occupation classified inside the reading
// function, then dropped (12b invariant 6; D-946). TRACER publishes no report summaries, so the
// totals check has no second source, and no stable report page: every row links to the scope's
// `state_site_url` (D-583). Only the columns named below are ever read from a row (INV-75, INV-86).
import { createInterface } from 'node:readline';
import { Readable } from 'node:stream';
import { IsoDateSchema, looksLikePersonName, looksPersonal } from '@citizenrun/shared';
import { parse as parseCsv } from 'csv-parse/sync';
import {
  CO_TRACER_CANDIDATES_SOURCE_ID,
  combineCoTracerParts,
} from '../../filings/adapters/co-tracer-candidates/adapter.ts';
import {
  archivedBodyOfDay,
  indexRawFilings,
  newestArchivedDay,
} from '../../filings/raw-snapshot.ts';
import { bucketKeys } from '../../lib/bucket.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readZipSequential } from '../../lib/zip-stream.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import type { CategoryResult, ContributorHash } from '../../money/categories/classify.ts';
import {
  CategoryCentsTally,
  IndividualSums,
  NO_CATEGORY,
  countColumnReadable,
  organisationProposal,
  textColumnReadable,
  unclassifiedStateClassifier,
} from '../../money/state/rows-individuals.ts';
import { validateFiledReports } from '../../money/state/filed-reports.ts';
import { STATE_MONEY_FIRST_YEAR } from '../../money/state/scope.ts';
import type {
  AdapterReport,
  Chamber,
  ContributorCategory,
  HeldFiledReport,
  StateAdapterEntry,
  StateAdapterProfile,
  StateClassifier,
  StateContributionRow,
  StateFiledReport,
  StateFiler,
  StateMoneyAdapter,
  StateWindow,
} from '../../money/state/types.ts';
import { readEditionRecord } from '../dataset.ts';
import {
  CO_TRACER_HEADERS,
  coTracerDataset,
  coTracerFileName,
  readCoTracerZip,
} from '../co-tracer-bulk.ts';

export const CO_TRACER_ID = 'co-tracer';
/** The dataset whose yearly editions are the owner's saves of TRACER's contribution files. */
export const CO_DATASET_ID = coTracerDataset('Contribution');
/** The candidate registrations, stored as the filings source's snapshots. */
export const CO_REGISTRATIONS_SOURCE = CO_TRACER_CANDIDATES_SOURCE_ID;
/** The state of the raw filings folder the registrations are stored under. */
const CO_STATE = 'CO';

/** The contribution columns read from every row. */
export const CO_CONTRIBUTION_COLUMNS = [
  'CO_ID',
  'ContributionAmount',
  'ContributionDate',
  'LastName',
  'FiledDate',
  'ContributionType',
  'ContributorType',
  'CommitteeType',
  'CandidateName',
  'Jurisdiction',
  'RecordID',
  'Amended',
  'Amendment',
  'AmendedRecordID',
] as const;
/** An individual's name and ZIP code, hashed in memory to count contributors and dropped. */
export const CO_COUNT_COLUMNS = { first: 'FirstName', last: 'LastName', zip: 'Zip' } as const;
/** An individual's employer and occupation, read for the classifier only where recorded. */
export const CO_TEXT_COLUMNS = { employer: 'Employer', occupation: 'Occupation' } as const;
/** The registration columns read: the registrant's name, the election year and the seat. */
export const CO_REGISTRATION_COLUMNS = [
  'CandidateName',
  'ElectionYear',
  'Office',
  'District',
] as const;

/** The committee type of a candidate's own campaign, and the jurisdiction of a legislative one. */
export const CO_CANDIDATE_COMMITTEE = 'Candidate Committee';
export const CO_STATEWIDE = 'STATEWIDE';
/** The registration offices of the two chambers. */
export const CO_CHAMBER_OFFICES: Readonly<Record<string, Chamber>> = {
  'COLORADO HOUSE': 'house',
  'COLORADO SENATE': 'senate',
};
/** The contribution types read: itemised contributions received, in money or in kind. */
export const CO_KEPT_TYPES: readonly string[] = [
  'Monetary (Itemized)',
  'Non-Monetary (Itemized)',
  'Non-Monetary (Coordinated)',
];
/**
 * The types of a refund TRACER links to the contribution it returns by the amendment columns: such
 * a row marks its contribution amended without replacing it.
 */
export const CO_LINKED_TYPES: readonly string[] = ['Returned Contributions', 'NSF'];
/** The other filed types, each dropped and counted by its reason. */
export const CO_DROPPED_TYPES: Readonly<Record<string, string>> = {
  'Monetary (Non-Itemized)': 'not_itemised',
  'Non-Monetary (Non-Itemized)': 'not_itemised',
  'Returned Contributions': 'refund',
  NSF: 'refund',
  'Other Receipts': 'other_receipt',
  'Non-Aggregated Receipts': 'other_receipt',
};

const SOURCE_DATE = /^(\d{4}-\d{2}-\d{2})(?: \d{2}:\d{2}:\d{2})?$/u;
const CO_ID = /^[0-9A-Za-z]{1,20}$/u;
const YEAR = /^\d{4}$/u;
/** A record longer than this many lines is not a record of the file. */
const MAX_RECORD_LINES = 50;

// ---------------------------------------------------------------------------------------------
// Errors

/** A column the adapter reads is missing from a file's header or from its recorded header. */
export class CoFieldsChanged extends Error {
  override readonly name = 'CoFieldsChanged';
  readonly reason = 'dataset_fields_changed';
  readonly datasetId: string;
  readonly column: string;

  constructor(datasetId: string, column: string) {
    super(`dataset_fields_changed: ${datasetId} lacks ${column}`);
    this.datasetId = datasetId;
    this.column = column;
  }
}

/** The adapter was asked for something it does not do, or a stored save cannot serve it. */
export class CoTracerError extends Error {
  override readonly name = 'CoTracerError';
  readonly reason:
    | 'window_rule_unsupported'
    | 'edition_missing'
    | 'edition_refused'
    | 'member_missing'
    | 'registrations_missing'
    | 'registrations_unreadable';

  constructor(reason: CoTracerError['reason']) {
    super(reason);
    this.reason = reason;
  }
}

// ---------------------------------------------------------------------------------------------
// The profile

/**
 * The contributor types as filed (INV-76), an LLC member's type without the LLC's name: individuals
 * and LLC members; the candidate's own money; committees, businesses and other entities as
 * organisations; parties. `Unknown` and a row that files no type are `unclassified`: their dollars
 * count in the total only and are never named.
 */
const CLASSES: Readonly<Record<string, ContributorCategory>> = {
  Individual: 'individual',
  'Individual (Member of LLC)': 'individual',
  Candidate: 'self',
  'Political Committee': 'organisation',
  'Small Donor Committee': 'organisation',
  'Candidate Committee': 'organisation',
  'Independent Expenditure Committee': 'organisation',
  'Issue Committee': 'organisation',
  'Small Scale Issue Committee': 'organisation',
  '527 Political Organization': 'organisation',
  'Federal PAC': 'organisation',
  Business: 'organisation',
  Corporation: 'organisation',
  LLC: 'organisation',
  Partnership: 'organisation',
  'Labor Union': 'organisation',
  Other: 'organisation',
  'Political Party Committee': 'party_caucus',
  'Political Party': 'party_caucus',
  Government: 'organisation',
  Unknown: 'unclassified',
  '': 'unclassified',
};

export const coTracerProfile: StateAdapterProfile = {
  classes: CLASSES,
  tiers: ['chamber_district_family', 'chamber_full_name', 'full_name'],
  chamberOf(officeText): Chamber | null {
    if (officeText === null) {
      return null;
    }
    const office = officeText.trim().replace(/\s+/gu, ' ').toUpperCase();
    return Object.hasOwn(CO_CHAMBER_OFFICES, office) ? (CO_CHAMBER_OFFICES[office] ?? null) : null;
  },
  termYears: null,
  duplicateRule: 'superseded_original',
  reportUrl: () => null,
  nameFormat: 'first_last',
  stateNameTokens: ['COLORADO', 'COLO', 'CO'],
  datasets: [CO_DATASET_ID],
};

// ---------------------------------------------------------------------------------------------
// Pure helpers

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function bump(counts: Record<string, number>, reason: string, by = 1): void {
  counts[reason] = (counts[reason] ?? 0) + by;
}

/** Trims, removes one leading `$` and every comma between two digits; `parseCents` reads the rest. */
export function cleanAmount(text: string): string {
  const trimmed = text.trim();
  const unsigned = trimmed.startsWith('$') ? trimmed.slice(1) : trimmed;
  return unsigned.replace(/(?<=\d),(?=\d)/gu, '');
}

function centsOf(text: string): number | null {
  try {
    return parseCents(cleanAmount(text));
  } catch (error) {
    if (error instanceof AmountFormatError) {
      return null;
    }
    throw error;
  }
}

/** The file's `YYYY-MM-DD hh:mm:ss` as `YYYY-MM-DD`; null for an empty field or one that is not a real date. */
export function parseCoDate(text: string): string | null {
  const match = SOURCE_DATE.exec(text.trim());
  const iso = match?.[1];
  if (iso === undefined) {
    return null;
  }
  if (!IsoDateSchema.safeParse(iso).success) {
    return null;
  }
  // A day the calendar does not have (`2024-02-30`) is not a date.
  const day = new Date(`${iso}T00:00:00.000Z`);
  return Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== iso ? null : iso;
}

/** A filed contributor type, an LLC member's without the LLC's name: `Individual (Member of LLC)`. */
export function contributorClassOf(filed: string): string {
  const text = filed.trim().replace(/\s+/gu, ' ');
  const member = /^(.*\(Member of LLC):.*\)$/u.exec(text);
  return member?.[1] === undefined ? text : `${member[1]})`;
}

/** A filed contribution type without the LLC total TRACER appends to an LLC's attributed rows. */
export function contributionTypeOf(filed: string): string {
  return filed
    .trim()
    .replace(/\s+/gu, ' ')
    .replace(/ - LLC Contribution(?: \(Total Amount: [^)]*\))?$/u, '');
}

/** A file's column positions; the first named column the header lacks, or null. */
export type Columns = { readonly at: (column: string) => number; readonly missing: string | null };

export function columnsOf(header: readonly string[], named: readonly string[]): Columns {
  const positions = new Map<string, number>();
  header.forEach((column, i) => {
    const name = column.trim();
    if (!positions.has(name)) {
      positions.set(name, i);
    }
  });
  return {
    at: (column) => positions.get(column) ?? -1,
    missing: named.find((column) => !positions.has(column)) ?? null,
  };
}

function cell(record: readonly string[], index: number): string {
  return index < 0 ? '' : (record[index] ?? '').trim();
}

function optional(record: readonly string[], index: number): string | null {
  const value = cell(record, index);
  return value === '' ? null : value;
}

function fieldsOf(text: string): string[] | null {
  if (text.length < 2 || !text.startsWith('"') || !text.endsWith('"')) {
    return null;
  }
  return text.slice(1, -1).split('","');
}

export type RecordCounts = { malformed: number };

/**
 * The records of one contribution file, header first. Every field is quoted and the fields are
 * joined by `","`, but a quote inside a field is not doubled, so a line is split on the separator
 * rather than read as CSV; a field broken over lines is joined to its next lines until the record
 * has the header's width. A line that never completes one is counted and skipped.
 */
export async function* coRecords(
  lines: AsyncIterable<string>,
  counts: RecordCounts,
): AsyncIterable<readonly string[]> {
  let width = -1;
  let pending: string | null = null;
  let pendingLines = 0;
  for await (const raw of lines) {
    const line = width < 0 ? raw.replace(/^\uFEFF/u, '') : raw;
    if (width < 0) {
      if (line.trim() === '') {
        continue;
      }
      const header = fieldsOf(line.trim());
      if (header === null) {
        throw new CoTracerError('member_missing');
      }
      width = header.length;
      yield header;
      continue;
    }
    if (pending === null && line === '') {
      continue;
    }
    const text: string = pending === null ? line : `${pending}\n${line}`;
    const fields = fieldsOf(text);
    if (fields !== null && fields.length === width) {
      pending = null;
      pendingLines = 0;
      yield fields;
      continue;
    }
    if ((fields !== null && fields.length > width) || pendingLines + 1 >= MAX_RECORD_LINES) {
      counts.malformed += 1;
      pending = null;
      pendingLines = 0;
      const alone = fieldsOf(line);
      if (alone !== null && alone.length === width) {
        yield alone;
      } else if (line.startsWith('"')) {
        pending = line;
        pendingLines = 1;
      }
      continue;
    }
    pending = text;
    pendingLines += 1;
  }
  if (pending !== null) {
    counts.malformed += 1;
  }
}

// ---------------------------------------------------------------------------------------------
// The registrations

/** One registration for a chamber seat: the registrant's name as filed, split, and the seat. */
export type CoRegistration = {
  readonly name: string;
  /** Upper-case tokens of the family name (before the comma). */
  readonly family: readonly string[];
  /** Upper-case tokens of the given names (after the comma), a quoted nickname left out. */
  readonly given: readonly string[];
  /** Upper-case tokens of a quoted nickname. */
  readonly nicknames: readonly string[];
  readonly year: number;
  readonly office: string;
  readonly district: string | null;
};

/** The upper-case word tokens of a name; an apostrophe joins its word. */
export function nameTokensOf(text: string): string[] {
  return text
    .toUpperCase()
    .replace(/['\u2019]/gu, '')
    .split(/[^A-Z0-9]+/u)
    .filter((token) => token !== '');
}

const QUOTED = /["\u201c\u201d]([^"\u201c\u201d]*)["\u201c\u201d]/gu;

/** `LAST, FIRST MIDDLE "NICK"` split; null when the name has no comma or no family name. */
export function splitRegistrantName(
  name: string,
): Pick<CoRegistration, 'family' | 'given' | 'nicknames'> | null {
  const comma = name.indexOf(',');
  if (comma < 0) {
    return null;
  }
  const familyText = name.slice(0, comma);
  const givenText = name.slice(comma + 1);
  const nicknames = [...givenText.matchAll(QUOTED)].flatMap((m) => nameTokensOf(m[1] ?? ''));
  const family = nameTokensOf(familyText.replace(QUOTED, ' '));
  const given = nameTokensOf(givenText.replace(QUOTED, ' '));
  if (family.length === 0) {
    return null;
  }
  return { family, given, nicknames };
}

/**
 * The chamber registrations of the registrations body (`co-tracer-candidates`' combined CSV:
 * the part address and label, then the export's columns). A registration for another office is
 * left out; one whose name or year cannot be read is counted.
 */
export function parseCoRegistrations(
  body: Uint8Array,
  counts: Record<string, number> = {},
): CoRegistration[] {
  let records: string[][];
  try {
    records = parseCsv(Buffer.from(body).toString('utf8'), {
      bom: true,
      relax_column_count: true,
      skip_empty_lines: true,
    });
  } catch {
    throw new CoTracerError('registrations_unreadable');
  }
  const [header, ...rows] = records;
  if (header === undefined) {
    throw new CoTracerError('registrations_unreadable');
  }
  const cols = columnsOf(header, CO_REGISTRATION_COLUMNS);
  if (cols.missing !== null) {
    throw new CoFieldsChanged(CO_REGISTRATIONS_SOURCE, cols.missing);
  }
  const out: CoRegistration[] = [];
  for (const row of rows) {
    const office = cell(row, cols.at('Office')).replace(/\s+/gu, ' ');
    if (coTracerProfile.chamberOf(office) === null) {
      continue;
    }
    const name = cell(row, cols.at('CandidateName')).replace(/\s+/gu, ' ');
    const yearText = cell(row, cols.at('ElectionYear'));
    const split = splitRegistrantName(name);
    if (split === null || !YEAR.test(yearText)) {
      bump(counts, 'registration_unreadable');
      continue;
    }
    const digits = /\d+/u.exec(cell(row, cols.at('District')))?.[0] ?? null;
    out.push({
      name,
      ...split,
      year: Number(yearText),
      office,
      district: digits,
    });
  }
  return out;
}

/** Which registrant a committee's candidate name is: one person, nobody, or more than one. */
export type RegistrationMatch =
  | { readonly kind: 'one'; readonly registration: CoRegistration }
  | { readonly kind: 'none' }
  | { readonly kind: 'ambiguous' };

function registrantKey(registration: CoRegistration): string {
  return `${registration.family.join(' ')}|${registration.given.join(' ')}`;
}

/**
 * A committee's candidate name (`FIRST [MIDDLE] LAST`, as filed) against the chamber
 * registrations: a registrant matches when every token of the family name is in the name and the
 * name's first token is the first given name or a quoted nickname. One registrant matched gives
 * that registrant's newest registration (a later year; on one year, the Senate's over the House's,
 * then the greater district); two or more registrants matched is ambiguous.
 */
export function matchRegistration(
  candidateName: string,
  registrations: readonly CoRegistration[],
): RegistrationMatch {
  const tokens = nameTokensOf(candidateName.replace(QUOTED, ' '));
  const first = tokens[0];
  if (first === undefined) {
    return { kind: 'none' };
  }
  const present = new Set(tokens);
  const hits = registrations.filter(
    (r) =>
      r.family.every((token) => present.has(token)) &&
      (r.given[0] === first || r.nicknames.includes(first)),
  );
  if (hits.length === 0) {
    return { kind: 'none' };
  }
  if (new Set(hits.map(registrantKey)).size > 1) {
    return { kind: 'ambiguous' };
  }
  let newest = hits[0];
  for (const hit of hits) {
    if (
      newest === undefined ||
      hit.year > newest.year ||
      (hit.year === newest.year &&
        (byteOrder(hit.office, newest.office) > 0 ||
          (hit.office === newest.office &&
            byteOrder(hit.district ?? '', newest.district ?? '') > 0)))
    ) {
      newest = hit;
    }
  }
  return newest === undefined ? { kind: 'none' } : { kind: 'one', registration: newest };
}

/** The candidate names a committee's rows carry, with how many rows carry each. */
export type CommitteeNames = Map<string, Map<string, number>>;

/**
 * The filers: each candidate committee whose candidate is one chamber registrant, with the seat of
 * that registrant's newest registration, named by the candidate name its rows carry most (the
 * lesser in byte order on a tie). Ascending `filerId`.
 */
export function coFilersOf(
  committees: CommitteeNames,
  registrations: readonly CoRegistration[],
): { filers: StateFiler[]; counts: Record<string, number> } {
  const counts: Record<string, number> = {};
  const filers: StateFiler[] = [];
  for (const [filerId, names] of [...committees].sort(([a], [b]) => byteOrder(a, b))) {
    let name: string | null = null;
    let most = 0;
    for (const [candidate, count] of [...names].sort(([a], [b]) => byteOrder(a, b))) {
      if (count > most) {
        name = candidate;
        most = count;
      }
    }
    if (name === null) {
      continue;
    }
    if (names.size > 1) {
      bump(counts, 'name_variants', names.size - 1);
    }
    const match = matchRegistration(name, registrations);
    if (match.kind !== 'one') {
      bump(counts, match.kind === 'none' ? 'committee_not_chamber' : 'registration_ambiguous');
      continue;
    }
    filers.push({
      filerId,
      officeText: match.registration.office,
      district: match.registration.district,
      candidateName: name,
      electionYear: null,
    });
  }
  return { filers, counts };
}

// ---------------------------------------------------------------------------------------------
// The contribution rows

/** Which optional columns a read may take: the counting columns and the classifier's texts. */
export type CoReadable = {
  readonly count: boolean;
  readonly employer: boolean;
  readonly occupation: boolean;
};

const NOTHING_READABLE: CoReadable = { count: false, employer: false, occupation: false };

/** The optional columns of a file's header the run may read, against the recorded one. */
export function coReadable(
  header: readonly string[],
  recorded: readonly string[] | null,
): CoReadable {
  const present = new Set(header.map((column) => column.trim()));
  return {
    count:
      countColumnReadable(CO_COUNT_COLUMNS.last, present, recorded) &&
      countColumnReadable(CO_COUNT_COLUMNS.first, present, recorded) &&
      countColumnReadable(CO_COUNT_COLUMNS.zip, present, recorded),
    employer: textColumnReadable(CO_TEXT_COLUMNS.employer, present, recorded),
    occupation: textColumnReadable(CO_TEXT_COLUMNS.occupation, present, recorded),
  };
}

/** What the row parser classifies with: the run's classifier and the columns it may read. */
export type CoReader = { readonly classifier: StateClassifier; readonly readable: CoReadable };

export type CoRowOutcome =
  | { kind: 'named'; row: StateContributionRow }
  | {
      kind: 'individual';
      filerId: string;
      reportId: string;
      date: string;
      amountCents: number;
      contributorClass: string;
      category: CategoryResult;
      /** False for the candidate's own money and an unclassified row: summed with no category. */
      classified: boolean;
      contributor: ContributorHash | null;
      counted: boolean;
    }
  | { kind: 'drop'; reason: string }
  | { kind: 'skip' };

/**
 * One contribution row: a row of a committee outside the window's filers, or dated outside the
 * window, is skipped; in the window, a type that is not an itemised contribution received is
 * dropped by its reason (the amendment rule is applied by the caller, `applyCoAmendments`); an
 * organisation's or party's row is named with the classifier's proposal, the name taken from the
 * last-name column, which holds a non-individual contributor's name; an individual's is a total's
 * part with no name: its name and ZIP code hashed and its employer and occupation classified here,
 * then dropped; the candidate's own and an unclassified row are total parts with no category; any
 * other class is yielded with no name, so the run reports the code.
 */
export function parseCoContribution(
  record: readonly string[],
  cols: Columns,
  window: StateWindow,
  wanted: ReadonlySet<string>,
  reader: CoReader = { classifier: unclassifiedStateClassifier(), readable: NOTHING_READABLE },
): CoRowOutcome {
  const filerId = cell(record, cols.at('CO_ID'));
  if (!wanted.has(filerId)) {
    return { kind: 'skip' };
  }
  const date = parseCoDate(cell(record, cols.at('ContributionDate')));
  if (date === null) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  if (date < window.from || date > window.to) {
    return { kind: 'skip' };
  }
  const type = contributionTypeOf(cell(record, cols.at('ContributionType')));
  if (!CO_KEPT_TYPES.includes(type)) {
    return {
      kind: 'drop',
      reason: Object.hasOwn(CO_DROPPED_TYPES, type)
        ? (CO_DROPPED_TYPES[type] ?? 'type_other')
        : 'type_other',
    };
  }
  const amountCents = centsOf(cell(record, cols.at('ContributionAmount')));
  const filed = parseCoDate(cell(record, cols.at('FiledDate')));
  if (amountCents === null || filed === null) {
    return { kind: 'drop', reason: 'row_invalid' };
  }
  const reportId = `${filerId}:${filed}`;
  const contributorClass = contributorClassOf(cell(record, cols.at('ContributorType')));
  const category = Object.hasOwn(CLASSES, contributorClass) ? CLASSES[contributorClass] : undefined;
  if (category === 'unclassified' || category === 'self') {
    return {
      kind: 'individual',
      filerId,
      reportId,
      date,
      amountCents,
      contributorClass,
      category: NO_CATEGORY,
      classified: false,
      contributor: null,
      counted: false,
    };
  }
  if (category === 'individual') {
    const { classifier, readable } = reader;
    let contributor: ContributorHash | null = null;
    if (readable.count) {
      const name = [
        optional(record, cols.at(CO_COUNT_COLUMNS.first)),
        optional(record, cols.at(CO_COUNT_COLUMNS.last)),
      ]
        .filter((part): part is string => part !== null)
        .join(' ');
      contributor =
        name === '' ? null : classifier.hash(name, optional(record, cols.at(CO_COUNT_COLUMNS.zip)));
    }
    const result = classifier.classify(
      {
        kind: 'individual',
        employer: readable.employer ? optional(record, cols.at(CO_TEXT_COLUMNS.employer)) : null,
        occupation: readable.occupation
          ? optional(record, cols.at(CO_TEXT_COLUMNS.occupation))
          : null,
      },
      contributor,
      amountCents,
    );
    return {
      kind: 'individual',
      filerId,
      reportId,
      date,
      amountCents,
      contributorClass,
      category: result,
      classified: true,
      contributor,
      counted: readable.count,
    };
  }
  let organisationName: string | null = null;
  if (category === 'organisation' || category === 'party_caucus') {
    const filed = optional(record, cols.at('LastName'))?.replace(/\s+/gu, ' ') ?? null;
    const hasFirstName =
      cols.at(CO_COUNT_COLUMNS.first) >= 0 &&
      optional(record, cols.at(CO_COUNT_COLUMNS.first)) !== null;
    if (filed !== null && !looksPersonal(filed) && !looksLikePersonName(filed) && !hasFirstName) {
      organisationName = filed;
    }
  }
  return {
    kind: 'named',
    row: {
      filerId,
      reportId,
      date,
      amountCents,
      contributorClass,
      organisationName,
      industryKey: organisationProposal(reader.classifier, organisationName, amountCents),
      contributorsCapped: null,
    },
  };
}

/**
 * A row's amendment facts. TRACER amends a record by adding rows that name it (`Amendment` Y,
 * `AmendedRecordID` the record) and marking it `Amended`: a reversal of the record's amount, then
 * the record as amended; a refund is linked to the contribution it returns the same way, without
 * a reversal.
 */
export type CoAmendment = {
  readonly recordId: string;
  readonly amended: boolean;
  /** True when the row is filed as an amendment (`Amendment` Y). */
  readonly amendment: boolean;
  /** The record a linked row names; null for a row that names none. */
  readonly target: string | null;
  readonly cents: number | null;
  /** A refund linked to its contribution: never a reversal. */
  readonly linkedRefund: boolean;
};

const NO_RECORD = /^0*$/u;

/** The amendment columns of one row (the file's own: `Amended`, `Amendment`, `AmendedRecordID`). */
export function amendmentOf(record: readonly string[], cols: Columns): CoAmendment {
  const recordId = cell(record, cols.at('RecordID'));
  const target = cell(record, cols.at('AmendedRecordID'));
  const type = contributionTypeOf(cell(record, cols.at('ContributionType')));
  const isAmendment = cell(record, cols.at('Amendment')).toUpperCase() === 'Y';
  return {
    recordId,
    amended: cell(record, cols.at('Amended')).toUpperCase() === 'Y',
    amendment: isAmendment,
    target: isAmendment && !NO_RECORD.test(target) && target !== recordId ? target : null,
    cents: centsOf(cell(record, cols.at('ContributionAmount'))),
    linkedRefund: CO_LINKED_TYPES.includes(type),
  };
}

/**
 * The amendment rule (`superseded_original`) over the rows of the window's committees in every
 * file read, whatever their dates: any non-refund amendment row that names an earlier record
 * (`Amendment` Y, `AmendedRecordID` non-zero) supersedes that target record whether or not a
 * matching reversal row was filed, and any non-refund negative amendment row (a reversal, matched
 * or unmatched) is itself superseded. When multiple non-reversal replacements point to the same
 * target and at least one is not flagged `Amended`, earlier replacements flagged `Amended` are
 * also superseded; unamended split replacements stay kept. A record marked amended whose only
 * linked row is a refund, or with no linked amendment read, is kept as filed.
 */
export class CoAmendments {
  readonly #amended = new Map<string, number>();
  readonly #linked: {
    readonly recordId: string;
    readonly target: string | null;
    readonly cents: number;
    readonly amended: boolean;
  }[] = [];

  add(amendment: CoAmendment): void {
    if (amendment.cents === null || amendment.recordId === '') {
      return;
    }
    if (amendment.amended) {
      this.#amended.set(amendment.recordId, amendment.cents);
    }
    if (
      !amendment.linkedRefund &&
      (amendment.target !== null || (amendment.amendment && amendment.cents < 0))
    ) {
      this.#linked.push({
        recordId: amendment.recordId,
        target: amendment.target,
        cents: amendment.cents,
        amended: amendment.amended,
      });
    }
  }

  /** The superseded records: superseded targets, reversal rows and intermediate amended replacements. */
  superseded(): Set<string> {
    const out = new Set<string>();
    const replacementsByTarget = new Map<
      string,
      { readonly recordId: string; readonly amended: boolean }[]
    >();
    for (const linked of this.#linked) {
      const targetCents = linked.target === null ? undefined : this.#amended.get(linked.target);
      const isReversal =
        linked.cents < 0 ||
        (targetCents !== undefined && targetCents < 0 && linked.cents === -targetCents);
      if (linked.target !== null) {
        out.add(linked.target);
      }
      if (isReversal) {
        out.add(linked.recordId);
        continue;
      }
      if (linked.target !== null) {
        const list = replacementsByTarget.get(linked.target) ?? [];
        list.push({ recordId: linked.recordId, amended: linked.amended });
        replacementsByTarget.set(linked.target, list);
      }
    }
    for (const replacements of replacementsByTarget.values()) {
      if (replacements.some((row) => !row.amended && !out.has(row.recordId))) {
        for (const row of replacements) {
          if (row.amended) {
            out.add(row.recordId);
          }
        }
      }
    }
    return out;
  }
}

/** A parsed row of the window waiting for the amendment rule. */
export type CoPending = {
  readonly outcome: Exclude<CoRowOutcome, { kind: 'skip' }>;
  readonly amendment: CoAmendment;
};

/** The window's rows less the superseded ones; how many were superseded and how many amended rows stay. */
export function applyCoAmendments(
  pending: readonly CoPending[],
  superseded: ReadonlySet<string>,
): {
  kept: Exclude<CoRowOutcome, { kind: 'skip' }>[];
  superseded: number;
  amendedKept: number;
} {
  const kept: Exclude<CoRowOutcome, { kind: 'skip' }>[] = [];
  let removed = 0;
  let amendedKept = 0;
  for (const { outcome, amendment } of pending) {
    if (amendment.recordId !== '' && superseded.has(amendment.recordId)) {
      removed += 1;
      continue;
    }
    if (amendment.amended) {
      amendedKept += 1;
    }
    kept.push(outcome);
  }
  return { kept, superseded: removed, amendedKept };
}

// The stored saves

/** One stored yearly file: its year, its edition record's facts and its bytes. */
export type CoEdition = {
  readonly year: number;
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly downloadedOn: string;
  readonly sourceUrl: string;
};

/** The stored edition of a year's contribution file, or null when none is stored. */
export async function readCoEdition(ctx: RunContext, year: number): Promise<CoEdition | null> {
  const edition = String(year);
  const record = await readEditionRecord(ctx, CO_DATASET_ID, edition);
  const name = coTracerFileName(year, 'Contribution');
  const file = record?.files.find((entry) => entry.name === name);
  if (record === null || file === undefined) {
    return null;
  }
  const bytes = await ctx.bucket.getBytes(bucketKeys.dataset(CO_DATASET_ID, edition, name));
  if (bytes === null) {
    return null;
  }
  return {
    year,
    name,
    bytes,
    downloadedOn: record.downloaded_on,
    sourceUrl: record.source_url,
  };
}

/**
 * The records of a stored file's one CSV, read from its bytes without writing anything. A save
 * whose ZIP fails the untrusted checks is refused; a changed header is left to the caller's
 * column check, which fails only for a column the adapter reads.
 */
export async function readEditionRecords(
  edition: Pick<CoEdition, 'bytes' | 'name'>,
  counts: RecordCounts,
  onRecord: (record: readonly string[]) => void,
  log?: RunContext['log'],
): Promise<void> {
  const verdict = readCoTracerZip(edition.bytes, edition.name);
  if (!verdict.ok && verdict.reason !== 'header_changed') {
    log?.warn('co_tracer.edition_refused', { reason: verdict.reason });
    throw new CoTracerError('edition_refused');
  }
  const member = edition.name.replace(/\.zip$/u, '');
  const body = Buffer.from(
    edition.bytes.buffer,
    edition.bytes.byteOffset,
    edition.bytes.byteLength,
  );
  const state: { found: boolean; failure: Error | null } = { found: false, failure: null };
  await readZipSequential(Readable.from([body]), async (name, open) => {
    if (name !== member) {
      return 'skip';
    }
    state.found = true;
    const entry = open();
    const lines = createInterface({ input: entry, crlfDelay: Infinity });
    try {
      for await (const record of coRecords(lines, counts)) {
        onRecord(record);
      }
    } catch (error) {
      // A record the caller refused (a changed header) ends the read; the entry is not drained.
      state.failure = error instanceof Error ? error : new CoTracerError('edition_refused');
      lines.close();
      entry.destroy();
    }
    return 'stop';
  });
  if (state.failure !== null) {
    throw state.failure;
  }
  if (!state.found) {
    throw new CoTracerError('member_missing');
  }
}

/** The newest stored registrations body of `co-tracer-candidates`, combined; null when none is stored. */
export async function archivedCoRegistrations(ctx: RunContext): Promise<Uint8Array | null> {
  const index = await indexRawFilings(ctx.bucket, CO_STATE, CO_REGISTRATIONS_SOURCE);
  const day = await newestArchivedDay(ctx.bucket, index);
  if (day === null) {
    return null;
  }
  const body = await archivedBodyOfDay(ctx.bucket, {
    index,
    day,
    combineParts: combineCoTracerParts,
    labels: {},
  });
  if (body.kind === 'format') {
    throw new CoTracerError('registrations_unreadable');
  }
  return body.kind === 'body' ? body.body : null;
}

// ---------------------------------------------------------------------------------------------
// The adapter

export type CoAdapterDeps = {
  readonly sources?: () => Promise<readonly SourceEntry[]>;
  /** The run's classifier pass; one that classifies nothing when absent. */
  readonly classifier?: StateClassifier;
  /** The registrations body; the newest stored `co-tracer-candidates` snapshot when absent. */
  readonly registrations?: (ctx: RunContext) => Promise<Uint8Array | null>;
};

type CoTracerAdapter = StateMoneyAdapter & { report(): AdapterReport };

/** A year's file name's CSV, as a register entry's `files` names it. */
function csvNameOf(year: number): string {
  return coTracerFileName(year, 'Contribution').replace(/\.zip$/u, '');
}

const RECORDED_CSV = /^\d{4}_ContributionData\.csv$/u;

/** One fresh `co-tracer` adapter: it remembers its filers, header checks and counts. */
export function makeCoTracerAdapter(deps: CoAdapterDeps = {}): CoTracerAdapter {
  const loadRegister = deps.sources ?? (() => loadSources());
  const classifier = deps.classifier ?? unclassifiedStateClassifier();
  const loadRegistrations = deps.registrations ?? archivedCoRegistrations;
  const tally = new CategoryCentsTally();
  let entry: Promise<SourceEntry | null> | null = null;
  const dropped: Record<string, number> = {};
  let rowsRead = 0;
  let duplicatesRemoved = 0;
  let filersRead: StateFiler[] | null = null;
  /** The newest edition read: the report's dataset facts. */
  let newest: Pick<CoEdition, 'year' | 'downloadedOn' | 'sourceUrl'> | null = null;
  let unrecordedLogged = false;

  const sourceEntry = (): Promise<SourceEntry | null> => {
    entry ??= loadRegister().then((all) => all.find((item) => item.id === CO_DATASET_ID) ?? null);
    return entry;
  };

  /**
   * The recorded header of a year's file: the register's entry for it, else the layout the owner's
   * saves of TRACER's files carry (CO_TRACER_HEADERS), so no column is read on a guess.
   */
  const recordedColumns = async (ctx: RunContext, year: number): Promise<readonly string[]> => {
    const files = (await sourceEntry())?.files ?? [];
    const recorded =
      files.find((file) => file.name === csvNameOf(year)) ??
      files.find((file) => RECORDED_CSV.test(file.name));
    if (recorded !== undefined) {
      return recorded.columns;
    }
    if (!unrecordedLogged) {
      unrecordedLogged = true;
      ctx.log.info('co_tracer.fields_unrecorded', { dataset: CO_DATASET_ID });
    }
    return CO_TRACER_HEADERS.Contribution;
  };

  const see = (edition: CoEdition): void => {
    if (newest === null || edition.year > newest.year) {
      newest = {
        year: edition.year,
        downloadedOn: edition.downloadedOn,
        sourceUrl: edition.sourceUrl,
      };
    }
  };

  /** Each record of a stored file after its header passed the column checks. */
  const readEdition = async (
    ctx: RunContext,
    edition: CoEdition,
    onRecord: (record: readonly string[], cols: Columns, reader: CoReader) => void,
  ): Promise<number> => {
    const recorded = await recordedColumns(ctx, edition.year);
    const listed = new Set(recorded);
    for (const column of CO_CONTRIBUTION_COLUMNS) {
      if (!listed.has(column)) {
        throw new CoFieldsChanged(CO_DATASET_ID, column);
      }
    }
    see(edition);
    const counts: RecordCounts = { malformed: 0 };
    let cols: Columns | null = null;
    let reader: CoReader = { classifier, readable: NOTHING_READABLE };
    let rows = 0;
    await readEditionRecords(
      edition,
      counts,
      (record) => {
        if (cols === null) {
          cols = columnsOf(record, CO_CONTRIBUTION_COLUMNS);
          if (cols.missing !== null) {
            throw new CoFieldsChanged(CO_DATASET_ID, cols.missing);
          }
          reader = { classifier, readable: coReadable(record, recorded) };
          return;
        }
        rows += 1;
        onRecord(record, cols, reader);
      },
      ctx.log,
    );
    bump(dropped, 'malformed_line', counts.malformed);
    return rows;
  };

  const readFilers = async (ctx: RunContext): Promise<StateFiler[]> => {
    if (filersRead !== null) {
      return filersRead;
    }
    const body = await loadRegistrations(ctx);
    if (body === null) {
      throw new CoTracerError('registrations_missing');
    }
    const registrationCounts: Record<string, number> = {};
    const registrations = parseCoRegistrations(body, registrationCounts);
    const committees: CommitteeNames = new Map();
    const today = Number(ctx.today.slice(0, 4));
    let editions = 0;
    let rows = 0;
    const started = performance.now();
    for (let year = STATE_MONEY_FIRST_YEAR - 1; year <= today; year += 1) {
      const edition = await readCoEdition(ctx, year);
      if (edition === null) {
        continue;
      }
      editions += 1;
      rows += await readEdition(ctx, edition, (record, cols) => {
        if (
          cell(record, cols.at('CommitteeType')) !== CO_CANDIDATE_COMMITTEE ||
          cell(record, cols.at('Jurisdiction')).toUpperCase() !== CO_STATEWIDE
        ) {
          return;
        }
        const filerId = cell(record, cols.at('CO_ID'));
        const name = cell(record, cols.at('CandidateName')).replace(/\s+/gu, ' ');
        if (!CO_ID.test(filerId) || name === '') {
          return;
        }
        const names = committees.get(filerId) ?? new Map<string, number>();
        names.set(name, (names.get(name) ?? 0) + 1);
        committees.set(filerId, names);
      });
    }
    if (editions === 0) {
      throw new CoTracerError('edition_missing');
    }
    const built = coFilersOf(committees, registrations);
    filersRead = built.filers;
    ctx.log.info('co_tracer.filers', {
      editions,
      rows_read: rows,
      registrations: registrations.length,
      committees: committees.size,
      filers: built.filers.length,
      ...built.counts,
      ...registrationCounts,
      seconds: Math.round((performance.now() - started) / 1000),
    });
    return filersRead;
  };

  /**
   * The editions a window reads: a row is filed in the file of the year it was filed, so every
   * year from the window's first to the newest stored one, never after `today`'s year (a year not
   * yet begun has no file). Each year of the window up to `today`'s and each year before the
   * newest stored one must be stored: a missing year is never read as no money.
   */
  const windowEditions = async (ctx: RunContext, window: StateWindow): Promise<CoEdition[]> => {
    const first = Number(window.from.slice(0, 4));
    const today = Number(ctx.today.slice(0, 4));
    const last = Math.min(Number(window.to.slice(0, 4)), today);
    const found: (CoEdition | null)[] = [];
    for (let year = first; year <= today; year += 1) {
      found.push(await readCoEdition(ctx, year));
    }
    let newestStored = -1;
    found.forEach((edition, i) => {
      if (edition !== null) newestStored = i;
    });
    const editions: CoEdition[] = [];
    for (let i = 0; i <= Math.max(newestStored, last - first); i += 1) {
      const edition = found[i] ?? null;
      if (edition === null) {
        ctx.log.warn('co_tracer.edition_missing', {
          dataset: CO_DATASET_ID,
          year: first + i,
          cycle: window.cycle,
        });
        throw new CoTracerError('edition_missing');
      }
      editions.push(edition);
    }
    return editions;
  };

  const readWindow = async (
    ctx: RunContext,
    window: StateWindow,
  ): Promise<{ named: StateContributionRow[]; individuals: StateContributionRow[] }> => {
    await readFilers(ctx);
    const editions = await windowEditions(ctx, window);
    const wanted = new Set(window.filerIds);
    const named: StateContributionRow[] = [];
    const sums = new IndividualSums(tally, byteOrder);
    const started = performance.now();
    let rows = 0;
    const pending: CoPending[] = [];
    // The amendment facts of every row of the window's committees, whatever its date.
    const amendments = new CoAmendments();
    for (const edition of editions) {
      await readEdition(ctx, edition, (record, cols, reader) => {
        if (!wanted.has(cell(record, cols.at('CO_ID')))) {
          return;
        }
        const amendment = amendmentOf(record, cols);
        amendments.add(amendment);
        const outcome = parseCoContribution(record, cols, window, wanted, reader);
        if (outcome.kind === 'skip') {
          return;
        }
        rows += 1;
        pending.push({ outcome, amendment });
      });
    }
    const applied = applyCoAmendments(pending, amendments.superseded());
    duplicatesRemoved += applied.superseded;
    bump(dropped, 'superseded_amendment', applied.superseded);
    if (applied.amendedKept > 0) {
      ctx.log.info('co_tracer.amended_kept', { cycle: window.cycle, rows: applied.amendedKept });
    }
    for (const outcome of applied.kept) {
      switch (outcome.kind) {
        case 'drop':
          bump(dropped, outcome.reason);
          break;
        case 'named':
          if (
            outcome.row.organisationName === null &&
            (CLASSES[outcome.row.contributorClass] === 'organisation' ||
              CLASSES[outcome.row.contributorClass] === 'party_caucus')
          ) {
            bump(dropped, 'entity_unnamed');
          }
          named.push(outcome.row);
          break;
        case 'individual':
          sums.add({
            filerId: outcome.filerId,
            contributorClass: outcome.contributorClass,
            reportId: outcome.reportId,
            date: outcome.date,
            amountCents: outcome.amountCents,
            category: outcome.category,
            classified: outcome.classified,
            contributor: outcome.contributor,
            counted: outcome.counted,
          });
          break;
      }
    }
    rowsRead += rows;
    ctx.log.info('co_tracer.window', {
      dataset: CO_DATASET_ID,
      cycle: window.cycle,
      editions: editions.length,
      filers: window.filerIds.length,
      rows_read: rows,
      seconds: Math.round((performance.now() - started) / 1000),
    });
    named.sort(
      (a, b) =>
        byteOrder(a.filerId, b.filerId) ||
        byteOrder(a.date, b.date) ||
        byteOrder(a.reportId, b.reportId),
    );
    return { named, individuals: sums.rows() };
  };

  const adapter: CoTracerAdapter = {
    id: CO_TRACER_ID,
    state: 'CO',

    async *filers(ctx) {
      yield* await readFilers(ctx);
    },

    async *contributions(ctx, window) {
      if (window.rule !== 'two_year_dated') {
        throw new CoTracerError('window_rule_unsupported');
      }
      const { named, individuals } = await readWindow(ctx, window);
      yield* named;
      yield* individuals;
    },

    report() {
      const datasets: Record<
        string,
        { edition: string; downloaded_on: string; source_url: string }
      > = {};
      const read: Pick<CoEdition, 'year' | 'downloadedOn' | 'sourceUrl'> | null = newest;
      if (read !== null) {
        datasets[CO_DATASET_ID] = {
          edition: String(read.year),
          downloaded_on: read.downloadedOn,
          source_url: read.sourceUrl,
        };
      }
      return {
        datasets,
        rowsRead,
        // The saves are read from the bucket: the host is never requested (D-989).
        requests: 0,
        duplicatesRemoved,
        rowsDropped: Object.entries(dropped)
          .filter(([, count]) => count > 0)
          .sort(([a], [b]) => byteOrder(a, b))
          .map(([reason, count]) => ({ reason, count })),
        categoryCents: tally.snapshot(),
      };
    },
  };
  return adapter;
}

export const coTracerEntry: StateAdapterEntry = {
  id: CO_TRACER_ID,
  state: 'CO',
  profile: coTracerProfile,
  create: (classifier) => makeCoTracerAdapter({ classifier }),
};

// ---------------------------------------------------------------------------------------------
// TRACER Political Race Search summary reader (DN-232)
// TRAP: Never sum yearly `<year>_ContributionData.csv.zip` files for race totals because earlier
// years of a multi-year campaign are missing from a single year's file. Always read the race page
// summary by county and office instead!

export const CO_TRACER_RACE_SEARCH_URL =
  'https://tracer.sos.colorado.gov/PublicSite/SearchPages/PoliticalRaceSearch.aspx';
export const CO_RACE_PAGE_MAX_BYTES = 16 * 1024 * 1024;

export function coTracerRaceSearchUrl(query: {
  readonly electionYear: number;
  readonly county?: string;
  readonly office?: string;
}): string {
  const params = new URLSearchParams({ ElectionYear: String(query.electionYear) });
  if (query.county !== undefined && query.county.trim() !== '') {
    params.set('County', query.county.trim());
  }
  if (query.office !== undefined && query.office.trim() !== '') {
    params.set('Office', query.office.trim());
  }
  return `${CO_TRACER_RACE_SEARCH_URL}?${params.toString()}`;
}

export type CoRaceSummaryRow = {
  readonly committeeId: string;
  readonly candidateName: string;
  readonly committeeName: string;
  readonly officeText: string;
  readonly county: string | null;
  readonly district: string | null;
  readonly electionYear: number;
  readonly isLocal: boolean;
  readonly openingCashCents: number;
  readonly raisedCents: number;
  readonly spentCents: number;
  readonly closingCashCents: number;
  readonly sourceUrl: string;
};

function coStripTags(html: string): string {
  return html
    .replace(/<[^>]+>/gu, ' ')
    .replace(/&nbsp;/giu, ' ')
    .replace(/&amp;/giu, '&')
    .replace(/&lt;/giu, '<')
    .replace(/&gt;/giu, '>')
    .replace(/&quot;/giu, '"')
    .replace(/&#39;/giu, "'")
    .replace(/\s+/gu, ' ')
    .trim();
}

function coRaceMoneyCents(text: string): number | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const negParen = /^\(\s*\$?\s*([0-9,]+(?:\.\d{1,2})?)\s*\)$/u.exec(trimmed);
  const cleaned =
    negParen?.[1] !== undefined ? `-${negParen[1].replaceAll(',', '')}` : cleanAmount(trimmed);
  return centsOf(cleaned);
}

function isCoLocalOffice(officeText: string, county: string | null): boolean {
  const upper = officeText.trim().toUpperCase();
  if (
    upper.startsWith('GOVERNOR') ||
    upper.startsWith('ATTORNEY GENERAL') ||
    upper.startsWith('SECRETARY OF STATE') ||
    upper.startsWith('STATE TREASURER') ||
    upper.startsWith('STATE SENATE') ||
    upper.startsWith('COLORADO SENATE') ||
    upper.startsWith('STATE REPRESENTATIVE') ||
    upper.startsWith('STATE HOUSE') ||
    upper.startsWith('COLORADO HOUSE') ||
    upper.startsWith('REGENT') ||
    upper.startsWith('STATE BOARD OF EDUCATION')
  ) {
    return false;
  }
  return (
    county !== null ||
    /\b(?:COUNTY|COMMISSIONER|SHERIFF|ASSESSOR|CLERK|CORONER|SURVEYOR|TREASURER|SCHOOL|DISTRICT|BOARD OF EDUCATION|DIRECTOR|MUNICIPAL|CITY|TOWN|MAYOR|COUNCIL)\b/iu.test(
      upper,
    )
  );
}

/**
 * Parses a Colorado TRACER Political Race Search HTML page (by county & office) into race summary
 * rows and validated four-figure `StateFiledReport` records (DN-232).
 *
 * - Reads raised, spent, and cash on hand directly from the race page (NEVER sums yearly files).
 * - Checks the four-figure balance (`opening + raised - spent === closing`); holds any committee
 *   whose race-page figures do not close (e.g. 2 of 11 in the 2026-12-30 county test).
 */
export function parseCoTracerRacePage(
  html: string,
  opts: {
    readonly electionYear: number;
    readonly asOfDate: string;
    readonly county?: string | null;
    readonly office?: string | null;
    readonly sourceUrl?: string;
  },
): {
  readonly rows: CoRaceSummaryRow[];
  readonly reports: StateFiledReport[];
  readonly held: HeldFiledReport[];
  readonly localCount: number;
} {
  const sourceUrl =
    opts.sourceUrl ??
    coTracerRaceSearchUrl({
      electionYear: opts.electionYear,
      ...(opts.county != null ? { county: opts.county } : {}),
      ...(opts.office != null ? { office: opts.office } : {}),
    });

  const rows: CoRaceSummaryRow[] = [];
  const rawReports: StateFiledReport[] = [];
  let localCount = 0;

  const trMatches = html.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/giu);
  let headers: string[] | null = null;
  for (const tr of trMatches) {
    const body = tr[1] ?? '';
    const thCells = [...body.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/giu)].map((m) =>
      coStripTags(m[1] ?? '').toUpperCase(),
    );
    if (thCells.length > 0 && headers === null) {
      headers = thCells;
      continue;
    }
    const tdRaw = [...body.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/giu)].map((m) => m[1] ?? '');
    if (tdRaw.length === 0) continue;
    const cells = tdRaw.map(coStripTags);

    const col = (names: readonly string[]): string => {
      if (headers === null) return '';
      const idx = headers.findIndex((h) => names.some((n) => h.includes(n)));
      return idx >= 0 ? (cells[idx] ?? '') : '';
    };

    const candidateName = col(['CANDIDATE']);
    const committeeName = col(['COMMITTEE']) || candidateName;
    if (candidateName === '' && committeeName === '') continue;

    const idMatch = /(?:OrgID|CO_ID|CommitteeId)=([0-9A-Za-z]+)/iu.exec(body);
    const committeeId = col(['CO_ID', 'COMMITTEE ID', 'ID']) || idMatch?.[1] || '';
    if (committeeId === '' || !CO_ID.test(committeeId)) continue;

    const officeText = col(['OFFICE']) || opts.office || '';
    const county = col(['COUNTY']) || opts.county || null;
    const district = col(['DISTRICT', 'JURISDICTION']) || null;
    const openingRaw = col(['BEGINNING', 'OPENING']);
    const openingCashCents = openingRaw === '' ? 0 : (coRaceMoneyCents(openingRaw) ?? 0);
    const raisedCents = coRaceMoneyCents(col(['RAISED', 'CONTRIBUTION', 'RECEIPT']));
    const spentCents = coRaceMoneyCents(col(['SPENT', 'EXPENDITURE', 'DISBURSEMENT']));
    const closingCashCents = coRaceMoneyCents(col(['CASH', 'ENDING', 'BALANCE']));

    if (raisedCents === null || spentCents === null || closingCashCents === null) continue;

    const isLocal = isCoLocalOffice(officeText, county);
    if (isLocal) localCount += 1;

    rows.push({
      committeeId,
      candidateName: candidateName || committeeName,
      committeeName,
      officeText,
      county,
      district,
      electionYear: opts.electionYear,
      isLocal,
      openingCashCents,
      raisedCents,
      spentCents,
      closingCashCents,
      sourceUrl,
    });

    const periodFrom = `${String(opts.electionYear - 1)}-01-01`;
    const periodTo =
      opts.asOfDate <= `${String(opts.electionYear)}-12-31`
        ? opts.asOfDate
        : `${String(opts.electionYear)}-12-31`;
    rawReports.push({
      filerId: committeeId,
      reportId: `race-${String(opts.electionYear)}-${committeeId}`,
      reportName: officeText !== '' ? `TRACER Race Summary (${officeText})` : 'TRACER Race Summary',
      periodFrom: periodFrom <= periodTo ? periodFrom : periodTo,
      periodTo,
      reportDate: opts.asOfDate,
      openingCashCents,
      raisedCents,
      spentCents,
      closingCashCents,
      loansIncludedInRaised: true,
      carryForwardIncludedInRaised: openingRaw === '',
      sourceUrl,
    });
  }

  const validated = validateFiledReports(rawReports);
  return {
    rows,
    reports: validated.valid,
    held: validated.held,
    localCount,
  };
}

/**
 * Fetches and parses a Colorado TRACER Political Race Search page by county and office via
 * `ctx.fetcher` (DN-232). Never sums yearly CSV files.
 */
export async function readCoTracerRaceSummaries(
  ctx: RunContext,
  query: {
    readonly electionYear: number;
    readonly county?: string;
    readonly office?: string;
    readonly url?: string;
  },
): Promise<{
  readonly rows: CoRaceSummaryRow[];
  readonly reports: StateFiledReport[];
  readonly held: HeldFiledReport[];
  readonly localCount: number;
}> {
  const url = query.url ?? coTracerRaceSearchUrl(query);
  let body = '';
  const result = await ctx.fetcher.stream({ url, class: 'adapter' }, async (stream) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of stream) {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk as Uint8Array);
      bytes += buf.length;
      if (bytes > CO_RACE_PAGE_MAX_BYTES) {
        stream.destroy();
        return 'abort';
      }
      chunks.push(buf);
    }
    body = Buffer.concat(chunks).toString('utf8');
    return 'done';
  });
  if (result.kind !== 'streamed' || result.status < 200 || result.status > 299) {
    return { rows: [], reports: [], held: [], localCount: 0 };
  }
  return parseCoTracerRacePage(body, {
    electionYear: query.electionYear,
    asOfDate: ctx.today,
    county: query.county ?? null,
    office: query.office ?? null,
    sourceUrl: url,
  });
}
