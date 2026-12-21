// The census of one state for `records-intake`: per chamber, what the dump holds (vote events,
// member-vote links, completeness, bills, sessions, hosts) and how the chamber's motion rules
// classify its roll calls. Rows come from the same ingestStateVotes the Open States stage calls,
// so every figure is the one the stage would act on; nothing here is written to the bucket.
import { createLogger } from '@citizenrun/shared';
import type { BRecordBodyMember } from '@citizenrun/shared/kinds';
import { ROLL_CALL_KINDS, parseBodyMemberKey, parseMeasureKey } from '@citizenrun/shared/record';
import type { RollCallKind } from '@citizenrun/shared/record';
import type {
  RecordsAliasesFile,
  RecordsBodyEntry,
  RecordsFiles,
} from '../lib/data-files-records.ts';
import type { DumpTables } from '../sources/openstates-dump/source.ts';
import type { DumpRow } from '../sources/openstates-dump/tables.ts';
import { aliasCandidates } from './intake-aliases.ts';
import type { AliasMember, AliasRow } from './intake-aliases.ts';
import { INTAKE_FROM, IntakeError } from './intake-schemas.ts';
import type {
  IntakeChamber,
  IntakeSession,
  IntakeState,
  ProposedAliasesFile,
} from './intake-schemas.ts';
import type { IntakeTables } from './intake-source.ts';
import { buildBodyMembers, completeShare, latestMemberRoll } from './claims-members.ts';
import {
  billAbstract,
  datedVersions,
  endDay,
  fullDate,
  hostOf,
  membershipContains,
  startDay,
} from './openstates-build.ts';
import { DEFAULT_WINDOW_FROM } from './openstates-extract.ts';
import {
  chamberBodyKey,
  jurisdictionState,
  stateJurisdictionId,
} from './openstates-jurisdictions.ts';
import { ingestStateVotes, normaliseVoterName, readStateDumpRows } from './openstates.ts';
import type { StateDumpRows, StateVotes } from './openstates.ts';
import type { ClassifiedRollCall, RecordsMethod } from './types.ts';

export type MotionGroupRow = {
  readonly motionText: string;
  /** The row's Open States `procedure` values joined by `,`. */
  readonly procedure: string;
  readonly measureType: string | null;
  readonly events: number;
  readonly contested: number;
  readonly lopsided: number;
  readonly unanimous: number;
  readonly withMemberVotes: number;
  readonly kind: RollCallKind;
  readonly ruleId: string | null;
  readonly openStatesPassage: boolean;
  /** The three earliest vote ids by date, then id. */
  readonly voteIds: readonly string[];
};

type MemberCounts = {
  readonly rollCallsInService: number;
  readonly rollCallsLinked: number;
  readonly complete: boolean;
};

export type MemberCensusRow = {
  readonly person: string;
  readonly name: string | null;
  readonly firstDay: string | null;
  readonly lastDay: string | null;
  /** `chamber_membership` or `linked_roll_calls` (PC12B-39); null for a person linked only through a proposed alias. */
  readonly basis: string | null;
  readonly counts: MemberCounts | null;
  readonly serving: boolean;
  readonly withAliases: MemberCounts | null;
};

export type SampleRow = {
  /** `kind`: up to five per kind; `repeat_passage`: a measure with two or more passage roll calls. */
  readonly set: 'kind' | 'repeat_passage';
  readonly kind: RollCallKind;
  readonly contest: string;
  readonly voteId: string;
  readonly date: string;
  readonly motionText: string;
  readonly yes: number;
  readonly no: number;
  readonly bill: string | null;
  readonly measure: string | null;
  readonly sourceUrl: string;
};

export type HostRow = {
  readonly source: 'vote_source' | 'bill_source';
  readonly host: string;
  readonly count: number;
  readonly firstUrl: string;
};

export type IntakeStateResult = {
  readonly report: IntakeState;
  /** By body key. */
  readonly motions: ReadonlyMap<string, readonly MotionGroupRow[]>;
  readonly members: ReadonlyMap<string, readonly MemberCensusRow[]>;
  readonly unlinked: ReadonlyMap<string, readonly AliasRow[]>;
  readonly samples: ReadonlyMap<string, readonly SampleRow[]>;
  readonly hosts: readonly HostRow[];
};

