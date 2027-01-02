// Stage s13-records-openstates (PIPE-records-openstates, for the states of
// `bodies.yaml` whose source is Open States): the monthly dump read by byte range, or the owner's
// restored tables, to each state's roll calls, linked member votes, party tallies, service dates,
// measures, version dates, sponsors, selected texts and link rate. The records method is a
// parameter, so the stage builds and tests without its rules.
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import type { Logger, StateCode } from '@citizenrun/shared';
import { Hex64Schema, IsoDateSchema, IsoInstantSchema, StateCodeSchema } from '@citizenrun/shared';
import { measureVersionKey, parseMeasureKey, textVersionCode } from '@citizenrun/shared/record';
import { z } from 'zod';
import {
  BucketJsonError,
  RECORDS_PREFIXES,
  bucketKeys,
  recordsStateKey,
  selectionKey,
  versionMapKey,
} from '../lib/bucket.ts';
import { NdjsonLineError, encodeNdjsonGz, readNdjsonGz } from '../lib/ndjson.ts';
import { loadParties, loadRecordsFiles } from '../lib/data-files.ts';
import type { RecordsAliasesFile, RecordsBodyEntry } from '../lib/data-files.ts';
import { aliasNameKey } from '../lib/data-files-records.ts';
import type { PartyAliases } from '../lib/party.ts';
import { repoRoot } from '../lib/paths.ts';
import { StageOutputMismatchError } from '../lib/runner.ts';
import type { RunContext, StageModule, StageResult } from '../lib/runner.ts';
import { storeText } from '../crawlers/text-store.ts';
import { openstatesApiKey } from '../sources/openstates-api.ts';
import { DumpNotFound, locateDump } from '../sources/openstates-dump/locate.ts';
import { DumpRangeRefused, dumpUrl } from '../sources/openstates-dump/range.ts';
import { openDumpTables, openRestoredTables } from '../sources/openstates-dump/source.ts';
import type { DumpTables, DumpTransport, TableRead } from '../sources/openstates-dump/source.ts';
import { DUMP_TABLES } from '../sources/openstates-dump/tables.ts';
import type { DumpRow, DumpTableName } from '../sources/openstates-dump/tables.ts';
import { DumpFormatChanged, DumpTableMissing } from '../sources/openstates-dump/toc.ts';
import { readIngestOutput } from './build-inputs.ts';
import type { IngestOutput } from './build-inputs.ts';
import { DAILY_PARSER_IDS, loadDailyFiles } from './daily-file.ts';
import type { DailyParserId, DailyRecordsFile } from './daily-file.ts';
import {
  applySessionHandover,
  buildIncomingRoster,
  hasIncomingSessionSource,
  loadIncomingSessionMembers,
} from './daily/parsers/incoming-members.ts';
import type { KnownSeatPerson } from './daily/parsers/incoming-members.ts';
import {
  NameIndex,
  OwnSiteFormatError,
  billKey,
  dumpNameLinks,
  ownSiteParser,
} from './daily/parsers/index.ts';
import type {
  AliasEntry,
  OwnSiteContext,
  OwnSiteParser,
  OwnSiteParserId,
  OwnSiteReport,
  OwnSiteResult,
  OwnSiteRows,
  RosterMember,
} from './daily/parsers/index.ts';
import { nativeParser } from './daily/parsers/native/index.ts';
import type { NativeParserId } from './daily/parsers/native/index.ts';
import { runNativeReader } from './daily/parsers/native/readers.ts';
import { loadPresidingOfficers, presidingAliasesForState } from './daily/presiding.ts';
import type { PresidingOfficerEntry } from './daily/presiding.ts';
import { parseVoteHistory, rollCallsFrom, voteHistoryUrl } from './daily/parsers/nc-votes.ts';
import type { NcChamber, NcListedRollCall } from './daily/parsers/nc-votes.ts';
import {
  billsWithVotes,
  parseStatusChanges,
  rollCallsUrl,
  statusChangesUrl,
  waBiennium,
} from './daily/parsers/wa-lws.ts';
import { loadPublishedPeopleKeys } from './inputs.ts';
import {
  readDailyBills,
  reconcileMemberVotes,
  writeApiCursor,
  writeDailyExecutiveActions,
} from './openstates-daily.ts';
import type { MemberVoteConflict } from './openstates-daily.ts';
import { readStateExecutiveInputs } from './executive-states.ts';
import type { ReaderScope } from './dump-reader.ts';
import {
  ALIAS_CHECK,
  aliasDigest,
  isReaderScope,
  isWindowExpanded,
  needsReaderReplay,
  recordReaderRevision,
  stateWindowFrom,
} from './dump-reader.ts';
import { writeIngestReport, writeRecordsRows, writeRecordsState } from './io.ts';
import {
  ARTEFACT_VOTER_NAMES,
  arrayElements,
  billAbstract,
  buildRollCall,
  bump,
  cleanText,
  fullDate,
  codePoints,
  cutChars,
  datedVersions,
  hostOf,
  measureSourceUrl,
  measureTypeOf,
  membershipContains,
  serviceRows,
  sha256Of,
  sponsorRows,
} from './openstates-build.ts';
import type {
  Counts,
  PartyLookup,
  RawBill,
  RawEvent,
  RawMembership,
  RawVote,
} from './openstates-build.ts';
import { coloradoVersionDates } from './openstates-colorado.ts';
import { floridaVersionEvidence } from './openstates-florida.ts';
import { latestExecutiveOutput } from './executive-io.ts';
import { DEFAULT_WINDOW_FROM, extractStates, readSelectedTexts } from './openstates-extract.ts';
import { chamberBodyKey, stateJurisdictionId } from './openstates-jurisdictions.ts';
import {
  FullBundleInvalidError,
  FullBundleMissingError,
  readPeopleRows,
  buildPeopleFacts,
} from './own-words-people.ts';
import { senateProfiles } from './official-members.ts';
import { officialRolls } from './official-rolls.ts';
import { stateService } from './state-service.ts';
import { selectByRules } from './select.ts';
import { currentMembersOf, executiveMeasures, sponsoredOnly } from './select-sponsored.ts';
import type { ExecutiveMeasureSelection, SponsorLink } from './select-sponsored.ts';
import type { DumpExtract, ExtractInput, StateExtract } from './openstates-extract.ts';
import {
  DumpCursorSchema,
  RECORDS_INGEST_FILES,
  RecordsMeasureRowSchema,
  RecordsMemberServiceRowSchema,
  RecordsMemberVoteRowSchema,
  RecordsRollCallRowSchema,
  RecordsSponsorRowSchema,
  RecordsVersionRowSchema,
  SelectionRowSchema,
  VersionMapRowSchema,
} from './rows.ts';
import type {
  DumpCursor,
  RecordsIngestReport,
  RecordsMeasureRow,
  RecordsMemberServiceRow,
} from './rows.ts';
import type {
  ClassifiedRollCall,
  IngestRollCall,
  RecordsMethod,
  RollCallRow,
  SelectionRow,
  TextToLabel,
  VersionMapRow,
  VersionRow,
} from './types.ts';
import { appendAll } from '../lib/arrays.ts';

export { datedVersions } from './openstates-build.ts';

export const RECORDS_OPENSTATES_STAGE = 's13-records-openstates';

/** Run-level checks that keep every requested state's last good output. */
export const OPENSTATES_BLOCKING_CHECKS = [
  'dump_format_changed',
  'dump_range_refused',
  'dump_table_missing',
] as const;

const FALLBACK = 'fallback=local_fetch_requested';
const DATASET = 'openstates-dump';
const SOURCE_HOSTS_MAX = 50;
const SUBJECTS_MAX = 300;
const SUBJECT_MAX = 200;
const TITLE_MAX = 2000;
const IDENTIFIER_MAX = 80;
const LOW_LINK_RATE = 0.9;
const RESTORE_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

/** `bodies.yaml` is absent; the ingest stages cannot run (`records.bodies_missing`). */
export class RecordsBodiesMissingError extends Error {
  override readonly name = 'RecordsBodiesMissingError';
  readonly code = 'records.bodies_missing';

  constructor() {
    super('records.bodies_missing');
  }
}

/** A state with no `source: openstates` body in `bodies.yaml`. */
export class RecordsStateNotCoveredError extends Error {
  override readonly name = 'RecordsStateNotCoveredError';

  constructor(state: string) {
    super(`no Open States body for ${state}`);
  }
}

/** A text unit whose hash is not its text's. */
export class TextUnitHashError extends Error {
  override readonly name = 'TextUnitHashError';
}

export type OpenstatesStageOptions = {
  /** The states one run reads the dump for together; absent: every state of `states()`. */
  readonly states?: readonly string[];
  /** The manual single-state repair also checks the committed reader revision. */
  readonly repairScope?: ReaderScope;
  /** `--from-restore <dir> --month <YYYY-MM>` (OI-local-fetches). */
  readonly restore?: { readonly dir: string; readonly month: string } | null;
  /** The alias files by state code; absent: `data/records/aliases/` (DATA-records-aliases). */
  readonly aliases?: ReadonlyMap<string, RecordsAliasesFile>;
};

/** Each state's `source: openstates` state bodies, by `sort`. */
export function openstatesBodies(
  bodies: readonly RecordsBodyEntry[],
): ReadonlyMap<string, readonly RecordsBodyEntry[]> {
  const out = new Map<string, RecordsBodyEntry[]>();
  for (const body of [...bodies].sort((a, b) => a.sort - b.sort)) {
    if (body.tier !== 'state' || body.source !== 'openstates' || body.state === null) continue;
    out.set(body.state, [...(out.get(body.state) ?? []), body]);
  }
  return out;
}

function loadBodies(): readonly RecordsBodyEntry[] {
  const bodies = loadRecordsFiles(repoRoot()).bodies;
  if (bodies === null) {
    throw new RecordsBodiesMissingError();
  }
  return bodies;
}

type Check = { name: string; passed: boolean; detail: string };

type CommitState = {
  readonly aliasDigest?: string;
  readonly windowFrom?: string;
  readonly bodies: readonly string[];
  readonly versionMaps: ReadonlyMap<string, readonly VersionMapRow[]>;
  readonly selections: ReadonlyMap<string, readonly SelectionRow[]>;
  readonly cursor: { readonly month: string; readonly lastModified: string };
};

type BuiltState = {
  readonly rollCalls: readonly RollCallRow[];
  readonly memberVotes: readonly ReturnType<typeof RecordsMemberVoteRowSchema.parse>[];
  readonly members: readonly RecordsMemberServiceRow[];
  readonly measures: readonly RecordsMeasureRow[];
  readonly versions: readonly VersionRow[];
  readonly sponsors: readonly ReturnType<typeof RecordsSponsorRowSchema.parse>[];
  readonly selection: readonly SelectionRow[];
  /** Texts for `cache/text/`: abstracts and the label units. */
  readonly cacheTexts: ReadonlyMap<string, string>;
  readonly counts: Counts;
  readonly rates: Record<string, number>;
  readonly sourceHosts: readonly string[];
  readonly commit: CommitState;
  readonly versionChecks: readonly Check[];
};

type StateOutcome =
  | { readonly kind: 'skipped' }
  | { readonly kind: 'failed'; readonly check: Check }
  | { readonly kind: 'error'; readonly error: unknown }
  | {
      readonly kind: 'built';
      readonly built: BuiltState;
      readonly aliasDigest: string | undefined;
      readonly windowFrom: string;
      readonly transport: DumpTransport;
      readonly month: string;
    };

/** A run-level error as the blocking check it is, or null for any other error. */
function runCheck(error: unknown, transport: DumpTransport): Check | null {
  const fallback = transport === 'fetch' ? `; ${FALLBACK}` : '';
  if (error instanceof DumpFormatChanged) {
    return {
      name: 'dump_format_changed',
      passed: false,
      detail: `version=${error.found}${fallback}`,
    };
  }
  if (error instanceof DumpRangeRefused) {
    return {
      name: 'dump_range_refused',
      passed: false,
      detail: `status=${String(error.status)}${fallback}`,
    };
  }
  if (error instanceof DumpTableMissing) {
    return { name: 'dump_table_missing', passed: false, detail: `${error.table}${fallback}` };
  }
  return null;
}

function failAll(
  states: readonly string[],
  error: unknown,
  transport: DumpTransport,
): Map<string, StateOutcome> {
  const check = runCheck(error, transport);
  return new Map(
    states.map((state): [string, StateOutcome] => [
      state,
      check === null ? { kind: 'error', error } : { kind: 'failed', check },
    ]),
  );
}

async function readCursor(ctx: RunContext, strict: boolean): Promise<DumpCursor> {
  try {
    return (
      (await ctx.bucket.getJson(recordsStateKey('dump-cursor.json'), DumpCursorSchema)) ?? {
        states: {},
      }
    );
  } catch (error) {
    if (strict || !(error instanceof BucketJsonError)) throw error;
    ctx.log.warn('records.dump_cursor_unreadable', {});
    return { states: {} };
  }
}

// --- Steps 6 to 11 for one state: roll calls, member votes with the alias step, party tallies,
// service dates, link rates and classification (PIPE-records-openstates steps 4 to 6) ---

const OPENSTATES_PERSON = 'openstates:';

/** A voter name as the alias step matches it: NFC, trimmed, every run of whitespace one space; case kept. */
export function normaliseVoterName(name: string): string {
  return aliasNameKey(name);
}

/** A state's alias file as an index: normalised `source_name` to `person` (DATA-records-aliases). */
export function aliasIndex(file: RecordsAliasesFile | null): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const entry of file ?? []) {
    out.set(normaliseVoterName(entry.source_name), entry.person);
  }
  return out;
}

/**
 * The `voter_name` of member-vote rows, by vote event id and the row's place among that event's
 * votes (`RawEvent.votes`). Held in memory for the alias step and the intake census only; never
 * written and never logged.
 */
export type VoterNames = ReadonlyMap<string, ReadonlyMap<number, string>>;

/** The decoded rows of one state that steps 6 to 10 read (the row types the extraction keeps). */
export type StateDumpRows = {
  /** Sessions, chambers, the kept in-window vote events with their counts, member-vote rows and sources, the bills they name, and the extraction's counts. */
  readonly extract: StateExtract;
  /** Party organization id to its name. */
  readonly partyOrgs: ReadonlyMap<string, string>;
  /** Person id to their party and chamber memberships. */
  readonly memberships: ReadonlyMap<string, readonly RawMembership[]>;
  readonly parties: PartyAliases;
  /** The names the read kept (`readStateDumpRows`). */
  readonly voterNames: VoterNames;
  /**
   * Rules 6 and 7's candidates (`widen`): the state's bills no kept vote event names that were
   * introduced in the window or that an executive action names, with their abstracts, versions,
   * sponsorships and sources; empty when the read was not widened.
   */
  readonly unvotedBills?: ReadonlyMap<string, RawBill>;
  /** Each kept bill's `first_action_date` day (null when the dump gives none). */
  readonly introduced?: ReadonlyMap<string, string | null>;
};

/**
 * What widens a read to rules 6 and 7 (PIPE-records-select): the window start per state and the
 * executive bills.
 */
export type DumpWiden = {
  /** The earliest `window_from` of each requested state's bodies. */
  readonly windowFrom: ReadonlyMap<string, string>;
  /** Bill ids an executive output names, kept whatever their introduction day. */
  readonly bills: ReadonlySet<string>;
};

const isTrueValue = (value: string | null | undefined): boolean =>
  value === 't' || value === 'true';

/** How an unvoted bill keeps a row of each bill table, as the extraction keeps a voted bill's. */
const BILL_PARTS: Partial<Record<DumpTableName, (bill: RawBill, row: DumpRow) => void>> = {
  opencivicdata_billabstract: (bill, row) => {
    bill.abstracts.push({ id: row['id'] ?? '', text: row['abstract'] ?? '' });
  },
  opencivicdata_billversion: (bill, row) => {
    bill.versions.push({ date: row['date'] ?? null, note: row['note'] ?? null });
  },
  opencivicdata_billsponsorship: (bill, row) => {
    const personId = row['person_id'] ?? null;
    bill.sponsors.push({
      primary: isTrueValue(row['primary']),
      personId: personId === '' ? null : personId,
    });
  },
  opencivicdata_billsource: (bill, row) => {
    const url = row['url'];
    if (url !== null && url !== undefined && url !== '') bill.sources.push(url);
  },
};

/**
 * A tap on the dump's tables that also keeps rules 6 and 7's bills (`widen`) beside the
 * extraction's own: each requested state's sessions, then every bill of those sessions introduced
 * on or after the state's window start or named in `widen.bills`, with its abstract, version,
 * sponsorship and source rows. The extraction's rows reach it unchanged; the extra rows are kept
 * here as the extraction would keep them.
 */
