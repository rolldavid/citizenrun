// Iowa Secretary of State Clarity ENR 99-county township winners reader (`ia-clarity-townships`).
//
// Reads Iowa's official statewide Clarity election-night reporting `electionsettings.json`
// (`participatingcounties`) and per-county `json/en/summary.json` files for two consecutive
// even-year November general elections (2024 site `122322` and 2026 site `127077`) to identify
// elected Iowa townships and extract sitting Township Trustees (3-member or 5-member staggered
// board under Iowa Code § 359.17) and Township Clerks.
//
// Acquisition modes:
// - Owner-saved snapshot in the owner-saves bucket (`ia-clarity-townships` in
//   `data/owner-saves.yaml`) or a local snapshot/fixture directory (`opts.snapshotDir`), so cloud
//   runners never fail when `electionresults.iowa.gov` answers with a 202/403 challenge.
// - Live Clarity fetch (`current_ver.txt` -> `electionsettings.json` -> each county's
//   `json/en/summary.json`), respecting `robots.txt` through `ctx.fetcher` and cleanly returning
//   `refused`/`deferred`/`fetch_error` if challenged.
//
// Elected vs. appointed and term rules:
// - Strictly keys every township by 5-digit Iowa county FIPS + canonical township name so
//   namesake townships across counties (Washington, Center, Jackson, Union, etc.) never collide.
// - Never invents elected winners for townships without a contest, appointed counties (such as
//   Kossuth, Osceola, Montgomery, Sioux), the 157 appointed townships in
//   `data/ia-appointed-townships.yaml`, or townships that switched to appointment after 2024.
// - Regular 4-year terms run Jan 2 -> Jan 1 under Iowa Code § 39.8 (`2025-01-02`..`2029-01-01` for
//   2024 winners; `2027-01-02`..`2031-01-01` for 2026 winners).
// - Vacancy / unexpired-term contests carry their exact shorter term end date (`2029-01-01` for a
//   2026 vacancy filling the remainder of a 2024-2028 term; `2027-01-01` for a 2024 vacancy).
// - Ranks all choices including Write-in, skips cutoff ties, skips unnamed write-in winners and
//   zero-vote lines, holds ambiguous 2024 trustee cohorts when a 2026 vacancy replaced an unknown
//   2024 seat, and passes every emitted row through `cleanRows`.
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { IsoDateSchema } from '@citizenrun/shared';
import { z } from 'zod';
import { bucketKeys } from '../../lib/bucket.ts';
import { isIowaAppointedTownship } from '../../lib/ia-appointed-townships.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readOwnerSavesIndex } from '../../owner-saves/index-file.ts';
import { extOf } from '../../owner-saves/match.ts';
import {
  electionSettingsUrl,
  parseParticipatingCounties,
  participatingCountySummaryJsonUrl,
} from '../state-results/clarity.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  withoutContact,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ia-clarity-townships'] as const;

export const IA_CLARITY_TOWNSHIP_BASE = 'https://electionresults.iowa.gov/IA/';
export const IA_CLARITY_TOWNSHIPS_OWNER_SAVE_ID = 'ia-clarity-townships';

export type IaClarityTownshipSite = {
  readonly electionDate: string;
  readonly electionId: string;
  readonly fallbackVersion: string;
  readonly siteUrl: string;
};

/** Verified Iowa even-year general Clarity ENR statewide election sites with 99 county files. */
export const IA_CLARITY_TOWNSHIP_SITES: readonly IaClarityTownshipSite[] = Object.freeze([
  {
    electionDate: '2024-11-05',
    electionId: '122322',
    fallbackVersion: '356043',
    siteUrl: `${IA_CLARITY_TOWNSHIP_BASE}122322/`,
  },
  {
    electionDate: '2026-11-03',
    electionId: '127077',
    fallbackVersion: '387428',
    siteUrl: `${IA_CLARITY_TOWNSHIP_BASE}127077/`,
  },
]);

const ELECTION_DATE_BY_ID: Readonly<Record<string, string>> = Object.freeze({
  '122322': '2024-11-05',
  '127077': '2026-11-03',
});

export const IA_CLARITY_TOWNSHIPS: DirectorySource = {
  key: SOURCE_IDS[0],
  state: 'IA',
  name: 'Iowa Secretary of State (Clarity ENR) — Township Trustees and Clerks',
  publisher: 'Iowa Secretary of State',
  url: `${IA_CLARITY_TOWNSHIP_BASE}127077/`,
  hosts: ['electionresults.iowa.gov', 'results.enr.clarityelections.com'],
  form: 'json',
  cadence: 'on_publication',
  terms: {
    decision: 'allow',
    url: 'https://results.enr.clarityelections.com/IA/',
    sentence:
      'Official statewide Iowa election results published on Clarity ENR with no terms or licence restrictions on public result exports.',
    readOn: '2026-12-27',
  },
  fields: [
    'officeTitle',
    'bodyName',
    'holder',
    'termStart',
    'termEnd',
    'termYears',
    'staggered',
    'selection',
    'electionMonth',
    'electionYears',
    'bodySize',
    'asOf',
  ],
  notes:
    'Reads all 99 county Clarity summary.json files via participatingcounties (or owner-saved snapshots) for the 2024 (122322) and 2026 (127077) Iowa general elections to identify elected townships and sitting trustees and clerks.',
};

