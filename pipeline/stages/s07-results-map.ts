// Stage 7's office mapping (PIPE-results-money): a MEDSL row to the office whose result it
// counts towards, or the reason it maps to none. Senate rows by class, House and legislative rows
// through the two-way 99% district overlap, statewide rows through data/medsl-office-map.yaml and
// the office's title. A legislative row of a state with a MEDSL label rule (D-313) finds its past
// district through the rule. Nothing here is mapped by judgement.
import type { ConcurrentTopOffice } from '@citizenrun/rules';
import type { BElection, ElectionKind } from '@citizenrun/shared';
import { PIPELINE_STATES } from '../lib/states.ts';
import type { MedslRow } from '../sources/medsl.ts';
import type { LabelFeature, MedslDistrictRule } from '../sources/medsl-labels/index.ts';
import type { PastLayer } from '../sources/tiger-past.ts';
import type { StateTemplate } from '../templates/schema.ts';
import { templateOfficeEntries } from '../templates/validate.ts';
import type { RetentionRule } from './s07-results-aggregate.ts';
import type { OfficeRefRow } from './shared/office-ref.ts';

export type MapOffice = { slug: string; officeTypeId: string; position: number | null };

export type MapContext = {
  readonly state: string;
  readonly stateFips: string;
  /** us-senate office slugs, from the '-class-<n>' suffix. */
  readonly senateByClass: ReadonlyMap<1 | 2 | 3, string>;
  /** By district_key. */
  readonly officesByDistrict: ReadonlyMap<string, readonly MapOffice[]>;
  /** Offices of jurisdiction state:<ST>, by office type. */
  readonly statewideByType: ReadonlyMap<string, readonly { slug: string; title: string }[]>;
  /** MEDSL office string -> office type id. */
  readonly officeMap: ReadonlyMap<string, string>;
  /** `${year}|${layer}|${pastGeoid}` -> current district key. */
  readonly overlap: ReadonlyMap<string, string>;
  /** `${year}|${layer}` -> past GEOIDs of the state. */
  readonly pastFeatures: ReadonlyMap<string, readonly string[]>;
  /** `${year}|${layer}` -> the past legislative districts' GEOIDs and names, for the label rule. */
  readonly pastNames?: ReadonlyMap<string, readonly LabelFeature[]>;
  /** The state's MEDSL label rule (medsl-labels), or null when its strings are district numbers. */
  readonly labelRule?: MedslDistrictRule | null;
};

export type Unmapped =
  | 'office_string'
  | 'district_code'
  | 'district_overlap'
  | 'position'
  | 'label'
  | 'senate_special_ambiguous'
  | 'statewide_ambiguous'
  | 'no_office';

const AT_LARGE: ReadonlySet<string> = new Set(['AT-LARGE', 'AT LARGE', 'STATEWIDE']);
const DISTRICT_CODE = /^0*(\d{1,3})(?:\s*[-,]?\s*(?:POSITION|POS\.?)\s*(\d{1,2}))?$/;
const CLASS_SUFFIX = /-class-([123])$/;
const POSITION_SUFFIX = /-position-(\d+|[a-z])$/;
const LETTER_A = 'a'.charCodeAt(0);
const LEGISLATIVE_LAYER: Readonly<Record<string, 'sldu' | 'sldl'>> = {
  'state-senate': 'sldu',
  'state-house': 'sldl',
};

/** The regular Senate class of a general election year: ((year - 2018) mod 6) / 2 + 1. */
export function senateClassForYear(year: number): 1 | 2 | 3 {
  const step = ((((year - 2018) % 6) + 6) % 6) / 2;
  return step === 0 ? 1 : step === 1 ? 2 : 3;
}

/**
 * The district number and position of a MEDSL district string: trimmed and upper-cased, digits
 * with an optional `POSITION <n>`; `AT-LARGE`, `AT LARGE` and `STATEWIDE` are district 0. Null
 * for anything else.
 */
export function parseDistrictCode(raw: string): { number: number; position: number | null } | null {
  const text = raw.trim().toUpperCase().replace(/\s+/g, ' ');
  if (AT_LARGE.has(text)) {
    return { number: 0, position: null };
  }
  const match = DISTRICT_CODE.exec(text);
  if (match?.[1] === undefined) {
    return null;
  }
  return {
    number: Number(match[1]),
    position: match[2] === undefined ? null : Number(match[2]),
  };
}

