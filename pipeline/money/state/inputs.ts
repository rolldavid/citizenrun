// The inputs of a state funding run (PIPE-money-state): the scope's covered persons, the nickname
// pairs and the scope's donor table. A local scope `<ST>-<LOCAL>` reads its state's stage outputs.
// Read-only; every rule over the rows read is `buildStatePersons`', which is pure. Names stay in
// memory and are never logged.
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BElectionSchema,
  BFilingSchema,
  BGivenNameAliasSchema,
  BJurisdictionSchema,
  BOfficeSchema,
  BOfficeholderSchema,
  BPersonSchema,
  BundlePointerSchema,
  nameKey,
  parseName,
} from '@citizenrun/shared';
import type {
  BElection,
  BFiling,
  BJurisdiction,
  BOffice,
  BOfficeholder,
  BPerson,
} from '@citizenrun/shared';
import type { z } from 'zod';
import { bucketKeys } from '../../lib/bucket.ts';
import { StateDonorsFileSchema } from '../../lib/data-files.ts';
import { parseDataFile } from '../../lib/data-files-yaml.ts';
import { readNdjsonGz } from '../../lib/ndjson.ts';
import {
  StageOutputMismatchError,
  StageOutputMissingError,
  readStageMeta,
} from '../../lib/runner.ts';
import type { RunContext, StageId } from '../../lib/runner.ts';
import { DataFileError } from '../../lib/yaml.ts';
import { metaFileName } from '../../filings/state-files.ts';
import { ElectRowSchema, S10_DERIVE_FILES } from '../../stages/derive/output.ts';
import type { ElectRow } from '../../stages/derive/output.ts';
import { nameTokens, readStageRows } from '../inputs.ts';
import { nicknameHit } from './join.ts';
import {
  MONEY_STATE_SCOPE_PATTERN,
  isLocalScope,
  loadLocalOfficeTypes,
  stateOfScope,
} from './local.ts';
import type { JurisdictionName } from './local.ts';
import type { Chamber, StateScopeEntry } from './types.ts';

export type StatePerson = {
  /**
   * openstates:<id> for a legislator; a statewide holder's key as s09-people writes it
   * (openstates:, wikidata: or roster:); filing:<filing key> for a filed candidate (F9).
   */
  readonly personKey: string;
  readonly role: 'officeholder' | 'candidate' | 'both';
  /** B-people name or the filing's raw name; read for the draft only. */
  readonly name: string;
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly officeKey: string;
  /** The person's chamber; null for a statewide person. */
  readonly chamber: Chamber | null;
  /**
   * The office's office_type_id. Every person the run reads carries it; it is optional only so a
   * person built by hand for a legislative seat stays valid.
   */
  readonly officeTypeId?: string;
  readonly district: number | null;
  /** '<office slug>|<election date>|<election kind>' for a filed candidate. */
  readonly raceKey: string | null;
  /** The matching B-elections source_key, null when none or several match. */
  readonly electionKey: string | null;
  /** The filing's election year. */
  readonly electionYear: number | null;
  /**
   * The office's jurisdiction key, set for a local person only: absent on a legislator or a
   * statewide person, so a person built by hand for a state seat stays valid.
   */
  readonly jurisdictionKey?: string | null;
  /** A local person's district or position label as the office carries it; null when none. */
  readonly localDistrict?: string | null;
  /** Optional source register person identifier when known for the person. */
  readonly registerId?: string | null;
};

type StageInput = 's02-known' | 's04-expand' | 's08-filings' | 's09-people';

/** The outputs that give a scope's local offices, holders, people and jurisdictions. */
type LocalStageInput =
  's01-base' | 's02-coops' | 's04-expand' | 's09-people' | 's09-local' | 's10-derive';

/** The local offices a scope entry covers: those of every jurisdiction of the state, or of the listed ones. */
export type LocalCoverage = { readonly jurisdictions: 'all' | readonly string[] };

// ---------------------------------------------------------------------------------------------
// The pure rules

/** The chamber of each office type a state scope covers (the state legislature). */
const COVERED_TYPES: Readonly<Record<string, Chamber>> = {
  'state-house': 'house',
  'state-senate': 'senate',
};

