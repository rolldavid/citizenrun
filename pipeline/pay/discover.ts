// `pay-discover` (PIPE-pay): searches the Socrata catalog for city and county payroll datasets and
// prints the candidates a person then checks against the portal's own terms. It writes nothing in
// the bucket but the fetcher's own robots.txt cache. The only request to a portal is the
// distinct-title query, which selects the title column alone, so no name column is ever read
// (D-084, D-116).
import { BJurisdictionSchema } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { registrableDomain } from '../crawlers/discover.ts';
import type { RunContext } from '../lib/runner.ts';
import { PIPELINE_STATES } from '../lib/states.ts';
import { loadStageRows } from '../stages/shared/stage-io.ts';
import {
  CATALOG_PAGE,
  CatalogError,
  readBody,
  searchCatalog,
} from '../sources/pay/socrata-catalog.ts';
import type { CatalogColumn, CatalogResult } from '../sources/pay/socrata-catalog.ts';
import { appendAll } from '../lib/arrays.ts';

/** The catalog searches discovery runs. */
export const DISCOVERY_QUERIES = [
  'payroll',
  'salaries',
  'employee compensation',
  'employee earnings',
] as const;
/** At most this many pages (of 100) are read per search. */
export const MAX_PAGES_PER_QUERY = 10;
/** The row limit of the distinct-title query. */
export const TITLE_LIMIT = 5000;
const TITLES_MAX_BYTES = 5_000_000;

/** The units a payroll can belong to. */
const UNIT_KINDS = ['county', 'city', 'township', 'school_district', 'special_district'] as const;
type UnitKind = (typeof UNIT_KINDS)[number];
const UNIT_KIND_SET: ReadonlySet<string> = new Set(UNIT_KINDS);

export type DiscoveryUnit = {
  readonly key: string;
  readonly kind: UnitKind;
  readonly name: string;
  readonly state: string;
  readonly website: string | null;
};

/** How a dataset's unit was found: its website's domain, or the name in a `.gov` portal's domain. */
export type UnitBy = 'website' | 'gov_domain_name';

export type ElectedTitle = { readonly title: string; readonly officeTypeId: string };

export type RefusalRule =
  | 'domain' // (a) not a government's own portal
  | 'unit_ambiguous' // (a) several units share the domain and the attribution names none or several
  | 'attribution' // (b) the attribution names another publisher
  | 'licence' // (c) a share-alike, non-commercial or unlisted licence
  | 'columns' // (d) no job title column, or no annual rate or amount column
  | 'titles' // (e) no elected title of the unit among the dataset's titles
  | 'titles_unread'; // (e) the distinct-title query could not be read

export type Candidate = {
  readonly domain: string;
  readonly datasetId: string;
  readonly name: string;
  readonly unit: DiscoveryUnit;
  readonly unitBy: UnitBy;
  readonly attribution: string | null;
  readonly licence: string | null;
  readonly columns: readonly string[];
  readonly titleColumn: CatalogColumn;
  readonly amountColumn: CatalogColumn;
  readonly rateKind: 'rate' | 'paid';
  readonly electedTitles: readonly ElectedTitle[];
};

export type Refused = {
  readonly domain: string;
  readonly datasetId: string;
  readonly name: string;
  readonly rule: RefusalRule;
  readonly detail: string;
};

export type DiscoveryReport = {
  /** The units the stage 1 listings gave, and of them those with a validated website. */
  readonly units: number;
  readonly unitsWithWebsite: number;
  readonly seen: number;
  readonly kept: readonly Candidate[];
  readonly refused: readonly Refused[];
  /** A search whose page failed (the reason only), so its later pages were not read. */
  readonly failedSearches: readonly { readonly q: string; readonly reason: string }[];
};

export type DiscoveryDeps = {
  readonly search: (q: string, offset: number) => Promise<readonly CatalogResult[]>;
  readonly units: () => Promise<readonly DiscoveryUnit[]>;
  /** The distinct titles of the query at `url`, or null when it could not be read. */
  readonly readTitles: (url: string, field: string) => Promise<readonly string[] | null>;
};

// --- units ---

