// Federal Bureau of Indian Affairs (BIA) Tribal Leaders Directory reader and weekly tribal
// leadership orchestrator.
//
// Queries the BIA ArcGIS FeatureServer using an explicit non-contact `outFields` allowlist so
// personal phone numbers, fax numbers, email addresses, and street/mailing addresses are never
// requested over the wire. Enforces strict post-election freshness:
// - Keeps `nextElection` only when strictly after `readOn` (supporting both day and month
//   precision such as "July 2027"); past election dates are never surfaced as upcoming and
//   instead hold the leader pending second-source confirmation.
// - Derives upcoming election dates from explicit yearly/odd-year/even-year rules in `notes`
//   when `nextelection` is past or absent, preserving the rule as the quote.
// - Extracts explicit `"N year term"` lengths from `notes` only (never from date gaps or
//   election-frequency phrases).
// - Runs the weekly tribal council reader against tribe websites and releases held leaders only
//   when a verified council page names the same first and last name as head with a modification
//   date strictly after the past election date (or a printed term extending past `readOn`).
import { createHash } from 'node:crypto';
import { looksPersonal } from '@citizenrun/shared';
import type { RunContext } from '../lib/runner.ts';
import { holderName, officialUrl, words } from './state-local-rosters/types.ts';
import {
  canReleaseHeldTribalLeader,
  computeNextTribalElectionFromRule,
  parseBiaTermLength,
  readTribalCouncils,
  type ComputedTribalElectionDate,
  type TribalCouncilReadResult,
  type TribalLeaderSeed,
  type TribeCouncilCrawlOutcome,
} from './tribal-councils.ts';

export const SOURCE_IDS = ['bia-tribal-leaders'] as const;

export const BIA_TRIBAL_LEADERS_URL =
  'https://services1.arcgis.com/UxqqIfhng71wUT9x/arcgis/rest/services/TribalLeadership_Directory/FeatureServer/0/query';

/** Minimum expected rows in the federal BIA directory before triggering a short-read alarm. */
export const BIA_MIN_EXPECTED_ROWS = 560;

/**
 * Explicit allowlist of non-contact columns requested from the BIA FeatureServer.
 * Deliberately excludes `phone`, `fax`, `email`, `physicaladdress`, and all `mailingaddress*`
 * columns so contact details are never fetched.
 */
export const BIA_ALLOWED_OUT_FIELDS = [
  'OBJECTID',
  'tribefullname',
  'tribealternatename',
  'tribalcomponent',
  'tribeshortname',
  'tribalcomponentname',
  'firstname',
  'middlename',
  'lastname',
  'suffix',
  'jobtitle',
  'biaregion',
  'state',
  'website',
  'dateelected',
  'nextelection',
  'notes',
  'LARtype',
] as const;

const MAX_ARCGIS_BYTES = 12_000_000;
const ARCGIS_PAGE_SIZE = 2000;
const MAX_ARCGIS_PAGES = 5;

const MONTHS_BY_NAME: Readonly<Record<string, string>> = Object.freeze({
  jan: '01',
  january: '01',
  feb: '02',
  february: '02',
  mar: '03',
  march: '03',
  apr: '04',
  april: '04',
  may: '05',
  jun: '06',
  june: '06',
  jul: '07',
  july: '07',
  aug: '08',
  august: '08',
  sep: '09',
  sept: '09',
  september: '09',
  oct: '10',
  october: '10',
  nov: '11',
  november: '11',
  dec: '12',
  december: '12',
});

export type BiaParsedDate = {
  readonly value: string;
  readonly precision: 'day' | 'month';
};

/**
 * Parses a BIA directory date field (`YYYY-MM-DD`, `M/D/YYYY`, Unix epoch ms, or word month-year
 * such as `"July 2027"`), preserving month precision when no day is stated.
 */
