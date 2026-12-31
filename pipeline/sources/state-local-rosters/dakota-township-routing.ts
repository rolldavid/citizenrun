// Dakota township routing, geographic conflict guards, quarterly road-mile reconciliation,
// and Charles Mix County SD supervisor contact parser (CR-73 / DN-167).
//
// Invariants:
// - Never retries a refused/access-held host via substitute paths; paused and owner routes stay held.
// - Zero road miles never triggers automatic township dissolution; similarly named Odessa units
//   across Hettinger ND, Ramsey ND, and South Dakota remain strictly separate by (state, fips, unitKey).
// - Official-site-table entries require same-state unit confirmation before bucketing or transfer
//   (guarding against cross-state collisions such as Fawn River MI/ND and Texarkana AR/TX).
// - Charles Mix County SD (`https://charlesmixcounty.gov/township/`): splits two supervisor labels
//   on ampersand in memory BEFORE stripping contact fields, omits the two county-service labels,
//   and leaves the 3rd supervisor seat (and Clerk/Treasurer) explicitly unresolved.
import { load } from 'cheerio';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanHolder,
  finalizeDirectoryRead,
  normalizeCase,
  streamTransient,
} from './batch23-shared.ts';
import {
  directoryRow,
  readFailure,
  rowCarriesContact,
  words,
  type DirectoryRead,
  type DirectoryRow,
  type DirectorySource,
} from './types.ts';

export const SOURCE_IDS = ['sd-charles-mix-townships'] as const;

export const SD_CHARLES_MIX_URL = 'https://charlesmixcounty.gov/township/';

export const SD_CHARLES_MIX_TOWNSHIPS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'SD',
  name: 'Charles Mix County — Township Supervisors Contact List',
  publisher: 'Charles Mix County, South Dakota',
  url: SD_CHARLES_MIX_URL,
  hosts: ['charlesmixcounty.gov'],
  form: 'html',
  cadence: 'weekly',
  terms: { decision: 'no_terms_found', url: null, sentence: null, readOn: '2026-12-30' },
  fields: ['officeTitle', 'bodyName', 'holder'],
  notes:
    'Streams the Charles Mix County township supervisor contact page in memory, splits two supervisor names on ampersand before filtering phone/address text, omits county-service blocks, and leaves the 3rd supervisor position and Clerk/Treasurer unresolved (no election date or term proof).',
};

// --- 1. Dakota 100-county routing & watch builder ------------------------------------------------

export type DakotaRouteKind =
  | 'configured_directory'
  | 'configured_directory_access_hold'
  | 'configured_owner'
  | 'configured_owner_access_hold'
  | 'eight_reader_test'
  | 'other_prior_route'
  | 'other_prior_route_access_hold'
  | 'other_prior_route_no_verified_read'
  | 'part9_missing';

export type DakotaCountyRouteRecord = {
  readonly fips: string;
  readonly county: string;
  readonly state: 'ND' | 'SD';
  readonly units: number;
  readonly groups: number;
  readonly structuralSeats: number;
  readonly kind: DakotaRouteKind;
  readonly reader: string | null;
  readonly entryUrl: string | null;
  readonly paused?: boolean;
};

export type DakotaGroupWatch = {
  readonly groupSlug: string;
  readonly state: 'ND' | 'SD';
  readonly countyFips: string;
  readonly unitKey: string;
  readonly status:
    'active_route' | 'held_access' | 'held_owner' | 'held_paused' | 'discovery_needed';
  readonly routeKind: DakotaRouteKind;
  readonly entryUrl: string | null;
  readonly retryRefusedHost: false;
  readonly clockRule: 'nd_local_march' | 'sd_first_tuesday_or_weather';
};

export function isDakotaRouteAccessHeld(kind: DakotaRouteKind): boolean {
  return (
    kind === 'configured_directory_access_hold' ||
    kind === 'configured_owner_access_hold' ||
    kind === 'other_prior_route_access_hold'
  );
}

export function isDakotaRouteOwnerHeld(kind: DakotaRouteKind): boolean {
  return kind === 'configured_owner' || kind === 'configured_owner_access_hold';
}

/**
 * Builds one watch per Dakota township office group from a county route map, strictly keeping
 * access-held, paused, and owner-edition routes held without permitting substitute-path retries
 * against refused hosts.
 */