/** The units of a stage 1 listing that a payroll can belong to, with their validated website or null. */
export function discoveryUnits(rows: readonly BJurisdiction[]): DiscoveryUnit[] {
  const units: DiscoveryUnit[] = [];
  for (const row of rows) {
    if (!UNIT_KIND_SET.has(row.kind)) continue;
    units.push({
      key: row.source_key,
      kind: row.kind as UnitKind,
      name: row.name,
      state: row.state,
      website: row.website,
    });
  }
  return units;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
}

function push<T>(index: Map<string, T[]>, key: string, value: T): void {
  const list = index.get(key) ?? [];
  if (!list.includes(value)) list.push(value);
  index.set(key, list);
}

/** The units by the registrable domain of their validated website. */
export function unitsByDomain(units: readonly DiscoveryUnit[]): Map<string, DiscoveryUnit[]> {
  const index = new Map<string, DiscoveryUnit[]>();
  for (const unit of units) {
    const host = unit.website === null ? null : hostOf(unit.website);
    if (host !== null) push(index, registrableDomain(host), unit);
  }
  return index;
}

/** Each state's name as a domain label (`TX` gives `texas`, as in `austintexas.gov`). */
const STATE_LABELS: ReadonlyMap<string, string> = new Map(
  PIPELINE_STATES.map(({ code, name }) => [code, name.toLowerCase().replace(/[^a-z]/g, '')]),
);

const KIND_WORDS: Readonly<Record<UnitKind, readonly string[]>> = {
  county: ['county', 'co'],
  city: ['city', 'town', 'village', 'ci'],
  township: ['township', 'twp', 'town'],
  school_district: ['schools', 'school', 'isd', 'usd', 'sd'],
  special_district: [],
};

/** `.gov` domain labels a unit's own portal may carry: its name, kind word and state in the usual orders. */
function govLabels(unit: DiscoveryUnit): string[] {
  const core = coreName(unit.name).replace(/ /g, '');
  if (core === '') return [];
  const states = [unit.state.toLowerCase(), STATE_LABELS.get(unit.state) ?? ''].filter(
    (label) => label !== '',
  );
  const labels = new Set<string>([core]);
  for (const stem of [
    core,
    ...KIND_WORDS[unit.kind].flatMap((word) => [`${core}${word}`, `${word}of${core}`]),
  ]) {
    labels.add(stem);
    for (const st of states) labels.add(`${stem}${st}`);
  }
  return [...labels];
}

/** The units by each label of `govLabels`. */
export function unitsByGovLabel(units: readonly DiscoveryUnit[]): Map<string, DiscoveryUnit[]> {
  const index = new Map<string, DiscoveryUnit[]>();
  for (const unit of units) {
    for (const label of govLabels(unit)) push(index, label, unit);
  }
  return index;
}

/** The label of a `.gov` portal's registrable domain (`data.cincinnati-oh.gov` gives `cincinnatioh`). */
export function govLabel(domain: string): string | null {
  if (!domain.endsWith('.gov')) return null;
  return registrableDomain(domain)
    .slice(0, -'.gov'.length)
    .replace(/[^a-z0-9]/g, '');
}

export type UnitIndex = {
  readonly byWebsite: ReadonlyMap<string, readonly DiscoveryUnit[]>;
  readonly byGovLabel: ReadonlyMap<string, readonly DiscoveryUnit[]>;
};

export function buildUnitIndex(units: readonly DiscoveryUnit[]): UnitIndex {
  return { byWebsite: unitsByDomain(units), byGovLabel: unitsByGovLabel(units) };
}

const LEADING = /^(the |city of |town of |village of |county of )+/;
const TRAILING = /( city| town| village| county| district| borough| township| cdp)+$/;