function widenTables(
  tables: DumpTables,
  inputs: readonly ExtractInput[],
  widen: DumpWiden,
): {
  tables: DumpTables;
  unvoted: Map<string, Map<string, RawBill>>;
  introduced: Map<string, string | null>;
} {
  const stateOfJurisdiction = new Map(
    inputs.map((input) => [stateJurisdictionId(input.state), input.state]),
  );
  const sessionState = new Map<string, string>();
  const unvoted = new Map<string, Map<string, RawBill>>();
  const extraBills = new Map<string, RawBill>();
  const introduced = new Map<string, string | null>();
  const wantBill = (row: DumpRow): string | null => {
    const state = sessionState.get(row['legislative_session_id'] ?? '');
    if (state === undefined) return null;
    const id = row['id'] ?? '';
    if (widen.bills.has(id)) return state;
    const day = fullDate((row['first_action_date'] ?? '').slice(0, 10));
    return day !== null && day >= (widen.windowFrom.get(state) ?? DEFAULT_WINDOW_FROM)
      ? state
      : null;
  };
  const byBill = (row: DumpRow): RawBill | undefined => extraBills.get(row['bill_id'] ?? '');
  const tapped: DumpTables = {
    transport: tables.transport,
    read(table, keep, onRow) {
      if (table === 'opencivicdata_legislativesession') {
        return tables.read(table, keep, (row) => {
          const state = stateOfJurisdiction.get(row['jurisdiction_id'] ?? '');
          if (state !== undefined) sessionState.set(row['id'] ?? '', state);
          onRow(row);
        });
      }
      if (table === 'opencivicdata_bill') {
        return tables.read(
          table,
          (row) => keep(row) || wantBill(row) !== null,
          (row) => {
            const id = row['id'] ?? '';
            const day = fullDate((row['first_action_date'] ?? '').slice(0, 10));
            if (keep(row)) {
              introduced.set(id, day);
              onRow(row);
              return;
            }
            const state = wantBill(row);
            if (state === null || extraBills.has(id)) return;
            const bill: RawBill = {
              id,
              identifier: row['identifier'] ?? null,
              title: row['title'] ?? null,
              classification: row['classification'] ?? null,
              subject: row['subject'] ?? null,
              sessionId: row['legislative_session_id'] ?? null,
              fromOrgId: row['from_organization_id'] ?? null,
              latestActionDescription: row['latest_action_description'] ?? null,
              latestActionDate: row['latest_action_date'] ?? null,
              latestPassageDate: row['latest_passage_date'] ?? null,
              abstracts: [],
              versions: [],
              sponsors: [],
              sources: [],
            };
            extraBills.set(id, bill);
            introduced.set(id, day);
            const list = unvoted.get(state) ?? new Map<string, RawBill>();
            list.set(id, bill);
            unvoted.set(state, list);
          },
        );
      }
      const part = BILL_PARTS[table];
      if (part === undefined) return tables.read(table, keep, onRow);
      return tables.read(
        table,
        (row) => keep(row) || byBill(row) !== undefined,
        (row) => {
          const bill = byBill(row);
          if (bill === undefined) onRow(row);
          else part(bill, row);
        },
      );
    },
  };
  return { tables: tapped, unvoted, introduced };
}

/** One chamber's member-vote rows of the kept in-window vote events. */
export type BodyMemberVotes = {
  readonly rows: number;
  readonly linkedIds: number;
  readonly linkedAliases: number;
  readonly artefactRows: number;
  readonly unlinkedRows: number;
  readonly aliasRowsOutsideService: number;
  /** Artefact rows by their option word, trimmed and lower case. */
  readonly artefactsByWord: Readonly<Record<string, number>>;
};

export type StateVotes = {
  /** By body key: the roll calls of the window, classified, party tallies set. */
  readonly rollCalls: ReadonlyMap<string, readonly ClassifiedRollCall[]>;
  /** Linked rows only (by id, then by alias), in vote-event order. */
  readonly memberVotes: readonly MemberVoteRow[];
  /** Service dates of every linked member (PC12B-39). */
  readonly members: readonly RecordsMemberServiceRow[];
  /** The report counts of steps 6 to 10. */
  readonly counts: Readonly<Record<string, number>>;
  /** `link_rate`, `artefact_share` and `link_rate_with_aliases`, when there are member-vote rows. */
  readonly rates: Readonly<Record<string, number>>;
  /** Per body key, whatever `collectNames` is. */
  readonly byBody: ReadonlyMap<string, BodyMemberVotes>;
  /** Empty unless `collectNames`; never written by the stage. */
  readonly names: {
    readonly unlinked: readonly {
      bodyKey: string;
      rollCallKey: string;
      voterName: string;
      date: string;
    }[];
    /** Rows linked by id, with their names. */
    readonly linked: readonly {
      bodyKey: string;
      voterName: string;
      person: string;
      date: string;
    }[];
  };
};

type VoteLink = 'id' | 'alias' | 'artefact' | 'outside' | 'unlinked';

/**
 * The alias step for one vote event: a row with no voter id that is not an artefact, whose
 * normalised name the index holds, is linked to that `openstates:` person when one of the person's
 * memberships of the event's chamber contains the vote date; else it stays unlinked (`outside`).
 * A row with a voter id and an artefact row are never aliased.
 */
function linkVotes(
  event: RawEvent,
  names: ReadonlyMap<number, string> | undefined,
  index: ReadonlyMap<string, string>,
  memberships: ReadonlyMap<string, readonly RawMembership[]>,
): { readonly event: RawEvent; readonly links: readonly VoteLink[] } {
  const links: VoteLink[] = [];
  let votes: RawVote[] | null = null;
  for (const [at, vote] of event.votes.entries()) {
    if (vote.voterId !== null) {
      links.push('id');
      continue;
    }
    if (vote.artefact) {
      links.push('artefact');
      continue;
    }
    const name = index.size === 0 ? undefined : names?.get(at);
    const person = name === undefined ? undefined : index.get(normaliseVoterName(name));
    if (person === undefined) {
      links.push('unlinked');
      continue;
    }
    const personId = person.startsWith(OPENSTATES_PERSON)
      ? person.slice(OPENSTATES_PERSON.length)
      : null;
    const serving =
      personId !== null &&
      (memberships.get(personId) ?? []).some(
        (m) => m.orgId === event.orgId && membershipContains(m, event.voteDate),
      );
    if (personId === null || !serving) {
      links.push('outside');
      continue;
    }
    votes ??= [...event.votes];
    votes[at] = { option: vote.option, voterId: personId, artefact: false };
    links.push('alias');
  }
  return { event: votes === null ? event : { ...event, votes }, links };
}

type BodyTally = {
  rows: number;
  linkedIds: number;
  linkedAliases: number;
  artefactRows: number;
  unlinkedRows: number;
  aliasRowsOutsideService: number;
  artefactsByWord: Record<string, number>;
};

const emptyTally = (): BodyTally => ({
  rows: 0,
  linkedIds: 0,
  linkedAliases: 0,
  artefactRows: 0,
  unlinkedRows: 0,
  aliasRowsOutsideService: 0,
  artefactsByWord: {},
});

/**
 * Steps 6 to 10 and the classification of step 11 for one state: each kept vote event as a roll
 * call with its linked member votes (by id, then through the state's reviewed aliases inside the
 * person's chamber service), party tallies and service dates, the report counts and rates, and the
 * roll calls of each body classified by `method.classify`. Texts, selection, the version tie and
 * the deciding vote are the caller's.
 */
export function ingestStateVotes(input: {
  readonly state: string;
  readonly bodies: readonly RecordsBodyEntry[];
  readonly rows: StateDumpRows;
  readonly aliases: RecordsAliasesFile | null;
  readonly method: RecordsMethod;
  readonly collectNames: boolean;
  /** The run's instant, written on each roll call. */
  readonly checkedAt: string;
}): StateVotes {
  const { rows, method } = input;
  const state = rows.extract;
  const lookup: PartyLookup = {
    partyOrgs: rows.partyOrgs,
    memberships: rows.memberships,
    parties: rows.parties,
  };
  const index = aliasIndex(input.aliases);
  const counts: Counts = { ...state.counts };
  const rollCalls = new Map<string, IngestRollCall[]>();
  const memberVotes: MemberVoteRow[] = [];
  const linkedDays = new Map<string, Map<string, string[]>>();
  const tallies = new Map<string, BodyTally>(input.bodies.map((body) => [body.key, emptyTally()]));
  const unlinkedNames: StateVotes['names']['unlinked'][number][] = [];
  const linkedNames: StateVotes['names']['linked'][number][] = [];
  let aliasRows = 0;
  let aliasRowsOutside = 0;
  // DL-S21-C8: Vermont House veto votes appear twice in Open States dumps ("overridden" and
  // "overriden") for the same bill, date and roll-call sequence URL. Keep the canonical spelling.
  const vtCanonicalVetoKeys = new Set<string>();
  if (input.state === 'VT') {
    const vtRollUrl = /\/loadBillRollCallDetails\/\d{4}\/\d+/i;
    for (const raw of state.events) {
      if (raw.bodyKey !== 'vt-house' || !/\boverridden\b/i.test(raw.motionText ?? '')) continue;
      const seq =
        vtRollUrl.exec(raw.identifier ?? '')?.[0] ??
        raw.sources.map((u) => vtRollUrl.exec(u)?.[0]).find((u) => u !== undefined);
      if (seq !== undefined) {
        vtCanonicalVetoKeys.add(`${raw.billId ?? ''}|${raw.voteDate}|${seq.toLowerCase()}`);
      }
    }
  }
  const vtRollUrl = /\/loadBillRollCallDetails\/\d{4}\/\d+/i;
  for (const raw of state.events) {
    if (
      input.state === 'VT' &&
      raw.bodyKey === 'vt-house' &&
      /\boverriden\b/i.test(raw.motionText ?? '')
    ) {
      const seq =
        vtRollUrl.exec(raw.identifier ?? '')?.[0] ??
        raw.sources.map((u) => vtRollUrl.exec(u)?.[0]).find((u) => u !== undefined);
      if (
        seq !== undefined &&
        vtCanonicalVetoKeys.has(`${raw.billId ?? ''}|${raw.voteDate}|${seq.toLowerCase()}`)
      ) {
        bump(counts, 'vt_veto_deduped');
        continue;
      }
    }
    const names = rows.voterNames.get(raw.id);
    const { event, links } = linkVotes(raw, names, index, rows.memberships);
    const built = buildRollCall(
      event,
      {
        sessionIdentifier: state.sessions.get(event.sessionId) ?? '',
        bill: event.billId === null ? null : (state.bills.get(event.billId) ?? null),
        lookup,
        checkedAt: input.checkedAt,
      },
      counts,
    );
    if (built === null) continue;
    rollCalls.set(event.bodyKey, [...(rollCalls.get(event.bodyKey) ?? []), built.rollCall]);
    const days = linkedDays.get(event.bodyKey) ?? new Map<string, string[]>();
    for (const vote of built.memberVotes) {
      memberVotes.push(vote);
      const personId = vote.person_key.slice(OPENSTATES_PERSON.length);
      days.set(personId, [...(days.get(personId) ?? []), event.voteDate]);
    }
    linkedDays.set(event.bodyKey, days);

    const tally = tallies.get(event.bodyKey) ?? emptyTally();
    tallies.set(event.bodyKey, tally);
    tally.rows += links.length;
    links.forEach((link, at) => {
      const name = names?.get(at);
      switch (link) {
        case 'id':
          tally.linkedIds += 1;
          if (input.collectNames && name !== undefined) {
            linkedNames.push({
              bodyKey: event.bodyKey,
              voterName: name,
              person: `${OPENSTATES_PERSON}${raw.votes[at]?.voterId ?? ''}`,
              date: event.voteDate,
            });
          }
          return;
        case 'alias':
          tally.linkedAliases += 1;
          aliasRows += 1;
          return;
        case 'artefact': {
          tally.artefactRows += 1;
          if (name !== undefined) {
            const word = name.trim().toLowerCase();
            tally.artefactsByWord[word] = (tally.artefactsByWord[word] ?? 0) + 1;
          }
          return;
        }
        case 'outside':
          tally.aliasRowsOutsideService += 1;
          aliasRowsOutside += 1;
          break;
        case 'unlinked':
          break;
      }
      tally.unlinkedRows += 1;
      if (input.collectNames && name !== undefined) {
        unlinkedNames.push({
          bodyKey: event.bodyKey,
          rollCallKey: built.rollCall.source_key,
          voterName: name,
          date: event.voteDate,
        });
      }
    });
  }
  counts['alias_rows'] = aliasRows;
  counts['alias_rows_outside_service'] = aliasRowsOutside;

  const classified = new Map<string, readonly ClassifiedRollCall[]>();
  const members: RecordsMemberServiceRow[] = [];
  for (const body of input.bodies) {
    classified.set(
      body.key,
      method.classify({ bodyKey: body.key, rollCalls: rollCalls.get(body.key) ?? [] }),
    );
    const chamberOrgs = new Set(
      [...state.chambers].filter(([, key]) => key === body.key).map(([orgId]) => orgId),
    );
    for (const row of serviceRows(
      body.key,
      chamberOrgs,
      linkedDays.get(body.key) ?? new Map(),
      rows.memberships,
    )) {
      members.push(row);
    }
  }

  // Rates: `linked_rows` holds the rows linked by id and by alias.
  const memberRows = counts['member_rows'] ?? 0;
  const linkedRows = counts['linked_rows'] ?? 0;
  const rates: Record<string, number> = {};
  if (memberRows > 0) {
    rates['link_rate'] = (linkedRows - aliasRows) / memberRows;
    rates['artefact_share'] = (counts['artefact_rows'] ?? 0) / memberRows;
    rates['link_rate_with_aliases'] = linkedRows / memberRows;
  }
  return {
    rollCalls: classified,
    memberVotes,
    members,
    counts,
    rates,
    byBody: tallies,
    names: { unlinked: unlinkedNames, linked: linkedNames },
  };
}

/** What `readStateDumpRows` gives: the extraction and each state's rows. */
export type StateDumpRead = {
  readonly extract: DumpExtract;
  readonly rows: ReadonlyMap<string, StateDumpRows>;
};

/** The member-vote names do not line up with the extraction's rows (a defect, never data). */
export class VoterNamesMisalignedError extends Error {
  override readonly name = 'VoterNamesMisalignedError';
}

const hasVoterId = (row: DumpRow): boolean => {
  const id = row['voter_id'];
  return id !== null && id !== undefined && id !== '';
};

/**
 * Reads the tables once for every input (`extractStates`), with each state's party lookup and the
 * voter names the alias step needs: an artefact row's word and, for a row with no voter id, a name
 * that some state's alias file holds; with `collectNames`, every row's name. The person table also
 * keeps the alias files' people, so a linked alias person counts as a person the dump holds.
 */
export async function readStateDumpRows(
  tables: DumpTables,
  inputs: readonly ExtractInput[],
  opts: {
    readonly log: Logger;
    /** Alias files by state code (`loadRecordsFiles(...).aliases`). */
    readonly aliases: ReadonlyMap<string, RecordsAliasesFile>;
    readonly collectNames: boolean;
    /** Keeps rules 6 and 7's bills too (`widenTables`); absent: the voted bills only. */
    readonly widen?: DumpWiden;
  },
): Promise<StateDumpRead> {
  const widened = opts.widen === undefined ? null : widenTables(tables, inputs, opts.widen);
  const source = widened?.tables ?? tables;
  const aliasNames = new Set<string>();
  const aliasPeople = new Set<string>();
  for (const input of inputs) {
    for (const entry of opts.aliases.get(input.state) ?? []) {
      aliasNames.add(normaliseVoterName(entry.source_name));
      if (entry.person.startsWith(OPENSTATES_PERSON)) {
        aliasPeople.add(entry.person.slice(OPENSTATES_PERSON.length));
      }
    }
  }
  const keepName = (name: string, linked: boolean): boolean =>
    opts.collectNames ||
    (!linked &&
      (ARTEFACT_VOTER_NAMES.has(name.trim().toLowerCase()) ||
        (aliasNames.size > 0 && aliasNames.has(normaliseVoterName(name)))));
  const names = new Map<string, Map<number, string>>();
  const seen = new Map<string, number>();
  const tapped: DumpTables = {
    transport: source.transport,
    read(table, keep, onRow) {
      if (table === 'opencivicdata_personvote') {
        return source.read(table, keep, (row) => {
          onRow(row);
          const event = row['vote_event_id'] ?? '';
          const at = seen.get(event) ?? 0;
          seen.set(event, at + 1);
          const name = row['voter_name'];
          if (name !== null && name !== undefined && keepName(name, hasVoterId(row))) {
            const list = names.get(event) ?? new Map<number, string>();
            list.set(at, name);
            names.set(event, list);
          }
        });
      }
      if (table === 'opencivicdata_person' && aliasPeople.size > 0) {
        return source.read(table, (row) => keep(row) || aliasPeople.has(row['id'] ?? ''), onRow);
      }
      return source.read(table, keep, onRow);
    },
  };
  const extract = await extractStates(tapped, inputs, opts.log);
  const parties = await loadParties();
  const out = new Map<string, StateDumpRows>();
  for (const [state, found] of extract.states) {
    for (const event of found.events) {
      if ((seen.get(event.id) ?? 0) !== event.votes.length) {
        throw new VoterNamesMisalignedError('member-vote names out of step with the extraction');
      }
    }
    out.set(state, {
      extract: found,
      partyOrgs: extract.partyOrgs,
      memberships: extract.memberships,
      parties,
      voterNames: names,
      ...(widened === null
        ? {}
        : {
            unvotedBills: widened.unvoted.get(state) ?? new Map<string, RawBill>(),
            introduced: widened.introduced,
          }),
    });
  }
  return { extract, rows: out };
}