export function buildDakotaTownshipWatches(input: {
  readonly groups: readonly {
    readonly slug: string;
    readonly state: 'ND' | 'SD';
    readonly countyFips: string;
    readonly unitKey: string;
  }[];
  readonly routesByFips: ReadonlyMap<string, DakotaCountyRouteRecord>;
  readonly pausedCountyFips?: ReadonlySet<string>;
}): {
  readonly watches: readonly DakotaGroupWatch[];
  readonly counts: {
    readonly total: number;
    readonly activeRoute: number;
    readonly heldAccess: number;
    readonly heldOwner: number;
    readonly heldPaused: number;
    readonly discoveryNeeded: number;
  };
} {
  // Default paused counties from Part 9 / Wave 12 (Hettinger 38041, Slope 38087, Lyman 46085).
  const paused = input.pausedCountyFips ?? new Set(['38041', '38087', '46085']);
  const watches: DakotaGroupWatch[] = [];
  let activeRoute = 0;
  let heldAccess = 0;
  let heldOwner = 0;
  let heldPaused = 0;
  let discoveryNeeded = 0;

  for (const group of input.groups) {
    const route = input.routesByFips.get(group.countyFips);
    const clockRule = group.state === 'ND' ? 'nd_local_march' : 'sd_first_tuesday_or_weather';
    let status: DakotaGroupWatch['status'];
    let entryUrl: string | null = route?.entryUrl ?? null;

    if (route === undefined) {
      status = 'discovery_needed';
      entryUrl = null;
      discoveryNeeded += 1;
    } else if (route.paused === true || paused.has(group.countyFips)) {
      status = 'held_paused';
      entryUrl = null;
      heldPaused += 1;
    } else if (isDakotaRouteAccessHeld(route.kind)) {
      status = 'held_access';
      entryUrl = null;
      heldAccess += 1;
    } else if (isDakotaRouteOwnerHeld(route.kind)) {
      status = 'held_owner';
      entryUrl = null;
      heldOwner += 1;
    } else if (entryUrl === null || entryUrl.trim() === '') {
      status = 'discovery_needed';
      entryUrl = null;
      discoveryNeeded += 1;
    } else {
      status = 'active_route';
      activeRoute += 1;
    }

    watches.push({
      groupSlug: group.slug,
      state: group.state,
      countyFips: group.countyFips,
      unitKey: group.unitKey,
      status,
      routeKind: route?.kind ?? 'part9_missing',
      entryUrl,
      retryRefusedHost: false,
      clockRule,
    });
  }

  return {
    watches,
    counts: {
      total: watches.length,
      activeRoute,
      heldAccess,
      heldOwner,
      heldPaused,
      discoveryNeeded,
    },
  };
}

// --- 2. ND Quarterly Road-Mile Crosswalk & Odessa Disambiguation --------------------------------

export type RawRoadMileRow = {
  readonly county: string;
  readonly printedLabel: string;
  readonly page: number;
  readonly miles: number | null;
  /** True when this line is a wrapped continuation of the preceding label across a page break. */
  readonly wrappedContinuation?: boolean;
};

export type KnownDakotaUnit = {
  readonly state: 'ND' | 'SD';
  readonly countyFips: string;
  readonly county: string;
  readonly unitKey: string;
  readonly name: string;
  readonly supervisorSlug: string;
};

export type RoadCrosswalkEntry = {
  readonly county: string;
  readonly printedLabel: string;
  readonly julyMiles: number | null;
  readonly octoberMiles: number | null;
  readonly unitKey: string | null;
  readonly supervisorSlug: string | null;
  readonly disposition:
    | 'matched_positive'
    | 'matched_recovered_positive'
    | 'matched_zero_review_only'
    | 'unmatched_fiscal_label';
  /** Zero road miles NEVER triggers automatic dissolution. */
  readonly autoDissolve: false;
};