/** The class of a us-senate slug, from its `-class-<n>` suffix. */
export function senateClassOfSlug(slug: string): 1 | 2 | 3 | null {
  const found = CLASS_SUFFIX.exec(slug)?.[1];
  return found === '1' ? 1 : found === '2' ? 2 : found === '3' ? 3 : null;
}

/**
 * The position of a legislative office, from its slug's `-position-<n>` suffix, or from a
 * `-position-<letter>` suffix as the letter's place in the alphabet (Idaho's seats A and B are 1 and
 * 2), else null.
 */
export function positionOfSlug(slug: string): number | null {
  const found = POSITION_SUFFIX.exec(slug)?.[1];
  if (found === undefined) {
    return null;
  }
  return /^\d+$/.test(found) ? Number(found) : found.charCodeAt(0) - LETTER_A + 1;
}

/** Upper-case, every character outside A-Z and space removed, spaces collapsed. */
export function titleKey(value: string): string {
  return value
    .toUpperCase()
    .replace(/[^A-Z ]/g, '')
    .replace(/ +/g, ' ')
    .trim();
}

const STATE_TITLE_NAMES: ReadonlyMap<string, string> = new Map(
  PIPELINE_STATES.map((row) => [row.code, titleKey(row.name)]),
);

const JUDICIAL_TYPES: ReadonlySet<string> = new Set(['state-appellate-judge', 'trial-judge']);

/**
 * A statewide office title's key with the state's own name decoration removed (`Lieutenant Governor
 * of Alabama` -> `LIEUTENANT GOVERNOR`, `Minnesota State Auditor` -> `STATE AUDITOR`, `Clerk of
 * the Montana Supreme Court` -> `CLERK OF THE SUPREME COURT`).
 */
export function stripStateTitleKey(value: string, state: string): string {
  const key = titleKey(value);
  const stateName = STATE_TITLE_NAMES.get(state);
  if (stateName === undefined) {
    return key;
  }
  if (key.startsWith(`${stateName} `)) {
    return key.slice(stateName.length + 1);
  }
  if (key.endsWith(` OF ${stateName}`)) {
    return key.slice(0, -(stateName.length + 4));
  }
  const ofThe = ` OF THE ${stateName} `;
  const idx = key.indexOf(ofThe);
  if (idx !== -1) {
    return `${key.slice(0, idx)} OF THE ${key.slice(idx + ofThe.length)}`;
  }
  return key;
}

function senateOffice(row: MedslRow, ctx: MapContext): { slug: string } | { unmapped: Unmapped } {
  const regular = senateClassForYear(row.year);
  const regularSlug = ctx.senateByClass.get(regular);
  if (!row.special) {
    return regularSlug === undefined ? { unmapped: 'no_office' } : { slug: regularSlug };
  }
  // A special maps to the other seat only when the year has a regular seat and exactly one other.
  const others = [...ctx.senateByClass.entries()].filter(
    ([senateClass]) => senateClass !== regular,
  );
  const [other] = others;
  if (regularSlug === undefined || other === undefined || others.length !== 1) {
    return { unmapped: 'senate_special_ambiguous' };
  }
  return { slug: other[1] };
}

function currentDistrict(
  ctx: MapContext,
  year: number,
  layer: PastLayer,
  geoid: string,
): string | undefined {
  return ctx.overlap.get(`${String(year)}|${layer}|${geoid}`);
}

function houseOffice(row: MedslRow, ctx: MapContext): { slug: string } | { unmapped: Unmapped } {
  // A state with one district that year takes it whatever the district text says, an empty one
  // included; elsewhere the text gives the district number.
  const features = ctx.pastFeatures.get(`${String(row.year)}|cd`) ?? [];
  const [single] = features;
  let geoid: string;
  if (single !== undefined && features.length === 1) {
    geoid = single;
  } else {
    const code = parseDistrictCode(row.district);
    if (code === null || code.position !== null) {
      return { unmapped: 'district_code' };
    }
    geoid = `${ctx.stateFips}${String(code.number).padStart(2, '0')}`;
  }
  const key = currentDistrict(ctx, row.year, 'cd', geoid);
  if (key === undefined) {
    return { unmapped: 'district_overlap' };
  }
  const office = (ctx.officesByDistrict.get(key) ?? []).find((o) => o.officeTypeId === 'us-house');
  return office === undefined ? { unmapped: 'no_office' } : { slug: office.slug };
}