/** Rules 6 and 7's inputs for one state (PIPE-records-select); absent for a daily build. */
export type StateRuleInputs = {
  /** Person key to body key of the state's current members; null when the full bundle is absent. */
  readonly currentMembers: ReadonlyMap<string, string> | null;
  readonly executive: readonly ExecutiveMeasureSelection[];
};

const OPENSTATES_MEASURE = 'openstates:';

/**
 * Rules 6 and 7 joined to the state's voted selection: the unvoted bills a current member sponsored
 * (each body by its own window start) and the bills an executive action names, through
 * `selectByRules`. Each newly selected bill joins the state's bills, so steps 7 to 10 keep its
 * measure, sponsors, version and text. Counts what it selects.
 */
function applyRules(
  rows: StateDumpRows,
  bodies: readonly RecordsBodyEntry[],
  voted: readonly SelectionRow[],
  rules: StateRuleInputs,
  counts: Counts,
): { selection: SelectionRow[]; ruleBills: Set<string> } {
  const state = rows.extract;
  const unvoted = rows.unvotedBills ?? new Map<string, RawBill>();
  const introduced = rows.introduced ?? new Map<string, string | null>();
  const billOf = (key: string): RawBill | undefined => {
    const parsed = parseMeasureKey(key);
    if (parsed?.source !== 'openstates') return undefined;
    return state.bills.get(parsed.billId) ?? unvoted.get(parsed.billId);
  };
  const sponsors: SponsorLink[] = [];
  for (const bill of unvoted.values()) {
    for (const sponsor of bill.sponsors) {
      if (sponsor.personId === null || sponsor.personId === '') continue;
      sponsors.push({
        measure_key: `${OPENSTATES_MEASURE}${bill.id}`,
        person_key: `${OPENSTATES_PERSON}${sponsor.personId}`,
        role: sponsor.primary ? 'primary' : 'co',
      });
    }
  }
  if (rules.currentMembers === null) bump(counts, 'current_members_unknown');
  const members = rules.currentMembers ?? new Map<string, string>();
  const voteKeys = new Set([...state.bills.keys()].map((id) => `${OPENSTATES_MEASURE}${id}`));
  const sponsored = bodies.flatMap((body) =>
    sponsoredOnly({
      measures: [...unvoted.keys()].map((id) => ({
        measureKey: `${OPENSTATES_MEASURE}${id}`,
        introducedOn: introduced.get(id) ?? null,
      })),
      rollCallMeasureKeys: voteKeys,
      sponsors,
      currentMembers: new Map([...members].filter(([, bodyKey]) => bodyKey === body.key)),
      windowFrom: body.window_from ?? DEFAULT_WINDOW_FROM,
    }),
  );
  const ruled = selectByRules({
    bodies,
    voted,
    sponsored,
    executive: rules.executive,
    bodyOfMeasure: (key) => {
      const bill = billOf(key);
      return bill?.fromOrgId === null || bill === undefined
        ? null
        : (state.chambers.get(bill.fromOrgId) ?? null);
    },
  });
  const ruleBills = new Set<string>();
  for (const entry of ruled.selected) {
    if (entry.versionHint === 'voted') continue;
    const bill = billOf(entry.measureKey);
    if (bill === undefined) {
      bump(counts, 'selected_bill_missing');
      continue;
    }
    if (!state.bills.has(bill.id)) {
      state.bills.set(bill.id, bill);
      bump(counts, 'measures_unvoted');
    }
    ruleBills.add(bill.id);
    bump(counts, entry.reason === 'sponsorship' ? 'selected_sponsorship' : 'selected_executive');
  }
  bump(counts, 'selection_unplaced', ruled.unplaced);
  return { selection: ruled.rows, ruleBills };
}

// --- Phase one: roll calls, classification and selection (before the texts are read) ---

type PhaseOne = {
  readonly state: StateExtract;
  readonly counts: Counts;
  readonly votes: StateVotes;
  readonly selection: readonly SelectionRow[];
  readonly selectedBills: ReadonlySet<string>;
  /** Bills selected by rules 6 and 7 only: their measures are kept beside the voted ones. */
  readonly ruleBills: readonly string[];
};

function phaseOne(
  method: RecordsMethod,
  rows: StateDumpRows,
  bodies: readonly RecordsBodyEntry[],
  aliases: RecordsAliasesFile | null,
  checkedAt: string,
  rules?: StateRuleInputs,
): PhaseOne {
  const votes = ingestStateVotes({
    state: rows.extract.state,
    bodies,
    rows,
    aliases,
    method,
    collectNames: false,
    checkedAt,
  });
  const counts: Counts = { ...votes.counts };
  const voted: SelectionRow[] = [];
  const selectedBills = new Set<string>();
  for (const body of bodies) {
    const classified = votes.rollCalls.get(body.key) ?? [];
    for (const row of method.select({ bodyKey: body.key, tier: 'state', rollCalls: classified })) {
      voted.push(row);
      const parsed = parseMeasureKey(row.measure_key);
      if (row.selected && parsed?.source === 'openstates') selectedBills.add(parsed.billId);
    }
  }
  if (rules === undefined) {
    return { state: rows.extract, counts, votes, selection: voted, selectedBills, ruleBills: [] };
  }
  // PIPE-records-openstates steps 3 and 9: the bills, sponsorships and texts kept are those
  // rules 3, 6 and 7 select.
  const ruled = applyRules(rows, bodies, voted, rules, counts);
  for (const id of ruled.ruleBills) selectedBills.add(id);
  return {
    state: rows.extract,
    counts,
    votes,
    selection: ruled.selection,
    selectedBills,
    ruleBills: [...ruled.ruleBills].sort(),
  };
}

// --- Phase two: measures, versions, sponsors, ties and decisions ---

function byKey<T>(key: (row: T) => string): (a: T, b: T) => number {
  return (a, b) => {
    const x = key(a);
    const y = key(b);
    return x < y ? -1 : x > y ? 1 : 0;
  };
}

/** What a selected bill's text gives its version row: the version code, its length and the label text. */
type BillText = {
  readonly code: string;
  readonly fullChars: number | null;
  readonly label: TextToLabel;
};

/**
 * A bill's version code, text length and label text from its raw text (none when the dump has
 * no text), its abstract and its title. Called as each text is read, so only this is kept.
 */
function billText(method: RecordsMethod, bill: RawBill, raw: string | null): BillText {
  const abstract = billAbstract(bill.abstracts);
  const title = cleanText(bill.title ?? '');
  const rawText = raw === null || raw === '' ? null : raw.normalize('NFC');
  const code =
    rawText !== null
      ? textVersionCode(sha256Of(rawText))
      : abstract !== null
        ? textVersionCode(sha256Of(abstract))
        : 'title';
  return {
    code,
    fullChars: rawText === null ? null : codePoints(rawText),
    label: method.textToLabel({ tier: 'state', abstract, rawText, title }),
  };
}

async function phaseTwo(
  method: RecordsMethod,
  one: PhaseOne,
  bodies: readonly RecordsBodyEntry[],
  ctx: {
    readonly texts: ReadonlyMap<string, BillText | null>;
    readonly extract: DumpExtract;
    readonly peopleKeys: ReadonlySet<string> | null;
    readonly checkedAt: string;
    readonly today: string;
    readonly cursor: CommitState['cursor'];
    readonly florida?: RunContext;
  },
): Promise<BuiltState> {
  const { state, counts } = one;
  const cacheTexts = new Map<string, string>();
  const hosts = new Set<string>();
  const bodyHosts = new Map(bodies.map((body) => [body.key, body.official_hosts]));
  const allHosts = bodies.flatMap((body) => body.official_hosts);

  // Measures: every bill a written roll call names, and every bill rules 6 and 7 selected.
  const named = new Set<string>();
  const colorado = state.state === 'CO' && ctx.cursor.lastModified !== 'daily';
  const rollDates = new Map<string, string[]>();
  for (const rows of one.votes.rollCalls.values()) {
    for (const row of rows) {
      const parsed = row.measure_key === null ? null : parseMeasureKey(row.measure_key);
      if (parsed?.source !== 'openstates') continue;
      named.add(parsed.billId);
      if (colorado) {
        const dates = rollDates.get(parsed.billId) ?? [];
        dates.push(row.vote_date);
        rollDates.set(parsed.billId, dates);
      }
    }
  }
  for (const id of one.ruleBills) named.add(id);
  const measures: RecordsMeasureRow[] = [];
  const sponsors: ReturnType<typeof RecordsSponsorRowSchema.parse>[] = [];
  const versions: VersionRow[] = [];
  const versionsByMeasure = new Map<string, VersionRow>();
  for (const billId of [...named].sort()) {
    const bill = state.bills.get(billId);
    if (bill === undefined) continue;
    const measureKey = `openstates:${billId}`;
    const dated = datedVersions(bill.versions);
    bump(
      counts,
      dated.versions.length > 0 ? 'bills_with_version_dates' : 'bills_without_version_dates',
    );
    bump(counts, 'version_rows_undated', dated.undated);
    bump(counts, 'version_rows_cut', dated.cut);
    for (const row of sponsorRows(measureKey, bill.sponsors, counts)) sponsors.push(row);

    const bodyKey = bill.fromOrgId === null ? null : (state.chambers.get(bill.fromOrgId) ?? null);
    const identifier = cleanText(bill.identifier ?? '');
    const session = bill.sessionId === null ? undefined : state.sessions.get(bill.sessionId);
    const sourceUrl = measureSourceUrl(
      bill.sources,
      bodyKey === null ? allHosts : (bodyHosts.get(bodyKey) ?? allHosts),
      { state: state.state, session, identifier },
      counts,
    );
    if (sourceUrl === null) bump(counts, 'measures_no_source');
    else hosts.add(hostOf(sourceUrl));
    const abstract = billAbstract(bill.abstracts);
    let summarySha: string | null = null;
    if (abstract !== null) {
      summarySha = sha256Of(abstract);
      cacheTexts.set(summarySha, abstract);
    }
    const title = cleanText(bill.title ?? '');
    if (title === '' || identifier === '' || session === undefined || session === '') {
      bump(counts, 'measures_incomplete');
    } else {
      const latestActionDesc = cleanText(bill.latestActionDescription ?? '');
      const latestActionDate = fullDate((bill.latestActionDate ?? '').slice(0, 10));
      const latestPassageDate = fullDate((bill.latestPassageDate ?? '').slice(0, 10));
      measures.push({
        source_key: measureKey,
        scope: state.state,
        body_key: bodyKey,
        session,
        identifier: cutChars(identifier, IDENTIFIER_MAX),
        measure_type: measureTypeOf(bill.classification),
        title: cutChars(title, TITLE_MAX),
        source_url: sourceUrl,
        policy_area: null,
        subjects: arrayElements(bill.subject)
          .map((subject) => cutChars(cleanText(subject), SUBJECT_MAX))
          .filter((subject) => subject !== '')
          .slice(0, SUBJECTS_MAX),
        summary_source: abstract === null ? null : 'abstract',
        summary_sha256: summarySha,
        ...(latestActionDesc === ''
          ? {}
          : { latest_action_description: cutChars(latestActionDesc, TITLE_MAX) }),
        ...(latestActionDate === null ? {} : { latest_action_date: latestActionDate }),
        ...(latestPassageDate === null ? {} : { latest_passage_date: latestPassageDate }),
        checked_at: ctx.checkedAt,
      });
    }

    if (!one.selectedBills.has(billId)) continue;
    // The selected bill's one version and the text sent to the label call.
    const { code, fullChars, label } = ctx.texts.get(billId) ?? billText(method, bill, null);
    const unitShas = label.units.map((unit) => {
      const sha = sha256Of(unit.text);
      if (sha !== unit.sha256) {
        throw new TextUnitHashError('a text unit does not hash to its sha256');
      }
      cacheTexts.set(sha, unit.text);
      return sha;
    });
    const first = label.units[0];
    // Keep raw dump completeness counters and the original abstract hash.
    const recovered =
      colorado && !dated.versions.length && abstract !== null && unitShas.length === 1
        ? coloradoVersionDates({
            session,
            identifier,
            bodyKey,
            sourceUrl,
            sources: bill.sources,
            versions: bill.versions,
            votes: rollDates.get(billId) ?? [],
            today: ctx.today,
            basis: label.basis,
            summarySha,
            textSha: unitShas[0] ?? null,
          })
        : null;
    if (recovered) {
      bump(counts, 'co_bills_with_note_dates');
      bump(counts, 'co_versions_with_note_dates', recovered.length);
    }
    const chronology = recovered ?? dated.versions;
    const version: VersionRow = {
      source_key: measureVersionKey(measureKey, code),
      measure_key: measureKey,
      version_code: code,
      version_date: chronology.at(-1)?.date ?? null,
      dated_versions: chronology,
      source_url: null,
      raw_sha256: null,
      full_text_sha256: null,
      full_text_chars: fullChars,
      text_basis: label.basis,
      text_sha256: unitShas[0] ?? null,
      text_chars: first === undefined ? null : codePoints(first.text),
      division_text_sha256: unitShas.length > 1 ? unitShas : [],
      units_from_summary: false,
      code_half: { mixed: label.codeHalf.mixed, quote: label.codeHalf.quote },
    };
    versions.push(version);
    versionsByMeasure.set(measureKey, version);
  }

  const versionChecks: Check[] = [];
  if (
    state.state === 'FL' &&
    ctx.florida &&
    ['fl-house', 'fl-senate'].every((key) => bodyHosts.get(key)?.includes('www.flsenate.gov'))
  ) {
    const verified = await floridaVersionEvidence(ctx.florida, {
      measures,
      versions: versionsByMeasure,
      bills: state.bills,
      rolls: [...one.votes.rollCalls.values()].flat(),
      counts,
    });
    for (const version of versions) {
      const evidence = verified.get(version.measure_key);
      if (!evidence) continue;
      version.dated_versions = evidence.dates;
      version.version_date = evidence.dates.at(-1)?.date ?? null;
      version.source_url = evidence.url;
      hosts.add(hostOf(evidence.url));
      versionChecks.push({
        name: 'fl_version_page',
        passed: true,
        detail: JSON.stringify({
          version: version.source_key,
          url: evidence.url,
          sha256: evidence.sha256,
        }),
      });
    }
  }

  // Ties and decisions, per body.
  const rollCalls: RollCallRow[] = [];
  const versionMaps = new Map<string, readonly VersionMapRow[]>();
  const selections = new Map<string, readonly SelectionRow[]>();
  const members: RecordsMemberServiceRow[] = [...one.votes.members];
  for (const body of bodies) {
    const classified = one.votes.rollCalls.get(body.key) ?? [];
    const bodyVersions = [
      ...new Set(
        classified.map((row) => row.measure_key).filter((key): key is string => key !== null),
      ),
    ]
      .map((key) => versionsByMeasure.get(key))
      .filter((row): row is VersionRow => row !== undefined);
    const versionMap = method.tieVersions({
      bodyKey: body.key,
      tier: 'state',
      rollCalls: classified,
      versions: bodyVersions,
      today: ctx.today,
    });
    versionMaps.set(body.key, versionMap);
    selections.set(
      body.key,
      one.selection.filter((row) => row.body_key === body.key),
    );
    for (const row of method.decide({ bodyKey: body.key, rollCalls: classified, versionMap })) {
      rollCalls.push(row);
      hosts.add(hostOf(row.source_url));
    }
  }

  // Counts and rates.
  const rates: Record<string, number> = { ...one.votes.rates };
  const voters = new Set(one.votes.memberVotes.map((vote) => vote.person_key));
  counts['voters_not_in_person'] = [...voters].filter(
    (key) => !ctx.extract.personIds.has(key.slice('openstates:'.length)),
  ).length;
  if (ctx.peopleKeys !== null) {
    counts['member_votes_person_unknown'] = one.votes.memberVotes.filter(
      (vote) => !(ctx.peopleKeys?.has(vote.person_key) ?? false),
    ).length;
  }
  counts['roll_calls'] = rollCalls.length;
  counts['member_votes'] = one.votes.memberVotes.length;
  counts['members'] = members.length;
  counts['measures'] = measures.length;
  counts['measure_versions'] = versions.length;
  counts['measure_sponsors'] = sponsors.length;
  counts['measures_selected'] = one.selectedBills.size;
  counts['selected_texts'] = [...one.selectedBills].filter((id) => ctx.texts.has(id)).length;

  const sortedHosts = [...hosts].sort();
  if (sortedHosts.length > SOURCE_HOSTS_MAX) {
    counts['source_hosts_cut'] = sortedHosts.length - SOURCE_HOSTS_MAX;
  }
  return {
    rollCalls: rollCalls.sort(byKey((row) => `${row.vote_date}|${row.source_key}`)),
    memberVotes: [...one.votes.memberVotes].sort(byKey((row) => row.source_key)),
    members: members.sort(byKey((row) => `${row.body_key}|${row.person_key}`)),
    measures: measures.sort(byKey((row) => row.source_key)),
    versions: versions.sort(byKey((row) => row.source_key)),
    sponsors: sponsors.sort(byKey((row) => row.source_key)),
    selection: [...one.selection].sort(byKey((row) => `${row.body_key}|${row.measure_key}`)),
    cacheTexts,
    counts,
    rates,
    sourceHosts: sortedHosts.slice(0, SOURCE_HOSTS_MAX),
    versionChecks,
    commit: {
      bodies: bodies.map((body) => body.key),
      versionMaps,
      selections,
      cursor: ctx.cursor,
    },
  };
}