export function parseBiaTribalDate(raw: unknown): BiaParsedDate | null {
  if (raw === null || raw === undefined) return null;

  if (typeof raw === 'number' && Number.isFinite(raw)) {
    const dt = new Date(raw);
    const year = dt.getUTCFullYear();
    if (Number.isNaN(dt.getTime()) || year < 1990 || year > 2100) return null;
    return { value: dt.toISOString().slice(0, 10), precision: 'day' };
  }

  if (typeof raw !== 'string') return null;
  const text = words(raw);
  if (text === '') return null;

  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:[T\s].*)?$/u.exec(text);
  if (iso !== null) {
    const y = Number(iso[1]);
    const m = Number(iso[2]);
    const d = Number(iso[3]);
    const check = new Date(Date.UTC(y, m - 1, d));
    if (
      y >= 1990 &&
      y <= 2100 &&
      check.getUTCFullYear() === y &&
      check.getUTCMonth() === m - 1 &&
      check.getUTCDate() === d
    ) {
      return { value: `${iso[1] ?? ''}-${iso[2] ?? ''}-${iso[3] ?? ''}`, precision: 'day' };
    }
    return null;
  }

  const slash = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/u.exec(text);
  if (slash !== null) {
    const m = Number(slash[1]);
    const d = Number(slash[2]);
    const y = Number(slash[3]);
    const check = new Date(Date.UTC(y, m - 1, d));
    if (
      y >= 1990 &&
      y <= 2100 &&
      check.getUTCFullYear() === y &&
      check.getUTCMonth() === m - 1 &&
      check.getUTCDate() === d
    ) {
      return {
        value: `${String(y)}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`,
        precision: 'day',
      };
    }
    return null;
  }

  const namedDay =
    /^(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?\s+(\d{1,2}),?\s+((?:19|20)\d{2})$/iu.exec(
      text,
    );
  if (namedDay !== null) {
    const mon = MONTHS_BY_NAME[(namedDay[1] ?? '').toLowerCase()];
    const d = Number(namedDay[2]);
    const y = Number(namedDay[3]);
    if (mon !== undefined) {
      const check = new Date(Date.UTC(y, Number(mon) - 1, d));
      if (
        y >= 1990 &&
        y <= 2100 &&
        check.getUTCFullYear() === y &&
        check.getUTCMonth() === Number(mon) - 1 &&
        check.getUTCDate() === d
      ) {
        return { value: `${String(y)}-${mon}-${String(d).padStart(2, '0')}`, precision: 'day' };
      }
    }
    return null;
  }

  const namedMonth =
    /^(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t|tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)\.?,?\s+((?:19|20)\d{2})$/iu.exec(
      text,
    );
  if (namedMonth !== null) {
    const mon = MONTHS_BY_NAME[(namedMonth[1] ?? '').toLowerCase()];
    const y = Number(namedMonth[2]);
    if (mon !== undefined && y >= 1990 && y <= 2100) {
      return { value: `${String(y)}-${mon}`, precision: 'month' };
    }
  }

  const isoMonth = /^((?:19|20)\d{2})-(\d{2})$/u.exec(text);
  if (isoMonth !== null) {
    const y = Number(isoMonth[1]);
    const m = Number(isoMonth[2]);
    if (y >= 1990 && y <= 2100 && m >= 1 && m <= 12) {
      return { value: `${isoMonth[1] ?? ''}-${isoMonth[2] ?? ''}`, precision: 'month' };
    }
  }

  return null;
}

/** True when `parsed` is strictly after `readOn` (`YYYY-MM-DD`). */
export function isBiaDateAfterToday(parsed: BiaParsedDate, readOn: string): boolean {
  if (parsed.precision === 'day') {
    return parsed.value > readOn;
  }
  return parsed.value > readOn.slice(0, 7);
}

