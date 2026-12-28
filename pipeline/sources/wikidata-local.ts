// Current and past holders of local mayor and county executive positions from Wikidata, keyed to
// the Census unit by the place's or county's FIPS identifier (D-315): one SPARQL query a state for
// the current holders and one for the statements that ended on or after 2017-01-01 (D-1024).
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';
import {
  WIKIDATA_SPARQL,
  WikidataQueryError,
  addStatementBinding,
  dayOf,
  pastStatementClauses,
  sparqlAnswer,
  statementDays,
  statementId,
  statementReference,
  statementSpan,
} from './wikidata.ts';
import type { StatementDays } from './wikidata.ts';

export { WikidataQueryError };

export const SOURCE_IDS = ['wikidata'] as const;

/** The class of mayor positions (D-315). */
export const MAYOR_CLASS = 'Q30185';
/** The class of county executive positions (D-315). */
export const COUNTY_EXECUTIVE_CLASS = 'Q2998914';
/** FIPS 55-3: a place's state and place code, seven digits, sometimes written `SS-PPPPP` (D-315). */
export const PLACE_FIPS_PROPERTY = 'P774';
/** FIPS 6-4: a county's state and county code, five digits (D-315). */
export const COUNTY_FIPS_PROPERTY = 'P882';

export type LocalPositionHolder = {
  readonly unitFips: string;
  readonly unitKind: 'place' | 'county';
  readonly positionQid: string;
  readonly role: 'mayor' | 'county_executive';
  readonly personQid: string;
  readonly label: string;
  /**
   * The `P580` start time when Wikidata gives it to the day, as `YYYY-MM-DD`; otherwise null. A
   * past holding always has one.
   */
  readonly start: string | null;
  /** The `P582` end time of a past holding, to the day; null for a current holder. */
  readonly end: string | null;
  /** A past holding's own reference (`statementReference`); null for a current holder or none. */
  readonly reference: string | null;
  /** The person's `P18` Commons file name (without `File:`), or null (always null when past). */
  readonly photoFile: string | null;
  /** True when picked as the sole recent starter on a position with older un-ended holders. */
  readonly lowConfidence?: true;
};

/** A state FIPS code that is not two digits; refused before any request. */
export class WikidataStateFipsError extends Error {
  override readonly name = 'WikidataStateFipsError';

  constructor() {
    super('a state FIPS code is two digits');
  }
}

const STATE_FIPS = /^\d{2}$/;
const QID = /^Q\d+$/;
const ENTITY = /^https?:\/\/www\.wikidata\.org\/entity\/(Q\d+)$/;
const FILE_PATH = /^https?:\/\/commons\.wikimedia\.org\/wiki\/Special:FilePath\/(.+)$/;
const PLACE_CODE = /^\d{7}$/;
const COUNTY_CODE = /^\d{5}$/;
/** Window (years) within which a single newest start date rescues a position with older un-ended holders. */
const RECENT_START_YEARS = 6;

function recentStartCutoff(today: string): string {
  const year = Number.parseInt(today.slice(0, 4), 10);
  if (!Number.isFinite(year)) return today;
  return `${String(year - RECENT_START_YEARS)}${today.slice(4)}`;
}

/**
 * When a single-seat position has multiple un-ended holders, returns the unique holder whose
 * start date lies within `[cutoff, today]` if all others have an older start date or none.
 * Returns null whenever zero or multiple holders fall in the recent window.
 */
function pickSingleRecentHolder<T extends { readonly start: string | null }>(
  candidates: readonly T[],
  today: string,
): T | null {
  const cutoff = recentStartCutoff(today);
  const recent = candidates.filter(
    (item) => item.start !== null && item.start >= cutoff && item.start <= today,
  );
  if (recent.length !== 1) return null;
  const [only] = recent;
  if (only === undefined) return null;
  const othersOlderOrUndated = candidates.every(
    (item) => item === only || item.start === null || item.start < cutoff,
  );
  return othersOlderOrUndated ? only : null;
}

/** Test the two-digit prefix before normalizing the place code. Only traverse the position
 * class hierarchy for items actually held, keeping the full code and statement tests. */