const OPENSTATES = 'openstates:';
const SAMPLES_PER_KIND = 5;
const REPEAT_MEASURES = 5;
const FIRST_VOTE_IDS = 3;
const CONTEST_ORDER: Readonly<Record<string, number>> = {
  contested: 0,
  lopsided: 1,
  unanimous: 2,
};
const CHAMBER_ORDER = ['lower', 'upper', 'legislature'] as const;

const byteOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
const text = (row: DumpRow, column: string): string => row[column] ?? '';
const voteIdOf = (rollCallKey: string): string =>
  rollCallKey.startsWith(OPENSTATES) ? rollCallKey.slice(OPENSTATES.length) : rollCallKey;
const byDateThenKey = (a: ClassifiedRollCall, b: ClassifiedRollCall): number =>
  byteOrder(a.vote_date, b.vote_date) || byteOrder(a.source_key, b.source_key);

/** A chamber of the state by its classification; every `legislature` organization is one (D-730). */
const chamberKey = (state: string, classification: string): string | null =>
  chamberBodyKey(state, classification, { registered: 'any' });

/** An entry used only for this census, for a chamber `bodies.yaml` does not register; never written. */
function unregisteredEntry(
  key: string,
  state: string,
  name: string,
  classification: string,
): RecordsBodyEntry {
  return {
    key,
    name: name === '' ? key : name.slice(0, 200),
    tier: 'state',
    scope: state,
    state,
    office_type_ids: [classification === 'upper' ? 'state-senate' : 'state-house'],
    jurisdiction: null,
    legistar_client: null,
    source: 'openstates',
    screen: 'off',
    clerk_contact_url: null,
    coverage: 'votes',
    coverage_reason: null,
    stage_target: 'off',
    window_from: DEFAULT_WINDOW_FROM,
    minutes_url: null,
    official_hosts: [],
    sort: 0,
  };
}

/** The intake tables as the dump tables the Open States extraction reads. */
function memoryTables(tables: IntakeTables): DumpTables {
  return {
    transport: 'restore',
    read(table, keep, onRow) {
      const rows = (tables as Partial<Record<string, readonly DumpRow[]>>)[table] ?? [];
      for (const row of rows) {
        if (keep(row)) onRow(row);
      }
      return Promise.resolve({ rows: rows.length, bytes: 0, sha256: null });
    },
  };
}

/** The committed aliases with the proposed ones; a name given two people fails with `intake.alias_conflict`. */
export function mergeAliases(
  committed: RecordsAliasesFile | null,
  proposed: ProposedAliasesFile,
): RecordsAliasesFile {
  const byName = new Map<string, { source_name: string; person: string }>();
  for (const entry of [...(committed ?? []), ...proposed]) {
    const key = normaliseVoterName(entry.source_name);
    const known = byName.get(key);
    if (known !== undefined && known.person !== entry.person) {
      throw new IntakeError('intake.alias_conflict');
    }
    byName.set(key, { source_name: entry.source_name, person: entry.person });
  }
  return [...byName.values()];
}

type EventFacts = {
  readonly orgId: string;
  readonly sessionId: string;
  readonly date: string | null;
  readonly memberVotes: number;
  readonly yesOrNo: boolean;
};

function eventFacts(tables: IntakeTables): Map<string, EventFacts> {
  const memberVotes = new Map<string, number>();
  for (const row of tables.opencivicdata_personvote) {
    const id = text(row, 'vote_event_id');
    memberVotes.set(id, (memberVotes.get(id) ?? 0) + 1);
  }
  const yesOrNo = new Set<string>();
  for (const row of tables.opencivicdata_votecount) {
    if (row['option'] === 'yes' || row['option'] === 'no') yesOrNo.add(text(row, 'vote_event_id'));
  }
  const out = new Map<string, EventFacts>();
  for (const row of tables.opencivicdata_voteevent) {
    const id = text(row, 'id');
    out.set(id, {
      orgId: text(row, 'organization_id'),
      sessionId: text(row, 'legislative_session_id'),
      date: fullDate(text(row, 'start_date').slice(0, 10)),
      memberVotes: memberVotes.get(id) ?? 0,
      yesOrNo: yesOrNo.has(id),
    });
  }
  return out;
}