export type BiaTribalLeaderRecord = {
  /** Stable federal source identifier (`bia:<OBJECTID>`), never keyed by tribe name alone. */
  readonly sourceKey: string;
  readonly oid: number;
  readonly tribeName: string;
  readonly alternateName: string | null;
  readonly isBand: boolean;
  readonly bandName: string | null;
  readonly state: string | null;
  readonly biaRegion: string | null;
  readonly leaderFirst: string | null;
  readonly leaderLast: string | null;
  readonly leaderFull: string | null;
  readonly leaderTitle: string | null;
  readonly website: string | null;
  readonly dateElected: string | null;
  /** Future next-election date strictly after `readOn` (direct or derived from rule). */
  readonly nextElection: string | null;
  readonly nextElectionPrecision: 'day' | 'month' | null;
  readonly nextElectionDerivedFromRule: boolean;
  readonly nextElectionQuote: string | null;
  /** Past `nextelection` date recorded in the federal layer (never shown as upcoming). */
  readonly pastElectionDate: string | null;
  /** Explicit `"N year term"` extracted from `notes`; null when absent or cadence-only. */
  readonly termYears: number | null;
  readonly termYearsQuote: string | null;
  /**
   * True when the leader is held pending second-source confirmation (e.g. printed `nextelection`
   * already passed or is missing).
   */
  readonly leaderHeld: boolean;
  readonly holdReason: 'past_election' | 'missing_election_date' | null;
};

function cleanNonPersonalString(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = words(raw);
  if (cleaned === '' || looksPersonal(cleaned)) return null;
  return cleaned;
}

function cleanTribalWebsite(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const firstToken = raw.trim().split(/\s+/u)[0];
  if (!firstToken) return null;
  return officialUrl(firstToken);
}

function normalizeStateCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toUpperCase();
  return /^[A-Z]{2}$/u.test(cleaned) ? cleaned : null;
}

/**
 * Parses one BIA FeatureServer attribute object into a contact-free `BiaTribalLeaderRecord`.
 * Enforces future-only `nextElection`, explicit `"N year term"` parsing, and rule-based fallback
 * date computation.
 */
export function parseBiaTribalLeaderFeature(
  attributes: Readonly<Record<string, unknown>>,
  readOn: string,
): BiaTribalLeaderRecord | null {
  const oidRaw = attributes['OBJECTID'];
  const oid = typeof oidRaw === 'number' ? oidRaw : Number(oidRaw);
  if (!Number.isInteger(oid) || oid <= 0) return null;

  const tribeName = cleanNonPersonalString(attributes['tribefullname']);
  if (tribeName === null) return null;

  const alternateName = cleanNonPersonalString(attributes['tribealternatename']);
  const bandName =
    cleanNonPersonalString(attributes['tribalcomponentname']) ??
    cleanNonPersonalString(attributes['tribalcomponent']);
  const larType = cleanNonPersonalString(attributes['LARtype']);
  const isBand =
    bandName !== null ||
    (larType !== null && /\b(?:band|affiliate|chapter|branch)\b/iu.test(larType));

  const state = normalizeStateCode(attributes['state']);
  const biaRegion = cleanNonPersonalString(attributes['biaregion']);
  const leaderTitle = cleanNonPersonalString(attributes['jobtitle']);
  const website = cleanTribalWebsite(attributes['website']);

  const firstRaw = cleanNonPersonalString(attributes['firstname']);
  const middleRaw = cleanNonPersonalString(attributes['middlename']);
  const lastRaw = cleanNonPersonalString(attributes['lastname']);
  const suffixRaw = cleanNonPersonalString(attributes['suffix']);

  const joinedName = words(
    [firstRaw, middleRaw, lastRaw, suffixRaw].filter((p): p is string => p !== null).join(' '),
  );
  const parsedHolder = joinedName !== '' ? holderName(joinedName) : null;
  const leaderFull =
    parsedHolder?.full ?? (firstRaw && lastRaw ? words(`${firstRaw} ${lastRaw}`) : null);

  const electedParsed = parseBiaTribalDate(attributes['dateelected']);
  const rawNextParsed = parseBiaTribalDate(attributes['nextelection']);
  const notesClean = cleanNonPersonalString(attributes['notes']);

  let nextElection: string | null = null;
  let nextElectionPrecision: 'day' | 'month' | null = null;
  let nextElectionDerivedFromRule = false;
  let nextElectionQuote: string | null = null;
  let pastElectionDate: string | null = null;
  let leaderHeld = false;
  let holdReason: BiaTribalLeaderRecord['holdReason'] = null;

  if (rawNextParsed !== null) {
    if (isBiaDateAfterToday(rawNextParsed, readOn)) {
      nextElection = rawNextParsed.value;
      nextElectionPrecision = rawNextParsed.precision;
      const rawNextStr =
        typeof attributes['nextelection'] === 'string'
          ? attributes['nextelection']
          : rawNextParsed.value;
      nextElectionQuote = words(rawNextStr);
    } else {
      pastElectionDate = rawNextParsed.value;
      leaderHeld = true;
      holdReason = 'past_election';
    }
  } else {
    leaderHeld = true;
    holdReason = 'missing_election_date';
  }

  // When the printed `nextelection` date is past or missing, check `notes` for an explicit
  // recurring calendar rule (yearly, odd-numbered years, or even-numbered years).
  if (nextElection === null && notesClean !== null) {
    const computed: ComputedTribalElectionDate | null = computeNextTribalElectionFromRule(
      notesClean,
      readOn,
    );
    if (computed !== null) {
      nextElection = computed.nextDate;
      nextElectionPrecision = computed.precision;
      nextElectionDerivedFromRule = true;
      nextElectionQuote = computed.quote;
    }
  }

  const termYears = parseBiaTermLength(notesClean);
  const termYearsQuote = termYears !== null && notesClean !== null ? notesClean : null;

  return {
    sourceKey: `bia:${String(oid)}`,
    oid,
    tribeName,
    alternateName,
    isBand,
    bandName,
    state,
    biaRegion,
    leaderFirst: firstRaw,
    leaderLast: lastRaw,
    leaderFull,
    leaderTitle,
    website,
    dateElected: electedParsed?.value ?? null,
    nextElection,
    nextElectionPrecision,
    nextElectionDerivedFromRule,
    nextElectionQuote,
    pastElectionDate,
    termYears,
    termYearsQuote,
    leaderHeld,
    holdReason,
  };
}