function unitPositionClauses(stateFips: string): readonly string[] {
  return [
    '  hint:Query hint:optimizer "None" .',
    '  {',
    `    ?unit wdt:${PLACE_FIPS_PROPERTY} ?raw . FILTER(STRSTARTS(?raw, "${stateFips}")) BIND("place" AS ?kind) BIND(REPLACE(?raw, "-", "") AS ?code)`,
    `    FILTER(REGEX(?code, "^${stateFips}[0-9]{5}$"))`,
    '  } UNION {',
    `    ?unit wdt:${COUNTY_FIPS_PROPERTY} ?raw . FILTER(STRSTARTS(?raw, "${stateFips}")) BIND("county" AS ?kind) BIND(?raw AS ?code)`,
    `    FILTER(REGEX(?code, "^${stateFips}[0-9]{3}$"))`,
    '  }',
    '  ?position wdt:P1001 ?unit .',
    '  ?st ps:P39 ?position .',
    '  ?person p:P39 ?st .',
    '  {',
    `    ?position wdt:P279* wd:${MAYOR_CLASS} . hint:Prior hint:gearing "forward" . BIND("mayor" AS ?role)`,
    '  } UNION {',
    `    ?position wdt:P279* wd:${COUNTY_EXECUTIVE_CLASS} . hint:Prior hint:gearing "forward" . BIND("county_executive" AS ?role)`,
    '  }',
  ];
}

/**
 * The SPARQL text for the current holders of every mayor and county executive position whose
 * `P1001` is a place or county of the state `stateFips` (validated by the caller). The unit is read
 * first and the class closure is walked upward from each position (forward gearing, no reordering),
 * which keeps one state's query inside the fetcher's header timeout. A statement with an end time,
 * a deprecated statement, a holder who has died and a start after the query time are not current.
 */
export function localHoldersQuery(stateFips: string): string {
  if (!STATE_FIPS.test(stateFips)) {
    throw new WikidataStateFipsError();
  }
  return [
    'SELECT ?unit ?kind ?code ?position ?role ?person ?personLabel ?start ?startPrecision ?image WHERE {',
    ...unitPositionClauses(stateFips),
    '  ?st wikibase:rank ?rank .',
    '  FILTER(?rank != wikibase:DeprecatedRank)',
    '  FILTER NOT EXISTS { ?st pq:P582 ?end }',
    '  FILTER NOT EXISTS { ?person wdt:P570 ?died }',
    '  OPTIONAL { ?st pqv:P580 ?startValue . ?startValue wikibase:timeValue ?start ; wikibase:timePrecision ?startPrecision . }',
    '  FILTER(!BOUND(?start) || ?start <= NOW())',
    '  OPTIONAL { ?person wdt:P18 ?image }',
    '  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". }',
    '}',
  ].join('\n');
}

/** The request URL of one state's query. */
export function localHoldersUrl(stateFips: string): string {
  return `${WIKIDATA_SPARQL}?format=json&query=${encodeURIComponent(localHoldersQuery(stateFips))}`;
}

/**
 * The SPARQL text for the past holdings of the same positions as `localHoldersQuery`: every
 * statement that is not deprecated and ended on or after 2017-01-01, with its start, end and
 * references (`pastStatementClauses`). A holder who has died since is still a past holder.
 */
export function localPastHoldersQuery(stateFips: string): string {
  if (!STATE_FIPS.test(stateFips)) {
    throw new WikidataStateFipsError();
  }
  return [
    'SELECT ?unit ?kind ?code ?position ?role ?st ?person ?personLabel ?start ?startPrecision ?end ?endPrecision ?refUrl ?statedIn WHERE {',
    ...unitPositionClauses(stateFips),
    ...pastStatementClauses(),
    '  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". }',
    '}',
  ].join('\n');
}

/** The request URL of one state's past holdings query. */
export function localPastHoldersUrl(stateFips: string): string {
  return `${WIKIDATA_SPARQL}?format=json&query=${encodeURIComponent(localPastHoldersQuery(stateFips))}`;
}

const BindingValue = z.object({ value: z.string() });
const SparqlSchema = z.object({
  results: z.object({
    bindings: z.array(
      z.object({
        unit: BindingValue.optional(),
        kind: BindingValue.optional(),
        code: BindingValue.optional(),
        position: BindingValue.optional(),
        role: BindingValue.optional(),
        st: BindingValue.optional(),
        person: BindingValue.optional(),
        personLabel: BindingValue.optional(),
        start: BindingValue.optional(),
        startPrecision: BindingValue.optional(),
        image: BindingValue.optional(),
        end: BindingValue.optional(),
        endPrecision: BindingValue.optional(),
        refUrl: BindingValue.optional(),
        statedIn: BindingValue.optional(),
      }),
    ),
  }),
});