// --- The run ---

/**
 * Person key to body key for `bodies`, from the newest published full bundle; null, with one
 * warning, when it is absent or unreadable (rule 6 then selects nothing).
 */
async function readStateMembers(
  ctx: RunContext,
  bodies: readonly RecordsBodyEntry[],
  states: readonly string[],
) {
  try {
    const rows = await readPeopleRows(ctx);
    const people = buildPeopleFacts(rows);
    const profiles =
      rows.legislatureEdition && states.some((s) => s === 'MA' || s === 'VA')
        ? await senateProfiles(
            ctx,
            rows.legislatureEdition,
            people,
            stateService(rows, ctx.today),
            states,
          ).catch(() => 'unavailable' as const)
        : null;
    return { current: currentMembersOf(people, bodies), profiles, version: rows.fullVersion };
  } catch (error) {
    if (!(error instanceof FullBundleMissingError) && !(error instanceof FullBundleInvalidError)) {
      throw error;
    }
    ctx.log.warn('records.current_members_unknown', { stage: RECORDS_OPENSTATES_STAGE });
    return null;
  }
}

/** Rule 7's measures of a state's latest complete executive output; none when it has none. */
async function readStateExecutive(
  ctx: RunContext,
  state: string,
): Promise<ExecutiveMeasureSelection[]> {
  try {
    const output = await latestExecutiveOutput(ctx, state);
    return output === null ? [] : executiveMeasures(output, state);
  } catch (error) {
    if (!(error instanceof StageOutputMismatchError)) throw error;
    ctx.log.warn('records.executive_output_unreadable', { scope: state });
    return [];
  }
}

async function prepareRun(
  ctx: RunContext,
  method: RecordsMethod,
  bodiesByState: ReadonlyMap<string, readonly RecordsBodyEntry[]>,
  requested: readonly string[],
  restore: OpenstatesStageOptions['restore'],
  aliasFiles: OpenstatesStageOptions['aliases'],
  repairScope: OpenstatesStageOptions['repairScope'],
): Promise<Map<string, StateOutcome>> {
  const outcomes = new Map<string, StateOutcome>();
  let tables: DumpTables;
  let stale: string[];
  let cursor: CommitState['cursor'];
  let aliases: ReadonlyMap<string, RecordsAliasesFile>;
  const transport: DumpTransport = restore === null || restore === undefined ? 'fetch' : 'restore';
  try {
    aliases = aliasFiles ?? loadRecordsFiles(repoRoot()).aliases;
    if (restore !== null && restore !== undefined) {
      if (!RESTORE_MONTH.test(restore.month)) {
        throw new RangeError('--month is not YYYY-MM');
      }
      stale = [...requested];
      cursor = { month: restore.month, lastModified: 'restore' };
      tables = await openRestoredTables(restore.dir);
    } else {
      const located = await locateDump(ctx);
      const current = await readCursor(ctx, repairScope !== undefined);
      stale = [];
      for (const state of requested) {
        const entry = current.states[state];
        const configuredFrom = stateWindowFrom(bodiesByState.get(state) ?? [], state);
        const same =
          entry?.dump_month === located.month &&
          entry.last_modified === located.lastModified &&
          !isWindowExpanded(entry, configuredFrom);
        const replay =
          same &&
          repairScope === state &&
          requested.length === 1 &&
          (await needsReaderReplay(ctx, repairScope, entry, aliases.get(state), configuredFrom));
        if (same && !replay) {
          outcomes.set(state, { kind: 'skipped' });
          ctx.log.info('records.openstates_not_modified', { state, month: located.month });
        } else {
          stale.push(state);
        }
      }
      if (stale.length === 0) {
        return outcomes;
      }
      cursor = { month: located.month, lastModified: located.lastModified };
      tables = await openDumpTables(ctx, located);
    }
  } catch (error) {
    // DumpNotFound and any other error fail every state with the error; a changed format, a
    // refused range or a missing table with its blocking check.
    const pending = requested.filter((state) => !outcomes.has(state));
    for (const [state, outcome] of failAll(pending, error, transport)) {
      outcomes.set(state, outcome);
    }
    return outcomes;
  }

  // Rules 6 and 7's inputs, read before the dump so its bills can be kept in one pass.
  const staleBodies = stale.flatMap((state) => bodiesByState.get(state) ?? []);
  const published = await readStateMembers(ctx, staleBodies, transport === 'fetch' ? stale : []);
  const currentMembers = published?.current ?? null;
  const executive = new Map<string, readonly ExecutiveMeasureSelection[]>();
  const executiveBills = new Set<string>();
  const windowFrom = new Map<string, string>();
  for (const state of stale) {
    const measures = await readStateExecutive(ctx, state);
    executive.set(state, measures);
    for (const entry of measures) {
      const parsed = parseMeasureKey(entry.measureKey);
      if (parsed?.source === 'openstates') executiveBills.add(parsed.billId);
    }
    windowFrom.set(state, stateWindowFrom(bodiesByState.get(state) ?? [], state));
  }

  let read: StateDumpRead;
  try {
    read = await readStateDumpRows(
      tables,
      stale.map((state) => ({ state, bodies: bodiesByState.get(state) ?? [] })),
      {
        log: ctx.log,
        aliases,
        collectNames: false,
        widen: { windowFrom, bills: executiveBills },
      },
    );
  } catch (error) {
    for (const [state, outcome] of failAll(stale, error, transport)) outcomes.set(state, outcome);
    return outcomes;
  }

  const checkedAt = ctx.now.toISOString();
  const ones = new Map<string, PhaseOne>();
  for (const state of stale) {
    const found = read.rows.get(state);
    try {
      if (found === undefined) throw new RecordsStateNotCoveredError(state);
      ones.set(
        state,
        phaseOne(
          method,
          found,
          bodiesByState.get(state) ?? [],
          aliases.get(state) ?? null,
          checkedAt,
          { currentMembers, executive: executive.get(state) ?? [] },
        ),
      );
    } catch (error) {
      outcomes.set(state, { kind: 'error', error });
    }
  }

  const wanted = new Set<string>();
  for (const one of ones.values()) for (const id of one.selectedBills) wanted.add(id);
  const wantedBills = new Map<string, RawBill>();
  for (const one of ones.values()) {
    for (const id of one.selectedBills) {
      const bill = one.state.bills.get(id);
      if (bill !== undefined) wantedBills.set(id, bill);
    }
  }
  let texts: ReadonlyMap<string, BillText | null>;
  try {
    texts = (
      await readSelectedTexts(
        tables,
        wanted,
        (id, raw) => {
          const bill = wantedBills.get(id);
          return bill === undefined ? null : billText(method, bill, raw);
        },
        ctx.log,
      )
    ).texts;
  } catch (error) {
    for (const [state, outcome] of failAll([...ones.keys()], error, transport)) {
      outcomes.set(state, outcome);
    }
    return outcomes;
  }
  const people = await loadPublishedPeopleKeys(ctx);
  for (const [state, one] of ones) {
    try {
      let built = await phaseTwo(method, one, bodiesByState.get(state) ?? [], {
        ...(state === 'FL' && transport === 'fetch' ? { florida: ctx } : {}),
        texts,
        extract: read.extract,
        peopleKeys: people?.keys ?? null,
        checkedAt,
        today: ctx.today,
        cursor,
      });
      if ((state === 'VA' || state === 'MA') && published?.profiles) {
        // An unavailable supplemental archive is a state-local failure,
        // never a reason to abandon other states sharing a dump read.
        if (published.profiles === 'unavailable') throw Error('Chamber profiles unavailable');
        if (published.version !== people?.version)
          throw Error('Chamber people edition changed during ingest');
        built = await officialRolls(ctx, state, published.profiles.get(state) ?? [], built);
      }
      outcomes.set(state, {
        kind: 'built',
        built,
        transport,
        month: cursor.month,
        windowFrom: windowFrom.get(state) ?? DEFAULT_WINDOW_FROM,
        aliasDigest: aliasDigest(state, aliases.get(state)),
      });
    } catch (error) {
      outcomes.set(state, { kind: 'error', error });
    }
  }
  return outcomes;
}

/**
 * The stage `s13-records-openstates`. One run reads each dump table once for every requested
 * state (`options.states`, else every state of `states()`) and splits the rows by state; a
 * failure in one state never stops another, and a run-level failure (the dump not found, a
 * changed format, a refused range, a missing table) fails every state and keeps its last output.
 */
export function createRecordsOpenstatesStage(
  method: RecordsMethod,
  options: OpenstatesStageOptions = {},
): StageModule {
  let memo: { runId: string; outcomes: Map<string, Promise<StateOutcome>> } | null = null;
  const commits = new Map<string, CommitState>();

  async function outcomeFor(ctx: RunContext, state: string): Promise<StateOutcome> {
    const bodiesByState = openstatesBodies(loadBodies());
    if (!bodiesByState.has(state)) {
      throw new RecordsStateNotCoveredError(state);
    }
    if (memo?.runId !== ctx.runId) {
      memo = { runId: ctx.runId, outcomes: new Map() };
      commits.clear();
    }
    const known = memo.outcomes.get(state);
    if (known !== undefined) {
      return known;
    }
    const requested = [...new Set([...(options.states ?? [...bodiesByState.keys()]), state])]
      .filter((s) => bodiesByState.has(s))
      .filter((s) => !memo?.outcomes.has(s));
    const all = prepareRun(
      ctx,
      method,
      bodiesByState,
      requested,
      options.restore,
      options.aliases,
      options.repairScope,
    );
    for (const s of requested) {
      memo.outcomes.set(
        s,
        all.then(
          (outcomes) =>
            outcomes.get(s) ?? { kind: 'error', error: new RecordsStateNotCoveredError(s) },
        ),
      );
    }
    return (
      memo.outcomes.get(state) ?? { kind: 'error', error: new RecordsStateNotCoveredError(state) }
    );
  }

  return {
    id: RECORDS_OPENSTATES_STAGE,
    milestone: 15,
    blockingChecks: OPENSTATES_BLOCKING_CHECKS,
    states() {
      return Promise.resolve([...openstatesBodies(loadBodies()).keys()]);
    },
    async run(ctx, state, opts): Promise<StageResult> {
      const outcome = await outcomeFor(ctx, state);
      // Each state's built rows are released once written.
      memo?.outcomes.set(state, Promise.resolve({ kind: 'skipped' }));
      switch (outcome.kind) {
        case 'skipped':
          return { files: [], checks: [], datasets: {}, skipped: true };
        case 'failed':
          return { files: [], checks: [outcome.check], datasets: {} };
        case 'error':
          throw outcome.error;
        case 'built':
          break;
      }
      const { built, transport, month } = outcome;
      for (const text of built.cacheTexts.values()) {
        await storeText(ctx.bucket, text);
      }
      const files = [
        await writeRecordsRows(
          opts.out,
          RECORDS_INGEST_FILES.rollCalls,
          RecordsRollCallRowSchema,
          built.rollCalls,
        ),
        await writeRecordsRows(
          opts.out,
          RECORDS_INGEST_FILES.memberVotes,
          RecordsMemberVoteRowSchema,
          built.memberVotes,
        ),
        await writeRecordsRows(
          opts.out,
          RECORDS_INGEST_FILES.members,
          RecordsMemberServiceRowSchema,
          built.members,
        ),
        await writeRecordsRows(
          opts.out,
          RECORDS_INGEST_FILES.measures,
          RecordsMeasureRowSchema,
          built.measures,
        ),
        await writeRecordsRows(
          opts.out,
          RECORDS_INGEST_FILES.versions,
          RecordsVersionRowSchema,
          built.versions,
        ),
        await writeRecordsRows(
          opts.out,
          RECORDS_INGEST_FILES.sponsors,
          RecordsSponsorRowSchema,
          built.sponsors,
        ),
        await writeRecordsRows(
          opts.out,
          RECORDS_INGEST_FILES.selection,
          SelectionRowSchema,
          built.selection,
        ),
      ];
      const report: RecordsIngestReport = {
        stage: RECORDS_OPENSTATES_STAGE,
        scope: state,
        run_id: ctx.runId,
        transport,
        counts: built.counts,
        rates: built.rates,
        source_hosts: [...built.sourceHosts],
        fallbacks: [],
        senate_lis: null,
      };
      await writeIngestReport(opts.out, report);
      const linkRate = built.rates['link_rate'];
      if (linkRate !== undefined && linkRate < LOW_LINK_RATE) {
        ctx.log.warn('records.link_rate_low', { state, linkRate });
      }
      const tallyOverflow = built.counts['roll_calls_held_back_tally_overflow'] ?? 0;
      if (tallyOverflow > 0) {
        ctx.log.warn('records.roll_calls_held_back_tally_overflow', {
          state,
          heldBack: tallyOverflow,
        });
      }
      const utcShifted = built.counts['vote_events_utc_date_shifted'] ?? 0;
      if (utcShifted > 0) {
        ctx.log.info('records.vote_events_utc_date_shifted', {
          state,
          shifted: utcShifted,
        });
      }
      const digest = outcome.aliasDigest;
      commits.set(state, {
        ...built.commit,
        windowFrom: outcome.windowFrom,
        ...(digest ? { aliasDigest: digest } : {}),
      });
      return {
        files: [
          ...RECORDS_INGEST_FILE_ORDER.map((name, i) => ({
            name,
            rows: files[i]?.rows ?? 0,
            sha256: files[i]?.sha256 ?? '',
          })),
        ],
        checks: [
          ...built.versionChecks,
          ...(digest ? [{ name: ALIAS_CHECK, passed: true, detail: digest }] : []),
        ],
        datasets: {
          [DATASET]: { edition: month, downloaded_on: ctx.today, source_url: dumpUrl(month) },
        },
      };
    },
    async afterCommit(ctx, state) {
      const commit = commits.get(state);
      if (commit === undefined) return;
      for (const body of commit.bodies) {
        await writeRecordsState(
          ctx,
          versionMapKey(body),
          commit.versionMaps.get(body) ?? [],
          VersionMapRowSchema,
        );
        await writeRecordsState(
          ctx,
          selectionKey(body),
          commit.selections.get(body) ?? [],
          SelectionRowSchema,
        );
      }
      const cursor = await readCursor(ctx, options.repairScope !== undefined);
      const entry = {
        dump_month: commit.cursor.month,
        last_modified: commit.cursor.lastModified,
        finished_at: ctx.now.toISOString(),
        ...(commit.windowFrom === undefined ? {} : { window_from: commit.windowFrom }),
      };
      const published = cursor.states[state];
      if (
        state === options.repairScope &&
        !options.restore &&
        published &&
        published.dump_month === entry.dump_month &&
        published.last_modified === entry.last_modified &&
        (commit.windowFrom === undefined || !isWindowExpanded(published, commit.windowFrom))
      ) {
        // Reader-only changes have their own per-state completion receipt.
        // Concurrent shards must not rewrite the shared publisher cursor.
        await recordReaderRevision(ctx, options.repairScope, published, commit.aliasDigest);
      } else {
        const next: DumpCursor = { states: { ...cursor.states, [state]: entry } };
        await writeRecordsState(ctx, recordsStateKey('dump-cursor.json'), [next], DumpCursorSchema);
        if (isReaderScope(state) && !options.restore)
          await recordReaderRevision(ctx, state, entry, commit.aliasDigest);
      }
      commits.delete(state);
    },
  };
}

const RECORDS_INGEST_FILE_ORDER = [
  RECORDS_INGEST_FILES.rollCalls,
  RECORDS_INGEST_FILES.memberVotes,
  RECORDS_INGEST_FILES.members,
  RECORDS_INGEST_FILES.measures,
  RECORDS_INGEST_FILES.versions,
  RECORDS_INGEST_FILES.sponsors,
  RECORDS_INGEST_FILES.selection,
] as const;

// --- The daily path (PIPE-records-openstates step 0; DATA-records-daily; D-945) ---

type MemberVoteRow = ReturnType<typeof RecordsMemberVoteRowSchema.parse>;
type SponsorRow = ReturnType<typeof RecordsSponsorRowSchema.parse>;

/** `pipeline-state/records/openstates-daily/<st>/`: a state's daily additions, beside its monthly output. */
export const DAILY_ADDITIONS_PREFIX = `${RECORDS_PREFIXES.state}openstates-daily/`;

/** `pipeline-state/records/own-site-cursor.json`: the last day each state's own site was read through. */
export const OWN_SITE_CURSOR_KEY = `${RECORDS_PREFIXES.state}own-site-cursor.json`;

/** A state whose own site was never read reads the roll calls of these last days. */
export const OWN_SITE_FIRST_DAYS = 7;