/**
 * Computes a deterministic SHA-256 hash over the kept columns of the BIA leaders list.
 * Used as the real change signal because the ArcGIS layer edit timestamp changes on schema
 * reloads even when no leader row changed.
 */
export function hashBiaTribalLeaders(records: readonly BiaTribalLeaderRecord[]): string {
  const canonical = [...records]
    .sort((a, b) => a.oid - b.oid)
    .map((r) => [
      r.oid,
      r.tribeName,
      r.state,
      r.leaderFull,
      r.leaderTitle,
      r.website,
      r.dateElected,
      r.nextElection,
      r.pastElectionDate,
      r.termYears,
      r.leaderHeld,
    ]);
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

/** Builds the paginated ArcGIS FeatureServer query URL with explicit non-contact `outFields`. */
export function buildBiaTribalLeadersQueryUrl(offset = 0, limit = ARCGIS_PAGE_SIZE): string {
  const params = new URLSearchParams({
    where: '1=1',
    outFields: BIA_ALLOWED_OUT_FIELDS.join(','),
    returnGeometry: 'false',
    orderByFields: 'OBJECTID ASC',
    resultOffset: String(offset),
    resultRecordCount: String(limit),
    f: 'json',
  });
  return `${BIA_TRIBAL_LEADERS_URL}?${params.toString()}`;
}

export type ReadBiaTribalLeadersResult =
  | {
      readonly kind: 'ok';
      readonly records: readonly BiaTribalLeaderRecord[];
      readonly contentHash: string;
      readonly publishedLeadersCount: number;
      readonly heldLeadersCount: number;
      readonly futureElectionCount: number;
      readonly ruleDerivedElectionCount: number;
      readonly termLengthCount: number;
      readonly shortReadAlarm: boolean;
    }
  | { readonly kind: 'fetch_error' | 'format'; readonly url: string };

/**
 * Queries the federal BIA Tribal Leaders Directory FeatureServer in paginated JSON calls,
 * requesting only non-contact fields and returning parsed leader records + change hash.
 */
export async function readBiaTribalLeaders(
  ctx: RunContext,
  opts: { readonly minExpectedRows?: number } = {},
): Promise<ReadBiaTribalLeadersResult> {
  const minExpectedRows = opts.minExpectedRows ?? BIA_MIN_EXPECTED_ROWS;
  const byOid = new Map<number, BiaTribalLeaderRecord>();

  for (let page = 0; page < MAX_ARCGIS_PAGES; page += 1) {
    const url = buildBiaTribalLeadersQueryUrl(page * ARCGIS_PAGE_SIZE, ARCGIS_PAGE_SIZE);
    const res = await ctx.fetcher.fetch({
      url,
      class: 'api',
      state: 'US',
      maxBytes: MAX_ARCGIS_BYTES,
      expectedKind: 'json',
    });
    if (res.kind !== 'ok') {
      return { kind: 'fetch_error', url };
    }
    const bytes = await ctx.bucket.getBytes(res.cacheKey);
    if (bytes === null) {
      return { kind: 'fetch_error', url };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(Buffer.from(bytes).toString('utf8'));
    } catch {
      return { kind: 'format', url };
    }
    if (
      typeof parsed !== 'object' ||
      parsed === null ||
      !Array.isArray((parsed as { features?: unknown }).features)
    ) {
      return { kind: 'format', url };
    }

    const payload = parsed as {
      readonly features: readonly { readonly attributes?: Record<string, unknown> }[];
      readonly exceededTransferLimit?: boolean;
    };

    for (const feature of payload.features) {
      if (!feature.attributes) continue;
      const record = parseBiaTribalLeaderFeature(feature.attributes, ctx.today);
      if (record !== null) {
        byOid.set(record.oid, record);
      }
    }

    if (!payload.exceededTransferLimit || payload.features.length < ARCGIS_PAGE_SIZE) {
      break;
    }
  }

  const records = [...byOid.values()].sort((a, b) => a.oid - b.oid);
  if (records.length === 0) {
    return { kind: 'format', url: BIA_TRIBAL_LEADERS_URL };
  }

  const publishedLeadersCount = records.filter(
    (r) => !r.leaderHeld && r.leaderFull !== null,
  ).length;
  const heldLeadersCount = records.filter((r) => r.leaderHeld).length;
  const futureElectionCount = records.filter((r) => r.nextElection !== null).length;
  const ruleDerivedElectionCount = records.filter((r) => r.nextElectionDerivedFromRule).length;
  const termLengthCount = records.filter((r) => r.termYears !== null).length;

  return {
    kind: 'ok',
    records,
    contentHash: hashBiaTribalLeaders(records),
    publishedLeadersCount,
    heldLeadersCount,
    futureElectionCount,
    ruleDerivedElectionCount,
    termLengthCount,
    shortReadAlarm: records.length < minExpectedRows,
  };
}

export type WeeklyTribalNationOutcome = {
  readonly leader: BiaTribalLeaderRecord;
  readonly council: TribeCouncilCrawlOutcome | null;
  /** True when a previously held BIA leader passed the strict 3-part release rule. */
  readonly heldLeaderReleased: boolean;
  /** True when the top head seat should be published (either not held or verified released). */
  readonly publishLeader: boolean;
};

export type WeeklyTribalLeadershipResult =
  | {
      readonly kind: 'ok';
      readonly readOn: string;
      readonly biaContentHash: string;
      readonly nations: readonly WeeklyTribalNationOutcome[];
      readonly councilsProvenCount: number;
      readonly heldLeadersReleasedCount: number;
      readonly futureElectionsCount: number;
      readonly termLengthsCount: number;
      readonly shortReadAlarm: boolean;
      readonly leaderLossAlarm: boolean;
      readonly councilRead: TribalCouncilReadResult;
    }
  | { readonly kind: 'fetch_error' | 'format'; readonly url: string };

/**
 * Weekly orchestrator combining the federal BIA Tribal Leaders Directory with the tribal council
 * page crawler. Releases a held leader ONLY when a tribe's proven council page names the same
 * first and last name as head and carries a modification date strictly after the past election
 * (or a printed term extending past `ctx.today`). Keeps prior rows when alarms fire.
 */
export async function readWeeklyTribalLeadership(
  ctx: RunContext,
  opts: {
    readonly priorRecords?: readonly BiaTribalLeaderRecord[];
    readonly previouslyProvenOids?: ReadonlySet<number>;
    readonly knownCouncilUrls?: ReadonlyMap<number, string>;
    readonly maxTribes?: number;
    readonly minExpectedBiaRows?: number;
  } = {},
): Promise<WeeklyTribalLeadershipResult> {
  const bia = await readBiaTribalLeaders(ctx, {
    ...(opts.minExpectedBiaRows !== undefined ? { minExpectedRows: opts.minExpectedBiaRows } : {}),
  });
  if (bia.kind !== 'ok') return bia;

  const seeds: TribalLeaderSeed[] = bia.records
    .filter(
      (
        r,
      ): r is BiaTribalLeaderRecord & {
        readonly website: string;
        readonly leaderFirst: string;
        readonly leaderLast: string;
      } => r.website !== null && r.leaderFirst !== null && r.leaderLast !== null,
    )
    .map((r) => ({
      oid: r.oid,
      tribeName: r.tribeName,
      state: r.state,
      website: r.website,
      federalFirst: r.leaderFirst,
      federalLast: r.leaderLast,
      nextElection: r.nextElection,
      pastElectionDate: r.pastElectionDate,
      knownCouncilUrl: opts.knownCouncilUrls?.get(r.oid) ?? null,
    }));

  const councilRead = await readTribalCouncils(ctx, seeds, {
    ...(opts.previouslyProvenOids !== undefined
      ? { previouslyProvenOids: opts.previouslyProvenOids }
      : {}),
    ...(opts.maxTribes !== undefined ? { maxTribes: opts.maxTribes } : {}),
  });

  const councilByOid = new Map<number, TribeCouncilCrawlOutcome>();
  for (const outcome of councilRead.outcomes) {
    councilByOid.set(outcome.oid, outcome);
  }

  let heldLeadersReleasedCount = 0;
  const nations: WeeklyTribalNationOutcome[] = bia.records.map((leader) => {
    const council = councilByOid.get(leader.oid) ?? null;

    let heldLeaderReleased = false;
    if (
      leader.leaderHeld &&
      leader.leaderFirst !== null &&
      leader.leaderLast !== null &&
      council !== null &&
      council.status === 'proven' &&
      !council.headHeld &&
      leader.pastElectionDate !== null
    ) {
      const electionAnchor =
        leader.pastElectionDate.length === 7
          ? `${leader.pastElectionDate}-28`
          : leader.pastElectionDate;
      heldLeaderReleased = canReleaseHeldTribalLeader({
        federalFirst: leader.leaderFirst,
        federalLast: leader.leaderLast,
        electionDate: electionAnchor,
        pageModifiedDate: council.pageModifiedDate,
        members: council.members,
      });
      if (heldLeaderReleased) {
        heldLeadersReleasedCount += 1;
      }
    }

    const publishLeader =
      leader.leaderFull !== null &&
      (!leader.leaderHeld || heldLeaderReleased) &&
      !(council !== null && council.headHeld);

    return {
      leader,
      council,
      heldLeaderReleased,
      publishLeader,
    };
  });

  return {
    kind: 'ok',
    readOn: ctx.today,
    biaContentHash: bia.contentHash,
    nations,
    councilsProvenCount: councilRead.provenCount,
    heldLeadersReleasedCount,
    futureElectionsCount: bia.futureElectionCount,
    termLengthsCount: bia.termLengthCount,
    shortReadAlarm: bia.shortReadAlarm,
    leaderLossAlarm: councilRead.leaderLossAlarm,
    councilRead,
  };
}