/**
 * The elected statewide office types a state scope covers when its scopes.yaml entry says
 * `statewide: true` (PIPE-money "Who is covered"). Data the run reads, never a test of a state.
 */
export const STATE_SCOPE_STATEWIDE_TYPES: readonly string[] = [
  'governor',
  'statewide-executive-other',
  'attorney-general',
  'secretary-of-state',
  'state-treasurer',
  'insurance-commissioner',
  'labor-commissioner',
  'utility-commission',
  'oil-gas-land-commission',
  'state-education-board',
  'state-appellate-judge',
];

const STATEWIDE_TYPES: ReadonlySet<string> = new Set(STATE_SCOPE_STATEWIDE_TYPES);

/** A state legislative district's GEOID: the state FIPS code and the label padded to three characters. */
const DISTRICT_KEY = /^tiger:sld[lu]:\d{2}(\d{3})$/u;

const NOT_RUNNING: ReadonlySet<string> = new Set(['withdrawn', 'disqualified']);

type CoveredOffice = {
  readonly chamber: Chamber | null;
  readonly district: number | null;
  readonly officeTypeId: string;
  /** Set for a local office: its jurisdiction and its district or position label. */
  readonly local?: { readonly jurisdictionKey: string; readonly district: string | null };
};

/**
 * A by-district local office's seat label: the last part of its ward or parent-fallback district
 * key (`district-2`, `position-3`); null for an office on its jurisdiction's own district.
 */
export function localSeatLabel(districtKey: string): string | null {
  if (!districtKey.startsWith('ward:') && !districtKey.startsWith('parent_fallback:')) {
    return null;
  }
  const last = districtKey.slice(districtKey.lastIndexOf(':') + 1);
  return last === '' || last === 'all' ? null : last;
}

/** The local fields of a person of `office`; none for a state office. */
function localFields(
  office: CoveredOffice,
): Pick<StatePerson, 'jurisdictionKey' | 'localDistrict'> {
  return office.local === undefined
    ? {}
    : { jurisdictionKey: office.local.jurisdictionKey, localDistrict: office.local.district };
}

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sameTokens(a: readonly string[], b: readonly string[]): boolean {
  return a.length > 0 && a.length === b.length && a.every((token, i) => token === b[i]);
}

/** A filing's names agree with an officeholder's: every family-name token equal, and the given names by name key or a nickname. */
function namesAgree(
  holder: { firstName: string | null; lastName: string | null },
  filing: BFiling,
  pairs: ReadonlySet<string>,
): boolean {
  if (!sameTokens(nameTokens(holder.lastName ?? ''), nameTokens(filing.raw.last_name ?? ''))) {
    return false;
  }
  const a = holder.firstName === null ? null : nameKey(holder.firstName, null);
  const b = filing.raw.first_name === null ? null : nameKey(filing.raw.first_name, null);
  if (a !== null && a === b) {
    return true;
  }
  const filingNickname = parseName(filing.raw.name).nickname;
  return nicknameHit(holder.firstName, filing.raw.first_name, null, filingNickname, pairs);
}

/**
 * The current holders of the covered offices who have a people row, keyed by person key; the first
 * row of a person wins. When `linkedPersonKeys` is given, departing holders (`until` set) who hold
 * a reviewed link are preserved after current holders so their history is not dropped on turnover.
 */
function addHolders(
  holders: Map<string, StatePerson>,
  covered: ReadonlyMap<string, CoveredOffice>,
  officeholders: readonly BOfficeholder[],
  people: readonly BPerson[],
  linkedPersonKeys?: ReadonlySet<string>,
): void {
  const byKey = new Map(people.map((person) => [person.source_key, person]));
  const sorted = [...officeholders].sort((a, b) => byteOrder(a.source_key, b.source_key));
  const addRow = (row: BOfficeholder): void => {
    const office = covered.get(row.office_key);
    const person = byKey.get(row.person_key);
    if (office === undefined || person === undefined || holders.has(row.person_key)) {
      return;
    }
    holders.set(row.person_key, {
      personKey: row.person_key,
      role: 'officeholder',
      name: person.name,
      firstName: person.first_name,
      lastName: person.last_name,
      officeKey: row.office_key,
      chamber: office.chamber,
      officeTypeId: office.officeTypeId,
      district: office.district,
      raceKey: null,
      electionKey: null,
      electionYear: null,
      ...localFields(office),
    });
  };
  for (const row of sorted) {
    if (row.until === null) {
      addRow(row);
    }
  }
  if (linkedPersonKeys !== undefined && linkedPersonKeys.size > 0) {
    for (const row of sorted) {
      if (row.until !== null && linkedPersonKeys.has(row.person_key)) {
        addRow(row);
      }
    }
  }
}