/** Requests to a legislature's own site in one state's daily run. */
export const OWN_SITE_REQUEST_BUDGET = 300;

const DAY_MS = 24 * 60 * 60 * 1000;

export const DAILY_FILE_NAMES = [
  'roll-calls',
  'member-votes',
  'members',
  'measures',
  'versions',
  'sponsors',
] as const;
export type DailyFileName = (typeof DAILY_FILE_NAMES)[number];

/** Where a state's daily rows came from: the API with the key, or the state's own-site parser. */
export type DailySource = 'api' | DailyParserId;

const DailySourceSchema = z.union([z.literal('api'), z.enum(DAILY_PARSER_IDS)]);

/** The key of one object of a state's daily additions. */
export function dailyAdditionsKey(state: string, name: DailyFileName | 'meta' | 'context'): string {
  const st = StateCodeSchema.parse(state).toLowerCase();
  const ext = name === 'meta' || name === 'context' ? 'json' : 'ndjson.gz';
  return `${DAILY_ADDITIONS_PREFIX}${st}/${name}.${ext}`;
}

/** The state's run report of its daily additions, written after its files. */
export const DailyAdditionsMetaSchema = z.strictObject({
  state: StateCodeSchema,
  run_id: z.string().min(1).max(80),
  finished_at: IsoInstantSchema,
  source: DailySourceSchema,
  /** Every source that contributed rows in this run (for example, API and an own-site reader together). */
  sources: z.array(DailySourceSchema).optional(),
  files: z
    .array(
      z.strictObject({
        name: z.enum(DAILY_FILE_NAMES),
        rows: z.int().min(0),
        sha256: Hex64Schema,
      }),
    )
    .length(DAILY_FILE_NAMES.length),
  /** Counts only: no name, motion or title. */
  counts: z.record(z.string().min(1).max(80), z.int().min(0)),
  /** Member votes whose option differs from the monthly dump's, which stands (D-945). */
  conflicts: z
    .array(
      z.strictObject({
        source_key: z.string().min(1).max(400),
        dump_option: z.string().min(1).max(20),
        daily_option: z.string().min(1).max(20),
      }),
    )
    .max(1000),
});
export type DailyAdditionsMeta = z.infer<typeof DailyAdditionsMetaSchema>;

/** A state's daily rows, in the ingest output's shapes. */
export type DailyRows = {
  readonly rollCalls: readonly RollCallRow[];
  readonly memberVotes: readonly MemberVoteRow[];
  readonly members: readonly RecordsMemberServiceRow[];
  readonly measures: readonly RecordsMeasureRow[];
  readonly versions: readonly VersionRow[];
  readonly sponsors: readonly SponsorRow[];
};

export type DailyAdditions = DailyRows & { readonly meta: DailyAdditionsMeta };

const EMPTY_DAILY: DailyRows = {
  rollCalls: [],
  memberVotes: [],
  members: [],
  measures: [],
  versions: [],
  sponsors: [],
};

function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** The state's daily run report, or null when it has none or it is unreadable (logged). */
export async function readDailyMeta(
  ctx: Pick<RunContext, 'bucket' | 'log'>,
  state: string,
): Promise<DailyAdditionsMeta | null> {
  try {
    return await ctx.bucket.getJson(dailyAdditionsKey(state, 'meta'), DailyAdditionsMetaSchema);
  } catch (error) {
    if (!(error instanceof BucketJsonError)) throw error;
    ctx.log.warn('records.daily_unreadable', { state });
    return null;
  }
}

async function readDailyFile<T>(
  ctx: Pick<RunContext, 'bucket'>,
  state: string,
  entry: DailyAdditionsMeta['files'][number] | undefined,
  schema: z.ZodType<T>,
): Promise<T[] | null> {
  if (entry === undefined) return null;
  const bytes = await ctx.bucket.getBytes(dailyAdditionsKey(state, entry.name));
  if (bytes === null || sha256Hex(bytes) !== entry.sha256) return null;
  const out: T[] = [];
  for await (const row of readNdjsonGz(Readable.from([Buffer.from(bytes)]), schema)) {
    out.push(row);
  }
  return out.length === entry.rows ? out : null;
}

/**
 * The state's daily additions as its last run wrote them, each file checked against the report's
 * hash; null when there are none or any file does not match (logged), so a torn write is never read.
 */
export async function readDailyAdditions(
  ctx: Pick<RunContext, 'bucket' | 'log'>,
  state: string,
): Promise<DailyAdditions | null> {
  const meta = await readDailyMeta(ctx, state);
  if (meta === null) return null;
  const file = (name: DailyFileName) => meta.files.find((entry) => entry.name === name);
  try {
    const rollCalls = await readDailyFile(ctx, state, file('roll-calls'), RecordsRollCallRowSchema);
    const memberVotes = await readDailyFile(
      ctx,
      state,
      file('member-votes'),
      RecordsMemberVoteRowSchema,
    );
    const members = await readDailyFile(ctx, state, file('members'), RecordsMemberServiceRowSchema);
    const measures = await readDailyFile(ctx, state, file('measures'), RecordsMeasureRowSchema);
    const versions = await readDailyFile(ctx, state, file('versions'), RecordsVersionRowSchema);
    const sponsors = await readDailyFile(ctx, state, file('sponsors'), RecordsSponsorRowSchema);
    if (
      rollCalls === null ||
      memberVotes === null ||
      members === null ||
      measures === null ||
      versions === null ||
      sponsors === null
    ) {
      ctx.log.warn('records.daily_unreadable', { state });
      return null;
    }
    return { rollCalls, memberVotes, members, measures, versions, sponsors, meta };
  } catch (error) {
    if (!(error instanceof NdjsonLineError)) throw error;
    ctx.log.warn('records.daily_unreadable', { state });
    return null;
  }
}

/** Writes the state's daily files, then its report last, each row parsed with its schema. */
export async function writeDailyAdditions(
  ctx: RunContext,
  state: string,
  rows: DailyRows,
  report: Omit<DailyAdditionsMeta, 'files' | 'state' | 'run_id' | 'finished_at'>,
): Promise<void> {
  const files: DailyAdditionsMeta['files'] = [];
  const put = async <T extends Readonly<Record<string, unknown>>>(
    name: DailyFileName,
    schema: z.ZodType<T>,
    list: readonly T[],
  ): Promise<void> => {
    const bytes = encodeNdjsonGz(list.map((row) => schema.parse(row)));
    await ctx.bucket.putBytes(dailyAdditionsKey(state, name), bytes, 'application/gzip');
    files.push({ name, rows: list.length, sha256: sha256Hex(bytes) });
  };
  await put('roll-calls', RecordsRollCallRowSchema, rows.rollCalls);
  await put('member-votes', RecordsMemberVoteRowSchema, rows.memberVotes);
  await put('members', RecordsMemberServiceRowSchema, rows.members);
  await put('measures', RecordsMeasureRowSchema, rows.measures);
  await put('versions', RecordsVersionRowSchema, rows.versions);
  await put('sponsors', RecordsSponsorRowSchema, rows.sponsors);
  await ctx.bucket.putJson(
    dailyAdditionsKey(state, 'meta'),
    {
      state,
      run_id: ctx.runId.slice(0, 80),
      finished_at: ctx.now.toISOString(),
      ...report,
      files,
    },
    DailyAdditionsMetaSchema,
  );
}

// --- Merging the daily rows with the monthly output ---

type RollCallIdentity = Pick<
  RollCallRow,
  | 'body_key'
  | 'vote_date'
  | 'measure_key'
  | 'yes_count'
  | 'no_count'
  | 'roll_number'
  | 'motion_text'
>;

const EXPLICIT_NUMERIC_ROLL = /^\d{1,12}$/u;

function explicitRollNumber(rollNumber: string): string | null {
  const trimmed = rollNumber.trim();
  return EXPLICIT_NUMERIC_ROLL.test(trimmed) ? String(Number(trimmed)) : null;
}

/**
 * Canonical deduplication key shared by an own-site roll call and its Open States dump counterpart:
 * chamber (`body_key`), vote date, bill (`measure_key`), and vote counts (`yes_count`, `no_count`).
 * Motions without a bill include normalized motion text so unrelated non-bill votes stay distinct.
 */
export function sameRollCall(row: RollCallIdentity): string {
  if (row.measure_key !== null) {
    return [
      row.body_key,
      row.vote_date,
      row.measure_key,
      String(row.yes_count),
      String(row.no_count),
    ].join('\u0000');
  }
  const motion = row.motion_text.normalize('NFC').replace(/\s+/gu, ' ').trim().toLowerCase();
  return [
    row.body_key,
    row.vote_date,
    'no-bill',
    String(row.yes_count),
    String(row.no_count),
    motion,
  ].join('\u0000');
}

/**
 * Tracks unmatched existing roll calls grouped by `sameRollCall` so each incoming roll call matches
 * at most one existing row in order, while preserving two real same-day votes on one bill whenever
 * both carry distinct explicit numeric roll numbers.
 */
class RollCallMatcher {
  readonly #slots = new Map<string, { rollNumber: string | null }[]>();

  constructor(existing: readonly RollCallIdentity[]) {
    for (const row of existing) {
      this.add(row);
    }
  }

  add(row: RollCallIdentity): void {
    const key = sameRollCall(row);
    const list = this.#slots.get(key) ?? [];
    list.push({ rollNumber: explicitRollNumber(row.roll_number) });
    this.#slots.set(key, list);
  }

  /** Consumes a matching slot when `row` duplicates an existing roll call; returns true if matched. */
  consume(row: RollCallIdentity): boolean {
    const key = sameRollCall(row);
    const list = this.#slots.get(key);
    if (list === undefined || list.length === 0) return false;
    const incomingNum = explicitRollNumber(row.roll_number);
    // Prefer an exact explicit numeric roll-number match first.
    if (incomingNum !== null) {
      const exactIdx = list.findIndex((slot) => slot.rollNumber === incomingNum);
      if (exactIdx >= 0) {
        list.splice(exactIdx, 1);
        return true;
      }
    }
    // Otherwise match the first remaining slot that does not have a conflicting explicit number.
    const compatIdx = list.findIndex(
      (slot) => incomingNum === null || slot.rollNumber === null || slot.rollNumber === incomingNum,
    );
    if (compatIdx < 0) return false;
    list.splice(compatIdx, 1);
    return true;
  }
}

/** The rows of `first`, then each row of `then` whose key `first` does not hold. */
function addByKey<T>(first: readonly T[], then: readonly T[], key: (row: T) => string): T[] {
  const seen = new Set(first.map(key));
  const out = [...first];
  for (const row of then) {
    const k = key(row);
    if (seen.has(k)) continue;
    seen.add(k);
    out.push(row);
  }
  return out;
}

const sourceKeyOf = (row: { readonly source_key: string }): string => row.source_key;
const memberKeyOf = (row: RecordsMemberServiceRow): string => `${row.body_key}|${row.person_key}`;

export type DailyMerge = {
  readonly output: IngestOutput;
  /** Roll calls the daily rows add to the monthly output. */
  readonly added: number;
  /** Own-site roll calls the monthly output already holds under the dump's id. */
  readonly duplicates: number;
  readonly conflicts: readonly MemberVoteConflict[];
};

/**
 * The state's monthly output with its daily rows merged by roll-call key (D-945): a roll call the
 * monthly output holds, by key or as the same vote, keeps the monthly row; a member vote both hold
 * keeps the dump's option, and a differing one is a conflict. Only new roll calls add member votes.
 */
export function mergeDailyAdditions(monthly: IngestOutput | null, daily: DailyRows): DailyMerge {
  const base: IngestOutput = monthly ?? { ...EMPTY_DAILY, datasets: {} };
  const keys = new Set(base.rollCalls.map(sourceKeyOf));
  const matcher = new RollCallMatcher(base.rollCalls);
  const added: RollCallRow[] = [];
  let duplicates = 0;
  for (const row of daily.rollCalls) {
    if (keys.has(row.source_key)) continue;
    if (matcher.consume(row)) {
      duplicates += 1;
      continue;
    }
    keys.add(row.source_key);
    added.push(row);
  }
  const votes = reconcileMemberVotes(
    base.memberVotes,
    daily.memberVotes.filter((vote) => keys.has(vote.roll_call_key)),
    new Set(added.map(sourceKeyOf)),
  );
  return {
    output: {
      rollCalls: [...base.rollCalls, ...added],
      memberVotes: votes.rows,
      members: addByKey(base.members, daily.members, memberKeyOf),
      measures: addByKey(base.measures, daily.measures, sourceKeyOf),
      versions: addByKey(base.versions, daily.versions, sourceKeyOf),
      sponsors: addByKey(base.sponsors, daily.sponsors, sourceKeyOf),
      datasets: base.datasets,
    },
    added: added.length,
    duplicates,
    conflicts: votes.conflicts,
  };
}

/** The last run's daily rows with this run's, a row read again taking this run's copy. */
export function combineDaily(previous: DailyRows | null, next: DailyRows): DailyRows {
  const newest = <T>(older: readonly T[], newer: readonly T[], key: (row: T) => string): T[] => {
    const out = new Map<string, T>();
    for (const row of older) out.set(key(row), row);
    for (const row of newer) out.set(key(row), row);
    return [...out.values()];
  };
  const old = previous ?? EMPTY_DAILY;
  // Re-read events replace their full member list, including any newly withheld votes.
  const refreshed = new Set(next.rollCalls.map(sourceKeyOf));
  return {
    rollCalls: newest(old.rollCalls, next.rollCalls, sourceKeyOf),
    memberVotes: newest(
      old.memberVotes.filter((row) => !refreshed.has(row.roll_call_key)),
      next.memberVotes,
      sourceKeyOf,
    ),
    members: newest(old.members, next.members, memberKeyOf),
    measures: newest(old.measures, next.measures, sourceKeyOf),
    versions: newest(old.versions, next.versions, sourceKeyOf),
    sponsors: newest(old.sponsors, next.sponsors, sourceKeyOf),
  };
}

/**
 * The daily rows the monthly output does not yet hold: a roll call it holds, by key or as the
 * same vote, leaves the daily store with its member votes, and so do the measures, versions,
 * sponsors and members no kept roll call needs. No roll call is dropped for its age.
 */
export function pruneDaily(monthly: IngestOutput | null, rows: DailyRows): DailyRows {
  const keys = new Set((monthly?.rollCalls ?? []).map(sourceKeyOf));
  const matcher = new RollCallMatcher(monthly?.rollCalls ?? []);
  const rollCalls = rows.rollCalls
    .filter((row) => !keys.has(row.source_key) && !matcher.consume(row))
    .sort(byKey((row) => `${row.vote_date}|${row.source_key}`));
  const bodyOf = new Map(rollCalls.map((row) => [row.source_key, row.body_key]));
  const memberVotes = rows.memberVotes
    .filter((vote) => bodyOf.has(vote.roll_call_key))
    .sort(byKey(sourceKeyOf));
  const measureKeys = new Set(
    rollCalls.map((row) => row.measure_key).filter((key): key is string => key !== null),
  );
  const voters = new Set(
    memberVotes.map((vote) => `${bodyOf.get(vote.roll_call_key) ?? ''}|${vote.person_key}`),
  );
  return {
    rollCalls,
    memberVotes,
    members: rows.members.filter((row) => voters.has(memberKeyOf(row))).sort(byKey(memberKeyOf)),
    measures: rows.measures
      .filter((row) => measureKeys.has(row.source_key))
      .sort(byKey(sourceKeyOf)),
    versions: rows.versions
      .filter((row) => measureKeys.has(row.measure_key))
      .sort(byKey(sourceKeyOf)),
    sponsors: rows.sponsors
      .filter((row) => measureKeys.has(row.measure_key))
      .sort(byKey(sourceKeyOf)),
  };
}

// --- The own-site context: what the monthly dump gives a parser to link its rows ---

const DumpRowSchema = z.record(z.string().min(1).max(80), z.string().max(200_000).nullable());

/**
 * `pipeline-state/records/openstates-daily/<st>/context.json`, built once per dump month: the
 * state's sessions, chamber organizations, the bills of its daily sessions with their sources,
 * versions, abstracts and sponsorships, its chamber and party memberships, and the names the dump
 * links to people on its chambers (PIPE-records-openstates step 4). Never published and never
 * logged.
 */
export const OwnSiteContextFileSchema = z.strictObject({
  state: StateCodeSchema,
  dump_month: z.string().regex(/^\d{4}-\d{2}$/),
  last_modified: z.string().min(1).max(100),
  built_at: IsoInstantSchema,
  sessions: z.array(
    z.strictObject({
      id: z.string().min(1).max(200),
      identifier: z.string().max(200),
      start: z.string().max(40).nullable(),
      end: z.string().max(40).nullable(),
    }),
  ),
  /** Body key to the dump's chamber organization id. */
  chambers: z.record(z.string().min(1).max(60), z.string().min(1).max(200)),
  names: z.array(
    z.strictObject({
      orgId: z.string().min(1).max(200),
      name: z.string().min(1).max(300),
      personId: z.string().min(1).max(200),
    }),
  ),
  tables: z.record(z.string().min(1).max(80), z.array(DumpRowSchema)),
});
export type OwnSiteContextFile = z.infer<typeof OwnSiteContextFileSchema>;