type Row = {
  unitFips: string;
  unitKind: 'place' | 'county';
  positionQid: string;
  role: 'mayor' | 'county_executive';
  personQid: string;
  label: string;
  starts: Set<string>;
  photos: Set<string>;
};

function entityQid(value: string | undefined): string | undefined {
  return ENTITY.exec(value ?? '')?.[1];
}

function photoFile(image: { value: string } | undefined): string | null {
  const encoded = FILE_PATH.exec(image?.value ?? '')?.[1];
  if (encoded === undefined) {
    return null;
  }
  try {
    const name = decodeURIComponent(encoded).replace(/_/g, ' ').trim();
    return name === '' || name.includes('/') ? null : name;
  } catch {
    return null;
  }
}

function unitCode(kind: string | undefined, code: string | undefined): Row['unitKind'] | null {
  if (kind === 'place' && PLACE_CODE.test(code ?? '')) {
    return 'place';
  }
  if (kind === 'county' && COUNTY_CODE.test(code ?? '')) {
    return 'county';
  }
  return null;
}

function byText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The parsed holders of one state's SPARQL JSON answer, sorted by unit, position and person. A
 * binding with an end time is no current holding. A position whose answer names more than one
 * current holder keeps the unique holder whose start date lies within one term window (marked
 * `lowConfidence: true`) when every other holder is older or undated; otherwise its holders are
 * dropped. A binding whose label is only its Q-id names no one and is dropped (as `parseHolders`).
 * A start is kept only when the answer gives one day for it.
 */
export function parseLocalHolders(
  json: unknown,
  today: string = new Date().toISOString().slice(0, 10),
): readonly LocalPositionHolder[] {
  const parsed = SparqlSchema.safeParse(json);
  if (!parsed.success) {
    throw new WikidataQueryError('invalid_shape');
  }
  const rows = new Map<string, Row>();
  const rowsByPosition = new Map<string, Row[]>();
  const personsByPosition = new Map<string, Set<string>>();
  for (const binding of parsed.data.results.bindings) {
    if (binding.end !== undefined) {
      continue;
    }
    const unitKind = unitCode(binding.kind?.value, binding.code?.value);
    const positionQid = entityQid(binding.position?.value);
    const personQid = entityQid(binding.person?.value);
    const role = binding.role?.value;
    if (
      unitKind === null ||
      positionQid === undefined ||
      personQid === undefined ||
      (role !== 'mayor' && role !== 'county_executive')
    ) {
      continue;
    }
    const persons = personsByPosition.get(positionQid) ?? new Set<string>();
    persons.add(personQid);
    personsByPosition.set(positionQid, persons);
    const unitFips = binding.code?.value ?? '';
    const key = `${unitFips}|${positionQid}|${personQid}`;
    const existing = rows.get(key);
    const row = existing ?? {
      unitFips,
      unitKind,
      positionQid,
      role,
      personQid,
      label: binding.personLabel?.value.replace(/\s+/g, ' ').trim() ?? '',
      starts: new Set<string>(),
      photos: new Set<string>(),
    };
    const start = dayOf(binding.start, binding.startPrecision);
    if (start !== null) {
      row.starts.add(start);
    }
    const photo = photoFile(binding.image);
    if (photo !== null) {
      row.photos.add(photo);
    }
    if (existing === undefined) {
      rows.set(key, row);
      const list = rowsByPosition.get(positionQid) ?? [];
      list.push(row);
      rowsByPosition.set(positionQid, list);
    }
  }
  const toHolder = (row: Row, lowConfidence: boolean): LocalPositionHolder | null => {
    if (row.label === '' || QID.test(row.label)) {
      return null;
    }
    return {
      unitFips: row.unitFips,
      unitKind: row.unitKind,
      positionQid: row.positionQid,
      role: row.role,
      personQid: row.personQid,
      label: row.label,
      // two different days for one statement are no known start
      start: row.starts.size === 1 ? ([...row.starts][0] ?? null) : null,
      end: null,
      reference: null,
      photoFile: [...row.photos].sort(byText)[0] ?? null,
      ...(lowConfidence ? { lowConfidence: true as const } : {}),
    };
  };
  const out: LocalPositionHolder[] = [];
  for (const [positionQid, posRows] of rowsByPosition) {
    const personCount = personsByPosition.get(positionQid)?.size ?? 0;
    if (personCount === 1) {
      for (const row of posRows) {
        const holder = toHolder(row, false);
        if (holder !== null) out.push(holder);
      }
      continue;
    }
    const byPerson = new Map<string, { start: string | null; rows: Row[] }>();
    for (const row of posRows) {
      const start = row.starts.size === 1 ? ([...row.starts][0] ?? null) : null;
      const entry = byPerson.get(row.personQid);
      if (entry === undefined) {
        byPerson.set(row.personQid, { start, rows: [row] });
      } else {
        entry.rows.push(row);
        if (entry.start !== start) entry.start = null;
      }
    }
    const chosen = pickSingleRecentHolder([...byPerson.values()], today);
    if (chosen === null) continue;
    for (const row of chosen.rows) {
      const holder = toHolder(row, true);
      if (holder !== null) out.push(holder);
    }
  }
  return out.sort(
    (a, b) =>
      byText(a.unitFips, b.unitFips) ||
      byText(a.positionQid, b.positionQid) ||
      byText(a.personQid, b.personQid),
  );
}