/** True when an elect's parsed name agrees with an existing holder's name. */
function electMatchesHolder(
  holder: { firstName: string | null; lastName: string | null },
  elect: { first: string | null; last: string | null; nickname: string | null },
  pairs: ReadonlySet<string>,
): boolean {
  if (!sameTokens(nameTokens(holder.lastName ?? ''), nameTokens(elect.last ?? ''))) {
    return false;
  }
  const a = holder.firstName === null ? null : nameKey(holder.firstName, null);
  const b = elect.first === null ? null : nameKey(elect.first, null);
  if (a !== null && a === b) {
    return true;
  }
  return nicknameHit(holder.firstName, elect.first, null, elect.nickname, pairs);
}

/**
 * The scope's covered persons from rows already read; sorted by person key. The legislature's
 * offices, holders and people come from stage 2 (none with `legislature: false`, a local scope's);
 * with `statewide`, the statewide offices of `statewideOffices` (stage 4) and their holders and
 * people from stage 9 are covered too; with `local`, the offices of `localOffices` whose type is
 * one of `localTypes` and whose jurisdiction is listed (`all`: any but the state's own), their
 * current holders among `localHolders` and their people among `localPeople`.
 */
export function buildStatePersons(input: {
  state: string;
  today: string;
  offices: readonly BOffice[];
  officeholders: readonly BOfficeholder[];
  people: readonly BPerson[];
  filings: readonly BFiling[];
  elections: readonly BElection[];
  pairs: ReadonlySet<string>;
  statewide?: boolean;
  statewideOffices?: readonly BOffice[];
  statewideHolders?: readonly BOfficeholder[];
  statewidePeople?: readonly BPerson[];
  legislature?: boolean;
  local?: LocalCoverage | null;
  localTypes?: ReadonlySet<string>;
  localOffices?: readonly BOffice[];
  localHolders?: readonly BOfficeholder[];
  localPeople?: readonly BPerson[];
  /** Certified general winners whose terms have not yet begun (from `s10-derive/elects`). */
  elects?: readonly ElectRow[];
  /** Person keys with reviewed links; departing holders in this set are preserved. */
  linkedPersonKeys?: ReadonlySet<string>;
}): StatePerson[] {
  const jurisdiction = `state:${input.state}`;
  const legislature = new Map<string, CoveredOffice>();
  for (const office of input.legislature === false ? [] : input.offices) {
    const chamber = COVERED_TYPES[office.office_type_id];
    if (chamber === undefined || office.jurisdiction_key !== jurisdiction) {
      continue;
    }
    const digits = DISTRICT_KEY.exec(office.district_key)?.[1];
    legislature.set(office.slug, {
      chamber,
      district: digits === undefined ? null : Number(digits),
      officeTypeId: office.office_type_id,
    });
  }
  const statewide = new Map<string, CoveredOffice>();
  if (input.statewide === true) {
    for (const office of [...input.offices, ...(input.statewideOffices ?? [])]) {
      if (
        !STATEWIDE_TYPES.has(office.office_type_id) ||
        office.jurisdiction_key !== jurisdiction ||
        legislature.has(office.slug) ||
        statewide.has(office.slug)
      ) {
        continue;
      }
      statewide.set(office.slug, {
        chamber: null,
        district: null,
        officeTypeId: office.office_type_id,
      });
    }
  }
  const local = new Map<string, CoveredOffice>();
  const coverage = input.local ?? null;
  if (coverage !== null) {
    const listed =
      coverage.jurisdictions === 'all' ? null : new Set<string>(coverage.jurisdictions);
    const types = input.localTypes ?? new Set<string>();
    for (const office of input.localOffices ?? []) {
      if (
        !types.has(office.office_type_id) ||
        office.jurisdiction_key === jurisdiction ||
        (listed !== null && !listed.has(office.jurisdiction_key)) ||
        legislature.has(office.slug) ||
        statewide.has(office.slug) ||
        local.has(office.slug)
      ) {
        continue;
      }
      local.set(office.slug, {
        chamber: null,
        district: null,
        officeTypeId: office.office_type_id,
        local: {
          jurisdictionKey: office.jurisdiction_key,
          district: localSeatLabel(office.district_key),
        },
      });
    }
  }
  const covered = new Map<string, CoveredOffice>([...legislature, ...statewide, ...local]);

  // Officeholders: the current holders of a covered office who have a people row, plus any
  // departing holder carrying a reviewed link.
  const holders = new Map<string, StatePerson>();
  addHolders(holders, legislature, input.officeholders, input.people, input.linkedPersonKeys);
  addHolders(
    holders,
    statewide,
    input.statewideHolders ?? [],
    input.statewidePeople ?? [],
    input.linkedPersonKeys,
  );
  addHolders(
    holders,
    local,
    input.localHolders ?? [],
    input.localPeople ?? [],
    input.linkedPersonKeys,
  );

  // Filed candidates: running, for a covered office, in an election on or after today. The
  // earliest election first, so an officeholder who filed twice takes the nearest race.
  const filings = input.filings
    .filter(
      (f) =>
        f.office_hint !== null &&
        covered.has(f.office_hint) &&
        !NOT_RUNNING.has(f.raw.status) &&
        f.raw.election_date >= input.today,
    )
    .sort(
      (a, b) =>
        byteOrder(a.raw.election_date, b.raw.election_date) ||
        byteOrder(a.filing_key, b.filing_key),
    );
  const persons = new Map<string, StatePerson>(holders);
  const merged = new Set<string>();
  for (const filing of filings) {
    const officeKey = filing.office_hint ?? '';
    const office = covered.get(officeKey);
    if (office === undefined) {
      continue;
    }
    const date = filing.raw.election_date;
    const matches = input.elections.filter(
      (e) =>
        e.office_key === officeKey &&
        e.election_date === date &&
        e.kind === filing.election_kind &&
        (e.party === null || e.party === filing.raw.party),
    );
    const race = {
      raceKey: `${officeKey}|${date}|${filing.election_kind}`,
      electionKey: matches.length === 1 ? (matches[0]?.source_key ?? null) : null,
      electionYear: Number(date.slice(0, 4)),
    };
    const holder = [...holders.values()].find(
      (h) => h.officeKey === officeKey && namesAgree(h, filing, input.pairs),
    );
    if (holder !== undefined) {
      if (!merged.has(holder.personKey)) {
        merged.add(holder.personKey);
        persons.set(holder.personKey, { ...holder, role: 'both', ...race });
      }
      continue;
    }
    const personKey = `filing:${filing.filing_key}`;
    persons.set(personKey, {
      personKey,
      role: 'candidate',
      name: filing.raw.name,
      firstName: filing.raw.first_name,
      lastName: filing.raw.last_name,
      officeKey,
      chamber: office.chamber,
      officeTypeId: office.officeTypeId,
      district: office.district,
      ...race,
      ...localFields(office),
    });
  }

  // Certified general winners whose terms have not yet begun: added so newly elected officials can
  // be drafted and linked before taking office, skipping incumbents already represented.
  const sortedElects = [...(input.elects ?? [])].sort(
    (a, b) => byteOrder(a.person_key, b.person_key) || byteOrder(a.office_key, b.office_key),
  );
  for (const elect of sortedElects) {
    const office = covered.get(elect.office_key);
    if (office === undefined || persons.has(elect.person_key)) {
      continue;
    }
    const parsed = parseName(elect.name, 'auto');
    const sameHolder = [...holders.values()].some(
      (h) => h.officeKey === elect.office_key && electMatchesHolder(h, parsed, input.pairs),
    );
    if (sameHolder) {
      continue;
    }
    persons.set(elect.person_key, {
      personKey: elect.person_key,
      role: 'candidate',
      name: elect.name,
      firstName: parsed.first,
      lastName: parsed.last,
      officeKey: elect.office_key,
      chamber: office.chamber,
      officeTypeId: office.officeTypeId,
      district: office.district,
      raceKey: null,
      electionKey: null,
      electionYear: Number(elect.election_date.slice(0, 4)),
      ...localFields(office),
    });
  }
  return [...persons.values()].sort((a, b) => byteOrder(a.personKey, b.personKey));
}