/** Lower case, `&` to `and`, punctuation removed, spaces collapsed. */
function plain(value: string): string {
  return value
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9 ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** A unit's name without its kind words (`Prosser city` and `City of Prosser` give `prosser`). */
export function coreName(name: string): string {
  return plain(name).replace(LEADING, '').replace(TRAILING, '').trim();
}

/** True when the attribution names the unit, alone or as one of its departments. */
export function namesUnit(attribution: string, unit: DiscoveryUnit): boolean {
  const core = coreName(unit.name);
  if (core === '') return false;
  return ` ${plain(attribution)} `.includes(` ${core} `);
}

const DEPARTMENT =
  /\b(department|dept|office|division|bureau|services|resources|finance|financial|controller|comptroller|auditor|treasurer|clerk|payroll|budget|administration|accounting|management|hr)\b/;
const OTHER_PUBLISHER =
  /\b(university|college|news|times|tribune|herald|gazette|journal|institute|foundation|inc|llc|corp|corporation|company|association|state|commonwealth|city|county|town|village|township|parish|borough)\b/;

/**
 * Rule (b): the attribution names the unit, or names one of its departments without naming any
 * other publisher or place (on a portal rule (a) already ties to the unit).
 */
export function attributionFits(attribution: string, unit: DiscoveryUnit): boolean {
  if (namesUnit(attribution, unit)) return true;
  const value = plain(attribution);
  return DEPARTMENT.test(value) && !OTHER_PUBLISHER.test(value);
}

// --- licence ---

export type LicenceVerdict = 'absent' | 'open' | 'share_alike' | 'non_commercial' | 'other';

/**
 * D-320's rule as PIPE-ward-boundaries applies it: no licence (with the unit as publisher), public
 * domain, CC0, CC BY, ODC-PDDL and ODC-By are open; share-alike and non-commercial licences, and
 * every other text, are not.
 */
export function licenceVerdict(licence: string | null): LicenceVerdict {
  if (licence === null || licence.trim() === '') return 'absent';
  const value = ` ${licence.toLowerCase().replace(/[^a-z0-9.]+/g, ' ')} `;
  if (/ (share ?alike|sa|odbl|open database license) /.test(value)) return 'share_alike';
  if (/ (non ?commercial|nc) /.test(value)) return 'non_commercial';
  if (/ (no ?derivatives|nd) /.test(value)) return 'other';
  if (/ (public domain|pddl|cc0|cc zero|creative commons zero) /.test(value)) return 'open';
  if (/ (creative commons attribution|cc by|odc by|open data commons attribution) /.test(value)) {
    return 'open';
  }
  return 'other';
}

// --- columns ---

function columnKey(column: CatalogColumn): string {
  return `${column.name} ${column.field}`.toLowerCase().replace(/[^a-z0-9]+/g, ' ');
}

const NOT_A_TITLE =
  /\b(name|first|last|dept|department|agency|division|code|id|number|supervisor|manager)\b/;
const TITLE = [
  /\bjob title\b/,
  /\bposition title\b/,
  /\bjob class(ification)? (title|description|name)\b/,
  /\bclass title\b/,
  /\btitle\b/,
  /\bposition\b/,
  /\bjob class(ification)?\b/,
  /\bjob description\b/,
];
// A range's end (`Minimum Salary`, `salary_max`) is not the rate, and a quarter's or a pay
// period's amount is not a year's.
const NOT_AN_AMOUNT =
  /\b(hour|hourly|hrly|overtime|ot|biweekly|bi weekly|weekly|monthly|quarter|quarterly|per pay|period|date|code|type|count|hours|step|grade|id|number|min|max|minimum|maximum|range|midpoint|minof\w*|maxof\w*)\b/;
const RATE = [
  /\bannual(ized)? (base )?(salary|rate|pay|wage)/,
  /\byearly (salary|rate|pay|wage)/,
  /\b(base )?salary( rate)?\b/,
  /\bannual rate\b/,
];
const PAID = [
  /\btotal (gross )?(pay|compensation|earnings|wages|cash compensation)\b/,
  /\bgross (pay|earnings|wages)\b/,
  /\b(annual|ytd|year to date|calendar year) (pay|earnings|wages|compensation)\b/,
  /\b(regular|base) (pay|earnings|wages)\b/,
  /\bearnings\b/,
  /\bcompensation\b/,
];
const AMOUNT_TYPES: ReadonlySet<string> = new Set(['number', 'money', 'text']);

/** The job title column: the first column, in pattern order, whose name or field holds a title word. */
export function titleColumn(columns: readonly CatalogColumn[]): CatalogColumn | null {
  for (const pattern of TITLE) {
    const found = columns.find((column) => {
      const key = columnKey(column);
      return pattern.test(key) && !NOT_A_TITLE.test(key.replace(/\btitle\b/g, ''));
    });
    if (found !== undefined) return found;
  }
  return null;
}

/** The annual rate column, else the annual amount paid column, else null. */
export function amountColumn(
  columns: readonly CatalogColumn[],
): { column: CatalogColumn; rateKind: 'rate' | 'paid' } | null {
  const usable = columns.filter((column) => {
    const key = columnKey(column);
    return (
      !NOT_AN_AMOUNT.test(key) &&
      (column.datatype === null || AMOUNT_TYPES.has(column.datatype.toLowerCase()))
    );
  });
  for (const [patterns, rateKind] of [
    [RATE, 'rate'],
    [PAID, 'paid'],
  ] as const) {
    for (const pattern of patterns) {
      const found = usable.find((column) => pattern.test(columnKey(column)));
      if (found !== undefined) return { column: found, rateKind };
    }
  }
  return null;
}

// --- elected titles ---

/** A position as registers compare it: upper case, inner spaces collapsed, trailing punctuation removed. */
export function normalizeTitle(title: string): string {
  return title
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/[\s.,;:!-]+$/, '');
}