/**
 * The past district and position of a legislative row: through the state's label rule when it has
 * one (a string the rule cannot place is `label`), else from the district number and position.
 */
function legislativeDistrict(
  row: MedslRow,
  ctx: MapContext,
  layer: 'sldu' | 'sldl',
): { geoid: string; position: number | null } | { unmapped: Unmapped } {
  const rule = ctx.labelRule ?? null;
  if (rule !== null) {
    const past = ctx.pastNames?.get(`${String(row.year)}|${layer}`) ?? [];
    return rule(row.district, row.year, layer, past) ?? { unmapped: 'label' };
  }
  const code = parseDistrictCode(row.district);
  if (code === null) {
    return { unmapped: 'district_code' };
  }
  return {
    geoid: `${ctx.stateFips}${String(code.number).padStart(3, '0')}`,
    position: code.position,
  };
}

function legislativeOffice(
  row: MedslRow,
  ctx: MapContext,
  typeId: string,
  layer: 'sldu' | 'sldl',
): { slug: string } | { unmapped: Unmapped } {
  const code = legislativeDistrict(row, ctx, layer);
  if ('unmapped' in code) {
    return code;
  }
  const key = currentDistrict(ctx, row.year, layer, code.geoid);
  if (key === undefined) {
    return { unmapped: 'district_overlap' };
  }
  const offices = (ctx.officesByDistrict.get(key) ?? []).filter((o) => o.officeTypeId === typeId);
  const [only] = offices;
  if (only === undefined) {
    return { unmapped: 'no_office' };
  }
  if (offices.length === 1 && (code.position === null || code.position === only.position)) {
    return { slug: only.slug };
  }
  // A chamber elected by numbered positions: the row takes the office of its position.
  const match =
    code.position === null ? undefined : offices.find((o) => o.position === code.position);
  return match === undefined || offices.length === 1
    ? { unmapped: 'position' }
    : { slug: match.slug };
}

function statewideOffice(
  row: MedslRow,
  ctx: MapContext,
  typeId: string,
): { slug: string } | { unmapped: Unmapped } {
  const offices = ctx.statewideByType.get(typeId) ?? [];
  const [only] = offices;
  if (only === undefined) {
    return { unmapped: 'no_office' };
  }
  if (offices.length === 1) {
    return { slug: only.slug };
  }
  // Several offices of one type are told apart by title; non-judicial statewide templates often
  // decorate titles with the state's own name (`Lieutenant Governor of Alabama`, `Minnesota State
  // Auditor`) or omit a leading `State` (`Controller` vs `STATE CONTROLLER`), so fall back cleanly
  // when exact matching finds none.
  const wanted = titleKey(row.office);
  const exact = offices.filter((office) => titleKey(office.title) === wanted);
  let matches =
    exact.length > 0 || JUDICIAL_TYPES.has(typeId)
      ? exact
      : offices.filter((office) => stripStateTitleKey(office.title, ctx.state) === wanted);
  if (matches.length === 0 && !JUDICIAL_TYPES.has(typeId)) {
    const bareWanted = wanted.replace(/^STATE /u, '');
    matches = offices.filter(
      (office) =>
        stripStateTitleKey(office.title, ctx.state).replace(/^STATE /u, '') === bareWanted,
    );
  }
  const [match] = matches;
  return match === undefined || matches.length !== 1
    ? { unmapped: 'statewide_ambiguous' }
    : { slug: match.slug };
}

/** The office a row of the SENATE, HOUSE or STATE dataverse counts towards, or why none. */
export function resolveOffice(
  row: MedslRow,
  ctx: MapContext,
): { slug: string } | { unmapped: Unmapped } {
  switch (row.dataverse) {
    case 'SENATE':
      return senateOffice(row, ctx);
    case 'HOUSE':
      return houseOffice(row, ctx);
    case 'STATE': {
      const typeId = ctx.officeMap.get(row.office);
      if (typeId === undefined) {
        return { unmapped: 'office_string' };
      }
      const layer = LEGISLATIVE_LAYER[typeId];
      return layer === undefined
        ? statewideOffice(row, ctx, typeId)
        : legislativeOffice(row, ctx, typeId, layer);
    }
    default:
      return { unmapped: 'office_string' };
  }
}

// --- the concurrent top office (PIPE-turnout-class) ---