// ---------------------------------------------------------------------------------------------
// Reading

/** Every row of one complete stage file, or null when the output is missing or does not match. */
async function stageFile<T>(
  ctx: RunContext,
  stage: StageId,
  state: string,
  file: string,
  schema: z.ZodType<T>,
): Promise<T[] | null> {
  const rows: T[] = [];
  try {
    for await (const row of readStageRows(ctx, stage, state, file, schema)) {
      rows.push(row);
    }
  } catch (error) {
    if (error instanceof StageOutputMismatchError || error instanceof StageOutputMissingError) {
      return null;
    }
    throw error;
  }
  return rows;
}

/** The files of one stage's complete output, all or nothing. */
async function stageFiles<T extends Record<string, unknown[]>>(
  ctx: RunContext,
  stage: StageId,
  state: string,
  read: () => Promise<{ [K in keyof T]: T[K] | null }>,
): Promise<T | null> {
  if ((await readStageMeta(ctx.bucket, stage, state)) === null) {
    return null;
  }
  const files = await read();
  return Object.values(files).some((rows) => rows === null) ? null : (files as T);
}

/**
 * Every row of one file of a stage's output: null when the stage has no output for the state (or
 * one that does not match), none when its output lists no such file.
 */
async function optionalFile<T>(
  ctx: RunContext,
  stage: StageId,
  state: string,
  file: string,
  schema: z.ZodType<T>,
): Promise<T[] | null> {
  const meta = await readStageMeta(ctx.bucket, stage, state);
  if (meta === null) {
    return null;
  }
  if (!meta.files.some((entry) => entry.name === file)) {
    return [];
  }
  return stageFile(ctx, stage, state, file, schema);
}