/**
 * The past holdings in one state's answer to `localPastHoldersQuery`, one per statement, sorted by
 * unit, position, person and start. A statement gives a holding only with one start and one end,
 * both to the day, the end on or after 2017-01-01 and not before the start (rule 2: a statement
 * without a start date gives none), and a person with an English label. A position's several past
 * holders are all kept.
 */
export function parseLocalPastHolders(json: unknown): readonly LocalPositionHolder[] {
  const parsed = SparqlSchema.safeParse(json);
  if (!parsed.success) {
    throw new WikidataQueryError('invalid_shape');
  }
  type Gathered = Omit<Row, 'starts' | 'photos'> & { readonly days: StatementDays };
  const statements = new Map<string, Gathered>();
  for (const binding of parsed.data.results.bindings) {
    const statement = statementId(binding.st?.value);
    const unitKind = unitCode(binding.kind?.value, binding.code?.value);
    const positionQid = entityQid(binding.position?.value);
    const personQid = entityQid(binding.person?.value);
    const role = binding.role?.value;
    if (
      statement === undefined ||
      unitKind === null ||
      positionQid === undefined ||
      personQid === undefined ||
      (role !== 'mayor' && role !== 'county_executive')
    ) {
      continue;
    }
    const unitFips = binding.code?.value ?? '';
    const gathered = statements.get(statement) ?? {
      unitFips,
      unitKind,
      positionQid,
      role,
      personQid,
      label: binding.personLabel?.value.replace(/\s+/g, ' ').trim() ?? '',
      days: statementDays(),
    };
    // one statement is one person's holding of one position of one unit
    if (
      gathered.personQid !== personQid ||
      gathered.positionQid !== positionQid ||
      gathered.unitFips !== unitFips
    ) {
      continue;
    }
    addStatementBinding(gathered.days, binding);
    statements.set(statement, gathered);
  }
  const out: LocalPositionHolder[] = [];
  for (const gathered of statements.values()) {
    const span = statementSpan(gathered.days);
    if (span === null || gathered.label === '' || QID.test(gathered.label)) {
      continue;
    }
    out.push({
      unitFips: gathered.unitFips,
      unitKind: gathered.unitKind,
      positionQid: gathered.positionQid,
      role: gathered.role,
      personQid: gathered.personQid,
      label: gathered.label,
      start: span.start,
      end: span.end,
      reference: statementReference(gathered.days.urls, gathered.days.statedIn),
      photoFile: null,
    });
  }
  return out.sort(
    (a, b) =>
      byText(a.unitFips, b.unitFips) ||
      byText(a.positionQid, b.positionQid) ||
      byText(a.personQid, b.personQid) ||
      byText(a.start ?? '', b.start ?? ''),
  );
}

/**
 * The current holders of the state's local mayor and county executive positions, then their past
 * holders since 2017 (two requests). Throws WikidataStateFipsError on a bad state code and
 * WikidataQueryError on a failed query unless the caller handles a missing history separately.
 */
export async function wikidataLocalHolders(
  ctx: RunContext,
  stateFips: string,
  onPastFailure?: (error: WikidataQueryError) => void,
): Promise<readonly LocalPositionHolder[]> {
  const current = parseLocalHolders(
    await sparqlAnswer(ctx, localHoldersQuery(stateFips)),
    ctx.today,
  );
  try {
    const past = parseLocalPastHolders(await sparqlAnswer(ctx, localPastHoldersQuery(stateFips)));
    return [...current, ...past];
  } catch (error) {
    if (!(error instanceof WikidataQueryError) || !onPastFailure) throw error;
    onPastFailure(error);
    return current;
  }
}