function normCountyTown(county: string, label: string): string {
  const c = words(county)
    .toLowerCase()
    .replace(/\s+county$/iu, '');
  const t = words(label)
    .toLowerCase()
    .replace(/\s+township$/iu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
  return `${c}|${t}`;
}

/** Reassembles wrapped township rows across page breaks (e.g., `South` + `Olga` -> `South Olga`). */
export function reassembleWrappedRoadRows(rows: readonly RawRoadMileRow[]): RawRoadMileRow[] {
  const out: RawRoadMileRow[] = [];
  for (const row of rows) {
    const prev = out.at(-1);
    if (
      row.wrappedContinuation === true &&
      prev !== undefined &&
      prev.county.toLowerCase() === row.county.toLowerCase()
    ) {
      out[out.length - 1] = {
        county: prev.county,
        printedLabel: words(`${prev.printedLabel} ${row.printedLabel}`),
        page: prev.page,
        miles: row.miles ?? prev.miles,
      };
    } else {
      out.push({
        county: words(row.county),
        printedLabel: words(row.printedLabel),
        page: row.page,
        miles: row.miles,
      });
    }
  }
  return out;
}

/**
 * Reconciles July vs October ND State Treasurer quarterly township road reports against known
 * ND township units by exact `(county, normalized township)` without ever dissolving a township
 * on zero road miles, without colliding similarly named Odessa units across counties or states,
 * and preserving unmatched fiscal labels and missing older units for manual review.
 */
export function reconcileNdRoadMilesCrosswalk(input: {
  readonly julyRows: readonly RawRoadMileRow[];
  readonly octoberRows: readonly RawRoadMileRow[];
  readonly knownUnits: readonly KnownDakotaUnit[];
}): {
  readonly entries: readonly RoadCrosswalkEntry[];
  readonly unmatchedFiscalLabels: readonly RoadCrosswalkEntry[];
  readonly missingOlderUnits: readonly KnownDakotaUnit[];
  readonly persistentZeroUnits: readonly RoadCrosswalkEntry[];
  readonly recoveredFromZeroUnits: readonly RoadCrosswalkEntry[];
} {
  const july = reassembleWrappedRoadRows(input.julyRows);
  const october = reassembleWrappedRoadRows(input.octoberRows);

  // Only index ND units by exact (county, normalized township) so Ramsey ND Odessa, Hettinger ND
  // Odessa, and SD Odessa can NEVER collide or transfer across counties/states.
  const unitByKey = new Map<string, KnownDakotaUnit | null>();
  for (const u of input.knownUnits) {
    if (u.state !== 'ND') continue;
    const k = normCountyTown(u.county, u.name);
    unitByKey.set(k, unitByKey.has(k) ? null : u);
  }

  const combined = new Map<
    string,
    {
      readonly county: string;
      readonly printedLabel: string;
      julyMiles: number | null;
      octoberMiles: number | null;
    }
  >();

  for (const r of july) {
    const k = normCountyTown(r.county, r.printedLabel);
    combined.set(k, {
      county: r.county,
      printedLabel: r.printedLabel,
      julyMiles: r.miles,
      octoberMiles: null,
    });
  }
  for (const r of october) {
    const k = normCountyTown(r.county, r.printedLabel);
    const existing = combined.get(k);
    if (existing !== undefined) {
      existing.octoberMiles = r.miles;
    } else {
      combined.set(k, {
        county: r.county,
        printedLabel: r.printedLabel,
        julyMiles: null,
        octoberMiles: r.miles,
      });
    }
  }

  const matchedUnitKeys = new Set<string>();
  const entries: RoadCrosswalkEntry[] = [];
  const unmatchedFiscalLabels: RoadCrosswalkEntry[] = [];
  const persistentZeroUnits: RoadCrosswalkEntry[] = [];
  const recoveredFromZeroUnits: RoadCrosswalkEntry[] = [];

  for (const [k, rec] of combined) {
    const unit = unitByKey.get(k) ?? null;
    const jPos = rec.julyMiles !== null && rec.julyMiles > 0;
    const oPos = rec.octoberMiles !== null && rec.octoberMiles > 0;
    const jZero = rec.julyMiles === 0;
    const oZero = rec.octoberMiles === 0;

    if (unit === null) {
      const entry: RoadCrosswalkEntry = {
        county: rec.county,
        printedLabel: rec.printedLabel,
        julyMiles: rec.julyMiles,
        octoberMiles: rec.octoberMiles,
        unitKey: null,
        supervisorSlug: null,
        disposition: 'unmatched_fiscal_label',
        autoDissolve: false,
      };
      entries.push(entry);
      unmatchedFiscalLabels.push(entry);
      continue;
    }

    matchedUnitKeys.add(unit.unitKey);
    let disposition: RoadCrosswalkEntry['disposition'];
    if (jZero && oPos) {
      disposition = 'matched_recovered_positive';
    } else if (jPos || oPos) {
      disposition = 'matched_positive';
    } else {
      disposition = 'matched_zero_review_only';
    }

    const entry: RoadCrosswalkEntry = {
      county: rec.county,
      printedLabel: rec.printedLabel,
      julyMiles: rec.julyMiles,
      octoberMiles: rec.octoberMiles,
      unitKey: unit.unitKey,
      supervisorSlug: unit.supervisorSlug,
      disposition,
      autoDissolve: false,
    };
    entries.push(entry);
    if (jZero && oPos) recoveredFromZeroUnits.push(entry);
    if (jZero && oZero) persistentZeroUnits.push(entry);
  }

  const missingOlderUnits = input.knownUnits.filter(
    (u) => u.state === 'ND' && !matchedUnitKeys.has(u.unitKey),
  );

  return {
    entries,
    unmatchedFiscalLabels,
    missingOlderUnits,
    persistentZeroUnits,
    recoveredFromZeroUnits,
  };
}

// --- 3. Official-Site-Tables Geographic State Conflict Validator --------------------------------

export type OfficialSiteStateConflict = {
  readonly seedState: string;
  readonly expectedState: string;
  readonly unitKey: string;
  readonly url: string;
  readonly disposition: 'hold_state_mismatch';
};

export type OfficialSiteEntryTuple = readonly [string, string, string, 0 | 1];

/**
 * Reconciles `data/official-site-tables.json` tuples against a canonical `unitKey -> state`
 * registry BEFORE indexing by state so cross-state collisions (such as Michigan's Fawn River
 * `census:167288` listed under ND or Arkansas's Texarkana `census:100413` listed under TX) are
 * strictly held and never transferred automatically without verification.
 */
export function validateOfficialSiteStateConflicts(
  entries: readonly OfficialSiteEntryTuple[],
  unitStateRegistry: ReadonlyMap<string, string>,
  reviewedExceptions: ReadonlySet<string> = new Set(),
): {
  readonly admitted: readonly OfficialSiteEntryTuple[];
  readonly conflicts: readonly OfficialSiteStateConflict[];
  readonly unverifiedUnits: readonly OfficialSiteEntryTuple[];
} {
  const admitted: OfficialSiteEntryTuple[] = [];
  const conflicts: OfficialSiteStateConflict[] = [];
  const unverifiedUnits: OfficialSiteEntryTuple[] = [];

  for (const tuple of entries) {
    const [seedState, unitKey, url] = tuple;
    const expectedState = unitStateRegistry.get(unitKey);
    if (expectedState === undefined) {
      unverifiedUnits.push(tuple);
      continue;
    }
    if (expectedState.toUpperCase() !== seedState.toUpperCase()) {
      const exceptionKey = `${seedState.toUpperCase()}|${unitKey}`;
      if (!reviewedExceptions.has(exceptionKey)) {
        conflicts.push({
          seedState: seedState.toUpperCase(),
          expectedState: expectedState.toUpperCase(),
          unitKey,
          url,
          disposition: 'hold_state_mismatch',
        });
        continue;
      }
    }
    admitted.push(tuple);
  }

  return { admitted, conflicts, unverifiedUnits };
}

// --- 4. Charles Mix County SD Supervisor Contact Parser (DN-167 / CR-73) -------------------------

const CHARLES_MIX_COUNTY_SERVICE_RE =
  /\b(?:county\s+(?:highway|commission|service|auditor|road|weed|sheriff|office|departments?)|unorganized|secondary\s+road|state\s+highway|courthouse)\b/iu;

const CONTACT_TRIM_RE =
  /(?:@|\b(?:phone|ph\.?|cell|home|tel\.?|fax|email|e-?mail|address)\s*:?|\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}|\b\d{3}-\d{4}\b|\b(?:p\.?\s*o\.?\s*box|po\s+box|box\s+\d+)\b|\b\d{2,6}\s+[A-Za-z0-9.'#-]+\s+(?:st\.?|street|ave\.?|avenue|rd\.?|road|dr\.?|drive|ln\.?|lane|hwy\.?|highway|ct\.?|pl\.?)\b|\b57[0-7]\d{2}\b)/iu;

function extractNameBeforeContact(segment: string): string | null {
  let text = words(
    segment
      .replace(/^[:;\-–—,\s]+/u, '')
      .replace(/\b(?:supervisors?|chair(?:man|person)?|board|contact)\s*:?\s*/giu, ''),
  );
  const contactIdx = text.search(CONTACT_TRIM_RE);
  if (contactIdx >= 0) {
    text = text.slice(0, contactIdx);
  }
  text = words(text.replace(/[,;:\-–—.]+$/u, ''));
  if (text === '' || /\d|@/u.test(text) || CHARLES_MIX_COUNTY_SERVICE_RE.test(text)) {
    return null;
  }
  const normalized = /^[A-Z\s.'-]+$/u.test(text) ? normalizeCase(text) : text;
  const holder = cleanHolder(normalized);
  return holder?.full ?? null;
}

export type CharlesMixTownshipAudit = {
  readonly rows: readonly DirectoryRow[];
  readonly skippedCountyServiceLabels: readonly string[];
  readonly townshipsParsed: number;
  readonly unresolvedThirdSeats: number;
};

/**
 * Parses the Charles Mix County SD official township supervisor contact page (`DN-167`):
 * - Reads the `<strong>` heading in each `<p>` paragraph.
 * - Omits county-service headings (e.g., County Highway / Unorganized County Service labels).
 * - Splits the paragraph's following text on `&` IN MEMORY BEFORE filtering contact fields
 *   so both listed supervisor names are recovered cleanly with zero contact leakage.
 * - Keeps the 3rd supervisor seat (and Clerk/Treasurer) unresolved; emits contact-list proof
 *   with `termStart: null`, `termEnd: null`, and no inferred election date.
 */
export function parseCharlesMixTownshipsHtml(
  html: string,
  sourceUrl: string,
  readOn: string,
): CharlesMixTownshipAudit {
  const $ = load(html);
  $('script, style, noscript').remove();

  const rows: DirectoryRow[] = [];
  const skippedCountyServiceLabels: string[] = [];
  const parsedTownships = new Set<string>();

  $('p').each((_, pEl) => {
    const strongEl = $(pEl).find('strong, b').first();
    if (strongEl.length === 0) return;

    const rawHeading = words(strongEl.text())
      .replace(/[:\-–—]+$/u, '')
      .trim();
    if (rawHeading === '') return;

    if (CHARLES_MIX_COUNTY_SERVICE_RE.test(rawHeading)) {
      skippedCountyServiceLabels.push(rawHeading);
      return;
    }

    const townName = words(rawHeading.replace(/\s+township$/iu, '').replace(/\s+twp\.?$/iu, ''));
    if (townName === '' || townName.length < 2 || /\d/u.test(townName)) return;
    const normalizedTown = /^[A-Z\s.'-]+$/u.test(townName) ? normalizeCase(townName) : townName;

    // Extract text following the strong heading inside this paragraph, preserving line breaks as spaces.
    const clone = $(pEl).clone();
    clone.find('strong, b').first().remove();
    clone.find('br').replaceWith(' ');
    const followingText = words(clone.text());
    if (followingText === '') return;

    // CRITICAL DN-167 rule: split on ampersand IN MEMORY BEFORE filtering out contact fields!
    const segments = followingText.split(/\s*&\s*/u);
    const seenNames = new Set<string>();
    const names: string[] = [];
    for (const seg of segments) {
      const cleaned = extractNameBeforeContact(seg);
      if (cleaned === null) continue;
      const lower = cleaned.toLowerCase();
      if (seenNames.has(lower)) continue;
      seenNames.add(lower);
      names.push(cleaned);
    }

    // Charles Mix paragraphs carry at most 2 supervisor contact labels; 3rd seat stays unresolved.
    const admittedNames = names.slice(0, 2);
    if (admittedNames.length === 0) return;
    parsedTownships.add(normalizedTown.toLowerCase());

    for (const fullName of admittedNames) {
      const holder = cleanHolder(fullName);
      if (holder === null) continue;
      const row = directoryRow({
        directory: SD_CHARLES_MIX_TOWNSHIPS.key,
        unit: { state: 'SD', county: 'Charles Mix', kind: 'township', name: normalizedTown },
        officeTitle: 'Supervisor',
        bodyName: 'Board of Supervisors',
        holder,
        role: null,
        termStart: null,
        termEnd: null,
        selection: 'elected',
        sourceUrl,
        quote: `${normalizedTown} Township | Supervisor contact | ${holder.full}`,
        readOn,
      });
      if (!rowCarriesContact(row)) {
        rows.push(row);
      }
    }
  });

  return {
    rows,
    skippedCountyServiceLabels,
    townshipsParsed: parsedTownships.size,
    unresolvedThirdSeats: parsedTownships.size,
  };
}

/** Streams and parses the Charles Mix County SD township supervisor contact page in memory. */
export async function readSdCharlesMixTownships(ctx: RunContext): Promise<DirectoryRead> {
  const fetched = await streamTransient(ctx, SD_CHARLES_MIX_URL, 'SD');
  if (fetched.kind !== 'ok') return readFailure(SD_CHARLES_MIX_TOWNSHIPS.key, fetched);
  const html = fetched.bytes.toString('utf8');
  const audit = parseCharlesMixTownshipsHtml(html, fetched.finalUrl, ctx.today);
  return finalizeDirectoryRead(SD_CHARLES_MIX_TOWNSHIPS.key, fetched.finalUrl, [...audit.rows], 1);
}