/** The local reads of `loadStatePersons`, with the outputs that had none. */
type LocalRows = {
  offices: BOffice[];
  holders: BOfficeholder[];
  people: BPerson[];
  jurisdictions: BJurisdiction[];
  missing: LocalStageInput[];
};

/**
 * The outputs that write B-offices (stages 2, 2 co-ops and 4), B-officeholders and B-people
 * (stages 2, 2 co-ops, 9, 9 local and 10), and B-jurisdictions (stages 1, 2 co-ops and 4), as the
 * bundle writer reads them; stage 2's, 4's and 9's own files come from the caller's reads.
 */
async function loadLocalRows(
  ctx: RunContext,
  state: string,
  read: {
    known: { offices: BOffice[]; officeholders: BOfficeholder[]; people: BPerson[] } | null;
    expandOffices: BOffice[] | null;
    people: { officeholders: BOfficeholder[]; people: BPerson[] } | null;
    localStage: { officeholders: BOfficeholder[] | null; people: BPerson[] | null };
    deriveStage: { officeholders: BOfficeholder[] | null; people: BPerson[] | null };
  },
): Promise<LocalRows> {
  const missing = new Set<LocalStageInput>();
  const take = <T>(stage: LocalStageInput, rows: T[] | null): T[] => {
    if (rows === null) {
      missing.add(stage);
      return [];
    }
    return rows;
  };
  const coops = {
    offices: take(
      's02-coops',
      await optionalFile(ctx, 's02-coops', state, 'offices', BOfficeSchema),
    ),
    officeholders: take(
      's02-coops',
      await optionalFile(ctx, 's02-coops', state, 'officeholders', BOfficeholderSchema),
    ),
    people: take('s02-coops', await optionalFile(ctx, 's02-coops', state, 'people', BPersonSchema)),
    jurisdictions: take(
      's02-coops',
      await optionalFile(ctx, 's02-coops', state, 'jurisdictions', BJurisdictionSchema),
    ),
  };
  const local = {
    officeholders: take('s09-local', read.localStage.officeholders),
    people: take('s09-local', read.localStage.people),
  };
  const derive = {
    officeholders: take('s10-derive', read.deriveStage.officeholders),
    people: take('s10-derive', read.deriveStage.people),
  };
  const base = take(
    's01-base',
    await optionalFile(ctx, 's01-base', state, 'jurisdictions', BJurisdictionSchema),
  );
  const expandJurisdictions = take(
    's04-expand',
    await optionalFile(ctx, 's04-expand', state, 'jurisdictions', BJurisdictionSchema),
  );
  const expandOffices = take('s04-expand', read.expandOffices);
  const people = take('s09-people', read.people === null ? null : [read.people]);
  return {
    offices: [...(read.known?.offices ?? []), ...coops.offices, ...expandOffices],
    holders: [
      ...(read.known?.officeholders ?? []),
      ...coops.officeholders,
      ...people.flatMap((rows) => rows.officeholders),
      ...local.officeholders,
      ...derive.officeholders,
    ],
    people: [
      ...(read.known?.people ?? []),
      ...coops.people,
      ...people.flatMap((rows) => rows.people),
      ...local.people,
      ...derive.people,
    ],
    jurisdictions: [...base, ...coops.jurisdictions, ...expandJurisdictions],
    missing: [...missing].sort(),
  };
}