function members(
  votes: StateVotes,
  key: string,
  windowFrom: string,
  current: ReadonlyMap<string, string>,
): BRecordBodyMember[] {
  const rollCalls = (votes.rollCalls.get(key) ?? []).filter((row) => row.kind !== 'committee');
  const keys = new Set(rollCalls.map((row) => row.source_key));
  return buildBodyMembers({
    body: { key, windowFrom },
    chamberRollCalls: rollCalls.map((row) => ({
      key: row.source_key,
      date: row.vote_date,
      hasMemberVotes: !row.tally_only,
    })),
    votes: votes.memberVotes
      .filter((vote) => keys.has(vote.roll_call_key))
      .map((vote) => ({
        rollCallKey: vote.roll_call_key,
        personKey: vote.person_key,
        option: vote.option,
      })),
    service: votes.members
      .filter((row) => row.body_key === key)
      .map((row) => ({
        personKey: row.person_key,
        firstDay: row.first_day,
        lastDay: row.last_day,
      })),
    current,
  });
}

function memberFigures(rows: readonly BRecordBodyMember[], serving: ReadonlySet<string>) {
  // The census has no reviewed former-office links, so its member pool is all current.
  const share = completeShare(rows, serving);
  return {
    count: share.of,
    serving: share.of,
    complete_serving: share.complete,
    more_than_half: share.moreThanHalf,
  };
}

function motionGroups(rollCalls: readonly ClassifiedRollCall[]): MotionGroupRow[] {
  const groups = new Map<string, ClassifiedRollCall[]>();
  for (const row of rollCalls) {
    // The same question can decide different things depending on the measure title.
    const key = JSON.stringify([row.motion_text, row.procedure, row.measure_type, row.rule_id]);
    const list = groups.get(key) ?? [];
    list.push(row);
    groups.set(key, list);
  }
  const out: MotionGroupRow[] = [];
  for (const list of groups.values()) {
    const sorted = [...list].sort(byDateThenKey);
    const first = sorted[0];
    if (first === undefined) continue;
    out.push({
      motionText: first.motion_text,
      procedure: first.procedure.join(','),
      measureType: first.measure_type,
      events: list.length,
      contested: list.filter((row) => row.contest === 'contested').length,
      lopsided: list.filter((row) => row.contest === 'lopsided').length,
      unanimous: list.filter((row) => row.contest === 'unanimous').length,
      withMemberVotes: list.filter((row) => !row.tally_only).length,
      kind: first.kind,
      ruleId: first.rule_id,
      openStatesPassage: first.procedure.includes('passage'),
      voteIds: sorted.slice(0, FIRST_VOTE_IDS).map((row) => voteIdOf(row.source_key)),
    });
  }
  return out.sort((a, b) => b.events - a.events || byteOrder(a.motionText, b.motionText));
}

function samples(
  rollCalls: readonly ClassifiedRollCall[],
  billIdentifier: (measureKey: string | null) => string | null,
): SampleRow[] {
  const row = (set: SampleRow['set'], rc: ClassifiedRollCall): SampleRow => ({
    set,
    kind: rc.kind,
    contest: rc.contest,
    voteId: voteIdOf(rc.source_key),
    date: rc.vote_date,
    motionText: rc.motion_text,
    yes: rc.yes_count,
    no: rc.no_count,
    bill: billIdentifier(rc.measure_key),
    measure: rc.measure_key,
    sourceUrl: rc.source_url,
  });
  const out: SampleRow[] = [];
  for (const kind of ROLL_CALL_KINDS) {
    const ofKind = rollCalls
      .filter((rc) => rc.kind === kind)
      .sort(
        (a, b) =>
          (CONTEST_ORDER[a.contest] ?? 3) - (CONTEST_ORDER[b.contest] ?? 3) || byDateThenKey(a, b),
      );
    for (const rc of ofKind.slice(0, SAMPLES_PER_KIND)) out.push(row('kind', rc));
  }
  const passages = new Map<string, ClassifiedRollCall[]>();
  for (const rc of rollCalls) {
    if (rc.kind !== 'passage' || rc.measure_key === null) continue;
    passages.set(rc.measure_key, [...(passages.get(rc.measure_key) ?? []), rc]);
  }
  const repeated = [...passages.values()]
    .filter((list) => list.length >= 2)
    .map((list) => [...list].sort(byDateThenKey))
    .sort((a, b) => (a[0] !== undefined && b[0] !== undefined ? byDateThenKey(a[0], b[0]) : 0))
    .slice(0, REPEAT_MEASURES);
  for (const list of repeated) for (const rc of list) out.push(row('repeat_passage', rc));
  return out;
}

