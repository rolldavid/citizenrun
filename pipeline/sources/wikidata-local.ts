// Current holders of local mayor and county executive positions from Wikidata, one SPARQL query a
// state, keyed to the Census unit by the place's or county's FIPS identifier (D-315).
import { z } from 'zod';
import type { RunContext } from '../lib/runner.ts';
import { WIKIDATA_SPARQL, WikidataQueryError } from './wikidata.ts';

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
  /** The `P580` start time when Wikidata gives it to the day, as `YYYY-MM-DD`; otherwise null. */
  readonly start: string | null;
  /** The person's `P18` Commons file name (without `File:`), or null. */
  readonly photoFile: string | null;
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
const DAY_START = /^(\d{4}-\d{2}-\d{2})T/;
/** Wikidata's time precision for a day. */
const DAY_PRECISION = 11;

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
    '  hint:Query hint:optimizer "None" .',
    '  {',
    `    ?unit wdt:${PLACE_FIPS_PROPERTY} ?raw . BIND("place" AS ?kind) BIND(REPLACE(?raw, "-", "") AS ?code)`,
    `    FILTER(REGEX(?code, "^${stateFips}[0-9]{5}$"))`,
    '  } UNION {',
    `    ?unit wdt:${COUNTY_FIPS_PROPERTY} ?raw . BIND("county" AS ?kind) BIND(?raw AS ?code)`,
    `    FILTER(REGEX(?code, "^${stateFips}[0-9]{3}$"))`,
    '  }',
    '  ?position wdt:P1001 ?unit .',
    '  {',
    `    ?position wdt:P279* wd:${MAYOR_CLASS} . hint:Prior hint:gearing "forward" . BIND("mayor" AS ?role)`,
    '  } UNION {',
    `    ?position wdt:P279* wd:${COUNTY_EXECUTIVE_CLASS} . hint:Prior hint:gearing "forward" . BIND("county_executive" AS ?role)`,
    '  }',
    '  ?st ps:P39 ?position .',
    '  ?person p:P39 ?st .',
    '  ?st wikibase:rank ?rank .',
    '  FILTER(?rank != wikibase:DeprecatedRank)',
    '  FILTER NOT EXISTS { ?st pq:P582 ?end }',
    '  FILTER NOT EXISTS { ?person wdt:P570 ?died }',
    '  OPTIONAL { ?st pqv:P580 ?startValue . ?startValue wikibase:timeValue ?start ; wikibase:timePrecision ?startPrecision . }',
    '  FILTER(!BOUND(?start) || ?start <= NOW())',
    '  OPTIONAL { ?person wdt:P18 ?image }',
    '  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }',
    '}',
  ].join('\n');
}

/** The request URL of one state's query. */
export function localHoldersUrl(stateFips: string): string {
  return `${WIKIDATA_SPARQL}?format=json&query=${encodeURIComponent(localHoldersQuery(stateFips))}`;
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
        person: BindingValue.optional(),
        personLabel: BindingValue.optional(),
        start: BindingValue.optional(),
        startPrecision: BindingValue.optional(),
        image: BindingValue.optional(),
        end: BindingValue.optional(),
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

function dayStart(
  start: { value: string } | undefined,
  precision: { value: string } | undefined,
): string | null {
  if (start === undefined || Number(precision?.value) !== DAY_PRECISION) {
    return null;
  }
  const day = DAY_START.exec(start.value)?.[1];
  return day === undefined || Number.isNaN(Date.parse(`${day}T00:00:00Z`)) ? null : day;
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
 * current holder names no one with certainty (a mayor's or county executive's seat has one holder;
 * the others are past holders whose statement lacks an end time), so its holders are dropped. A
 * binding whose label is only its Q-id names no one and is dropped (as `parseHolders`). A start is
 * kept only when the answer gives one day for it.
 */
export function parseLocalHolders(json: unknown): readonly LocalPositionHolder[] {
  const parsed = SparqlSchema.safeParse(json);
  if (!parsed.success) {
    throw new WikidataQueryError('invalid_shape');
  }
  const rows = new Map<string, Row>();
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
    const row = rows.get(key) ?? {
      unitFips,
      unitKind,
      positionQid,
      role,
      personQid,
      label: binding.personLabel?.value.replace(/\s+/g, ' ').trim() ?? '',
      starts: new Set<string>(),
      photos: new Set<string>(),
    };
    const start = dayStart(binding.start, binding.startPrecision);
    if (start !== null) {
      row.starts.add(start);
    }
    const photo = photoFile(binding.image);
    if (photo !== null) {
      row.photos.add(photo);
    }
    rows.set(key, row);
  }
  const out: LocalPositionHolder[] = [];
  for (const row of rows.values()) {
    if ((personsByPosition.get(row.positionQid)?.size ?? 0) !== 1) {
      continue;
    }
    if (row.label === '' || QID.test(row.label)) {
      continue;
    }
    out.push({
      unitFips: row.unitFips,
      unitKind: row.unitKind,
      positionQid: row.positionQid,
      role: row.role,
      personQid: row.personQid,
      label: row.label,
      // two different days for one statement are no known start
      start: row.starts.size === 1 ? ([...row.starts][0] ?? null) : null,
      photoFile: [...row.photos].sort(byText)[0] ?? null,
    });
  }
  return out.sort(
    (a, b) =>
      byText(a.unitFips, b.unitFips) ||
      byText(a.positionQid, b.positionQid) ||
      byText(a.personQid, b.personQid),
  );
}

/**
 * The current holders of the state's local mayor and county executive positions (one request).
 * Throws WikidataStateFipsError on a bad state code and WikidataQueryError on a failed query.
 */
export async function wikidataLocalHolders(
  ctx: RunContext,
  stateFips: string,
): Promise<readonly LocalPositionHolder[]> {
  const url = localHoldersUrl(stateFips);
  const result = await ctx.fetcher.fetch({
    url,
    class: 'api',
    headers: { Accept: 'application/sparql-results+json' },
  });
  if (result.kind !== 'ok') {
    throw new WikidataQueryError(
      result.kind === 'disallowed' || result.kind === 'error' ? result.reason : result.kind,
    );
  }
  const bytes = await ctx.bucket.getBytes(result.cacheKey);
  if (bytes === null) {
    throw new WikidataQueryError('not_cached');
  }
  let json: unknown;
  try {
    json = JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    throw new WikidataQueryError('invalid_json');
  }
  return parseLocalHolders(json);
}