/** All 99 Iowa counties keyed by normalized lower-case name (without apostrophes/underscores). */
const IA_COUNTY_ENTRIES: readonly (readonly [fips: string, name: string])[] = Object.freeze([
  ['19001', 'Adair'],
  ['19003', 'Adams'],
  ['19005', 'Allamakee'],
  ['19007', 'Appanoose'],
  ['19009', 'Audubon'],
  ['19011', 'Benton'],
  ['19013', 'Black Hawk'],
  ['19015', 'Boone'],
  ['19017', 'Bremer'],
  ['19019', 'Buchanan'],
  ['19021', 'Buena Vista'],
  ['19023', 'Butler'],
  ['19025', 'Calhoun'],
  ['19027', 'Carroll'],
  ['19029', 'Cass'],
  ['19031', 'Cedar'],
  ['19033', 'Cerro Gordo'],
  ['19035', 'Cherokee'],
  ['19037', 'Chickasaw'],
  ['19039', 'Clarke'],
  ['19041', 'Clay'],
  ['19043', 'Clayton'],
  ['19045', 'Clinton'],
  ['19047', 'Crawford'],
  ['19049', 'Dallas'],
  ['19051', 'Davis'],
  ['19053', 'Decatur'],
  ['19055', 'Delaware'],
  ['19057', 'Des Moines'],
  ['19059', 'Dickinson'],
  ['19061', 'Dubuque'],
  ['19063', 'Emmet'],
  ['19065', 'Fayette'],
  ['19067', 'Floyd'],
  ['19069', 'Franklin'],
  ['19071', 'Fremont'],
  ['19073', 'Greene'],
  ['19075', 'Grundy'],
  ['19077', 'Guthrie'],
  ['19079', 'Hamilton'],
  ['19081', 'Hancock'],
  ['19083', 'Hardin'],
  ['19085', 'Harrison'],
  ['19087', 'Henry'],
  ['19089', 'Howard'],
  ['19091', 'Humboldt'],
  ['19093', 'Ida'],
  ['19095', 'Iowa'],
  ['19097', 'Jackson'],
  ['19099', 'Jasper'],
  ['19101', 'Jefferson'],
  ['19103', 'Johnson'],
  ['19105', 'Jones'],
  ['19107', 'Keokuk'],
  ['19109', 'Kossuth'],
  ['19111', 'Lee'],
  ['19113', 'Linn'],
  ['19115', 'Louisa'],
  ['19117', 'Lucas'],
  ['19119', 'Lyon'],
  ['19121', 'Madison'],
  ['19123', 'Mahaska'],
  ['19125', 'Marion'],
  ['19127', 'Marshall'],
  ['19129', 'Mills'],
  ['19131', 'Mitchell'],
  ['19133', 'Monona'],
  ['19135', 'Monroe'],
  ['19137', 'Montgomery'],
  ['19139', 'Muscatine'],
  ['19141', "O'Brien"],
  ['19143', 'Osceola'],
  ['19145', 'Page'],
  ['19147', 'Palo Alto'],
  ['19149', 'Plymouth'],
  ['19151', 'Pocahontas'],
  ['19153', 'Polk'],
  ['19155', 'Pottawattamie'],
  ['19157', 'Poweshiek'],
  ['19159', 'Ringgold'],
  ['19161', 'Sac'],
  ['19163', 'Scott'],
  ['19165', 'Shelby'],
  ['19167', 'Sioux'],
  ['19169', 'Story'],
  ['19171', 'Tama'],
  ['19173', 'Taylor'],
  ['19175', 'Union'],
  ['19177', 'Van Buren'],
  ['19179', 'Wapello'],
  ['19181', 'Warren'],
  ['19183', 'Washington'],
  ['19185', 'Wayne'],
  ['19187', 'Webster'],
  ['19189', 'Winnebago'],
  ['19191', 'Winneshiek'],
  ['19193', 'Woodbury'],
  ['19195', 'Worth'],
  ['19197', 'Wright'],
]);

function normalizeCountyLookup(raw: string): string {
  return words(raw)
    .replaceAll('%27', "'")
    .replaceAll('_', ' ')
    .replace(/\s+county$/iu, '')
    .replace(/['’]/gu, '')
    .toLowerCase();
}

const IA_COUNTY_BY_KEY = new Map<string, { readonly fips: string; readonly name: string }>(
  IA_COUNTY_ENTRIES.map(([fips, name]) => [normalizeCountyLookup(name), { fips, name }]),
);

/** Resolves an Iowa county name (`Black_Hawk`, `O'Brien`, `Allamakee County`) to its canonical name and 5-digit FIPS. */
export function resolveIaCounty(
  raw: string,
): { readonly fips: string; readonly name: string } | null {
  return IA_COUNTY_BY_KEY.get(normalizeCountyLookup(raw)) ?? null;
}

/**
 * County-scoped ballot spelling normalizations verified across all 99 Iowa counties in elections
 * 122322 (2024) and 127077 (2026) so the two cycles join cleanly on the same township.
 */
const IA_TOWNSHIP_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  '19047|soilder': 'Soldier',
  '19065|pleas. valley': 'Pleasant Valley',
  '19065|pleas valley': 'Pleasant Valley',
  '19067|st charles': 'St. Charles',
  '19081|twin lake': 'Twin Lakes',
  '19089|oak dale': 'Oakdale',
  '19099|lynngrove': 'Lynn Grove',
  '19105|scotch gove': 'Scotch Grove',
  '19117|ottercreek': 'Otter Creek',
  '19139|wapsinonic': 'Wapsinonoc',
  '19163|allens grove': 'Allens Grove',
  '19185|southfork': 'South Fork',
  '19193|westfork': 'West Fork',
});

const MAX_BYTES = 5_000_000;
const MAX_SNAPSHOT_BYTES = 50_000_000;

const ClarityContestSchema = z.object({
  C: z.string().nullable().optional(),
  VF: z.union([z.number(), z.string()]).nullable().optional(),
  CH: z.array(z.string()),
  V: z.array(z.union([z.number(), z.string()])),
});

const ClarityPayloadSchema = z.union([
  z.array(ClarityContestSchema),
  z.object({ Contests: z.array(ClarityContestSchema) }),
]);

const SnapshotCycleSchema = z.object({
  electionDate: IsoDateSchema,
  county: z.string().min(1).max(120),
  countyFips: z
    .string()
    .regex(/^19\d{3}$/u)
    .nullable()
    .optional(),
  sourceUrl: z.url(),
  payload: ClarityPayloadSchema,
});

const SnapshotBundleSchema = z.object({
  version: z.literal(1),
  cycles: z.array(SnapshotCycleSchema).min(1),
});

/**
 * Exact Clarity Iowa township officer contest title pattern covering Trustee(s), Clerk, Carroll
 * County staggered `2025 Term`/`2026 Term` headers, duplicate `Township Township` headers,
 * missing-space `West LancasterTownship`, typo `Tustee`, `2 Year Term` / `Unexpired Term`, and
 * `To Fill (a|the) Vacancy` contests.
 */