/** The tables the context keeps; the vote tables come from the own site. */
const CONTEXT_TABLES: readonly DumpTableName[] = [
  'opencivicdata_jurisdiction',
  'opencivicdata_legislativesession',
  'opencivicdata_organization',
  'opencivicdata_membership',
  'opencivicdata_person',
  'opencivicdata_bill',
  'opencivicdata_billabstract',
  'opencivicdata_billversion',
  'opencivicdata_billsponsorship',
  'opencivicdata_billsource',
];

const nonEmpty = (value: string | null | undefined): value is string =>
  value !== null && value !== undefined && value !== '';

/**
 * Reads the state's context from the dump's tables, each table once and in order: the rows
 * CONTEXT_TABLES names for the state, and the dump's linked names on the chambers' vote events of
 * the daily sessions.
 */
export async function extractOwnSiteContext(
  tables: DumpTables,
  state: string,
  sessionIdentifiers: readonly string[],
  bodies: readonly RecordsBodyEntry[],
): Promise<Pick<OwnSiteContextFile, 'sessions' | 'chambers' | 'names' | 'tables'>> {
  const jurisdiction = stateJurisdictionId(state);
  const bodyKeys = new Set(bodies.map((body) => body.key));
  const wanted = new Set(sessionIdentifiers);
  const kept = new Map<DumpTableName, DumpRow[]>(CONTEXT_TABLES.map((table) => [table, []]));
  const push = (table: DumpTableName, row: DumpRow): void => {
    kept.get(table)?.push(row);
  };
  const sessionIds = new Set<string>();
  const sessions: OwnSiteContextFile['sessions'] = [];
  const chambers: Record<string, string> = {};
  const chamberOrgs = new Set<string>();
  const partyOrgs = new Set<string>();
  const memberships: DumpRow[] = [];
  const events: DumpRow[] = [];
  const eventIds = new Set<string>();
  const votes: DumpRow[] = [];
  const people = new Set<string>();
  const billIds = new Set<string>();

  const handlers: Partial<
    Record<DumpTableName, { keep: (row: DumpRow) => boolean; onRow: (row: DumpRow) => void }>
  > = {
    opencivicdata_jurisdiction: {
      keep: (row) => row['id'] === jurisdiction,
      onRow: (row) => {
        push('opencivicdata_jurisdiction', row);
      },
    },
    opencivicdata_legislativesession: {
      keep: (row) => row['jurisdiction_id'] === jurisdiction,
      onRow: (row) => {
        push('opencivicdata_legislativesession', row);
        const id = row['id'] ?? '';
        const identifier = row['identifier'] ?? '';
        sessions.push({
          id,
          identifier,
          start: row['start_date'] ?? null,
          end: row['end_date'] ?? null,
        });
        if (id !== '' && wanted.has(identifier)) sessionIds.add(id);
      },
    },
    opencivicdata_organization: {
      keep: (row) => row['classification'] === 'party' || row['jurisdiction_id'] === jurisdiction,
      onRow: (row) => {
        push('opencivicdata_organization', row);
        const id = row['id'] ?? '';
        if (row['classification'] === 'party') {
          partyOrgs.add(id);
          return;
        }
        const key = chamberBodyKey(state, row['classification'] ?? '', { registered: bodyKeys });
        if (key !== null && bodyKeys.has(key) && id !== '') {
          chambers[key] = id;
          chamberOrgs.add(id);
        }
      },
    },
    opencivicdata_membership: {
      keep: (row) =>
        chamberOrgs.has(row['organization_id'] ?? '') ||
        partyOrgs.has(row['organization_id'] ?? ''),
      onRow: (row) => {
        memberships.push(row);
        if (chamberOrgs.has(row['organization_id'] ?? '') && nonEmpty(row['person_id'])) {
          people.add(row['person_id']);
        }
      },
    },
    opencivicdata_voteevent: {
      keep: (row) =>
        chamberOrgs.has(row['organization_id'] ?? '') &&
        sessionIds.has(row['legislative_session_id'] ?? ''),
      onRow: (row) => {
        events.push({ id: row['id'] ?? null, organization_id: row['organization_id'] ?? null });
        eventIds.add(row['id'] ?? '');
      },
    },
    opencivicdata_personvote: {
      keep: (row) =>
        eventIds.has(row['vote_event_id'] ?? '') &&
        nonEmpty(row['voter_id']) &&
        nonEmpty(row['voter_name']),
      onRow: (row) => {
        votes.push(row);
        if (nonEmpty(row['voter_id'])) people.add(row['voter_id']);
      },
    },
    opencivicdata_person: {
      keep: (row) => people.has(row['id'] ?? ''),
      onRow: (row) => {
        const entry: Record<string, string | null> = { id: row['id'] ?? null };
        if (nonEmpty(row['name'])) entry['name'] = row['name'];
        if (nonEmpty(row['given_name'])) entry['given_name'] = row['given_name'];
        if (nonEmpty(row['family_name'])) entry['family_name'] = row['family_name'];
        push('opencivicdata_person', entry);
      },
    },
    opencivicdata_bill: {
      keep: (row) => sessionIds.has(row['legislative_session_id'] ?? ''),
      onRow: (row) => {
        push('opencivicdata_bill', row);
        billIds.add(row['id'] ?? '');
      },
    },
    opencivicdata_billabstract: {
      keep: (row) => billIds.has(row['bill_id'] ?? ''),
      onRow: (row) => {
        push('opencivicdata_billabstract', row);
      },
    },
    opencivicdata_billversion: {
      keep: (row) => billIds.has(row['bill_id'] ?? ''),
      onRow: (row) => {
        push('opencivicdata_billversion', row);
      },
    },
    opencivicdata_billsponsorship: {
      keep: (row) => billIds.has(row['bill_id'] ?? ''),
      onRow: (row) => {
        push('opencivicdata_billsponsorship', row);
      },
    },
    opencivicdata_billsource: {
      keep: (row) => billIds.has(row['bill_id'] ?? ''),
      onRow: (row) => {
        push('opencivicdata_billsource', row);
      },
    },
  };
  for (const spec of DUMP_TABLES) {
    const handler = handlers[spec.table];
    if (!spec.readsRows || handler === undefined) continue;
    await tables.read(spec.table, handler.keep, handler.onRow);
  }
  // A party membership is kept only for a person of the state's chambers.
  for (const row of memberships) {
    if (chamberOrgs.has(row['organization_id'] ?? '') || people.has(row['person_id'] ?? '')) {
      push('opencivicdata_membership', row);
    }
  }
  return {
    sessions,
    chambers,
    names: dumpNameLinks(events, votes).filter((link) => link.name.trim().length <= 300),
    tables: Object.fromEntries(kept),
  };
}

/** The state's cached context, or null when it has none or it is unreadable (logged). */
async function readOwnSiteContext(
  ctx: RunContext,
  state: string,
): Promise<OwnSiteContextFile | null> {
  try {
    return await ctx.bucket.getJson(dailyAdditionsKey(state, 'context'), OwnSiteContextFileSchema);
  } catch (error) {
    if (!(error instanceof BucketJsonError)) throw error;
    ctx.log.warn('records.daily_context_unreadable', { state });
    return null;
  }
}

/** A failure of the dump that leaves the context as it was. */
function isDumpFailure(error: unknown): boolean {
  return (
    error instanceof DumpNotFound ||
    error instanceof DumpFormatChanged ||
    error instanceof DumpRangeRefused ||
    error instanceof DumpTableMissing
  );
}

/**
 * The state's own-site context for the current dump month: the cached one when it was built from
 * the dump `locateDump` finds, else built from that dump's tables by byte range and cached. When
 * the dump cannot be read, the cached context of an earlier month serves; without one, null.
 */
export async function loadOwnSiteContext(
  ctx: RunContext,
  state: string,
  daily: DailyRecordsFile,
  bodies: readonly RecordsBodyEntry[],
): Promise<OwnSiteContextFile | null> {
  const cached = await readOwnSiteContext(ctx, state);
  try {
    const located = await locateDump(ctx);
    if (cached?.dump_month === located.month && cached.last_modified === located.lastModified) {
      return cached;
    }
    const tables = await openDumpTables(ctx, located);
    const built = await extractOwnSiteContext(
      tables,
      state,
      daily.openstates.sessions.map((session) => session.id),
      bodies,
    );
    const file: OwnSiteContextFile = {
      state,
      dump_month: located.month,
      last_modified: located.lastModified,
      built_at: ctx.now.toISOString(),
      ...built,
    };
    await ctx.bucket.putJson(dailyAdditionsKey(state, 'context'), file, OwnSiteContextFileSchema);
    ctx.log.info('records.daily_context_built', {
      state,
      month: located.month,
      bills: built.tables['opencivicdata_bill']?.length ?? 0,
      names: built.names.length,
    });
    return file;
  } catch (error) {
    if (!isDumpFailure(error)) throw error;
    ctx.log.warn('records.daily_context_unavailable', {
      state,
      reason: error instanceof Error ? error.name : 'Error',
      cached: cached !== null,
    });
    return cached;
  }
}

/** Rows held in memory as the dump's tables, each handed to the reader in its table's order. */
function memoryTables(rows: ReadonlyMap<DumpTableName, readonly DumpRow[]>): DumpTables {
  return {
    transport: 'fetch',
    read(table, keep, onRow): Promise<TableRead> {
      const list = rows.get(table) ?? [];
      for (const row of list) {
        if (keep(row)) onRow(row);
      }
      return Promise.resolve({ rows: list.length, bytes: 0, sha256: null });
    },
  };
}

/** The context's tables with the own site's vote rows, and a person + membership row for each voter. */
function ownSiteTables(
  context: OwnSiteContextFile,
  own: OwnSiteRows,
  incomingRoster: readonly RosterMember[] = [],
): DumpTables {
  const rows = new Map<DumpTableName, readonly DumpRow[]>();
  for (const spec of DUMP_TABLES) rows.set(spec.table, context.tables[spec.table] ?? []);
  rows.set('opencivicdata_voteevent', own.opencivicdata_voteevent);
  rows.set('opencivicdata_votecount', own.opencivicdata_votecount);
  rows.set('opencivicdata_personvote', own.opencivicdata_personvote);
  rows.set('opencivicdata_votesource', own.opencivicdata_votesource);
  const incomingByPerson = new Map(incomingRoster.map((member) => [member.personId, member]));
  const persons = new Set((context.tables['opencivicdata_person'] ?? []).map((row) => row['id']));
  const extraPersons: DumpRow[] = [];
  const extraMemberships: DumpRow[] = [];
  const seenMemberships = new Set(
    (context.tables['opencivicdata_membership'] ?? []).map(
      (row) =>
        `${row['person_id'] ?? ''}|${row['organization_id'] ?? ''}|${row['start_date'] ?? ''}`,
    ),
  );
  for (const vote of own.opencivicdata_personvote) {
    const id = vote['voter_id'] ?? null;
    if (id === null) continue;
    const incoming = incomingByPerson.get(id);
    if (!persons.has(id)) {
      persons.add(id);
      extraPersons.push(
        incoming === undefined
          ? { id }
          : {
              id,
              name: incoming.name,
              given_name: incoming.givenName ?? null,
              family_name: incoming.familyName ?? null,
            },
      );
    }
    if (incoming?.orgId) {
      const mKey = `${id}|${incoming.orgId}|${incoming.start ?? ''}`;
      if (!seenMemberships.has(mKey)) {
        seenMemberships.add(mKey);
        extraMemberships.push({
          person_id: id,
          organization_id: incoming.orgId,
          start_date: incoming.start ?? null,
          end_date: incoming.end ?? null,
        });
      }
    }
  }
  rows.set('opencivicdata_person', [
    ...(context.tables['opencivicdata_person'] ?? []),
    ...extraPersons,
  ]);
  if (extraMemberships.length > 0) {
    rows.set('opencivicdata_membership', [
      ...(context.tables['opencivicdata_membership'] ?? []),
      ...extraMemberships,
    ]);
  }
  return memoryTables(rows);
}

/** What a parser is handed besides the URL: chambers, sessions, bills, roster, and scoped aliases. */
export function ownSiteBase(
  context: OwnSiteContextFile,
  from: string,
  opts: {
    readonly aliases?: readonly AliasEntry[];
    readonly presiding?: readonly PresidingOfficerEntry[];
    readonly roster?: readonly RosterMember[];
    readonly completeChambers?: ReadonlySet<string>;
    readonly turnoverStartByOrg?: ReadonlyMap<string, string>;
    readonly dailySessions?: readonly DailyRecordsFile['openstates']['sessions'][number][];
  } = {},
): Omit<OwnSiteContext, 'url'> {
  const dumpMemberships = new Map<string, RawMembership[]>();
  for (const row of context.tables['opencivicdata_membership'] ?? []) {
    const person = row['person_id'];
    if (!nonEmpty(person)) continue;
    const list = dumpMemberships.get(person) ?? [];
    list.push({
      orgId: row['organization_id'] ?? '',
      start: row['start_date'] ?? null,
      end: row['end_date'] ?? null,
    });
    dumpMemberships.set(person, list);
  }
  const bills = new Map<string, string>();
  for (const row of context.tables['opencivicdata_bill'] ?? []) {
    const id = row['id'];
    const session = row['legislative_session_id'];
    const identifier = row['identifier'];
    if (nonEmpty(id) && nonEmpty(session) && nonEmpty(identifier)) {
      bills.set(billKey(session, identifier), id);
    }
  }
  const dumpRoster: RosterMember[] = [];
  for (const row of context.tables['opencivicdata_person'] ?? []) {
    const personId = row['id'];
    const name = row['name'];
    if (!nonEmpty(personId) || !nonEmpty(name)) continue;
    dumpRoster.push({
      personId,
      name,
      givenName: row['given_name'] ?? null,
      familyName: row['family_name'] ?? null,
    });
  }
  const handover = applySessionHandover({
    memberships: dumpMemberships,
    dumpRoster,
    incomingRoster: opts.roster ?? [],
    ...(opts.completeChambers === undefined ? {} : { completeChambers: opts.completeChambers }),
    ...(opts.turnoverStartByOrg === undefined
      ? {}
      : { turnoverStartByOrg: opts.turnoverStartByOrg }),
  });
  const combinedAliases: AliasEntry[] = [
    ...(opts.aliases ?? []),
    ...presidingAliasesForState(opts.presiding ?? [], context.state, context.chambers),
  ];
  // Ensure new sessions configured in `data/records/daily/<st>.yaml` are available even before
  // they appear in the monthly Open States dump.
  const sessions = [...context.sessions];
  const seenIdentifiers = new Set(sessions.map((s) => s.identifier));
  for (const configured of opts.dailySessions ?? []) {
    if (seenIdentifiers.has(configured.id)) continue;
    seenIdentifiers.add(configured.id);
    sessions.push({
      id: `session:${context.state}:${configured.id}`,
      identifier: configured.id,
      start: configured.start,
      end: configured.end,
    });
  }
  return {
    chambers: context.chambers,
    sessions,
    bills,
    names: new NameIndex({
      dumpLinks: context.names,
      aliases: combinedAliases,
      memberships: handover.memberships,
      roster: handover.roster,
    }),
    from,
  };
}

export type StateLegislativeHandover = {
  readonly roster: readonly RosterMember[];
  readonly completeChambers: ReadonlySet<string>;
  readonly turnoverStartByOrg: ReadonlyMap<string, string>;
};

const KnownOfficeRowSchema = z.looseObject({
  source_key: z.string(),
  office_type_id: z.string(),
  district_key: z.string().optional(),
});

const KnownPersonRowSchema = z.looseObject({
  source_key: z.string(),
  name: z.string(),
  first_name: z.string().nullable().optional(),
  last_name: z.string().nullable().optional(),
  party: z.string().nullable().optional(),
});

const KnownHolderRowSchema = z.looseObject({
  office_key: z.string(),
  person_key: z.string(),
  since: z.string().nullable().optional(),
  term_end: z.string().nullable().optional(),
  term_ended_on: z.string().nullable().optional(),
});

function chamberOrgForOfficeType(
  officeTypeId: string,
  chambers: Readonly<Record<string, string>>,
): string | null {
  if (officeTypeId === 'state-senate') {
    for (const [bodyKey, orgId] of Object.entries(chambers)) {
      if (bodyKey.endsWith('-senate')) return orgId;
    }
    return null;
  }
  if (officeTypeId === 'state-house') {
    for (const [bodyKey, orgId] of Object.entries(chambers)) {
      if (!bodyKey.endsWith('-senate')) return orgId;
    }
    return null;
  }
  return null;
}

function districtCodeOf(districtKey: string | undefined): string | null {
  if (districtKey === undefined || districtKey === '') return null;
  const last = districtKey.split(':').at(-1)?.trim() ?? '';
  if (last === '') return null;
  const numeric = /^0*(\d+)$/u.exec(last)?.[1];
  return numeric ?? last;
}

/**
 * Loads the state's newly seated legislative roster from `stage-out/s02-known/<ST>/` so own-site
 * roll-call readers (such as WA and NC during January session turnover) link votes to incoming
 * legislators before the next monthly Open States dump arrives. Fails soft to an empty roster.
 */