/**
 * The state's jurisdictions a filed jurisdiction name is resolved among: every B-jurisdictions row
 * of the state but `state:<ST>`, each key once, with its kind.
 */
function stateJurisdictions(state: string, rows: readonly BJurisdiction[]): JurisdictionName[] {
  const own = `state:${state}`;
  const seen = new Set<string>();
  const out: JurisdictionName[] = [];
  for (const row of rows) {
    if (row.state !== state || row.source_key === own || seen.has(row.source_key)) {
      continue;
    }
    seen.add(row.source_key);
    out.push({
      source_key: row.source_key,
      name: row.name,
      kind: row.kind,
      ...(row.population !== null ? { population: row.population } : {}),
    });
  }
  return out.sort((a, b) => byteOrder(a.source_key, b.source_key));
}

/**
 * The state's covered persons from stages 2, 4 and 8, and with `statewide` stage 9's statewide
 * holders; a stage with no complete output is listed in `missing`. Stage 9 is read only when the
 * state's scope entry says `statewide: true` or has `local`. With `local`, the local offices of
 * `localTypes` in the listed jurisdictions and their holders are covered too, from every output
 * that writes them (an output with none is listed in `localMissing`), and `jurisdictions` holds
 * the state's jurisdictions (both given with `local` only); `legislature: false` (a local scope) covers no legislative seat.
 */