const SEAT_SUFFIX =
  /(\s*[-,]?\s*(\(?(DISTRICT|DIST|WARD|SEAT|POSITION|POS|PRECINCT|PCT)\.?\s*#?\s*[A-Z0-9]+\)?|AT[- ]LARGE|\(?[0-9]+\)?))+$/;

const ELECTED: Readonly<Record<UnitKind, readonly (readonly [RegExp, string])[]>> = {
  city: [
    [/^(CITY )?MAYOR$/, 'mayor'],
    [
      /^(CITY )?(COUNCIL ?MEMBER|COUNCIL ?WOMAN|COUNCIL ?MAN|COUNCIL ?PERSON|COUNCILLOR|COUNCILOR)$/,
      'city-council',
    ],
    [/^(MEMBER,? )?(CITY )?COUNCIL( MEMBER)?$/, 'city-council'],
    [/^(CITY )?COUNCIL PRESIDENT$/, 'city-council'],
    [/^(ALDERMAN|ALDERWOMAN|ALDERPERSON|ALDER)$/, 'city-council'],
    [/^(CITY )?COMMISSIONER$/, 'city-council'],
  ],
  township: [
    [/^(TOWNSHIP )?TRUSTEE$/, 'township-board'],
    [/^(TOWNSHIP )?SUPERVISOR$/, 'township-board'],
    [/^(TOWN|TOWNSHIP) (CLERK|TREASURER)$/, 'township-officer'],
    [/^(TOWN )?MAYOR$/, 'mayor'],
  ],
  county: [
    [/^(COUNTY )?COMMISSIONER$/, 'county-commission'],
    [/^(COUNTY )?COMMISSION(ER)? (CHAIR|CHAIRMAN|CHAIRPERSON|MEMBER)$/, 'county-commission'],
    [
      /^(COUNTY SUPERVISOR|BOARD OF SUPERVISORS( MEMBER)?|MEMBER,? BOARD OF SUPERVISORS|SUPERVISOR,? BOARD OF SUPERVISORS)$/,
      'county-commission',
    ],
    [
      /^(COUNTY )?(COUNCIL ?MEMBER|COUNCILMAN|COUNCILWOMAN|COUNCILOR|LEGISLATOR)$/,
      'county-commission',
    ],
    [/^COUNTY EXECUTIVE$/, 'county-executive'],
    [/^(COUNTY )?SHERIFF$/, 'sheriff'],
    [
      /^(DISTRICT ATTORNEY|PROSECUTING ATTORNEY|STATE'?S ATTORNEY|COUNTY PROSECUTOR)$/,
      'district-attorney',
    ],
    [/^(COUNTY CLERK|CLERK OF (THE )?(CIRCUIT |SUPERIOR )?COURTS?|CIRCUIT CLERK)$/, 'county-clerk'],
    [/^(COUNTY TREASURER|TAX COLLECTOR|TREASURER[- ]TAX COLLECTOR)$/, 'county-treasurer'],
    [/^(COUNTY )?(ASSESSOR|PROPERTY APPRAISER)$/, 'county-assessor'],
    [
      /^(COUNTY AUDITOR|COUNTY RECORDER|(COUNTY )?CORONER|COUNTY SURVEYOR|SUPERVISOR OF ELECTIONS|REGISTER OF DEEDS|COUNTY COMPTROLLER|AUDITOR[- ]CONTROLLER)$/,
      'county-row-other',
    ],
  ],
  school_district: [
    [/^(SCHOOL )?BOARD (MEMBER|TRUSTEE)$/, 'school-board'],
    [/^(MEMBER,? )?BOARD OF (EDUCATION|TRUSTEES)( MEMBER)?$/, 'school-board'],
  ],
  special_district: [
    [
      /^(BOARD MEMBER|BOARD DIRECTOR|MEMBER,? BOARD OF DIRECTORS|BOARD OF DIRECTORS( MEMBER)?)$/,
      'special-district-other',
    ],
  ],
};

/** The titles that name an elected office of a unit of this kind, with the office type each maps to. */
export function electedTitles(titles: readonly string[], kind: UnitKind): ElectedTitle[] {
  const found: ElectedTitle[] = [];
  const seen = new Set<string>();
  for (const title of titles) {
    const normal = normalizeTitle(title);
    const bare = normal.replace(SEAT_SUFFIX, '').trim();
    for (const [pattern, officeTypeId] of ELECTED[kind]) {
      if (pattern.test(bare) && !seen.has(title)) {
        seen.add(title);
        found.push({ title, officeTypeId });
      }
    }
  }
  return found;
}

/**
 * The distinct-title query: `$select` and `$group` name the title column alone, so the answer holds
 * one column and no name (`https://<domain>/resource/<id>.json?$select=<field>&$group=<field>&$limit=5000`).
 */
export function distinctTitlesUrl(domain: string, datasetId: string, field: string): string {
  const f = encodeURIComponent(field);
  return `https://${domain}/resource/${datasetId}.json?$select=${f}&$group=${f}&$limit=${String(TITLE_LIMIT)}`;
}

// --- screening ---

type Screened =
  | { readonly kind: 'refused'; readonly rule: RefusalRule; readonly detail: string }
  | {
      readonly kind: 'screened';
      readonly unit: DiscoveryUnit;
      readonly unitBy: UnitBy;
      readonly title: CatalogColumn;
      readonly amount: CatalogColumn;
      readonly rateKind: 'rate' | 'paid';
    };

/** Rules (a) to (d) of discovery for one catalog result. */
export function screen(result: CatalogResult, index: UnitIndex): Screened {
  let unitBy: UnitBy = 'website';
  let owners = index.byWebsite.get(registrableDomain(result.domain)) ?? [];
  if (owners.length === 0) {
    const label = govLabel(result.domain);
    if (label === null) {
      return {
        kind: 'refused',
        rule: 'domain',
        detail: 'no unit website on this domain and not .gov',
      };
    }
    unitBy = 'gov_domain_name';
    owners = index.byGovLabel.get(label) ?? [];
    if (owners.length === 0) {
      return { kind: 'refused', rule: 'domain', detail: 'a .gov portal that names no unit' };
    }
  }
  let unit: DiscoveryUnit | undefined = owners[0];
  if (owners.length > 1) {
    const attribution = result.attribution;
    const named = attribution === null ? [] : owners.filter((u) => namesUnit(attribution, u));
    if (named.length !== 1) {
      const detail = `${String(owners.length)} units fit the domain`;
      return { kind: 'refused', rule: 'unit_ambiguous', detail };
    }
    unit = named[0];
  }
  if (unit === undefined) {
    return { kind: 'refused', rule: 'domain', detail: 'no unit' };
  }
  if (result.attribution !== null && !attributionFits(result.attribution, unit)) {
    const detail = `attribution names neither ${unit.name} nor one of its departments`;
    return { kind: 'refused', rule: 'attribution', detail };
  }
  const licence = licenceVerdict(result.licence);
  if (licence !== 'absent' && licence !== 'open') {
    return { kind: 'refused', rule: 'licence', detail: `${licence}: ${result.licence ?? ''}` };
  }
  const title = titleColumn(result.columns);
  const amount = amountColumn(result.columns);
  if (title === null || amount === null) {
    return {
      kind: 'refused',
      rule: 'columns',
      detail: title === null ? 'no job title column' : 'no annual rate or amount column',
    };
  }
  const { column, rateKind } = amount;
  return { kind: 'screened', unit, unitBy, title, amount: column, rateKind };
}

/** Runs the searches, screens every distinct dataset, and reads the titles of those that pass (a) to (d). */
export async function discover(deps: DiscoveryDeps): Promise<DiscoveryReport> {
  const units = await deps.units();
  const index = buildUnitIndex(units);
  const results = new Map<string, CatalogResult>();
  const failedSearches: { q: string; reason: string }[] = [];
  for (const q of DISCOVERY_QUERIES) {
    for (let page = 0; page < MAX_PAGES_PER_QUERY; page += 1) {
      let found: readonly CatalogResult[];
      try {
        found = await deps.search(q, page * CATALOG_PAGE);
      } catch (error) {
        if (!(error instanceof CatalogError)) throw error;
        failedSearches.push({ q, reason: error.reason });
        break;
      }
      for (const result of found) {
        const key = `${result.domain}/${result.datasetId}`;
        if (!results.has(key)) results.set(key, result);
      }
      if (found.length < CATALOG_PAGE) break;
    }
  }
  const kept: Candidate[] = [];
  const refused: Refused[] = [];
  const sorted = [...results.values()].sort((a, b) =>
    `${a.domain}/${a.datasetId}`.localeCompare(`${b.domain}/${b.datasetId}`),
  );
  for (const result of sorted) {
    const base = { domain: result.domain, datasetId: result.datasetId, name: result.name };
    const screened = screen(result, index);
    if (screened.kind === 'refused') {
      refused.push({ ...base, rule: screened.rule, detail: screened.detail });
      continue;
    }
    const titles = await deps.readTitles(
      distinctTitlesUrl(result.domain, result.datasetId, screened.title.field),
      screened.title.field,
    );
    if (titles === null) {
      refused.push({ ...base, rule: 'titles_unread', detail: 'the distinct-title query failed' });
      continue;
    }
    const elected = electedTitles(titles, screened.unit.kind);
    if (elected.length === 0) {
      refused.push({
        ...base,
        rule: 'titles',
        detail: `no elected title among ${String(titles.length)}`,
      });
      continue;
    }
    kept.push({
      ...base,
      unit: screened.unit,
      unitBy: screened.unitBy,
      attribution: result.attribution,
      licence: result.licence,
      columns: result.columns.map((column) => column.name),
      titleColumn: screened.title,
      amountColumn: screened.amount,
      rateKind: screened.rateKind,
      electedTitles: elected,
    });
  }
  return {
    units: units.length,
    unitsWithWebsite: units.filter((unit) => unit.website !== null).length,
    seen: results.size,
    kept,
    refused,
    failedSearches,
  };
}

// --- the command's dependencies ---

/** Every state's stage 1 units with a validated website (a state with no complete output gives none). */
export async function loadDiscoveryUnits(ctx: RunContext): Promise<DiscoveryUnit[]> {
  const units: DiscoveryUnit[] = [];
  for (const { code } of PIPELINE_STATES) {
    const rows = await loadStageRows(ctx, 's01-base', code, 'jurisdictions', BJurisdictionSchema);
    appendAll(units, discoveryUnits(rows ?? []));
  }
  return units;
}

/** Reads a distinct-title answer through the fetcher (`api`, never cached): the field's strings. */
export async function readDistinctTitles(
  ctx: Pick<RunContext, 'fetcher'>,
  url: string,
  field: string,
): Promise<readonly string[] | null> {
  const read: { bytes: Buffer | null } = { bytes: null };
  let result;
  try {
    result = await ctx.fetcher.stream(
      { url, class: 'api', headers: { Accept: 'application/json' }, maxBytes: TITLES_MAX_BYTES },
      async (body) => {
        read.bytes = await readBody(body, TITLES_MAX_BYTES);
        return 'done';
      },
    );
  } catch (error) {
    if (error instanceof CatalogError) return null;
    throw error;
  }
  if (result.kind !== 'streamed' || result.status !== 200 || read.bytes === null) return null;
  let json: unknown;
  try {
    json = JSON.parse(read.bytes.toString('utf8'));
  } catch {
    return null;
  }
  if (!Array.isArray(json)) return null;
  const titles: string[] = [];
  for (const row of json) {
    if (typeof row !== 'object' || row === null) continue;
    const value = (row as Record<string, unknown>)[field];
    if (typeof value === 'string' && value.trim() !== '') titles.push(value);
  }
  return titles;
}

/** The dependencies of the command: the catalog, every state's units, and the fetcher. */
export function discoveryDeps(ctx: RunContext): DiscoveryDeps {
  return {
    search: (q, offset) => searchCatalog(ctx, { q, offset }),
    units: () => loadDiscoveryUnits(ctx),
    readTitles: (url, field) => readDistinctTitles(ctx, url, field),
  };
}