export const IA_TOWNSHIP_CONTEST_TITLE_RE =
  /^(?<township>.+?)\s*(?:Township\s+Township|Township|Twp\.?)\s+(?<role>Trustees?|Tustee|Clerk)(?:\s+(?:(?<termYear>20\d{2})\s+Term|(?<termLen>[24])[- ]Year\s+Term|(?<unexpired>\(?Unexpired\s+Term\)?)))?(?<vacancy>\s*(?:[-\u2013\u2014]\s*)?To\s+Fill\s+(?:(?:a|the)\s+)?Vacancy)?$/iu;

const IA_TOWNSHIP_PUBLIC_MEASURE_RE =
  /^(?<township>.+?)\s*(?:Township|Twp\.?)\s*[-\u2013\u2014]\s*Public\s+Measure\b/iu;

const WRITE_IN_RE = /^(?:write[- ]?in|scattering|over\s*votes?|under\s*votes?)$/iu;
const NAMED_WRITE_IN_RE = /^(.+?)\s*\(Write-In\)$/iu;

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function titleCaseName(raw: string): string {
  const cleaned = words(raw.replace(/[\u200B-\u200D\uFEFF]/gu, ''));
  if (/^[A-Z][A-Z .',-]+$/u.test(cleaned) && /[A-Z]{2}/u.test(cleaned)) {
    return cleaned
      .split(' ')
      .map((part) => {
        if (/^(?:II|III|IV|V|VI),?$/u.test(part)) return part;
        if (/^[A-Z]\.?$/u.test(part)) return part;
        return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
      })
      .join(' ')
      .replace(/\bMc([a-z])/gu, (_, ch: string) => `Mc${ch.toUpperCase()}`);
  }
  return cleaned;
}

function canonicalTownshipName(rawTownship: string, countyFips: string | null): string {
  const cleaned = words(rawTownship)
    .replace(/\s+(?:township|twp\.?)$/iu, '')
    .trim();
  if (countyFips !== null) {
    const normalizedKey = cleaned.replace(/['’]/gu, '').toLowerCase();
    const alias =
      IA_TOWNSHIP_ALIASES[`${countyFips}|${cleaned.toLowerCase()}`] ??
      IA_TOWNSHIP_ALIASES[`${countyFips}|${normalizedKey}`];
    if (alias !== undefined) return alias;
  }
  return cleaned;
}

function townshipLookupKey(name: string): string {
  return name.toLowerCase().replace(/['’]/gu, '').replace(/\./gu, '').replace(/\s+/gu, ' ').trim();
}

export type ParsedIaTownshipContestTitle = {
  readonly rawTownship: string;
  readonly townshipName: string;
  readonly role: 'trustee' | 'clerk';
  readonly isVacancy: boolean;
  readonly termStartYear: number | null;
};

/** Parses an Iowa Clarity township trustee or clerk contest title; returns null for non-township contests or public measures. */
export function parseIaTownshipContestTitle(
  title: string,
  countyFips: string | null = null,
): ParsedIaTownshipContestTitle | null {
  const cleaned = words(title);
  if (cleaned === '' || /\bpublic\s+measure\b/iu.test(cleaned)) return null;
  const match = IA_TOWNSHIP_CONTEST_TITLE_RE.exec(cleaned);
  if (match === null || !match.groups) return null;

  const rawTownship = words(match.groups['township'] ?? '');
  if (rawTownship === '') return null;
  const townshipName = canonicalTownshipName(rawTownship, countyFips);
  if (townshipName === '') return null;

  const roleText = (match.groups['role'] ?? '').toLowerCase();
  const role: 'trustee' | 'clerk' = roleText === 'clerk' ? 'clerk' : 'trustee';
  const isShortTerm = match.groups['termLen'] === '2';
  const isVacancy =
    Boolean(match.groups['vacancy']) || Boolean(match.groups['unexpired']) || isShortTerm;
  const rawTermYear = match.groups['termYear'];
  const termStartYear = rawTermYear !== undefined ? Number(rawTermYear) : null;

  return {
    rawTownship,
    townshipName,
    role,
    isVacancy,
    termStartYear,
  };
}

function parseVoteFor(raw: number | string | null | undefined): number {
  if (typeof raw === 'number' && Number.isInteger(raw) && raw > 0) return raw;
  if (typeof raw === 'string') {
    const digits = /(\d+)/u.exec(raw)?.[1];
    if (digits !== undefined && Number(digits) > 0) return Number(digits);
  }
  return 1;
}

function parseVotes(raw: number | string | undefined): number | null {
  if (typeof raw === 'number') return Number.isFinite(raw) && raw >= 0 ? Math.trunc(raw) : null;
  if (typeof raw === 'string') {
    const cleaned = words(raw).replaceAll(',', '');
    if (/^\d+$/u.test(cleaned)) return Number(cleaned);
  }
  return null;
}

/**
 * Statutory start date under Iowa Code § 39.8 ("the first day of January following the election
 * which is not a Sunday or legal holiday").
 */
export function iaTermStartDate(startYear: number): string {
  const jan2 = new Date(Date.UTC(startYear, 0, 2));
  const day = jan2.getUTCDay() === 0 ? '03' : '02';
  return `${String(startYear)}-01-${day}`;
}

/**
 * Exact term end date for a township vacancy / unexpired-term contest in an even-year general
 * election: fills the 2-year remainder of the prior cycle's 4-year term (e.g., a 2026 vacancy
 * fills the remainder of a 2024-2028 term ending `2029-01-01`; a 2024 vacancy ends `2027-01-01`).
 */
export function iaVacancyTermEnd(electionYear: number, termStartYear: number | null): string {
  if (termStartYear !== null) {
    return `${String(termStartYear + 4)}-01-01`;
  }
  return `${String(electionYear + 3)}-01-01`;
}

export type IaClarityCountyCycleInput = {
  readonly electionDate: string;
  readonly county: string;
  readonly countyFips?: string | null;
  readonly payload: unknown;
  readonly sourceUrl: string;
};

export type IaTownshipSummary = {
  readonly countyFips: string;
  readonly countyName: string;
  readonly townshipName: string;
  readonly status: 'elected' | 'switched_to_appointed' | 'appointed';
  readonly trusteeSeats2024: number;
  readonly trusteeSeats2026: number;
  readonly trusteeBodySize: number | null;
  readonly trusteeHolders: number;
  readonly clerkSeats: number;
  readonly clerkHolders: number;
  readonly vacancyContests2024: number;
  readonly vacancyContests2026: number;
};

export type IaClarityTownshipParseResult = {
  readonly rows: readonly DirectoryRow[];
  readonly townships: readonly IaTownshipSummary[];
  readonly appointedCounties: readonly string[];
  readonly switchedToAppointedCount: number;
  readonly skippedAppointedTownships: number;
  readonly droppedContact: number;
  readonly skippedTies: number;
  readonly skippedWriteInWins: number;
  readonly heldAmbiguousVacancyTrustees: number;
  readonly unread: readonly string[];
};

type WinnerRecord = {
  readonly role: 'trustee' | 'clerk';
  readonly isVacancy: boolean;
  readonly termStartYear: number | null;
  readonly electionDate: string;
  readonly electionYear: number;
  readonly contestTitle: string;
  readonly sourceUrl: string;
  readonly winnerName: string;
  readonly votes: number;
};

type TownshipBucket = {
  readonly countyFips: string;
  readonly countyName: string;
  townshipName: string;
  has2024Contest: boolean;
  has2026Contest: boolean;
  passedPublicMeasure2024: boolean;
  trusteeRegularSeats2024: number;
  trusteeRegularSeats2026: number;
  trusteeVacancySeats2024: number;
  trusteeVacancySeats2026: number;
  clerkRegularSeats2024: number;
  clerkRegularSeats2026: number;
  clerkVacancySeats2024: number;
  clerkVacancySeats2026: number;
  readonly winners: WinnerRecord[];
};

/**
 * Parses one or more Iowa county Clarity `summary.json` payloads (2024 election `122322` and
 * 2026 election `127077`) into sitting Township Trustee and Township Clerk `DirectoryRow` entries.
 */
export function parseIaClarityTownshipCycles(
  cycles: readonly IaClarityCountyCycleInput[],
  opts: { readonly readOn: string },
): IaClarityTownshipParseResult | null {
  if (!IsoDateSchema.safeParse(opts.readOn).success || cycles.length === 0) return null;

  let skippedTies = 0;
  let skippedWriteInWins = 0;
  let validPayloads = 0;

  const buckets = new Map<string, TownshipBucket>();
  const countiesSeen = new Map<string, string>();
  const countiesWith2026 = new Set<string>();
  const countiesWithContests = new Set<string>();
  const passedMeasures2024 = new Set<string>();

  for (const cycle of cycles) {
    if (!IsoDateSchema.safeParse(cycle.electionDate).success) continue;
    const resolvedCounty = resolveIaCounty(cycle.county);
    if (resolvedCounty === null) continue;
    const countyFips = cycle.countyFips ?? resolvedCounty.fips;
    if (!/^19\d{3}$/u.test(countyFips)) continue;

    const checked = ClarityPayloadSchema.safeParse(cycle.payload);
    if (!checked.success) continue;
    validPayloads += 1;
    countiesSeen.set(countyFips, resolvedCounty.name);

    const electionYear = Number(cycle.electionDate.slice(0, 4));
    if (electionYear >= 2026) countiesWith2026.add(countyFips);

    const contests = Array.isArray(checked.data) ? checked.data : checked.data.Contests;
    for (const contest of contests) {
      const title = words(contest.C ?? '');
      if (title === '') continue;
      if (contest.CH.length !== contest.V.length) continue;

      // Track 2024 township Public Measures switching officers to appointment.
      const measureMatch = IA_TOWNSHIP_PUBLIC_MEASURE_RE.exec(title);
      if (measureMatch !== null && electionYear === 2024) {
        const rawTwp = words(measureMatch.groups?.['township'] ?? '');
        const twp = canonicalTownshipName(rawTwp, countyFips);
        if (twp !== '') {
          let yesVotes = 0;
          let noVotes = 0;
          for (let i = 0; i < contest.CH.length; i += 1) {
            const label = words(contest.CH[i] ?? '').toLowerCase();
            const v = parseVotes(contest.V[i]) ?? 0;
            if (label === 'yes') yesVotes += v;
            else if (label === 'no') noVotes += v;
          }
          if (yesVotes > noVotes) {
            passedMeasures2024.add(`${countyFips}|${townshipLookupKey(twp)}`);
          }
        }
        continue;
      }

      const parsed = parseIaTownshipContestTitle(title, countyFips);
      if (parsed === null) continue;

      countiesWithContests.add(countyFips);
      const bucketKey = `${countyFips}|${townshipLookupKey(parsed.townshipName)}`;
      let bucket = buckets.get(bucketKey);
      if (bucket === undefined) {
        bucket = {
          countyFips,
          countyName: resolvedCounty.name,
          townshipName: parsed.townshipName,
          has2024Contest: false,
          has2026Contest: false,
          passedPublicMeasure2024: false,
          trusteeRegularSeats2024: 0,
          trusteeRegularSeats2026: 0,
          trusteeVacancySeats2024: 0,
          trusteeVacancySeats2026: 0,
          clerkRegularSeats2024: 0,
          clerkRegularSeats2026: 0,
          clerkVacancySeats2024: 0,
          clerkVacancySeats2026: 0,
          winners: [],
        };
        buckets.set(bucketKey, bucket);
      } else if (electionYear >= 2026) {
        bucket.townshipName = parsed.townshipName;
      }

      const voteFor = parseVoteFor(contest.VF);
      if (electionYear === 2024) {
        bucket.has2024Contest = true;
        if (parsed.role === 'trustee') {
          if (parsed.isVacancy) bucket.trusteeVacancySeats2024 += voteFor;
          else bucket.trusteeRegularSeats2024 += voteFor;
        } else {
          if (parsed.isVacancy) bucket.clerkVacancySeats2024 += voteFor;
          else bucket.clerkRegularSeats2024 += voteFor;
        }
      } else {
        bucket.has2026Contest = true;
        if (parsed.role === 'trustee') {
          if (parsed.isVacancy) bucket.trusteeVacancySeats2026 += voteFor;
          else bucket.trusteeRegularSeats2026 += voteFor;
        } else {
          if (parsed.isVacancy) bucket.clerkVacancySeats2026 += voteFor;
          else bucket.clerkRegularSeats2026 += voteFor;
        }
      }

      const totals = new Map<string, number>();
      for (let i = 0; i < contest.CH.length; i += 1) {
        const choice = words(contest.CH[i] ?? '');
        const votes = parseVotes(contest.V[i]);
        if (choice === '' || votes === null) continue;
        totals.set(choice, (totals.get(choice) ?? 0) + votes);
      }
      const ranked = [...totals.entries()].sort((a, b) => b[1] - a[1] || byteOrder(a[0], b[0]));
      if (ranked.length === 0) continue;

      if (ranked.length > voteFor) {
        const lastIn = ranked[voteFor - 1];
        const firstOut = ranked[voteFor];
        if (lastIn !== undefined && firstOut !== undefined && lastIn[1] === firstOut[1]) {
          skippedTies += 1;
          continue;
        }
      }

      for (const [candidate, votes] of ranked.slice(0, voteFor)) {
        if (votes <= 0) continue;
        if (WRITE_IN_RE.test(candidate)) {
          skippedWriteInWins += 1;
          continue;
        }
        const namedWriteIn = NAMED_WRITE_IN_RE.exec(candidate);
        const cleanCandidate = namedWriteIn !== null ? words(namedWriteIn[1] ?? '') : candidate;
        if (cleanCandidate === '') continue;
        bucket.winners.push({
          role: parsed.role,
          isVacancy: parsed.isVacancy,
          termStartYear: parsed.termStartYear,
          electionDate: cycle.electionDate,
          electionYear,
          contestTitle: title,
          sourceUrl: cycle.sourceUrl,
          winnerName: cleanCandidate,
          votes,
        });
      }
    }
  }

  if (validPayloads === 0) return null;

  const rawRows: DirectoryRow[] = [];
  const townships: IaTownshipSummary[] = [];
  const unread: string[] = [];
  let switchedToAppointedCount = 0;
  let skippedAppointedTownships = 0;
  let heldAmbiguousVacancyTrustees = 0;

  for (const [bucketKey, bucket] of [...buckets.entries()].sort((a, b) => byteOrder(a[0], b[0]))) {
    // Authoritative appointed-township exclusion (Iowa Code § 39.22(1)): never emit elected
    // winners for appointed counties or townships listed in `data/ia-appointed-townships.yaml`.
    if (isIowaAppointedTownship(bucket.countyFips, bucket.townshipName)) {
      skippedAppointedTownships += 1;
      townships.push({
        countyFips: bucket.countyFips,
        countyName: bucket.countyName,
        townshipName: bucket.townshipName,
        status: 'appointed',
        trusteeSeats2024: bucket.trusteeRegularSeats2024,
        trusteeSeats2026: bucket.trusteeRegularSeats2026,
        trusteeBodySize: null,
        trusteeHolders: 0,
        clerkSeats: 0,
        clerkHolders: 0,
        vacancyContests2024: bucket.trusteeVacancySeats2024 + bucket.clerkVacancySeats2024,
        vacancyContests2026: bucket.trusteeVacancySeats2026 + bucket.clerkVacancySeats2026,
      });
      continue;
    }

    bucket.passedPublicMeasure2024 = passedMeasures2024.has(bucketKey);
    const has2026ForCounty = countiesWith2026.has(bucket.countyFips);

    // Townships that had contests in 2024 and zero contests in 2026 (including those whose 2024
    // Public Measure switched them to appointment) emit zero elected rows once 2026 is loaded.
    if (has2026ForCounty && !bucket.has2026Contest) {
      switchedToAppointedCount += 1;
      townships.push({
        countyFips: bucket.countyFips,
        countyName: bucket.countyName,
        townshipName: bucket.townshipName,
        status: 'switched_to_appointed',
        trusteeSeats2024: bucket.trusteeRegularSeats2024,
        trusteeSeats2026: 0,
        trusteeBodySize: null,
        trusteeHolders: 0,
        clerkSeats: 0,
        clerkHolders: 0,
        vacancyContests2024: bucket.trusteeVacancySeats2024 + bucket.clerkVacancySeats2024,
        vacancyContests2026: 0,
      });
      continue;
    }

    const regularTrusteeTotal = bucket.trusteeRegularSeats2024 + bucket.trusteeRegularSeats2026;
    // Iowa Code § 359.17: 3 trustees (5 for townships exceeding $250M assessed valuation).
    const trusteeBodySize =
      regularTrusteeTotal === 3 || regularTrusteeTotal === 5 ? regularTrusteeTotal : null;
    const trusteeElectionYears: number[] = [];
    if (bucket.trusteeRegularSeats2024 > 0) trusteeElectionYears.push(2024);
    if (bucket.trusteeRegularSeats2026 > 0) trusteeElectionYears.push(2026);

    const trusteeWinners2026Reg = bucket.winners.filter(
      (w) => w.role === 'trustee' && w.electionYear >= 2026 && !w.isVacancy,
    );
    const trusteeWinners2026Vac = bucket.winners.filter(
      (w) => w.role === 'trustee' && w.electionYear >= 2026 && w.isVacancy,
    );
    const trusteeWinners2024Reg = bucket.winners.filter(
      (w) => w.role === 'trustee' && w.electionYear === 2024 && !w.isVacancy,
    );
    const trusteeWinners2024Vac = bucket.winners.filter(
      (w) => w.role === 'trustee' && w.electionYear === 2024 && w.isVacancy,
    );

    const selectedTrustees: WinnerRecord[] = [...trusteeWinners2026Reg, ...trusteeWinners2026Vac];
    if (has2026ForCounty) {
      // 2024 vacancy trustee winners filled 2022-2026 seats replaced by the 2026 regular election.
      // When a 2026 vacancy contest also ran, it replaced `trusteeVacancySeats2026` seat(s) from
      // the 2024 cohort:
      // - If vacSeats >= reg2024Seats, the entire 2024 cohort was replaced.
      // - If 0 < vacSeats < reg2024Seats, hold the 2024 cohort unless every 2026 vacancy winner is
      //   already one of the 2024 winners (avoiding guessing which 2024 trustee resigned).
      if (bucket.trusteeVacancySeats2026 === 0) {
        selectedTrustees.push(...trusteeWinners2024Reg);
      } else if (bucket.trusteeVacancySeats2026 < bucket.trusteeRegularSeats2024) {
        const names2024 = new Set(
          trusteeWinners2024Reg.map((w) => titleCaseName(w.winnerName).toLowerCase()),
        );
        const allVacSamePerson =
          trusteeWinners2026Vac.length === bucket.trusteeVacancySeats2026 &&
          trusteeWinners2026Vac.every((w) =>
            names2024.has(titleCaseName(w.winnerName).toLowerCase()),
          );
        if (allVacSamePerson) {
          selectedTrustees.push(...trusteeWinners2024Reg);
        } else {
          heldAmbiguousVacancyTrustees += trusteeWinners2024Reg.length;
        }
      }
    } else {
      selectedTrustees.push(...trusteeWinners2024Reg, ...trusteeWinners2024Vac);
    }

    selectedTrustees.sort(
      (a, b) =>
        byteOrder(b.electionDate, a.electionDate) ||
        Number(a.isVacancy) - Number(b.isVacancy) ||
        b.votes - a.votes ||
        byteOrder(a.winnerName, b.winnerName),
    );

    const unit = {
      state: 'IA',
      name: `${bucket.townshipName} Township`,
      kind: 'township' as const,
      county: `${bucket.countyName} County`,
    };

    const seenTrustees = new Set<string>();
    let trusteeHolders = 0;

    for (const w of selectedTrustees) {
      const cleanedName = titleCaseName(w.winnerName);
      const holder = holderName(cleanedName);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(cleanedName, holder)
      ) {
        unread.push(`${bucket.countyName} | ${w.contestTitle} | ${w.winnerName}`);
        continue;
      }
      const personKey = holder.full.toLowerCase();
      if (seenTrustees.has(personKey)) continue;
      if (trusteeBodySize !== null && trusteeHolders >= trusteeBodySize) continue;

      seenTrustees.add(personKey);
      trusteeHolders += 1;

      const startYear = w.termStartYear ?? w.electionYear + 1;
      const termStart = w.isVacancy ? null : iaTermStartDate(startYear);
      const termEnd = w.isVacancy
        ? iaVacancyTermEnd(w.electionYear, w.termStartYear)
        : `${String(startYear + 4)}-01-01`;

      rawRows.push(
        directoryRow({
          directory: IA_CLARITY_TOWNSHIPS.key,
          unit,
          officeTitle: 'Township Trustee',
          bodyName: `${bucket.townshipName} Township Board of Trustees`,
          holder,
          termStart,
          termEnd,
          termYears: 4,
          staggered: true,
          selection: 'elected',
          electionMonth: 11,
          electionYears: trusteeElectionYears,
          bodySize: trusteeBodySize,
          sourceUrl: w.sourceUrl,
          quote: words(
            `${bucket.countyName} County | ${w.contestTitle} | ${w.electionDate} | ${holder.full} (${String(w.votes)} votes)`,
          ),
          readOn: opts.readOn,
          asOf: w.electionDate,
        }),
      );
    }

    // Township Clerk: single-member office elected in 2026 (or 2024 regular for the few townships
    // on the opposite regular cycle). Drop expired 2024 clerk vacancy winners once 2026 is loaded.
    const clerkWinners2026 = bucket.winners.filter(
      (w) => w.role === 'clerk' && w.electionYear >= 2026,
    );
    const clerkWinners2024Reg = bucket.winners.filter(
      (w) => w.role === 'clerk' && w.electionYear === 2024 && !w.isVacancy,
    );
    const clerkWinners2024Vac = bucket.winners.filter(
      (w) => w.role === 'clerk' && w.electionYear === 2024 && w.isVacancy,
    );
    const selectedClerks =
      clerkWinners2026.length > 0
        ? clerkWinners2026
        : bucket.clerkRegularSeats2026 > 0
          ? []
          : has2026ForCounty
            ? clerkWinners2024Reg
            : [...clerkWinners2024Reg, ...clerkWinners2024Vac];

    const clerkElectionYears: number[] = [];
    if (bucket.clerkRegularSeats2024 > 0) clerkElectionYears.push(2024);
    if (bucket.clerkRegularSeats2026 > 0) clerkElectionYears.push(2026);

    selectedClerks.sort(
      (a, b) =>
        byteOrder(b.electionDate, a.electionDate) ||
        Number(a.isVacancy) - Number(b.isVacancy) ||
        b.votes - a.votes ||
        byteOrder(a.winnerName, b.winnerName),
    );

    let clerkHolders = 0;
    const topClerk = selectedClerks[0];
    if (topClerk !== undefined) {
      const cleanedName = titleCaseName(topClerk.winnerName);
      const holder = holderName(cleanedName);
      if (
        holder === null ||
        holder.first === null ||
        holder.last === null ||
        hasUnsafeComma(cleanedName, holder)
      ) {
        unread.push(`${bucket.countyName} | ${topClerk.contestTitle} | ${topClerk.winnerName}`);
      } else {
        clerkHolders = 1;
        const startYear = topClerk.termStartYear ?? topClerk.electionYear + 1;
        const termStart = topClerk.isVacancy ? null : iaTermStartDate(startYear);
        const termEnd = topClerk.isVacancy
          ? iaVacancyTermEnd(topClerk.electionYear, topClerk.termStartYear)
          : `${String(startYear + 4)}-01-01`;

        rawRows.push(
          directoryRow({
            directory: IA_CLARITY_TOWNSHIPS.key,
            unit,
            officeTitle: 'Township Clerk',
            bodyName: null,
            holder,
            termStart,
            termEnd,
            termYears: 4,
            staggered: false,
            selection: 'elected',
            electionMonth: 11,
            electionYears: clerkElectionYears,
            bodySize: 1,
            sourceUrl: topClerk.sourceUrl,
            quote: words(
              `${bucket.countyName} County | ${topClerk.contestTitle} | ${topClerk.electionDate} | ${holder.full} (${String(topClerk.votes)} votes)`,
            ),
            readOn: opts.readOn,
            asOf: topClerk.electionDate,
          }),
        );
      }
    }

    townships.push({
      countyFips: bucket.countyFips,
      countyName: bucket.countyName,
      townshipName: bucket.townshipName,
      status: 'elected',
      trusteeSeats2024: bucket.trusteeRegularSeats2024,
      trusteeSeats2026: bucket.trusteeRegularSeats2026,
      trusteeBodySize,
      trusteeHolders,
      clerkSeats: bucket.clerkRegularSeats2026 > 0 ? 1 : bucket.clerkRegularSeats2024 > 0 ? 1 : 0,
      clerkHolders,
      vacancyContests2024: bucket.trusteeVacancySeats2024 + bucket.clerkVacancySeats2024,
      vacancyContests2026: bucket.trusteeVacancySeats2026 + bucket.clerkVacancySeats2026,
    });
  }

  rawRows.sort(
    (a, b) =>
      byteOrder(a.unit.county ?? '', b.unit.county ?? '') ||
      byteOrder(a.unit.name, b.unit.name) ||
      byteOrder(a.officeTitle ?? '', b.officeTitle ?? '') ||
      byteOrder(a.holder?.full ?? '', b.holder?.full ?? ''),
  );

  const appointedCounties = [...countiesSeen.entries()]
    .filter(([fips]) => !countiesWithContests.has(fips))
    .map(([, name]) => name)
    .sort(byteOrder);

  const clean = cleanRows(rawRows);
  return {
    rows: clean.rows,
    townships,
    appointedCounties,
    switchedToAppointedCount,
    skippedAppointedTownships,
    droppedContact: clean.droppedContact,
    skippedTies,
    skippedWriteInWins,
    heldAmbiguousVacancyTrustees,
    unread: withoutContact(unread),
  };
}

const PER_COUNTY_FILE_RE = /^ia-clarity-(122322|127077)-([A-Za-z0-9_.'-]+)\.json$/iu;

/**
 * Parses an owner-saved Iowa Clarity snapshot file — either a combined bundle
 * (`{ version: 1, cycles: [...] }`) or an individual county `summary.json` named
 * `ia-clarity-<122322|127077>-<County>.json`.
 */
export function parseIaClaritySnapshotBytes(
  bytes: Uint8Array,
  fileName: string,
): readonly IaClarityCountyCycleInput[] {
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_SNAPSHOT_BYTES) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(bytes).toString('utf8'));
  } catch {
    return [];
  }
  const bundle = SnapshotBundleSchema.safeParse(parsed);
  if (bundle.success) {
    return bundle.data.cycles.map((c) => ({
      electionDate: c.electionDate,
      county: c.county,
      ...(c.countyFips === undefined ? {} : { countyFips: c.countyFips }),
      payload: c.payload,
      sourceUrl: c.sourceUrl,
    }));
  }
  const perCounty = PER_COUNTY_FILE_RE.exec(fileName);
  if (perCounty !== null) {
    const electionId = perCounty[1] ?? '';
    const rawCounty = perCounty[2] ?? '';
    const electionDate = ELECTION_DATE_BY_ID[electionId];
    const resolved = resolveIaCounty(rawCounty);
    const checked = ClarityPayloadSchema.safeParse(parsed);
    if (electionDate !== undefined && resolved !== null && checked.success) {
      return [
        {
          electionDate,
          county: resolved.name,
          countyFips: resolved.fips,
          payload: checked.data,
          sourceUrl: `${IA_CLARITY_TOWNSHIP_BASE}${electionId}/`,
        },
      ];
    }
  }
  return [];
}

/** Reads saved Iowa Clarity township snapshots from a local directory path. */
export async function readIaClaritySnapshotDir(
  snapshotDir: string,
): Promise<readonly IaClarityCountyCycleInput[]> {
  const entries = (await readdir(snapshotDir, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && entry.name.toLowerCase().endsWith('.json'))
    .map((entry) => entry.name)
    .sort(byteOrder);
  const cycles: IaClarityCountyCycleInput[] = [];
  for (const name of entries) {
    const bytes = new Uint8Array(await readFile(join(snapshotDir, name)));
    cycles.push(...parseIaClaritySnapshotBytes(bytes, name));
  }
  return cycles;
}

/** Loads saved Iowa Clarity township cycles from the owner-saves bucket index, if present. */
export async function loadIaClarityOwnerSaveCycles(
  ctx: RunContext,
): Promise<readonly IaClarityCountyCycleInput[]> {
  const index = await readOwnerSavesIndex(ctx);
  if (index === null) return [];
  const matching = index.saves
    .filter((save) => save.item_id === IA_CLARITY_TOWNSHIPS_OWNER_SAVE_ID)
    .sort((a, b) => byteOrder(b.saved_at, a.saved_at) || byteOrder(a.name, b.name));
  if (matching.length === 0) return [];

  const cycles: IaClarityCountyCycleInput[] = [];
  const seenKey = new Set<string>();
  for (const save of matching) {
    const bytes = await ctx.bucket.getBytes(
      bucketKeys.ownerSave(save.folder, save.save_id, extOf(save.name)),
    );
    if (bytes === null) continue;
    for (const cycle of parseIaClaritySnapshotBytes(bytes, save.name)) {
      const resolved = resolveIaCounty(cycle.county);
      const key = `${cycle.electionDate}|${cycle.countyFips ?? resolved?.fips ?? cycle.county.toLowerCase()}`;
      if (seenKey.has(key)) continue;
      seenKey.add(key);
      cycles.push(cycle);
    }
  }
  return cycles;
}

export type ReadIaClarityTownshipsOptions = {
  readonly sites?: readonly IaClarityTownshipSite[];
  /** Optional local directory holding owner-saved snapshot JSON(s) for offline / cached runs. */
  readonly snapshotDir?: string;
  /** When true (default), check the owner-saves bucket before hitting `electionresults.iowa.gov`. */
  readonly preferOwnerSave?: boolean;
};

/**
 * Reads sitting elected Iowa Township Trustees and Clerks from:
 * 1. `opts.snapshotDir` when supplied,
 * 2. owner-saved snapshots in the bucket (`ia-clarity-townships`), when present and preferred, or
 * 3. live Iowa even-year Clarity `current_ver.txt` -> `electionsettings.json`
 *    (`participatingcounties`) -> each county's `json/en/summary.json`, cleanly returning
 *    `refused`/`deferred`/`fetch_error` if the host challenges cloud runners.
 */
export async function readIaClarityTownships(
  ctx: RunContext,
  opts: ReadIaClarityTownshipsOptions = {},
): Promise<DirectoryRead> {
  const directory = IA_CLARITY_TOWNSHIPS.key;

  if (opts.snapshotDir !== undefined) {
    let snapshotCycles: readonly IaClarityCountyCycleInput[];
    try {
      snapshotCycles = await readIaClaritySnapshotDir(opts.snapshotDir);
    } catch {
      return { kind: 'not_found', directory, url: IA_CLARITY_TOWNSHIP_BASE };
    }
    if (snapshotCycles.length === 0) {
      return { kind: 'format', directory, url: IA_CLARITY_TOWNSHIP_BASE };
    }
    const parsed = parseIaClarityTownshipCycles(snapshotCycles, { readOn: ctx.today });
    if (parsed === null || parsed.rows.length === 0) {
      return { kind: 'format', directory, url: IA_CLARITY_TOWNSHIP_BASE };
    }
    return {
      kind: 'ok',
      directory,
      rows: parsed.rows,
      counts: countsOf(
        parsed.rows,
        snapshotCycles.length,
        parsed.droppedContact,
        parsed.unread.length,
      ),
      refused: [],
      failed: [],
      unreadLines: parsed.unread,
    };
  }

  if (opts.preferOwnerSave !== false) {
    const savedCycles = await loadIaClarityOwnerSaveCycles(ctx);
    if (savedCycles.length > 0) {
      const parsed = parseIaClarityTownshipCycles(savedCycles, { readOn: ctx.today });
      if (parsed !== null && parsed.rows.length > 0) {
        return {
          kind: 'ok',
          directory,
          rows: parsed.rows,
          counts: countsOf(
            parsed.rows,
            savedCycles.length,
            parsed.droppedContact,
            parsed.unread.length,
          ),
          refused: [],
          failed: [],
          unreadLines: parsed.unread,
        };
      }
    }
  }

  const sites = opts.sites ?? IA_CLARITY_TOWNSHIP_SITES;
  const cycles: IaClarityCountyCycleInput[] = [];
  const refused: string[] = [];
  const failed: string[] = [];

  for (const site of sites) {
    let version = site.fallbackVersion;
    const verUrl = new URL('current_ver.txt', site.siteUrl).toString();
    const verRes = await fetchBody(ctx, verUrl, {
      class: 'adapter',
      maxBytes: 1024,
      state: 'IA',
    });
    if (verRes.kind === 'ok') {
      const candidate = words(Buffer.from(verRes.bytes).toString('utf8'));
      if (/^\d{1,12}$/u.test(candidate)) version = candidate;
    } else if (verRes.kind === 'refused') {
      refused.push(verRes.url);
      continue;
    } else if (verRes.kind === 'deferred') {
      return readFailure(directory, verRes);
    }

    const settingsUrl = electionSettingsUrl(site.siteUrl, version);
    const settingsRes = await fetchBody(ctx, settingsUrl, {
      class: 'adapter',
      maxBytes: MAX_BYTES,
      state: 'IA',
    });
    if (settingsRes.kind !== 'ok') {
      if (settingsRes.kind === 'refused') refused.push(settingsRes.url);
      else if (settingsRes.kind === 'deferred') return readFailure(directory, settingsRes);
      else failed.push(settingsRes.url);
      continue;
    }

    let counties;
    try {
      counties = parseParticipatingCounties(settingsRes.bytes, directory);
    } catch {
      failed.push(settingsRes.finalUrl);
      continue;
    }

    for (const county of counties) {
      const resolved = resolveIaCounty(county.county);
      if (resolved === null) continue;
      const countyUrl = participatingCountySummaryJsonUrl(site.siteUrl, county);
      const sumRes = await fetchBody(ctx, countyUrl, {
        class: 'adapter',
        maxBytes: MAX_BYTES,
        state: 'IA',
      });
      if (sumRes.kind === 'ok') {
        try {
          const payload: unknown = JSON.parse(Buffer.from(sumRes.bytes).toString('utf8'));
          cycles.push({
            electionDate: site.electionDate,
            county: resolved.name,
            countyFips: resolved.fips,
            payload,
            sourceUrl: sumRes.finalUrl,
          });
        } catch {
          failed.push(sumRes.finalUrl);
        }
      } else if (sumRes.kind === 'refused') {
        refused.push(sumRes.url);
      } else if (sumRes.kind === 'deferred') {
        return readFailure(directory, sumRes);
      } else {
        failed.push(sumRes.url);
      }
    }
  }

  if (cycles.length === 0) {
    if (refused.length > 0 && failed.length === 0) {
      return { kind: 'refused', directory, url: IA_CLARITY_TOWNSHIP_BASE, status: null };
    }
    return { kind: 'fetch_error', directory, url: IA_CLARITY_TOWNSHIP_BASE };
  }

  const parsed = parseIaClarityTownshipCycles(cycles, { readOn: ctx.today });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: IA_CLARITY_TOWNSHIP_BASE };
  }

  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, cycles.length, parsed.droppedContact, parsed.unread.length),
    refused,
    failed,
    unreadLines: parsed.unread,
  };
}