export async function loadStatePersons(
  ctx: RunContext,
  state: string,
  opts: {
    readonly statewide?: boolean;
    readonly legislature?: boolean;
    readonly local?: LocalCoverage | null;
    readonly localTypes?: ReadonlySet<string>;
    readonly linkedPersonKeys?: ReadonlySet<string>;
  } = {},
): Promise<{
  persons: StatePerson[];
  missing: readonly StageInput[];
  /** With `local` only: the local outputs that had none. */
  localMissing?: readonly LocalStageInput[];
  /** With `local` only: the state's jurisdictions, for the filed jurisdiction names. */
  jurisdictions?: readonly JurisdictionName[];
}> {
  const statewide = opts.statewide === true;
  const coverage = opts.local ?? null;
  const missing: StageInput[] = [];
  const known = await stageFiles<{
    offices: BOffice[];
    officeholders: BOfficeholder[];
    people: BPerson[];
  }>(ctx, 's02-known', state, async () => ({
    offices: await stageFile(ctx, 's02-known', state, 'offices', BOfficeSchema),
    officeholders: await stageFile(ctx, 's02-known', state, 'officeholders', BOfficeholderSchema),
    people: await stageFile(ctx, 's02-known', state, 'people', BPersonSchema),
  }));
  if (known === null) {
    missing.push('s02-known');
  }
  const expand = await stageFiles<{ elections: BElection[]; offices: BOffice[] }>(
    ctx,
    's04-expand',
    state,
    async () => ({
      elections: await stageFile(ctx, 's04-expand', state, 'elections', BElectionSchema),
      // The statewide and local offices; the legislature's come from stage 2.
      offices:
        statewide || coverage !== null
          ? await stageFile(ctx, 's04-expand', state, 'offices', BOfficeSchema)
          : [],
    }),
  );
  if (expand === null) {
    missing.push('s04-expand');
  }
  const filings = await loadStateFilings(ctx, state);
  if (filings === null) {
    missing.push('s08-filings');
  }
  let holders: { officeholders: BOfficeholder[]; people: BPerson[] } | null = null;
  if (statewide || coverage !== null) {
    holders = await stageFiles<{ officeholders: BOfficeholder[]; people: BPerson[] }>(
      ctx,
      's09-people',
      state,
      async () => ({
        officeholders: await stageFile(
          ctx,
          's09-people',
          state,
          'officeholders',
          BOfficeholderSchema,
        ),
        people: await stageFile(ctx, 's09-people', state, 'people', BPersonSchema),
      }),
    );
    if (holders === null && statewide) {
      missing.push('s09-people');
    }
  }
  // Read optional local roster and derived certified-winner outputs for statewide, legislative,
  // and local offices.
  const localStage =
    statewide || coverage !== null
      ? {
          officeholders: await optionalFile(
            ctx,
            's09-local',
            state,
            'officeholders',
            BOfficeholderSchema,
          ),
          people: await optionalFile(ctx, 's09-local', state, 'people', BPersonSchema),
        }
      : { officeholders: null, people: null };
  const deriveStage = {
    officeholders: await optionalFile(
      ctx,
      's10-derive',
      state,
      S10_DERIVE_FILES.officeholders,
      BOfficeholderSchema,
    ),
    people: await optionalFile(ctx, 's10-derive', state, S10_DERIVE_FILES.people, BPersonSchema),
    elects: await optionalFile(ctx, 's10-derive', state, S10_DERIVE_FILES.elects, ElectRowSchema),
  };
  const localRows =
    coverage === null
      ? null
      : await loadLocalRows(ctx, state, {
          known,
          expandOffices: expand?.offices ?? null,
          people: holders,
          localStage,
          deriveStage,
        });
  const { pairs } = await loadNicknamePairs(ctx);
  const persons = buildStatePersons({
    state,
    today: ctx.today,
    offices: known?.offices ?? [],
    officeholders: [...(known?.officeholders ?? []), ...(deriveStage.officeholders ?? [])],
    people: [...(known?.people ?? []), ...(deriveStage.people ?? [])],
    filings: filings ?? [],
    elections: expand?.elections ?? [],
    pairs,
    statewide,
    statewideOffices: statewide ? [...(known?.offices ?? []), ...(expand?.offices ?? [])] : [],
    statewideHolders: statewide
      ? [
          ...(known?.officeholders ?? []),
          ...(holders?.officeholders ?? []),
          ...(localStage.officeholders ?? []),
          ...(deriveStage.officeholders ?? []),
        ]
      : [],
    statewidePeople: statewide
      ? [
          ...(known?.people ?? []),
          ...(holders?.people ?? []),
          ...(localStage.people ?? []),
          ...(deriveStage.people ?? []),
        ]
      : [],
    legislature: opts.legislature !== false,
    local: coverage,
    localTypes: opts.localTypes ?? new Set(),
    localOffices: localRows?.offices ?? [],
    localHolders: localRows?.holders ?? [],
    localPeople: localRows?.people ?? [],
    elects: deriveStage.elects ?? [],
    ...(opts.linkedPersonKeys === undefined ? {} : { linkedPersonKeys: opts.linkedPersonKeys }),
  });
  if (statewide) {
    const statewideCount = persons.filter(
      (p) => p.chamber === null && (p.jurisdictionKey === undefined || p.jurisdictionKey === null),
    ).length;
    ctx.log.info('money_state.statewide_persons', { state, count: statewideCount });
  }
  return {
    persons,
    missing,
    ...(localRows === null
      ? {}
      : {
          localMissing: localRows.missing,
          jurisdictions: stateJurisdictions(state, localRows.jurisdictions),
        }),
  };
}

/**
 * A scope's covered persons (`loadStatePersons` over the scope's state): a state scope's
 * legislature, its statewide offices with `statewide`, and the local offices of its entry's
 * `local`; a local scope's local offices only. The office types' levels are read from
 * `<repoRoot>/data/office-types.yaml` only when the entry has `local`.
 */
