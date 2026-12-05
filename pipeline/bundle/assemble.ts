// Step 2 of the bundle writer: each bundle file's rows from the stages that own them.
import type {
  BDistrict,
  BDistrictFallback,
  BElection,
  BElectorContest,
  BFilingTrack,
  BForm,
  BGeometry,
  BGivenNameAlias,
  BJurisdiction,
  BOffice,
  BOfficePower,
  BOfficeholder,
  BPerson,
  BPersonAlias,
  BPowerPhrases,
  BResult,
  BSearchSynonym,
  BZipCentroid,
} from '@citizenrun/shared';
import type { Fact } from '../lib/facts.ts';
import type { StageId, StageMeta } from '../lib/runner.ts';
import type { OfficeRefRow } from '../stages/shared/office-ref.ts';
import type { AssetRow, BundleInputs, StateInputs } from './inputs.ts';

/** The rows of the full-bundle files of revisions 0 to 2. */
export type AssembledRows = {
  jurisdictions: BJurisdiction[];
  districts: BDistrict[];
  district_fallbacks: BDistrictFallback[];
  offices: BOffice[];
  office_powers: BOfficePower[];
  elections: BElection[];
  filing_tracks: BFilingTrack[];
  results: BResult[];
  people: BPerson[];
  person_aliases: BPersonAlias[];
  officeholders: BOfficeholder[];
  given_name_aliases: BGivenNameAlias[];
  power_phrases: BPowerPhrases[];
  search_synonyms: BSearchSynonym[];
  forms: BForm[];
};

/** The files a full bundle carries, in BundleFileNameSchema's order; a writer emits those of its revision (filesOfRevision). */
export const FULL_FILES = [
  'jurisdictions',
  'districts',
  'district_fallbacks',
  'offices',
  'office_powers',
  'elections',
  'filing_tracks',
  'results',
  'people',
  'person_aliases',
  'officeholders',
  'given_name_aliases',
  'power_phrases',
  'search_synonyms',
  'forms',
] as const satisfies readonly (keyof AssembledRows)[];
export type FullFileName = (typeof FULL_FILES)[number];

/** The stage that wrote a row and when it finished, keyed `<table>|<source_key>`. */
export type OriginIndex = ReadonlyMap<
  string,
  { readonly origin: StageId; readonly finishedAt: string }
>;

export type AssembledState = {
  readonly state: string;
  readonly rows: AssembledRows;
  /** The facts whose rows exist in the state's rows. */
  readonly facts: readonly Fact[];
  readonly origins: OriginIndex;
  /** This step's counts for the coverage stats (`holder_office_missing`, `fact_row_missing`). */
  readonly counts: Readonly<Record<string, number>>;
};

export type Assembled = {
  readonly states: readonly AssembledState[];
  readonly givenNameAliases: readonly BGivenNameAlias[];
  /** The national lists of data/power-phrases.yaml and data/search-synonyms.yaml as bundle rows. */
  readonly powerPhrases: readonly BPowerPhrases[];
  readonly searchSynonyms: readonly BSearchSynonym[];
  /** Every geometry row of each state: stage 1, stage 2's floterial districts, co-ops and stage 4. */
  readonly geometry: ReadonlyMap<string, readonly BGeometry[]>;
  readonly zipCentroids: readonly BZipCentroid[];
  /** Every stage's office refs, keyed by slug. */
  readonly officeRefs: ReadonlyMap<string, OfficeRefRow>;
  /** Stage 9's asset rows that a kept person's photo names, by path, in byte order. */
  readonly assets: readonly AssetRow[];
  /** The elector contests of the nation's two offices with their results (B-elector_contests). */
  readonly electorContests: readonly BElectorContest[];
};

/** The coverage counters of the nation (PIPE-coverage-stats, `US`). */
export type ElectorCounts = {
  readonly nation_offices: number;
  readonly elector_contests: number;
  readonly elector_results: number;
  readonly elector_conflicts: number;
};

/**
 * Stage 2's elector contests with stage 7's results merged by `source_key` (B-elector_contests):
 * a result of a contest stage 2 wrote fills its popular and electoral figures, its certification,
 * source and check, and its `candidates` proof, and keeps stage 2's electors, allocation, ballot
 * access and election; a result of a contest stage 2 did not write (an election outside its
 * window) is kept as stage 7 wrote it. Sorted by key.
 */
export function mergeElectorContests(
  contests: readonly BElectorContest[],
  results: readonly BElectorContest[],
): { rows: BElectorContest[]; results: number; conflicts: number } {
  const byKey = new Map(contests.map((contest) => [contest.source_key, contest]));
  for (const result of results) {
    const known = byKey.get(result.source_key);
    if (known === undefined) {
      byKey.set(result.source_key, result);
      continue;
    }
    const candidates = result.field_meta['candidates'];
    byKey.set(result.source_key, {
      ...known,
      total_votes: result.total_votes,
      winner_votes: result.winner_votes,
      margin_votes: result.margin_votes,
      candidates: result.candidates,
      certified: result.certified,
      source_url: result.source_url,
      checked_at: result.checked_at,
      field_meta: candidates === undefined ? known.field_meta : { ...known.field_meta, candidates },
    });
  }
  const rows = [...byKey.values()].sort((a, b) => byteOrder(a.source_key, b.source_key));
  const conflicts = rows.filter(
    (row) => (row.field_meta['candidates']?.conflict ?? []).length > 0,
  ).length;
  return { rows, results: results.length, conflicts };
}