/** A current head of government (`P6`) of a U.S. place (`P774`) from the national mayor query. */
export type NationalMayorHolder = {
  readonly unitQid: string;
  readonly unitFips: string;
  readonly personQid: string;
  readonly label: string;
  readonly start: string | null;
  readonly photoFile: string | null;
  readonly website: string | null;
  readonly lowConfidence?: true;
};

const SAFE_WEBSITE = /^https?:\/\/\S+$/;

/**
 * The national (or single-state) SPARQL query for current heads of government (`P6`) of places
 * carrying a 7-digit FIPS 55 place code (`P774`). Runs beside `localHoldersQuery` (which reads
 * `P39` mayor and county executive positions) without replacing it so county executives are kept.
 */
export function nationalMayorsQuery(stateFips?: string): string {
  if (stateFips !== undefined && !STATE_FIPS.test(stateFips)) {
    throw new WikidataStateFipsError();
  }
  const fipsFilter =
    stateFips === undefined
      ? [
          `  ?unit wdt:${PLACE_FIPS_PROPERTY} ?raw .`,
          '  BIND(REPLACE(?raw, "-", "") AS ?fips)',
          '  FILTER(REGEX(?fips, "^[0-9]{7}$"))',
        ]
      : [
          `  ?unit wdt:${PLACE_FIPS_PROPERTY} ?raw . FILTER(STRSTARTS(?raw, "${stateFips}"))`,
          '  BIND(REPLACE(?raw, "-", "") AS ?fips)',
          `  FILTER(REGEX(?fips, "^${stateFips}[0-9]{5}$"))`,
        ];
  return [
    'SELECT ?unit ?fips ?person ?personLabel ?start ?startPrecision ?image ?site WHERE {',
    '  hint:Query hint:optimizer "None" .',
    '  ?unit p:P6 ?st .',
    ...fipsFilter,
    '  ?st ps:P6 ?person .',
    '  ?st wikibase:rank ?rank .',
    '  FILTER(?rank != wikibase:DeprecatedRank)',
    '  FILTER NOT EXISTS { ?st pq:P582 ?e }',
    '  FILTER NOT EXISTS { ?person wdt:P570 ?d }',
    '  OPTIONAL { ?st pqv:P580 ?startValue . ?startValue wikibase:timeValue ?start ; wikibase:timePrecision ?startPrecision . }',
    '  FILTER(!BOUND(?start) || ?start <= NOW())',
    '  OPTIONAL { ?person wdt:P18 ?image }',
    '  OPTIONAL { ?person wdt:P856 ?site }',
    '  SERVICE wikibase:label { bd:serviceParam wikibase:language "en,mul". }',
    '}',
  ].join('\n');
}

/** The request URL of the national (or single-state) `P6` mayors query. */
export function nationalMayorsUrl(stateFips?: string): string {
  return `${WIKIDATA_SPARQL}?format=json&query=${encodeURIComponent(nationalMayorsQuery(stateFips))}`;
}

const NationalMayorSparqlSchema = z.object({
  results: z.object({
    bindings: z.array(
      z.object({
        unit: BindingValue.optional(),
        fips: BindingValue.optional(),
        person: BindingValue.optional(),
        personLabel: BindingValue.optional(),
        start: BindingValue.optional(),
        startPrecision: BindingValue.optional(),
        image: BindingValue.optional(),
        site: BindingValue.optional(),
      }),
    ),
  }),
});

/**
 * Parses `nationalMayorsQuery` results into one-holder-per-place mayor leads. Places with more
 * than one current `P6` person or people whose label is empty or only a Q-id are dropped.
 */