export async function loadStateLegislativeHandover(
  ctx: RunContext,
  state: string,
  context: OwnSiteContextFile,
  daily: DailyRecordsFile,
): Promise<StateLegislativeHandover> {
  const empty: StateLegislativeHandover = {
    roster: [],
    completeChambers: new Set(),
    turnoverStartByOrg: new Map(),
  };
  const [officesBytes, peopleBytes, holdersBytes] = await Promise.all([
    ctx.bucket.getBytes(bucketKeys.stageOut('s02-known', state, 'offices.ndjson.gz')),
    ctx.bucket.getBytes(bucketKeys.stageOut('s02-known', state, 'people.ndjson.gz')),
    ctx.bucket.getBytes(bucketKeys.stageOut('s02-known', state, 'officeholders.ndjson.gz')),
  ]);
  if (officesBytes === null || peopleBytes === null || holdersBytes === null) {
    return empty;
  }
  try {
    const officeInfo = new Map<string, { orgId: string; district: string | null }>();
    for await (const row of readNdjsonGz(
      Readable.from([Buffer.from(officesBytes)]),
      KnownOfficeRowSchema,
    )) {
      const orgId = chamberOrgForOfficeType(row.office_type_id, context.chambers);
      if (orgId === null) continue;
      officeInfo.set(row.source_key, { orgId, district: districtCodeOf(row.district_key) });
    }
    if (officeInfo.size === 0) return empty;

    const peopleByKey = new Map<string, z.infer<typeof KnownPersonRowSchema>>();
    for await (const row of readNdjsonGz(
      Readable.from([Buffer.from(peopleBytes)]),
      KnownPersonRowSchema,
    )) {
      if (row.source_key.startsWith('openstates:')) {
        peopleByKey.set(row.source_key, row);
      }
    }

    // Newest session starting on or before today anchors session turnover for open-ended dump roles.
    const latestStartedSession = [...daily.openstates.sessions]
      .filter((s) => s.start <= ctx.today)
      .sort((a, b) => (a.start < b.start ? 1 : a.start > b.start ? -1 : 0))[0];

    const candidates: {
      readonly officeKey: string;
      readonly orgId: string;
      readonly district: string | null;
      readonly personId: string;
      readonly name: string;
      readonly givenName: string | null;
      readonly familyName: string | null;
      readonly party: string | null;
      readonly start: string | null;
      readonly passedEnd: string | null;
    }[] = [];
    const activePersonsByOffice = new Map<string, Set<string>>();

    for await (const holder of readNdjsonGz(
      Readable.from([Buffer.from(holdersBytes)]),
      KnownHolderRowSchema,
    )) {
      const office = officeInfo.get(holder.office_key);
      const person = peopleByKey.get(holder.person_key);
      if (office === undefined || person === undefined) continue;
      const personId = holder.person_key.slice('openstates:'.length);
      const start = holder.since ?? latestStartedSession?.start ?? null;
      const termEndedOn =
        holder.term_ended_on !== undefined &&
        holder.term_ended_on !== null &&
        holder.term_ended_on !== ''
          ? holder.term_ended_on
          : null;
      const termEnd =
        holder.term_end !== undefined && holder.term_end !== null && holder.term_end !== ''
          ? holder.term_end
          : null;
      const passedEnd = termEndedOn ?? (termEnd !== null && termEnd < ctx.today ? termEnd : null);
      if (passedEnd === null) {
        const set = activePersonsByOffice.get(holder.office_key) ?? new Set<string>();
        set.add(personId);
        activePersonsByOffice.set(holder.office_key, set);
      }
      candidates.push({
        officeKey: holder.office_key,
        orgId: office.orgId,
        district: office.district,
        personId,
        name: person.name,
        givenName: person.first_name ?? null,
        familyName: person.last_name ?? null,
        party: person.party ?? null,
        start,
        passedEnd,
      });
    }

    const roster: RosterMember[] = [];
    const activeCountByOrg = new Map<string, number>();
    const turnoverStartByOrg = new Map<string, string>();

    for (const row of candidates) {
      // A turnover hold keeps the prior term end date on a sitting member for 60 days.
      // Cut a member off only when another person actively holds the seat; never treat a passed
      // term end date or hold mark alone as departure.
      const activeOnSeat = activePersonsByOffice.get(row.officeKey);
      const replacedByOther =
        row.passedEnd !== null &&
        activeOnSeat !== undefined &&
        [...activeOnSeat].some((otherId) => otherId !== row.personId);
      const end = replacedByOther ? row.passedEnd : null;
      roster.push({
        personId: row.personId,
        orgId: row.orgId,
        name: row.name,
        givenName: row.givenName,
        familyName: row.familyName,
        district: row.district,
        party: row.party,
        start: row.start,
        end,
      });
      if (end === null) {
        activeCountByOrg.set(row.orgId, (activeCountByOrg.get(row.orgId) ?? 0) + 1);
      }
      if (latestStartedSession !== undefined) {
        turnoverStartByOrg.set(row.orgId, latestStartedSession.start);
      }
    }

    // Mark a chamber complete only when the known stage provides a substantial sitting cohort
    // (>= 10 members), preventing a partial/empty read from capping existing dump memberships.
    const completeChambers = new Set<string>();
    for (const [orgId, count] of activeCountByOrg.entries()) {
      if (count >= 10) completeChambers.add(orgId);
    }
    return { roster, completeChambers, turnoverStartByOrg };
  } catch (error) {
    if (error instanceof NdjsonLineError) return empty;
    throw error;
  }
}

// --- Reading a legislature's own site ---

/** One state's own-site read: the rows of every page parsed, counts only. */
class OwnSiteRead {
  readonly rows: OwnSiteRows = {
    opencivicdata_voteevent: [],
    opencivicdata_votecount: [],
    opencivicdata_personvote: [],
    opencivicdata_votesource: [],
  };
  readonly counts: Counts = {};
  /** Vote-event ids flagged with a tally mismatch; stored held back rather than dropped silently. */
  readonly heldBackIds = new Set<string>();
  readonly reports: OwnSiteReport[] = [];
  /** True when the host refused (a challenge, 403 or a blocked host): the run stops there. */
  refused = false;
  /** True when every listed page was read: the cursor moves to the run's day. */
  complete = true;
  readonly #ctx: RunContext;
  readonly #parse: OwnSiteParser['parseRollCalls'];
  #left: number;

  constructor(ctx: RunContext, parse: OwnSiteParser['parseRollCalls'], budget: number) {
    this.#ctx = ctx;
    this.#parse = parse;
    this.#left = budget;
  }

  get stopped(): boolean {
    return this.refused || this.#left <= 0;
  }

  /** The page's text, or null when it could not be read (counted; a refusal stops the run). */
  async get(url: string): Promise<string | null> {
    if (this.stopped) {
      this.complete = false;
      bump(this.counts, 'own_site_not_read');
      return null;
    }
    this.#left -= 1;
    bump(this.counts, 'own_site_requests');
    const result = await this.#ctx.fetcher.fetch({ url, class: 'adapter' });
    if (
      result.kind === 'challenge' ||
      (result.kind === 'disallowed' && result.reason === 'blocked_host') ||
      (result.kind === 'error' && result.status === 403)
    ) {
      this.refused = true;
      this.complete = false;
      bump(this.counts, 'own_site_refused');
      return null;
    }
    if (result.kind !== 'ok') {
      this.complete = false;
      bump(this.counts, 'own_site_failed');
      return null;
    }
    const bytes = await this.#ctx.bucket.getBytes(result.cacheKey);
    if (bytes === null) {
      this.complete = false;
      bump(this.counts, 'own_site_failed');
      return null;
    }
    return Buffer.from(bytes).toString('utf8');
  }

  /** Parses one page and keeps its rows; a page not in the source's format is counted. */
  add(body: string, context: OwnSiteContext): void {
    let result: OwnSiteResult;
    try {
      result = this.#parse(body, context);
    } catch (error) {
      if (!(error instanceof OwnSiteFormatError)) throw error;
      this.complete = false;
      bump(this.counts, 'own_site_format');
      return;
    }
    appendAll(this.rows.opencivicdata_voteevent, result.rows.opencivicdata_voteevent);
    appendAll(this.rows.opencivicdata_votecount, result.rows.opencivicdata_votecount);
    appendAll(this.rows.opencivicdata_personvote, result.rows.opencivicdata_personvote);
    appendAll(this.rows.opencivicdata_votesource, result.rows.opencivicdata_votesource);
    for (const [name, value] of Object.entries(result.counts)) bump(this.counts, name, value);
    bump(this.counts, 'own_site_reports', result.reports.length);
    for (const report of result.reports) {
      this.reports.push(report);
      this.heldBackIds.add(report.voteEventId);
    }
  }
}

type OwnSiteReader = (input: {
  readonly read: OwnSiteRead;
  readonly base: Omit<OwnSiteContext, 'url'>;
  readonly daily: DailyRecordsFile;
  readonly from: string;
  readonly today: string;
}) => Promise<void>;

/** Washington: the biennium's status changes since `from`, then each voted bill's roll calls. */
const readWashington: OwnSiteReader = async ({ read, base, from, today }) => {
  const biennium = waBiennium(Number(today.slice(0, 4)));
  const status = await read.get(statusChangesUrl(biennium, from, today));
  if (status === null) return;
  let numbers: number[];
  try {
    numbers = billsWithVotes(parseStatusChanges(status));
  } catch (error) {
    if (!(error instanceof OwnSiteFormatError)) throw error;
    read.complete = false;
    bump(read.counts, 'own_site_format');
    return;
  }
  bump(read.counts, 'own_site_bills', numbers.length);
  for (const number of numbers) {
    const url = rollCallsUrl(biennium, number);
    const body = await read.get(url);
    if (body !== null) read.add(body, { ...base, url });
    if (read.stopped) return;
  }
};

/** North Carolina: each current session's roll-call history per chamber, then each new transcript. */
const readNorthCarolina: OwnSiteReader = async ({ read, base, daily, from, today }) => {
  const chambers: readonly (readonly [NcChamber, string])[] = [
    ['H', 'nc-house'],
    ['S', 'nc-senate'],
  ];
  for (const session of daily.openstates.sessions) {
    if (session.start > today || (session.end !== null && session.end < from)) continue;
    for (const [chamber, bodyKey] of chambers) {
      if (base.chambers[bodyKey] === undefined) continue;
      const url = voteHistoryUrl(session.id, chamber);
      const body = await read.get(url);
      if (body === null) {
        if (read.stopped) return;
        continue;
      }
      let listed: NcListedRollCall[];
      try {
        listed = rollCallsFrom(parseVoteHistory(body, url), from);
      } catch (error) {
        if (!(error instanceof OwnSiteFormatError)) throw error;
        read.complete = false;
        bump(read.counts, 'own_site_format');
        continue;
      }
      for (const rc of listed) {
        const page = await read.get(rc.transcriptUrl);
        if (page !== null) read.add(page, { ...base, url: rc.transcriptUrl });
        if (read.stopped) return;
      }
    }
  }
};

const OWN_SITE_READERS: Readonly<Record<OwnSiteParserId, OwnSiteReader>> = {
  'wa-lws': readWashington,
  'nc-votes': readNorthCarolina,
};

export const OwnSiteCursorSchema = z.strictObject({
  states: z.record(
    StateCodeSchema,
    z.strictObject({ through: IsoDateSchema, finished_at: IsoInstantSchema }),
  ),
});
export type OwnSiteCursor = z.infer<typeof OwnSiteCursorSchema>;

async function readOwnSiteCursor(ctx: RunContext): Promise<OwnSiteCursor> {
  try {
    return (await ctx.bucket.getJson(OWN_SITE_CURSOR_KEY, OwnSiteCursorSchema)) ?? { states: {} };
  } catch (error) {
    if (!(error instanceof BucketJsonError)) throw error;
    ctx.log.warn('records.own_site_cursor_unreadable', {});
    return { states: {} };
  }
}

function dayBefore(today: string, days: number): string {
  return new Date(Date.parse(`${today}T00:00:00.000Z`) - days * DAY_MS).toISOString().slice(0, 10);
}

// --- One state's daily run ---

export type OpenstatesDailySkip =
  'no_daily_file' | 'no_openstates_body' | 'no_key_no_parser' | 'no_context' | 'refused';

export type OpenstatesDailyOutcome = {
  readonly state: string;
  readonly source: DailySource | null;
  /** Every source that ran and contributed rows (e.g. both 'api' and an own-site parser). */
  readonly sources?: readonly DailySource[];
  readonly skipped: OpenstatesDailySkip | null;
  /** Roll calls this run read. */
  readonly rollCalls: number;
  /** Roll calls stored with a held-back flag (such as tally mismatch). */
  readonly heldBack?: number;
  /** Roll calls the daily store holds beyond the monthly output after this run. */
  readonly added: number;
  readonly conflicts: number;
};

export type OpenstatesDailyDeps = {
  /** The daily files; `data/records/daily/` when absent. */
  readonly dailyFiles?: ReadonlyMap<string, DailyRecordsFile>;
  /** bodies.yaml's entries; read when absent. */
  readonly bodies?: readonly RecordsBodyEntry[];
  /** The own-site context; loadOwnSiteContext when absent. */
  readonly ownSiteContext?: typeof loadOwnSiteContext;
  /** Reviewed state aliases; `data/records/aliases/` when absent. */
  readonly aliases?: ReadonlyMap<string, RecordsAliasesFile>;
  /** Presiding-officer table; `data/records/presiding.yaml` when absent. */
  readonly presiding?: readonly PresidingOfficerEntry[];
  /**
   * Optional incoming session member roster loader for the state's own-site roll-call reader.
   * When absent, fetches official incoming session member lists for configured states and fails
   * closed to an empty list on error so existing members are never dropped.
   */
  readonly incomingRoster?: (
    ctx: RunContext,
    state: string,
    context: OwnSiteContextFile,
  ) => Promise<readonly RosterMember[]>;
  /** Newly seated legislative handover roster; `loadStateLegislativeHandover` when absent. */
  readonly handover?: typeof loadStateLegislativeHandover;
};

/** Maps `context.chambers` (body keys or explicit `'lower' | 'upper'`) to chamber org ids. */
export function chamberOrgIdsOf(
  chambers: Readonly<Record<string, string>>,
): Partial<Record<'lower' | 'upper', string>> {
  const out: Partial<Record<'lower' | 'upper', string>> = {};
  if (chambers['lower'] !== undefined) out.lower = chambers['lower'];
  if (chambers['upper'] !== undefined) out.upper = chambers['upper'];
  for (const [bodyKey, orgId] of Object.entries(chambers)) {
    if (bodyKey === 'lower' || bodyKey === 'upper') continue;
    if (bodyKey.endsWith('-senate') || bodyKey.endsWith('-legislature')) {
      out.upper ??= orgId;
    } else {
      out.lower ??= orgId;
    }
  }
  return out;
}

async function defaultIncomingRoster(
  ctx: RunContext,
  state: string,
  context: OwnSiteContextFile,
  extraKnown: readonly KnownSeatPerson[] = [],
): Promise<readonly RosterMember[]> {
  if (!/^[A-Z]{2}$/u.test(state) || !hasIncomingSessionSource(state)) return [];
  const incoming = await loadIncomingSessionMembers(ctx, state as StateCode);
  if (incoming === null || incoming.length === 0) return [];
  const chamberOrgIds = chamberOrgIdsOf(context.chambers);
  const orgByPerson = new Map<string, string>();
  for (const row of context.tables['opencivicdata_membership'] ?? []) {
    const personId = row['person_id'];
    const orgId = row['organization_id'];
    if (nonEmpty(personId) && nonEmpty(orgId)) {
      orgByPerson.set(personId, orgId);
    }
  }
  const seenKnown = new Set<string>();
  const knownPeople: KnownSeatPerson[] = [];
  for (const person of extraKnown) {
    const key = `${person.orgId}\u0000${person.personId}`;
    if (seenKnown.has(key)) continue;
    seenKnown.add(key);
    knownPeople.push(person);
  }
  for (const row of context.tables['opencivicdata_person'] ?? []) {
    const personId = row['id'];
    const name = row['name'];
    if (!nonEmpty(personId) || !nonEmpty(name)) continue;
    const orgId = orgByPerson.get(personId);
    if (orgId === undefined) continue;
    const key = `${orgId}\u0000${personId}`;
    if (seenKnown.has(key)) continue;
    seenKnown.add(key);
    knownPeople.push({ personId, orgId, name });
  }
  return buildIncomingRoster({
    knownPeople,
    incoming,
    chamberOrgIds,
  }).roster;
}

/** Converts handover roster members into `KnownSeatPerson` candidates for incoming list matching. */
function handoverKnownPeople(roster: readonly RosterMember[]): KnownSeatPerson[] {
  const out: KnownSeatPerson[] = [];
  for (const member of roster) {
    if (!nonEmpty(member.orgId) || !nonEmpty(member.name)) continue;
    out.push({
      personId: member.personId,
      orgId: member.orgId,
      name: member.name,
      ...(member.district === undefined ? {} : { district: member.district }),
      ...(member.party === undefined ? {} : { party: member.party }),
      ...(member.start === undefined ? {} : { start: member.start }),
      ...(member.end === undefined ? {} : { end: member.end }),
    });
  }
  return out;
}