export function emptyRows(): AssembledRows {
  return {
    jurisdictions: [],
    districts: [],
    district_fallbacks: [],
    offices: [],
    office_powers: [],
    elections: [],
    filing_tracks: [],
    results: [],
    people: [],
    person_aliases: [],
    officeholders: [],
    given_name_aliases: [],
    power_phrases: [],
    search_synonyms: [],
    forms: [],
  };
}

/** Every state's rows in one set, with the national lists. */
export function combineRows(
  states: readonly { readonly rows: AssembledRows }[],
  givenNameAliases: readonly BGivenNameAlias[] = [],
  national: {
    readonly powerPhrases?: readonly BPowerPhrases[];
    readonly searchSynonyms?: readonly BSearchSynonym[];
  } = {},
): AssembledRows {
  const out = emptyRows();
  for (const { rows } of states) {
    for (const file of FULL_FILES) {
      (out[file] as unknown[]).push(...rows[file]);
    }
  }
  out.given_name_aliases.push(...givenNameAliases);
  out.power_phrases.push(...(national.powerPhrases ?? []));
  out.search_synonyms.push(...(national.searchSynonyms ?? []));
  return out;
}

function byteOrder(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'utf8'), Buffer.from(b, 'utf8'));
}

type Origins = Map<string, { origin: StageId; finishedAt: string }>;

function record<T extends { source_key: string }>(
  origins: Origins,
  table: string,
  rows: readonly T[],
  origin: StageId,
  meta: StageMeta | null,
): T[] {
  if (meta !== null) {
    for (const row of rows) {
      origins.set(`${table}|${row.source_key}`, { origin, finishedAt: meta.finished_at });
    }
  }
  return [...rows];
}

function assembleState(input: StateInputs): {
  state: AssembledState;
  geometry: BGeometry[];
  refs: OfficeRefRow[];
  assets: AssetRow[];
} {
  const origins: Origins = new Map();
  const counts = { holder_office_missing: 0, fact_row_missing: 0 };
  const { base, known, coops, expand, deadlines, people: s09 } = input;
  const rows = emptyRows();

  rows.jurisdictions = [
    ...record(origins, 'jurisdictions', base.jurisdictions, 's01-base', base.meta),
    ...record(origins, 'jurisdictions', coops.jurisdictions, 's02-coops', coops.meta),
    ...record(origins, 'jurisdictions', expand.jurisdictions, 's04-expand', expand.meta),
  ];
  rows.districts = [
    ...record(origins, 'districts', base.districts, 's01-base', base.meta),
    ...record(origins, 'districts', known.districts ?? [], 's02-known', known.meta),
    ...record(origins, 'districts', coops.districts, 's02-coops', coops.meta),
    ...record(origins, 'districts', expand.districts, 's04-expand', expand.meta),
  ];
  rows.district_fallbacks = [
    ...base.district_fallbacks,
    ...coops.district_fallbacks,
    ...expand.district_fallbacks,
  ];
  rows.offices = [
    ...record(origins, 'offices', known.offices, 's02-known', known.meta),
    ...record(origins, 'offices', coops.offices, 's02-coops', coops.meta),
    ...record(origins, 'offices', expand.offices, 's04-expand', expand.meta),
  ];
  rows.office_powers = [...known.office_powers, ...coops.office_powers, ...expand.office_powers];
  rows.elections = [
    ...record(origins, 'elections', known.elections, 's02-known', known.meta),
    ...record(origins, 'elections', expand.elections, 's04-expand', expand.meta),
  ];
  rows.filing_tracks = record(
    origins,
    'filing_tracks',
    deadlines.filing_tracks,
    's05-deadlines',
    deadlines.meta,
  );
  // Stage 7's results; the writer keeps those of offices in the bundle (PIPE-bundle-writer).
  rows.results = [...(input.results?.results ?? [])];
  // Stage 12's forms of the state, as its newest complete output wrote them (B-forms).
  rows.forms = [...(input.forms?.forms ?? [])];

  // People: stage 2's people, plus every stage 9 person a kept stage 9 holder names (statewide
  // holders and the `roster:` people of stage 6's rosters alike).
  const officeKeys = new Set(rows.offices.map((office) => office.source_key));
  const keptHolders = s09.officeholders.filter((holder) => officeKeys.has(holder.office_key));
  counts.holder_office_missing = s09.officeholders.length - keptHolders.length;
  const stage2People = [...known.people, ...coops.people];
  const members = new Set([
    ...stage2People.map((person) => person.source_key),
    ...keptHolders.map((holder) => holder.person_key),
  ]);
  const stage9People = new Map(
    s09.people
      .filter((person) => members.has(person.source_key))
      .map((person) => [person.source_key, person]),
  );
  rows.people = [
    ...stage2People.map((person) => stage9People.get(person.source_key) ?? person),
    ...[...stage9People.values()].filter(
      (person) => !stage2People.some((other) => other.source_key === person.source_key),
    ),
  ];
  rows.person_aliases = s09.person_aliases.filter((alias) => members.has(alias.person_key));
  rows.officeholders = [...known.officeholders, ...coops.officeholders, ...keptHolders];

  // Facts whose row is in the state's rows; the rest are counted and dropped.
  const keys = new Set<string>();
  for (const table of [
    'jurisdictions',
    'districts',
    'offices',
    'elections',
    'filing_tracks',
  ] as const) {
    for (const row of rows[table]) {
      keys.add(`${table}|${row.source_key}`);
    }
  }
  for (const holder of rows.officeholders) keys.add(`officeholders|${holder.source_key}`);
  for (const power of rows.office_powers) keys.add(`office_powers|${power.source_key}`);
  const facts: Fact[] = [];
  // Stage 6's office facts reach the merge as ordinary facts (PIPE-confidence ranks them).
  // Stage 7's cash facts on officeholders and stage 11's lean facts on districts likewise, and
  // stage 8's list facts on offices and officeholders (D-325).
  for (const fact of [
    ...coops.facts,
    ...deadlines.facts,
    ...(input.extractFacts ?? []),
    ...(input.money?.facts ?? []),
    ...(input.lean?.facts ?? []),
    ...(input.filings?.facts ?? []),
  ]) {
    if (keys.has(`${fact.table}|${fact.key}`)) {
      facts.push(fact);
    } else {
      counts.fact_row_missing += 1;
    }
  }

  const photos = new Set(
    rows.people.flatMap((person) => (person.photo === null ? [] : [person.photo.asset])),
  );
  return {
    state: { state: input.state, rows, facts, origins, counts },
    geometry: [...base.geometry, ...(known.geometry ?? []), ...coops.geometry, ...expand.geometry],
    refs: [...known.office_refs, ...coops.office_refs, ...expand.office_refs],
    assets: s09.assets.filter((asset) => photos.has(`../../${asset.path}`)),
  };
}