export function loadScopePersons(
  ctx: RunContext,
  scope: string,
  entry: Pick<StateScopeEntry, 'statewide' | 'local'>,
  repoRoot: string,
  extra: { readonly linkedPersonKeys?: ReadonlySet<string> } = {},
): ReturnType<typeof loadStatePersons> {
  const local = entry.local ?? null;
  return loadStatePersons(ctx, stateOfScope(scope), {
    statewide: entry.statewide === true,
    legislature: !isLocalScope(scope),
    local,
    ...(local === null ? {} : { localTypes: loadLocalOfficeTypes(repoRoot) }),
    ...(extra.linkedPersonKeys === undefined ? {} : { linkedPersonKeys: extra.linkedPersonKeys }),
  });
}

/** Every per-source rows file of the state's stage 8 output, in source order; never a facts file. */
async function loadStateFilings(ctx: RunContext, state: string): Promise<BFiling[] | null> {
  const meta = await readStageMeta(ctx.bucket, 's08-filings', state);
  if (meta === null) {
    return null;
  }
  // A source's rows file is named by the source id alone; its facts and snapshot files carry a suffix.
  const files = meta.files
    .map((file) => file.name)
    .filter((name) => !name.endsWith('_facts') && !name.endsWith('_snapshot'))
    .filter(
      (name) =>
        /^[a-z0-9_]+$/u.test(name) && metaFileName(name.replaceAll('_', '-'), 'rows') === name,
    );
  const out: BFiling[] = [];
  for (const file of files) {
    const rows = await stageFile(ctx, 's08-filings', state, file, BFilingSchema);
    if (rows === null) {
      return null;
    }
    out.push(...rows);
  }
  return out;
}

const ALIASES_FILE = 'given_name_aliases.ndjson.gz';

/** `<canonical>|<alias>` of the newest published full bundle's given-name aliases (L-nickname-hit). */
export async function loadNicknamePairs(
  ctx: RunContext,
): Promise<{ pairs: ReadonlySet<string>; found: boolean }> {
  const pointer = await ctx.bucket.readIndexFile(bucketKeys.pointer('full'), BundlePointerSchema);
  if (pointer === null) {
    return { pairs: new Set(), found: false };
  }
  const found = await ctx.bucket.getStream(bucketKeys.bundleFile(pointer.version, ALIASES_FILE));
  if (found === null) {
    return { pairs: new Set(), found: false };
  }
  const pairs = new Set<string>();
  for await (const row of readNdjsonGz(found.body, BGivenNameAliasSchema)) {
    pairs.add(`${row.canonical}|${row.alias}`);
  }
  return { pairs, found: true };
}

export type StateDonorTable = {
  readonly state: string;
  readonly reviewedOn: string | null;
  readonly sha256: string;
  readonly donors: readonly {
    readonly key: string;
    readonly name: string;
    readonly spellings: readonly string[];
    readonly decidedOn: string | null;
    /** The reviewed scheme code (DATA-funding-state-donors); absent or null when the entry has none. */
    readonly category?: string | null;
  }[];
};

/**
 * `data/funding/states/<scope>/donors.yaml` (DATA-funding-state-donors) of a state or local scope,
 * or null when the file does not exist.
 */
export function loadStateDonorTable(repoRoot: string, state: string): StateDonorTable | null {
  if (!MONEY_STATE_SCOPE_PATTERN.test(state)) {
    throw new RangeError('not a state or local money scope');
  }
  const code = state;
  const path = join(repoRoot, 'data', 'funding', 'states', code, 'donors.yaml');
  if (!existsSync(path)) {
    return null;
  }
  const bytes = readFileSync(path);
  const file = parseDataFile(bytes.toString('utf8'), path, StateDonorsFileSchema);
  if (file.state !== code) {
    throw new DataFileError([
      `data/funding/states/${code}/donors.yaml: state: not the folder's state`,
    ]);
  }
  return {
    state: file.state,
    reviewedOn: file.reviewed_on,
    sha256: createHash('sha256').update(bytes).digest('hex'),
    donors: file.donors.map((donor) => ({
      key: donor.key,
      name: donor.name,
      spellings: [...donor.spellings],
      decidedOn: donor.decided_on,
      category: donor.category ?? null,
    })),
  };
}