/**
 * Resolves unlinked (`voter_id: null`) person votes in Open States API daily tables using the
 * state's incoming January session member lists and handover roster, so newly seated members are
 * linked even for states without a separate own-site roll-call reader.
 */
async function enrichApiTablesWithIncomingMembers(input: {
  readonly ctx: RunContext;
  readonly state: string;
  readonly daily: DailyRecordsFile;
  readonly bodies: readonly RecordsBodyEntry[];
  readonly tables: DumpTables;
  readonly deps: OpenstatesDailyDeps;
  readonly counts: Counts;
}): Promise<DumpTables> {
  const { ctx, state, daily, bodies, tables, deps, counts } = input;
  const rows = new Map<DumpTableName, DumpRow[]>();
  for (const spec of DUMP_TABLES) {
    const list: DumpRow[] = [];
    await tables.read(
      spec.table,
      () => true,
      (row) => {
        list.push({ ...row });
      },
    );
    rows.set(spec.table, list);
  }
  const personVotes = rows.get('opencivicdata_personvote') ?? [];
  const hasUnlinked = personVotes.some(
    (vote) => !nonEmpty(vote['voter_id']) && nonEmpty(vote['voter_name']),
  );
  if (!hasUnlinked) {
    return memoryTables(rows);
  }
  if (!hasIncomingSessionSource(state) && deps.incomingRoster === undefined) {
    return memoryTables(rows);
  }

  const bodyKeys = new Set(bodies.map((body) => body.key));
  const cachedContext = await readOwnSiteContext(ctx, state);
  const chambers: Record<string, string> = { ...(cachedContext?.chambers ?? {}) };
  for (const org of rows.get('opencivicdata_organization') ?? []) {
    const id = org['id'] ?? '';
    const key = chamberBodyKey(state, org['classification'] ?? '', { registered: bodyKeys });
    if (key !== null && bodyKeys.has(key) && id !== '' && chambers[key] === undefined) {
      chambers[key] = id;
    }
  }
  const context: OwnSiteContextFile =
    cachedContext !== null
      ? { ...cachedContext, chambers }
      : {
          state,
          dump_month: ctx.today.slice(0, 7),
          last_modified: 'daily',
          built_at: ctx.now.toISOString(),
          sessions: daily.openstates.sessions.map((s) => ({
            id: s.id,
            identifier: s.id,
            start: s.start,
            end: s.end,
          })),
          chambers,
          names: [],
          tables: {},
        };

  const stateAliases = (deps.aliases ?? loadRecordsFiles(repoRoot()).aliases).get(state) ?? [];
  const presiding = deps.presiding ?? loadPresidingOfficers(repoRoot());
  const handover = await (deps.handover ?? loadStateLegislativeHandover)(
    ctx,
    state,
    context,
    daily,
  );
  const incomingRoster =
    deps.incomingRoster !== undefined
      ? await deps.incomingRoster(ctx, state, context)
      : await defaultIncomingRoster(ctx, state, context, handoverKnownPeople(handover.roster));
  const combinedRoster = [...handover.roster, ...incomingRoster];
  if (combinedRoster.length === 0) {
    return memoryTables(rows);
  }

  const base = ownSiteBase(context, dayBefore(ctx.today, OWN_SITE_FIRST_DAYS), {
    aliases: stateAliases,
    presiding,
    roster: combinedRoster,
    completeChambers: handover.completeChambers,
    turnoverStartByOrg: handover.turnoverStartByOrg,
    dailySessions: daily.openstates.sessions,
  });

  const eventMeta = new Map<string, { readonly orgId: string; readonly date: string }>();
  for (const event of rows.get('opencivicdata_voteevent') ?? []) {
    const id = event['id'];
    const orgId = event['organization_id'];
    const date = (event['start_date'] ?? ctx.today).slice(0, 10);
    if (nonEmpty(id) && nonEmpty(orgId)) {
      eventMeta.set(id, { orgId, date });
    }
  }

  const rosterByPerson = new Map(combinedRoster.map((member) => [member.personId, member]));
  const existingPersons = new Set(
    (rows.get('opencivicdata_person') ?? []).map((row) => row['id'] ?? ''),
  );
  const existingMemberships = new Set(
    (rows.get('opencivicdata_membership') ?? []).map(
      (row) =>
        `${row['person_id'] ?? ''}|${row['organization_id'] ?? ''}|${row['start_date'] ?? ''}`,
    ),
  );
  const persons = rows.get('opencivicdata_person') ?? [];
  const memberships = rows.get('opencivicdata_membership') ?? [];

  const updatedVotes: DumpRow[] = [];
  for (const vote of personVotes) {
    if (nonEmpty(vote['voter_id']) || !nonEmpty(vote['voter_name'])) {
      updatedVotes.push(vote);
      continue;
    }
    const meta = eventMeta.get(vote['vote_event_id'] ?? '');
    if (meta === undefined) {
      updatedVotes.push(vote);
      continue;
    }
    const match = base.names.resolve(meta.orgId, vote['voter_name'], meta.date);
    if ('miss' in match) {
      updatedVotes.push(vote);
      continue;
    }
    const resolved = match.personId;
    updatedVotes.push({ ...vote, voter_id: resolved });
    bump(counts, 'api_incoming_voters_linked');
    const member = rosterByPerson.get(resolved);
    if (!existingPersons.has(resolved)) {
      existingPersons.add(resolved);
      persons.push(
        member === undefined
          ? { id: resolved }
          : {
              id: resolved,
              name: member.name,
              given_name: member.givenName ?? null,
              family_name: member.familyName ?? null,
            },
      );
    }
    if (member?.orgId) {
      const mKey = `${resolved}|${member.orgId}|${member.start ?? ''}`;
      if (!existingMemberships.has(mKey)) {
        existingMemberships.add(mKey);
        memberships.push({
          person_id: resolved,
          organization_id: member.orgId,
          start_date: member.start ?? null,
          end_date: member.end ?? null,
        });
      }
    }
  }
  rows.set('opencivicdata_personvote', updatedVotes);
  rows.set('opencivicdata_person', persons);
  rows.set('opencivicdata_membership', memberships);
  return memoryTables(rows);
}

/** The rows a day's tables give, built by steps 3 to 10 exactly as the monthly run builds them. */
async function buildDailyRows(
  ctx: RunContext,
  method: RecordsMethod,
  state: string,
  bodies: readonly RecordsBodyEntry[],
  tables: DumpTables,
): Promise<BuiltState> {
  const read = await readStateDumpRows(tables, [{ state, bodies }], {
    log: ctx.log,
    aliases: new Map(),
    collectNames: false,
  });
  const found = read.rows.get(state);
  if (found === undefined) throw new RecordsStateNotCoveredError(state);
  const checkedAt = ctx.now.toISOString();
  const one = phaseOne(method, found, bodies, null, checkedAt);
  const people = await loadPublishedPeopleKeys(ctx);
  return phaseTwo(method, one, bodies, {
    texts: new Map(),
    extract: read.extract,
    peopleKeys: people?.keys ?? null,
    checkedAt,
    today: ctx.today,
    cursor: { month: ctx.today.slice(0, 7), lastModified: 'daily' },
  });
}

function skippedOutcome(state: string, skipped: OpenstatesDailySkip): OpenstatesDailyOutcome {
  return { state, source: null, skipped, rollCalls: 0, added: 0, conflicts: 0 };
}

/**
 * `records-openstates --daily --state <ST>`: reads updated bills from the Open States API when a
 * key is set AND runs any registered own-site legislative vote reader alongside it so chambers or
 * sessions missing from Open States are still covered. Roll calls from both sources are
 * deduplicated via `sameRollCall`, mismatched own-site roll calls are stored with `held_back: true`
 * rather than dropped silently, and cursors commit only after the additions are written.
 */
export async function runOpenstatesDaily(
  ctx: RunContext,
  method: RecordsMethod,
  state: string,
  deps: OpenstatesDailyDeps = {},
): Promise<OpenstatesDailyOutcome> {
  const daily = (deps.dailyFiles ?? loadDailyFiles(repoRoot())).get(state) ?? null;
  if (daily === null) return skippedOutcome(state, 'no_daily_file');
  const bodies = openstatesBodies(deps.bodies ?? loadBodies()).get(state) ?? [];
  if (bodies.length === 0) return skippedOutcome(state, 'no_openstates_body');

  const counts: Counts = {};
  const runs: {
    readonly source: DailySource;
    readonly tables: DumpTables;
    readonly heldBackIds: ReadonlySet<string>;
    readonly commit: () => Promise<void>;
  }[] = [];

  if (openstatesApiKey(ctx.env) !== null) {
    const read = await readDailyBills(ctx, {
      state,
      jurisdiction: daily.openstates.jurisdiction,
      sessions: daily.openstates.sessions,
    });
    if (read.skipped === null) {
      for (const [name, value] of Object.entries(read.counts)) bump(counts, name, value);
      const execRead = await readStateExecutiveInputs(read.tables, {
        states: new Set([state]),
        officialHosts: () => bodies.flatMap((body) => body.official_hosts),
      });
      const stateExec = execRead.states.get(state);
      if (stateExec !== undefined && stateExec.actions.length > 0) {
        bump(counts, 'api_executive_actions', stateExec.actions.length);
      }
      const apiTablesEnriched = await enrichApiTablesWithIncomingMembers({
        ctx,
        state,
        daily,
        bodies,
        tables: read.tables,
        deps,
        counts,
      });
      runs.push({
        source: 'api',
        tables: apiTablesEnriched,
        heldBackIds: new Set(),
        commit: async () => {
          if (stateExec !== undefined && stateExec.actions.length > 0) {
            await writeDailyExecutiveActions(ctx, state, stateExec);
          }
          await writeApiCursor(ctx, state, read.nextCursor, read.sessionCursors);
        },
      });
    }
  }
  // Run the state's own-site or native roll-call reader whenever a registered parser exists, even
  // alongside the Open States API key.
  const parserId = daily.own_source.parser;
  const ownParser = parserId === null ? null : ownSiteParser(parserId);
  const natParser = parserId === null ? null : nativeParser(parserId);
  if (parserId !== null && (ownParser !== null || natParser !== null)) {
    const context = await (deps.ownSiteContext ?? loadOwnSiteContext)(ctx, state, daily, bodies);
    if (context === null) {
      if (runs.length === 0) return skippedOutcome(state, 'no_context');
      ctx.log.warn('records.openstates_own_site_no_context', { state, parser: parserId });
    } else {
      const stateAliases = (deps.aliases ?? loadRecordsFiles(repoRoot()).aliases).get(state) ?? [];
      const presiding = deps.presiding ?? loadPresidingOfficers(repoRoot());
      const handover = await (deps.handover ?? loadStateLegislativeHandover)(
        ctx,
        state,
        context,
        daily,
      );
      const incomingRoster =
        deps.incomingRoster !== undefined
          ? await deps.incomingRoster(ctx, state, context)
          : await defaultIncomingRoster(ctx, state, context, handoverKnownPeople(handover.roster));
      const combinedRoster = [...handover.roster, ...incomingRoster];
      const cursor = await readOwnSiteCursor(ctx);
      const from = cursor.states[state]?.through ?? dayBefore(ctx.today, OWN_SITE_FIRST_DAYS);
      const base = ownSiteBase(context, from, {
        aliases: stateAliases,
        presiding,
        roster: combinedRoster,
        completeChambers: handover.completeChambers,
        turnoverStartByOrg: handover.turnoverStartByOrg,
        dailySessions: daily.openstates.sessions,
      });

      let ownRows: OwnSiteRows;
      let ownCounts: Counts;
      let ownHeldBackIds: ReadonlySet<string>;
      let ownRefused: boolean;
      let ownComplete: boolean;

      if (ownParser !== null) {
        const read = new OwnSiteRead(ctx, ownParser.parseRollCalls, OWN_SITE_REQUEST_BUDGET);
        await OWN_SITE_READERS[ownParser.id as OwnSiteParserId]({
          read,
          base,
          daily,
          from,
          today: ctx.today,
        });
        ownRows = read.rows;
        ownCounts = read.counts;
        ownHeldBackIds = read.heldBackIds;
        ownRefused = read.refused;
        ownComplete = read.complete;
      } else {
        if (natParser === null) {
          throw new Error(`unregistered daily parser ${parserId}`);
        }
        const billIdentifiers = (context.tables['opencivicdata_bill'] ?? [])
          .map((row) => row['identifier'])
          .filter(nonEmpty);
        const outcome = await runNativeReader(natParser.id as NativeParserId, {
          ctx,
          base,
          daily,
          from,
          today: ctx.today,
          budget: OWN_SITE_REQUEST_BUDGET,
          billIdentifiers,
        });
        ownRows = outcome.rows;
        ownCounts = outcome.counts;
        ownHeldBackIds = outcome.heldBackIds;
        ownRefused = outcome.refused;
        ownComplete = outcome.complete;
      }

      for (const [name, value] of Object.entries(ownCounts)) bump(counts, name, value);
      if (ownRefused && ownRows.opencivicdata_voteevent.length === 0) {
        ctx.log.warn('records.openstates_daily_refused', { state, parser: parserId });
        if (runs.length === 0) return skippedOutcome(state, 'refused');
      } else {
        if (ownHeldBackIds.size > 0) {
          ctx.log.warn('records.own_site_tally_mismatch', {
            state,
            parser: parserId,
            heldBack: ownHeldBackIds.size,
          });
        }
        const through = ownComplete ? ctx.today : from;
        runs.push({
          source: parserId,
          tables: ownSiteTables(context, ownRows, combinedRoster),
          heldBackIds: ownHeldBackIds,
          commit: async () => {
            const current = await readOwnSiteCursor(ctx);
            await ctx.bucket.putJson(
              OWN_SITE_CURSOR_KEY,
              {
                states: {
                  ...current.states,
                  [state]: { through, finished_at: ctx.now.toISOString() },
                },
              },
              OwnSiteCursorSchema,
            );
          },
        });
      }
    }
  }

  if (runs.length === 0) return skippedOutcome(state, 'no_key_no_parser');

  // Build rows from each active source and merge them (API first, then own-site via sameRollCall).
  let combined: DailyRows = EMPTY_DAILY;
  const cacheTexts = new Map<string, string>();
  let totalBuiltRollCalls = 0;
  let heldBackCount = 0;
  for (const run of runs) {
    const built = await buildDailyRows(ctx, method, state, bodies, run.tables);
    for (const [name, value] of Object.entries(built.counts)) bump(counts, `daily_${name}`, value);
    for (const [key, text] of built.cacheTexts) cacheTexts.set(key, text);
    const taggedRollCalls: RollCallRow[] = built.rollCalls.map((row) => {
      const eventId = row.source_key.startsWith('openstates:')
        ? row.source_key.slice('openstates:'.length)
        : '';
      if (row.held_back === true) {
        heldBackCount += 1;
        return row;
      }
      if (!run.heldBackIds.has(eventId)) return row;
      heldBackCount += 1;
      return { ...row, held_back: true, held_back_reason: 'tally_mismatch' as const };
    });
    totalBuiltRollCalls += taggedRollCalls.length;
    const part: DailyRows = {
      rollCalls: taggedRollCalls,
      memberVotes: built.memberVotes,
      members: built.members,
      measures: built.measures,
      versions: built.versions,
      sponsors: built.sponsors,
    };
    combined =
      combined === EMPTY_DAILY
        ? part
        : mergeDailyAdditions({ ...combined, datasets: {} }, part).output;
  }
  if (heldBackCount > 0) bump(counts, 'daily_roll_calls_held_back', heldBackCount);

  const sources = runs.map((run) => run.source);
  const source: DailySource = sources[0] ?? 'api';
  const monthly = await readIngestOutput(ctx, state);
  const previous = await readDailyAdditions(ctx, state);
  const rows = pruneDaily(monthly, combineDaily(previous, combined));
  const merge = mergeDailyAdditions(monthly, rows);
  counts['added'] = merge.added;
  counts['duplicates'] = merge.duplicates;
  counts['conflicts'] = merge.conflicts.length;
  for (const text of cacheTexts.values()) {
    await storeText(ctx.bucket, text);
  }
  await writeDailyAdditions(ctx, state, rows, {
    source,
    ...(sources.length > 1 ? { sources } : {}),
    counts,
    conflicts: merge.conflicts.slice(0, 1000),
  });
  for (const run of runs) {
    await run.commit();
  }
  ctx.log.info('records.openstates_daily', {
    state,
    source,
    sources,
    rollCalls: totalBuiltRollCalls,
    heldBack: heldBackCount,
    kept: rows.rollCalls.length,
    added: merge.added,
    duplicates: merge.duplicates,
    conflicts: merge.conflicts.length,
  });
  return {
    state,
    source,
    sources,
    skipped: null,
    rollCalls: totalBuiltRollCalls,
    heldBack: heldBackCount,
    added: merge.added,
    conflicts: merge.conflicts.length,
  };
}