/** Builds every state's rows from its stage outputs; duplicate keys are kept for the integrity check. */
export function assemble(inputs: BundleInputs): Assembled {
  const states: AssembledState[] = [];
  const geometry = new Map<string, readonly BGeometry[]>();
  const officeRefs = new Map<string, OfficeRefRow>();
  const assets = new Map<string, AssetRow>();
  for (const input of inputs.states) {
    const built = assembleState(input);
    states.push(built.state);
    geometry.set(input.state, built.geometry);
    for (const ref of built.refs) {
      officeRefs.set(ref.slug, ref);
    }
    for (const asset of built.assets) {
      assets.set(asset.path, asset);
    }
  }
  // The nation (D-943) after the states, under `US`: its geometry is a file of its own, and a
  // person a state already carries (a holder who also sits in Congress) keeps that state's row.
  let electorContests: BElectorContest[] = [];
  const nation = inputs.nation ?? null;
  if (nation !== null) {
    const built = assembleState(nation);
    const statePeople = new Set(
      states.flatMap((state) => state.rows.people.map((person) => person.source_key)),
    );
    const merged = mergeElectorContests(nation.electorContests, nation.electorResults.rows);
    electorContests = merged.rows;
    const counts: ElectorCounts = {
      nation_offices: built.state.rows.offices.length,
      elector_contests: merged.rows.length,
      elector_results: merged.results,
      elector_conflicts: merged.conflicts,
    };
    states.push({
      ...built.state,
      rows: {
        ...built.state.rows,
        people: built.state.rows.people.filter((person) => !statePeople.has(person.source_key)),
      },
      counts: { ...built.state.counts, ...counts },
    });
    geometry.set(nation.state, built.geometry);
    for (const asset of built.assets) {
      assets.set(asset.path, asset);
    }
  }
  return {
    electorContests,
    states,
    givenNameAliases: [...inputs.givenNameAliases],
    powerPhrases: (inputs.powerPhrases ?? []).map((row) => ({
      source_key: row.power_id,
      power_id: row.power_id,
      phrases: [...row.phrases],
    })),
    searchSynonyms: (inputs.searchSynonyms ?? []).map((row) => ({
      source_key: row.term,
      term: row.term,
      expands_to: [...row.expands_to],
    })),
    geometry,
    zipCentroids: [...inputs.zipCentroids],
    officeRefs,
    assets: [...assets.keys()].sort(byteOrder).flatMap((path) => {
      const asset = assets.get(path);
      return asset === undefined ? [] : [asset];
    }),
  };
}