export function parseNationalMayors(
  json: unknown,
  today: string = new Date().toISOString().slice(0, 10),
): readonly NationalMayorHolder[] {
  const parsed = NationalMayorSparqlSchema.safeParse(json);
  if (!parsed.success) {
    throw new WikidataQueryError('invalid_shape');
  }
  type Acc = {
    unitQid: string;
    unitFips: string;
    personQid: string;
    label: string;
    starts: Set<string>;
    photos: Set<string>;
    sites: Set<string>;
  };
  const rows = new Map<string, Acc>();
  const rowsByFips = new Map<string, Acc[]>();
  const personsByFips = new Map<string, Set<string>>();
  for (const binding of parsed.data.results.bindings) {
    const unitQid = entityQid(binding.unit?.value);
    const personQid = entityQid(binding.person?.value);
    const fips = (binding.fips?.value ?? '').replace(/-/g, '').trim();
    if (unitQid === undefined || personQid === undefined || !PLACE_CODE.test(fips)) {
      continue;
    }
    const persons = personsByFips.get(fips) ?? new Set<string>();
    persons.add(personQid);
    personsByFips.set(fips, persons);
    const key = `${fips}|${personQid}`;
    const existing = rows.get(key);
    const acc = existing ?? {
      unitQid,
      unitFips: fips,
      personQid,
      label: binding.personLabel?.value.replace(/\s+/g, ' ').trim() ?? '',
      starts: new Set<string>(),
      photos: new Set<string>(),
      sites: new Set<string>(),
    };
    const start = dayOf(binding.start, binding.startPrecision);
    if (start !== null) acc.starts.add(start);
    const photo = photoFile(binding.image);
    if (photo !== null) acc.photos.add(photo);
    const site = binding.site?.value.trim() ?? '';
    if (site !== '' && site.length <= 500 && SAFE_WEBSITE.test(site)) acc.sites.add(site);
    if (existing === undefined) {
      rows.set(key, acc);
      const list = rowsByFips.get(fips) ?? [];
      list.push(acc);
      rowsByFips.set(fips, list);
    }
  }
  const toMayor = (acc: Acc, lowConfidence: boolean): NationalMayorHolder | null => {
    if (acc.label === '' || QID.test(acc.label)) return null;
    return {
      unitQid: acc.unitQid,
      unitFips: acc.unitFips,
      personQid: acc.personQid,
      label: acc.label,
      start: acc.starts.size === 1 ? ([...acc.starts][0] ?? null) : null,
      photoFile: [...acc.photos].sort(byText)[0] ?? null,
      website: [...acc.sites].sort(byText)[0] ?? null,
      ...(lowConfidence ? { lowConfidence: true as const } : {}),
    };
  };
  const out: NationalMayorHolder[] = [];
  for (const [fips, list] of rowsByFips) {
    const count = personsByFips.get(fips)?.size ?? 0;
    if (count === 1) {
      for (const acc of list) {
        const mayor = toMayor(acc, false);
        if (mayor !== null) out.push(mayor);
      }
      continue;
    }
    const candidates = list.map((acc) => ({
      acc,
      start: acc.starts.size === 1 ? ([...acc.starts][0] ?? null) : null,
    }));
    const chosen = pickSingleRecentHolder(candidates, today);
    if (chosen === null) continue;
    const mayor = toMayor(chosen.acc, true);
    if (mayor !== null) out.push(mayor);
  }
  return out.sort((a, b) => byText(a.unitFips, b.unitFips) || byText(a.personQid, b.personQid));
}

/** Fetches the national (or single-state) `P6` heads of government for U.S. places. */
export async function wikidataNationalMayors(
  ctx: RunContext,
  stateFips?: string,
): Promise<readonly NationalMayorHolder[]> {
  return parseNationalMayors(await sparqlAnswer(ctx, nationalMayorsQuery(stateFips)), ctx.today);
}

/**
 * Merges `P6` national mayor leads beside existing `P39` position holders without replacing any
 * existing `P39` mayor or county executive holder.
 */
export function mergeNationalMayorsWithPositionHolders(
  positionHolders: readonly LocalPositionHolder[],
  nationalMayors: readonly NationalMayorHolder[],
): readonly LocalPositionHolder[] {
  const coveredCurrentMayorPlaces = new Set(
    positionHolders
      .filter((h) => h.end === null && h.unitKind === 'place' && h.role === 'mayor')
      .map((h) => h.unitFips),
  );
  const additions: LocalPositionHolder[] = [];
  for (const mayor of nationalMayors) {
    if (coveredCurrentMayorPlaces.has(mayor.unitFips)) continue;
    additions.push({
      unitFips: mayor.unitFips,
      unitKind: 'place',
      positionQid: mayor.unitQid,
      role: 'mayor',
      personQid: mayor.personQid,
      label: mayor.label,
      start: mayor.start,
      end: null,
      reference: null,
      photoFile: mayor.photoFile,
      ...(mayor.lowConfidence ? { lowConfidence: true as const } : {}),
    });
  }
  return [...positionHolders, ...additions];
}