function hostRows(
  votes: StateVotes,
  rows: StateDumpRows,
  billSources: readonly DumpRow[],
): HostRow[] {
  const inWindow = new Set<string>();
  for (const list of votes.rollCalls.values()) {
    for (const rc of list) inWindow.add(voteIdOf(rc.source_key));
  }
  const found = new Map<
    string,
    { source: HostRow['source']; host: string; count: number; firstUrl: string }
  >();
  const add = (source: HostRow['source'], url: string): void => {
    let host: string;
    try {
      host = hostOf(url);
    } catch {
      return;
    }
    const key = `${source}|${host}`;
    const entry = found.get(key);
    if (entry === undefined) found.set(key, { source, host, count: 1, firstUrl: url });
    else entry.count += 1;
  };
  for (const event of rows.extract.events) {
    if (!inWindow.has(event.id)) continue;
    for (const url of event.sources) add('vote_source', url);
  }
  for (const row of billSources) {
    const url = text(row, 'url');
    if (url !== '') add('bill_source', url);
  }
  const order = { vote_source: 0, bill_source: 1 } as const;
  return [...found.values()].sort(
    (a, b) => order[a.source] - order[b.source] || b.count - a.count || byteOrder(a.host, b.host),
  );
}

function sessionRows(
  tables: IntakeTables,
  jurisdiction: string,
  facts: ReadonlyMap<string, EventFacts>,
  orgKey: ReadonlyMap<string, string>,
  keys: readonly string[],
): { sessions: IntakeSession[]; first2023: string | null; begun2022: string | null } {
  const bills = new Map<string, number>();
  for (const row of tables.opencivicdata_bill) {
    const id = text(row, 'legislative_session_id');
    bills.set(id, (bills.get(id) ?? 0) + 1);
  }
  const anyEvent = new Set<string>();
  for (const fact of facts.values()) anyEvent.add(fact.sessionId);
  const out: (IntakeSession & { readonly late2023: boolean })[] = [];
  for (const row of tables.opencivicdata_legislativesession) {
    if (text(row, 'jurisdiction_id') !== jurisdiction) continue;
    const id = text(row, 'id');
    const rawStart = text(row, 'start_date').trim();
    const start = startDay(rawStart);
    if (!(rawStart === '' || (start ?? '') >= INTAKE_FROM || anyEvent.has(id))) continue;
    const voteEvents: Record<string, number> = Object.fromEntries(keys.map((key) => [key, 0]));
    const withMemberVotes: Record<string, number> = Object.fromEntries(keys.map((key) => [key, 0]));
    let late2023 = false;
    for (const fact of facts.values()) {
      const key = orgKey.get(fact.orgId);
      if (fact.sessionId !== id || key === undefined) continue;
      voteEvents[key] = (voteEvents[key] ?? 0) + 1;
      if (fact.memberVotes > 0) withMemberVotes[key] = (withMemberVotes[key] ?? 0) + 1;
      if (fact.date !== null && fact.date >= '2023-01-01') late2023 = true;
    }
    const billCount = bills.get(id) ?? 0;
    const events = Object.values(voteEvents).reduce((sum, n) => sum + n, 0);
    const name = row['name'];
    out.push({
      identifier: text(row, 'identifier'),
      name: name === null || name === undefined || name === '' ? null : name,
      start_date: start,
      end_date: endDay(text(row, 'end_date')),
      bills: billCount,
      vote_events: voteEvents,
      with_member_votes: withMemberVotes,
      gap: billCount > 0 && events === 0,
      late2023,
    });
  }
  out.sort(
    (a, b) =>
      byteOrder(a.start_date ?? '9999-12-31', b.start_date ?? '9999-12-31') ||
      byteOrder(a.identifier, b.identifier),
  );
  const first2023 =
    out
      .map((session) => session.start_date)
      .filter((date): date is string => date !== null && date.startsWith('2023-'))
      .sort()[0] ?? null;
  const begun2022 =
    out.find(
      (session) =>
        session.start_date !== null && session.start_date < '2023-01-01' && session.late2023,
    )?.identifier ?? null;
  return {
    sessions: out.map((session): IntakeSession => ({
      identifier: session.identifier,
      name: session.name,
      start_date: session.start_date,
      end_date: session.end_date,
      bills: session.bills,
      vote_events: session.vote_events,
      with_member_votes: session.with_member_votes,
      gap: session.gap,
    })),
    first2023,
    begun2022,
  };
}