/** What the rows of one date held, before filtering by dataverse. */
export type DateOffices = {
  president: boolean;
  governor: boolean;
  statewide: boolean;
  legislature: boolean;
  federal: boolean;
};

export function emptyDateOffices(): DateOffices {
  return {
    president: false,
    governor: false,
    statewide: false,
    legislature: false,
    federal: false,
  };
}

const NOT_STATEWIDE: ReadonlySet<string> = new Set([
  'state-senate',
  'state-house',
  'state-appellate-judge',
]);

/** Marks what one row says about its date's ballot. `levels` gives each office type's level. */
export function noteDateOffice(
  seen: DateOffices,
  row: Pick<MedslRow, 'dataverse' | 'office'>,
  officeMap: ReadonlyMap<string, string>,
  levels: ReadonlyMap<string, string>,
): void {
  if (row.dataverse === 'PRESIDENT') {
    seen.president = true;
    return;
  }
  if (row.dataverse === 'SENATE' || row.dataverse === 'HOUSE') {
    seen.federal = true;
    return;
  }
  if (row.dataverse !== 'STATE') {
    return;
  }
  const typeId = officeMap.get(row.office);
  if (typeId === undefined) {
    return;
  }
  if (typeId === 'governor') {
    seen.governor = true;
  } else if (typeId === 'state-senate' || typeId === 'state-house') {
    seen.legislature = true;
  } else if (levels.get(typeId) === 'state' && !NOT_STATEWIDE.has(typeId)) {
    seen.statewide = true;
  }
}

/** The first that applies: president, governor, statewide, legislature, federal, else local. */
export function concurrentTopOffice(seen: DateOffices): ConcurrentTopOffice {
  if (seen.president) return 'president';
  if (seen.governor) return 'governor';
  if (seen.statewide) return 'statewide';
  if (seen.legislature) return 'legislature';
  if (seen.federal) return 'federal';
  return 'local';
}

// --- retention contests (PIPE-results-money step 5) ---

/** An office's retention elections by date, with the yes share its template entry asks for. */
export type RetentionOffice = {
  readonly dates: ReadonlySet<string>;
  readonly rule: RetentionRule | null;
};

/**
 * The offices with a `retention` election, by slug: the dates of those elections and the rule of
 * the office's template entry (`retention`, O-E), null when the entry states none.
 */
export function retentionOffices(input: {
  readonly elections: readonly Pick<BElection, 'office_key' | 'election_date' | 'kind'>[];
  readonly refs: readonly Pick<OfficeRefRow, 'slug' | 'template_key'>[];
  readonly template: StateTemplate | null;
}): ReadonlyMap<string, RetentionOffice> {
  const rules = new Map<string, RetentionRule>();
  if (input.template !== null) {
    for (const { entry } of templateOfficeEntries(input.template)) {
      if (entry.retention !== null) {
        rules.set(entry.key, {
          threshold_pct: entry.retention.threshold_pct.value,
          comparison: entry.retention.comparison,
        });
      }
    }
  }
  const templateKeys = new Map<string, string | null>();
  for (const ref of input.refs) {
    templateKeys.set(ref.slug, ref.template_key);
  }
  const dates = new Map<string, Set<string>>();
  for (const election of input.elections) {
    if (election.kind !== 'retention') {
      continue;
    }
    const known = dates.get(election.office_key) ?? new Set<string>();
    known.add(election.election_date);
    dates.set(election.office_key, known);
  }
  const out = new Map<string, RetentionOffice>();
  for (const [slug, onDates] of dates) {
    const key = templateKeys.get(slug) ?? null;
    out.set(slug, { dates: onDates, rule: key === null ? null : (rules.get(key) ?? null) });
  }
  return out;
}

/**
 * A contest's kind: `retention` when its office's election on that date is a retention election,
 * else the kind its MEDSL stage gives.
 */
export function contestKind(
  kind: ElectionKind,
  slug: string,
  date: string,
  retention: ReadonlyMap<string, RetentionOffice>,
): ElectionKind {
  return retention.get(slug)?.dates.has(date) === true ? 'retention' : kind;
}

/** The retention rule of a contest's office, null when it has none (more than half retains). */
export function retentionRuleOf(
  slug: string,
  retention: ReadonlyMap<string, RetentionOffice>,
): RetentionRule | null {
  return retention.get(slug)?.rule ?? null;
}