/**
 * The census of one state: its chambers (the jurisdiction's `lower`, `upper` and `legislature`
 * organizations, each with its `bodies.yaml` entry or an unregistered one), each figure from
 * ingestStateVotes over the committed aliases (and the proposed ones beside them for the
 * `with_aliases` figures), the sessions, the hosts, the motion groups, the samples and the alias
 * candidates.
 */
export async function censusState(input: {
  state: string;
  tables: IntakeTables;
  bodies: readonly RecordsBodyEntry[];
  files: RecordsFiles;
  method: RecordsMethod;
  aliasesCommitted: RecordsAliasesFile | null;
  aliasesProposed: ProposedAliasesFile | null;
  /** The run's instant, written on each roll call held in memory. */
  checkedAt: string;
}): Promise<IntakeStateResult> {
  const { state, tables } = input;
  const jurisdiction = stateJurisdictionId(state);

  // 1. Chambers.
  const orgKey = new Map<string, string>();
  const found = new Map<string, { name: string; classification: string }>();
  for (const org of tables.opencivicdata_organization) {
    if (jurisdictionState(text(org, 'jurisdiction_id')) !== state) continue;
    const classification = text(org, 'classification');
    const key = chamberKey(state, classification);
    if (key === null) continue;
    orgKey.set(text(org, 'id'), key);
    if (!found.has(key)) found.set(key, { name: text(org, 'name'), classification });
  }
  const entries: RecordsBodyEntry[] = [];
  const registered = new Set<string>();
  for (const classification of CHAMBER_ORDER) {
    const key = chamberKey(state, classification);
    const org = key === null ? undefined : found.get(key);
    if (key === null || org === undefined) continue;
    const entry = input.bodies.find((body) => body.key === key);
    if (entry !== undefined) registered.add(key);
    entries.push(entry ?? unregisteredEntry(key, state, org.name, classification));
  }

  // 2. Rows: the committed aliases, then the proposed ones beside them.
  const quiet = createLogger({ service: 'pipeline', level: 'error', sink: () => undefined });
  const read = await readStateDumpRows(memoryTables(tables), [{ state, bodies: entries }], {
    log: quiet,
    aliases: new Map(),
    collectNames: true,
  });
  const rows = read.rows.get(state);
  if (rows === undefined) throw new IntakeError('intake.no_jurisdiction');
  const first = ingestStateVotes({
    state,
    bodies: entries,
    rows,
    aliases: input.aliasesCommitted,
    method: input.method,
    collectNames: true,
    checkedAt: input.checkedAt,
  });
  const second =
    input.aliasesProposed === null
      ? null
      : ingestStateVotes({
          state,
          bodies: entries,
          rows,
          aliases: mergeAliases(input.aliasesCommitted, input.aliasesProposed),
          method: input.method,
          collectNames: false,
          checkedAt: input.checkedAt,
        });

  const facts = eventFacts(tables);
  const personName = new Map<string, string | null>();
  const personRow = new Map<string, DumpRow>();
  for (const person of tables.opencivicdata_person) {
    personRow.set(text(person, 'id'), person);
    personName.set(`${OPENSTATES}${text(person, 'id')}`, person['name'] ?? null);
  }
  const billIdentifier = (measureKey: string | null): string | null => {
    const parsed = measureKey === null ? null : parseMeasureKey(measureKey);
    if (parsed?.source !== 'openstates') return null;
    return rows.extract.bills.get(parsed.billId)?.identifier ?? null;
  };

  const chambers: IntakeChamber[] = [];
  const motions = new Map<string, MotionGroupRow[]>();
  const memberRows = new Map<string, MemberCensusRow[]>();
  const unlinked = new Map<string, AliasRow[]>();
  const sampleRows = new Map<string, SampleRow[]>();
  for (const entry of entries) {
    const key = entry.key;
    const windowFrom = entry.window_from ?? DEFAULT_WINDOW_FROM;
    const orgs = new Set([...orgKey].filter(([, k]) => k === key).map(([id]) => id));

    // 3. Vote events.
    const ve = {
      total: 0,
      before_window: 0,
      in_window: 0,
      with_member_votes: 0,
      tally_only: 0,
      no_counts: 0,
    };
    let newest: string | null = null;
    for (const fact of facts.values()) {
      if (!orgs.has(fact.orgId)) continue;
      ve.total += 1;
      if (fact.date === null) continue;
      if (fact.date < windowFrom) {
        ve.before_window += 1;
        continue;
      }
      ve.in_window += 1;
      if (newest === null || fact.date > newest) newest = fact.date;
      if (fact.memberVotes > 0) ve.with_member_votes += 1;
      else if (fact.yesOrNo) ve.tally_only += 1;
      else ve.no_counts += 1;
    }

    // 4. Contest and kinds.
    const rollCalls = first.rollCalls.get(key) ?? [];
    const floor = rollCalls.filter((rc) => rc.kind !== 'committee');
    const contest = { contested: 0, lopsided: 0, unanimous: 0 };
    for (const rc of floor) {
      if (rc.yes_count + rc.no_count > 0) contest[rc.contest] += 1;
    }
    const kinds = Object.fromEntries(ROLL_CALL_KINDS.map((kind) => [kind, 0])) as Record<
      RollCallKind,
      number
    >;
    for (const rc of rollCalls) kinds[rc.kind] += 1;
    const unknown = rollCalls.filter((rc) => rc.kind === 'unknown');

    // 5. Member votes.
    const tally = first.byBody.get(key);
    const withAliasTally = (second ?? first).byBody.get(key);
    const rowsCount = tally?.rows ?? 0;
    const linkedIds = tally?.linkedIds ?? 0;
    const linkedAliases = withAliasTally?.linkedAliases ?? 0;

    // 6. Members.
    const current = new Map<string, string>();
    const serving = new Set<string>();
    const latest = latestMemberRoll(floor, input.checkedAt.slice(0, 10));
    if (newest !== null) {
      for (const row of tables.opencivicdata_membership) {
        if (!orgs.has(text(row, 'organization_id'))) continue;
        const m = {
          orgId: text(row, 'organization_id'),
          start: row['start_date'] ?? null,
          end: row['end_date'] ?? null,
        };
        if (!membershipContains(m, newest)) continue;
        const person = `${OPENSTATES}${text(row, 'person_id')}`;
        current.set(person, key);
        // Without a linked vote, require a known person and an explicitly dated membership
        // covering both the latest member-level floor vote and the census reference date.
        if (
          latest !== null &&
          personName.has(person) &&
          parseBodyMemberKey(`${key}|${person}`) !== null &&
          m.start !== null &&
          fullDate(m.start) === m.start &&
          m.start <= latest &&
          (!m.end?.trim() || fullDate(m.end) === m.end)
        ) {
          serving.add(person);
        }
      }
    }
    const firstMembers = members(first, key, windowFrom, current);
    const secondMembers = second === null ? null : members(second, key, windowFrom, current);

    // 7. Bills.
    const contestedBills = new Set<string>();
    for (const rc of floor) {
      if (rc.contest !== 'contested' || rc.measure_key === null) continue;
      const parsed = parseMeasureKey(rc.measure_key);
      if (parsed?.source === 'openstates') contestedBills.add(parsed.billId);
    }
    let withAbstract = 0;
    let withDated = 0;
    for (const id of contestedBills) {
      const bill = rows.extract.bills.get(id);
      if (bill === undefined) continue;
      if (billAbstract(bill.abstracts) !== null) withAbstract += 1;
      if (datedVersions(bill.versions).versions.length > 0) withDated += 1;
    }

    const linkRate = rowsCount === 0 ? null : linkedIds / rowsCount;
    chambers.push({
      body: key,
      registered: registered.has(key),
      rule_file: input.files.motionRules.has(key),
      rule_file_version: input.files.motionRules.get(key)?.version ?? null,
      window_from: windowFrom,
      newest_vote_date: newest,
      vote_events: ve,
      contest,
      kinds,
      contested_unknown: unknown.filter((rc) => rc.contest === 'contested').length,
      unknown_share: floor.length === 0 ? null : unknown.length / floor.length,
      member_votes: {
        rows: rowsCount,
        linked_ids: linkedIds,
        linked_aliases: linkedAliases,
        artefact_rows: tally?.artefactRows ?? 0,
        unlinked_rows: tally?.unlinkedRows ?? 0,
        link_rate: linkRate,
        link_rate_with_aliases:
          rowsCount === 0 ? null : ((withAliasTally?.linkedIds ?? 0) + linkedAliases) / rowsCount,
        artefacts_by_word: { ...(tally?.artefactsByWord ?? {}) },
      },
      members: {
        ...memberFigures(firstMembers, serving),
        with_aliases: secondMembers === null ? null : memberFigures(secondMembers, serving),
      },
      bills: {
        with_contested_floor_vote: contestedBills.size,
        with_abstract: withAbstract,
        with_dated_version: withDated,
      },
    });

    // 10, 11. Motion groups and samples.
    motions.set(key, motionGroups(rollCalls));
    sampleRows.set(key, samples(rollCalls, billIdentifier));

    // 12. Member rows.
    const basis = new Map(
      first.members.filter((row) => row.body_key === key).map((row) => [row.person_key, row.basis]),
    );
    const firstBy = new Map(firstMembers.map((row) => [row.person_key, row]));
    const secondBy = new Map((secondMembers ?? []).map((row) => [row.person_key, row]));
    const people = [...new Set([...firstBy.keys(), ...secondBy.keys(), ...serving])].sort(
      byteOrder,
    );
    const countsOf = (row: BRecordBodyMember | undefined): MemberCounts | null =>
      row === undefined
        ? null
        : {
            rollCallsInService: row.roll_calls_in_service,
            rollCallsLinked: row.roll_calls_linked,
            complete: row.complete,
          };
    memberRows.set(
      key,
      people.map((person) => {
        const one = firstBy.get(person);
        const two = secondBy.get(person);
        return {
          person,
          name: personName.get(person) ?? null,
          firstDay: one?.first_day ?? two?.first_day ?? null,
          lastDay: one?.last_day ?? two?.last_day ?? null,
          basis: basis.get(person) ?? (serving.has(person) ? 'chamber_membership' : null),
          counts: countsOf(one),
          serving: current.has(person),
          withAliases: second === null ? null : countsOf(two),
        };
      }),
    );

    // Alias candidates from the first call.
    const sourceUrl = new Map(rollCalls.map((rc) => [rc.source_key, rc.source_url]));
    const service = new Map<string, { from: string | null; to: string | null }[]>();
    for (const row of tables.opencivicdata_membership) {
      if (!orgs.has(text(row, 'organization_id'))) continue;
      const person = text(row, 'person_id');
      const list = service.get(person) ?? [];
      list.push({ from: startDay(row['start_date'] ?? null), to: endDay(row['end_date'] ?? null) });
      service.set(person, list);
    }
    const aliasMembers: AliasMember[] = [...service].map(([id, windows]) => {
      const person = personRow.get(id);
      const nullable = (column: string): string | null => {
        const value = person?.[column];
        return value === null || value === undefined || value === '' ? null : value;
      };
      return {
        person: `${OPENSTATES}${id}`,
        name: nullable('name'),
        givenName: nullable('given_name'),
        familyName: nullable('family_name'),
        service: windows,
      };
    });
    unlinked.set(
      key,
      aliasCandidates({
        body: key,
        unlinked: first.names.unlinked
          .filter((row) => row.bodyKey === key)
          .map((row) => ({
            voterName: row.voterName,
            date: row.date,
            voteId: voteIdOf(row.rollCallKey),
            sourceUrl: sourceUrl.get(row.rollCallKey) ?? null,
          })),
        linked: first.names.linked
          .filter((row) => row.bodyKey === key)
          .map((row) => ({ voterName: row.voterName, person: row.person, date: row.date })),
        members: aliasMembers,
      }),
    );
  }

  // 8. Sessions; 9. hosts.
  const sessions = sessionRows(
    tables,
    jurisdiction,
    facts,
    orgKey,
    entries.map((entry) => entry.key),
  );
  let otherOrg = 0;
  for (const fact of facts.values()) if (!orgKey.has(fact.orgId)) otherOrg += 1;

  return {
    report: {
      state,
      jurisdiction,
      other_org_vote_events: otherOrg,
      first_2023_session_start: sessions.first2023,
      session_begun_in_2022_with_2023_votes: sessions.begun2022,
      sessions: sessions.sessions,
      chambers,
    },
    motions,
    members: memberRows,
    unlinked,
    samples: sampleRows,
    hosts: hostRows(first, rows, tables.opencivicdata_billsource),
  };
}
