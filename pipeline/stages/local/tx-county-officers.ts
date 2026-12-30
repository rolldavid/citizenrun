// Texas county sheriff and county treasurer clash resolution, last-election ballot judging,
// and statutory term-date enforcement.
//
// Rules:
// - Last-election ballot list as first judge for Texas county sheriffs:
//   * Compares Texas Secretary of State (`tx-sos-sheriffs-treasurers`), Sheriffs' Association of
//     Texas (`tx-sat-sheriffs`), and county-page/local holdings against the qualified candidate
//     list of the office's last regular general election.
//   * A state-directory name absent from the last election's ballot list is flagged as doubtful,
//     but agreeing state + county names (such as a post-election appointee) stay confirmed.
//   * When state/association and county pages disagree, seats the nominee backed by BOTH the
//     county page and a second proof (last election's ballot list, or a verified post-election
//     start date on the county page). Unresolved clashes where the county page carries no second
//     proof stay disputed so both competing names are held rather than picking arbitrarily.
// - Texas county treasurer resolution with Ellis County exception:
//   * In Ellis County (`tx-ellis-county-treasurer`), the association directory (`tx-ctat-treasurers`)
//     listed a staff member rather than the elected County Treasurer; never allow an uncorroborated
//     association entry to override the Secretary of State listing or seat alone in Ellis County.
// - Statutory start and end dates over typed days:
//   * Under Tex. Const. art. V, § 23 (Sheriff, 4-year presidential-year cycle), Tex. Const. art. XVI,
//     § 44(a) (County Treasurer, 4-year gubernatorial-year cycle), and Tex. Gov't Code § 601.003(a)
//     (regular terms begin January 1 following the general election), statutory rule dates always
//     govern over differing typed calendar dates while preserving genuine mid-term appointment
//     start dates.
import { novemberElectionDay } from '@citizenrun/rules';
import { kebab, nameKey, nameKeyReadings, parseName } from '@citizenrun/shared';
import type { BResult, FieldMetaRow } from '@citizenrun/shared';
import { TX_CTAT_TREASURERS } from '../../sources/state-local-rosters/tx-ctat-treasurers.ts';
import { TX_SAT_SHERIFFS } from '../../sources/state-local-rosters/tx-sat-sheriffs.ts';
import { TX_SOS_COUNTY_OFFICERS } from '../../sources/state-local-rosters/tx-sos-county-officers.ts';
import type { TxQualifiedCandidate } from '../../sources/state-results/tx-sos-unopposed.ts';
import type { TermStartRule } from '../../templates/schema.ts';
import { evaluateTermStart, termEndFor, termStartDate } from '../../templates/term-start.ts';

export type TxCountyOfficerRole = 'sheriff' | 'county-treasurer';

/** Tex. Gov't Code § 601.003(a): regular elective county terms begin January 1 after election. */
export const TX_COUNTY_TERM_START_RULE: TermStartRule = Object.freeze({
  month: 1,
  day: 1,
  nth_weekday: null,
  year_offset: 1,
});

export const TX_COUNTY_TERM_YEARS = 4;

export const TX_ELLIS_COUNTY_TREASURER_OFFICE_KEY = 'tx-ellis-county-treasurer';

/** Statutory authority metadata for Texas county sheriff and county treasurer term dates. */
export const TX_COUNTY_STATUTORY_SOURCES: Readonly<
  Record<
    TxCountyOfficerRole,
    {
      readonly cycleRemainder: 0 | 2;
      readonly termYears: number;
      readonly rule: TermStartRule;
      readonly sourceUrl: string;
      readonly quote: string;
      readonly citation: string;
    }
  >
> = Object.freeze({
  sheriff: {
    cycleRemainder: 0,
    termYears: TX_COUNTY_TERM_YEARS,
    rule: TX_COUNTY_TERM_START_RULE,
    sourceUrl: 'https://tcss.legis.texas.gov/resources/GV/htm/GV.601.htm',
    quote:
      'The regular term of an elective state, district, county, or precinct office begins on January 1 of the year following the general election for state and county officers.',
    citation: "Tex. Const. art. V, § 23; Tex. Gov't Code § 601.003(a)",
  },
  'county-treasurer': {
    cycleRemainder: 2,
    termYears: TX_COUNTY_TERM_YEARS,
    rule: TX_COUNTY_TERM_START_RULE,
    sourceUrl: 'https://tcss.legis.texas.gov/resources/GV/htm/GV.601.htm',
    quote:
      'The regular term of an elective state, district, county, or precinct office begins on January 1 of the year following the general election for state and county officers.',
    citation: "Tex. Const. art. XVI, § 44(a); Tex. Gov't Code § 601.003(a)",
  },
});

export type TxCountyOfficerTermBounds = {
  readonly role: TxCountyOfficerRole;
  readonly electionYear: number;
  readonly electionDate: string;
  readonly nextElectionYear: number;
  readonly nextElectionDate: string;
  readonly termStart: string;
  readonly termEnd: string;
  readonly priorTermEnd: string;
};

const MS_PER_DAY = 86_400_000;
/**
 * Maximum day offset from the statutory regular term start within which a typed start date is
 * treated as a mistyped regular handover date rather than a mid-term appointment.
 */
const REGULAR_START_TOLERANCE_DAYS = 45;
const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/u;

function dayNumber(isoDate: string): number {
  return Date.parse(`${isoDate}T00:00:00.000Z`) / MS_PER_DAY;
}

/**
 * Computes the active statutory election cycle and exact start/end dates for a Texas county
 * sheriff (presidential cycle: 2020, 2024, 2028, ...) or county treasurer (gubernatorial cycle:
 * 2022, 2026, 2030, ...) on `today` using `TX_COUNTY_TERM_START_RULE`.
 */
export function txCountyOfficerTermBounds(
  role: TxCountyOfficerRole,
  today: string,
): TxCountyOfficerTermBounds {
  const spec = TX_COUNTY_STATUTORY_SOURCES[role];
  const refYear = Number(today.slice(0, 4));
  let electionYear =
    refYear -
    ((((refYear - spec.cycleRemainder) % spec.termYears) + spec.termYears) % spec.termYears);
  let termStart = termStartDate(spec.rule, electionYear);
  while (termStart > today) {
    electionYear -= spec.termYears;
    termStart = termStartDate(spec.rule, electionYear);
  }
  const nextElectionYear = electionYear + spec.termYears;
  const termEnd = termEndFor(spec.rule, nextElectionYear);
  return {
    role,
    electionYear,
    electionDate: novemberElectionDay(electionYear),
    nextElectionYear,
    nextElectionDate: novemberElectionDay(nextElectionYear),
    termStart,
    termEnd,
    priorTermEnd: termStart,
  };
}

export type StatutoryTermDatesResult = {
  readonly termStart: string | null;
  readonly termEnd: string | null;
  readonly statutoryStart: string | null;
  readonly statutoryEnd: string | null;
  readonly typedStartDiffers: boolean;
  readonly typedEndDiffers: boolean;
  readonly isMidTermAppointment: boolean;
};

/**
 * Resolves start and end dates under the principle that statutory law governs over a typed day.
 * When a statutory `TermStartRule` yields an exact date:
 * - Any typed `termEnd` is checked against the law rule and superseded by the statutory end date.
 * - Any typed `termStart` near the regular handover (within 45 days) is normalized to the
 *   statutory start date, while a later mid-term appointment date strictly inside the term is
 *   preserved as-is.
 */
export function resolveStatutoryTermDates(input: {
  readonly rule: TermStartRule | null;
  readonly electionYear: number;
  readonly termYears: number;
  readonly electionDate?: string | null;
  readonly typedStart?: string | null;
  readonly typedEnd?: string | null;
}): StatutoryTermDatesResult {
  const typedStart = input.typedStart ?? null;
  const typedEnd = input.typedEnd ?? null;
  if (input.rule === null) {
    return {
      termStart: typedStart,
      termEnd: typedEnd,
      statutoryStart: null,
      statutoryEnd: null,
      typedStartDiffers: false,
      typedEndDiffers: false,
      isMidTermAppointment: false,
    };
  }

  const evalStart = evaluateTermStart(input.rule, input.electionYear, {
    electionDate: input.electionDate ?? null,
  });
  const statutoryStart = evalStart.kind === 'exact' ? evalStart.date : null;

  let statutoryEnd: string | null = null;
  if (Number.isInteger(input.termYears) && input.termYears > 0) {
    const nextElectionYear = input.electionYear + input.termYears;
    const evalEnd = evaluateTermStart(input.rule, nextElectionYear);
    statutoryEnd = evalEnd.kind === 'exact' ? evalEnd.date : null;
  }

  let resolvedStart = typedStart;
  let typedStartDiffers = false;
  let isMidTermAppointment = false;

  if (statutoryStart !== null) {
    if (typedStart === null) {
      resolvedStart = statutoryStart;
    } else if (ISO_DATE_RE.test(typedStart)) {
      const deltaDays = dayNumber(typedStart) - dayNumber(statutoryStart);
      if (deltaDays > REGULAR_START_TOLERANCE_DAYS) {
        resolvedStart = typedStart;
        isMidTermAppointment = true;
      } else if (typedStart !== statutoryStart) {
        resolvedStart = statutoryStart;
        typedStartDiffers = true;
      }
    }
  }

  let resolvedEnd = typedEnd;
  let typedEndDiffers = false;
  if (statutoryEnd !== null) {
    resolvedEnd = statutoryEnd;
    if (typedEnd !== null && typedEnd !== statutoryEnd) {
      typedEndDiffers = true;
    }
  }

  return {
    termStart: resolvedStart,
    termEnd: resolvedEnd,
    statutoryStart,
    statutoryEnd,
    typedStartDiffers,
    typedEndDiffers,
    isMidTermAppointment,
  };
}

/** Normalized name keys for ballot/holding comparison, including quoted/parenthetical nicknames. */
export function ballotNameKeys(
  fullName: string,
  first?: string | null,
  last?: string | null,
): readonly string[] {
  const keys = new Set<string>();
  const addParsed = (raw: string): void => {
    const cleaned = raw.replace(/\s+/gu, ' ').trim();
    if (cleaned === '') return;
    const parsed = parseName(cleaned, 'auto');
    for (const key of nameKeyReadings(parsed)) {
      keys.add(key);
    }
    const direct = nameKey(parsed.first, parsed.last);
    if (direct !== null) keys.add(direct);
  };

  if (first !== undefined || last !== undefined) {
    const direct = nameKey(first ?? null, last ?? null);
    if (direct !== null) keys.add(direct);
  }

  addParsed(fullName);

  // Extract quoted or parenthetical nickname variants (e.g. `Robert "Bob" Smith` -> `Bob Smith`).
  const strippedNick = fullName
    .replace(/["“”'‘’]([^"“”'‘’]{2,25})["“”'‘’]/gu, ' ')
    .replace(/\(([^()]{2,25})\)/gu, ' ');
  if (strippedNick !== fullName) {
    addParsed(strippedNick);
  }
  const parsedStripped = parseName(strippedNick.replace(/\s+/gu, ' ').trim(), 'auto');
  const family = parsedStripped.last;
  if (family !== null) {
    for (const match of fullName.matchAll(/["“”]([^"“”]{2,25})["“”]|\(([^()]{2,25})\)/gu)) {
      const nick = (match[1] ?? match[2] ?? '').trim();
      if (nick === '' || /^(?:i|ii|iii|iv|v|jr\.?|sr\.?)$/iu.test(nick)) continue;
      const nickKey = nameKey(nick, family);
      if (nickKey !== null) keys.add(nickKey);
    }
  }

  return [...keys];
}

function primaryHoldingKey(holding: {
  readonly first: string | null;
  readonly last: string | null;
  readonly name: string;
}): string | null {
  if (holding.first !== null || holding.last !== null) {
    return nameKey(holding.first, holding.last);
  }
  const parts = parseName(holding.name, 'auto');
  return nameKey(parts.first, parts.last);
}

/** Last-election ballot record for a single county office. */
export type LastElectionBallot = {
  readonly electionDate: string;
  readonly termStart: string;
  readonly termEnd: string;
  readonly candidateKeys: ReadonlySet<string>;
  readonly soleNomineeKey: string | null;
  readonly certifiedWinnerKeys: ReadonlySet<string>;
};

const SHERIFF_OFFICE_RE = /\bsheriff\b/iu;
const NON_SHERIFF_OFFICE_RE = /\b(?:deputy|constable|clerk|judge|treasurer|commissioner)\b/iu;
const TREASURER_OFFICE_RE = /\bcounty\s+treasurer\b|^treasurer$/iu;

function normalizeCountyLookupKey(county: string): string {
  const cleaned = county
    .replace(/\s+county$/iu, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (/^de\s*witt$/iu.test(cleaned)) return 'dewitt';
  if (/^mc\s*culloch$/iu.test(cleaned)) return 'mcculloch';
  if (/^mc\s*lennan$/iu.test(cleaned)) return 'mclennan';
  if (/^mc\s*mullen$/iu.test(cleaned)) return 'mcmullen';
  return kebab(cleaned);
}

/**
 * Builds the last-election ballot index for Texas county sheriffs (and optionally county
 * treasurers) from qualified candidate exports and/or stage 7 `BResult` rows.
 *
 * Uses `TX_COUNTY_TERM_START_RULE` (`termStartDate` / `termEndFor`) to compute exact statutory
 * term start and end dates for each election cycle with no hardcoded calendar literals.
 */
export function buildTxSheriffBallotIndex(input: {
  readonly today: string;
  readonly candidates?: readonly {
    readonly electionDate: string;
    readonly rows: readonly TxQualifiedCandidate[];
  }[];
  readonly results?: readonly Pick<
    BResult,
    'office_key' | 'election_date' | 'kind' | 'certified' | 'candidates'
  >[];
  readonly officeKeyByCounty?: ReadonlyMap<string, string>;
  readonly role?: TxCountyOfficerRole;
}): Map<string, LastElectionBallot> {
  const role = input.role ?? 'sheriff';
  const spec = TX_COUNTY_STATUTORY_SOURCES[role];

  type Bucket = {
    readonly electionDate: string;
    readonly candidateKeys: Set<string>;
    readonly nonWriteInPrimaryKeys: Set<string>;
    hasWriteIn: boolean;
    readonly certifiedWinnerKeys: Set<string>;
  };

  const byOffice = new Map<string, Bucket>();

  const ensureBucket = (officeKey: string, electionDate: string): Bucket | null => {
    if (electionDate > input.today) return null;
    const existing = byOffice.get(officeKey);
    if (existing !== undefined) {
      if (electionDate < existing.electionDate) return null;
      if (electionDate > existing.electionDate) {
        const fresh: Bucket = {
          electionDate,
          candidateKeys: new Set(),
          nonWriteInPrimaryKeys: new Set(),
          hasWriteIn: false,
          certifiedWinnerKeys: new Set(),
        };
        byOffice.set(officeKey, fresh);
        return fresh;
      }
      return existing;
    }
    const created: Bucket = {
      electionDate,
      candidateKeys: new Set(),
      nonWriteInPrimaryKeys: new Set(),
      hasWriteIn: false,
      certifiedWinnerKeys: new Set(),
    };
    byOffice.set(officeKey, created);
    return created;
  };

  const resolveOfficeKey = (county: string): string => {
    const countySlug = normalizeCountyLookupKey(county);
    const mapped = input.officeKeyByCounty?.get(countySlug);
    if (mapped !== undefined) return mapped;
    return role === 'sheriff'
      ? `tx-${countySlug}-county-sheriff`
      : `tx-${countySlug}-county-treasurer`;
  };

  const matchesRole = (officeName: string): boolean => {
    if (role === 'sheriff') {
      return SHERIFF_OFFICE_RE.test(officeName) && !NON_SHERIFF_OFFICE_RE.test(officeName);
    }
    return TREASURER_OFFICE_RE.test(officeName);
  };

  // Sort exports chronologically so the latest election covering each office wins.
  const sortedExports = [...(input.candidates ?? [])].sort((a, b) =>
    a.electionDate < b.electionDate ? -1 : a.electionDate > b.electionDate ? 1 : 0,
  );
  for (const exp of sortedExports) {
    if (exp.electionDate > input.today) continue;
    for (const cand of exp.rows) {
      if (!cand.active || !matchesRole(cand.office)) continue;
      const officeKey = resolveOfficeKey(cand.county);
      const bucket = ensureBucket(officeKey, exp.electionDate);
      if (bucket === null) continue;
      const keys = ballotNameKeys(cand.name);
      if (keys.length === 0) continue;
      for (const key of keys) bucket.candidateKeys.add(key);
      if (cand.writeIn) {
        bucket.hasWriteIn = true;
      } else {
        const firstKey = keys[0];
        if (firstKey !== undefined) bucket.nonWriteInPrimaryKeys.add(firstKey);
      }
    }
  }

  const slugSuffix = role === 'sheriff' ? '-county-sheriff' : '-county-treasurer';
  const sortedResults = [...(input.results ?? [])]
    .filter(
      (r) =>
        r.office_key.startsWith('tx-') &&
        r.office_key.endsWith(slugSuffix) &&
        (r.kind === 'general' || r.kind === 'general_runoff') &&
        r.election_date <= input.today,
    )
    .sort((a, b) =>
      a.election_date < b.election_date ? -1 : a.election_date > b.election_date ? 1 : 0,
    );

  for (const res of sortedResults) {
    const bucket = ensureBucket(res.office_key, res.election_date);
    if (bucket === null) continue;
    for (const cand of res.candidates ?? []) {
      const keys = ballotNameKeys(cand.name);
      for (const key of keys) {
        bucket.candidateKeys.add(key);
        if (res.certified && cand.winner) {
          bucket.certifiedWinnerKeys.add(key);
        }
      }
      const isWriteIn = cand.party === 'write_in' || /\bwrite[- ]?in\b/i.test(cand.name);
      if (!isWriteIn) {
        const firstKey = keys[0];
        if (firstKey !== undefined) bucket.nonWriteInPrimaryKeys.add(firstKey);
      } else {
        bucket.hasWriteIn = true;
      }
    }
  }

  const index = new Map<string, LastElectionBallot>();
  for (const [officeKey, bucket] of byOffice) {
    if (bucket.candidateKeys.size === 0) continue;
    const electionYear = Number(bucket.electionDate.slice(0, 4));
    const termStart = termStartDate(spec.rule, electionYear);
    const termEnd = termEndFor(spec.rule, electionYear + spec.termYears);
    const soleNomineeKey =
      !bucket.hasWriteIn && bucket.nonWriteInPrimaryKeys.size === 1
        ? ([...bucket.nonWriteInPrimaryKeys][0] ?? null)
        : null;
    index.set(officeKey, {
      electionDate: bucket.electionDate,
      termStart,
      termEnd,
      candidateKeys: bucket.candidateKeys,
      soleNomineeKey,
      certifiedWinnerKeys: bucket.certifiedWinnerKeys,
    });
  }
  return index;
}

type ResolvableHolding = {
  readonly kind: string;
  readonly directory?: string;
  readonly officeKey: string;
  readonly first: string | null;
  readonly last: string | null;
  readonly name: string;
  readonly carried?: true;
  readonly since?: string | null;
  readonly termEnd?: string | null;
  readonly sinceProof?: FieldMetaRow | null;
  readonly termEndProof?: FieldMetaRow | null;
  readonly proof?: FieldMetaRow;
};

function statutoryProofFor(
  role: TxCountyOfficerRole,
  checkedAt: string,
  typedDate: string | null,
): FieldMetaRow {
  const spec = TX_COUNTY_STATUTORY_SOURCES[role];
  return {
    source_url: spec.sourceUrl,
    quote: spec.quote,
    confidence: 'medium',
    checked_at: checkedAt,
    rule_citation: spec.citation,
    ...(typedDate !== null
      ? {
          conflict: [
            {
              value: typedDate,
              source_url: null,
              quote: `typed date ${typedDate}`,
              checked_at: checkedAt,
            },
          ],
        }
      : {}),
  };
}

function normalizePartialTermDate(raw: string, edge: 'start' | 'end'): string {
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/u.test(trimmed)) return trimmed;
  if (/^\d{4}-\d{2}$/u.test(trimmed)) {
    return edge === 'start' ? `${trimmed}-01` : `${trimmed}-28`;
  }
  if (/^\d{4}$/u.test(trimmed)) {
    return edge === 'start' ? `${trimmed}-01-01` : `${trimmed}-12-31`;
  }
  return trimmed;
}

function priorDayIso(iso: string): string {
  const normalized = normalizePartialTermDate(iso, 'end');
  const ms = Date.parse(`${normalized}T00:00:00.000Z`);
  if (Number.isNaN(ms)) return normalized;
  return new Date(ms - 86_400_000).toISOString().slice(0, 10);
}

function isConfirmedBallotWinner(holding: ResolvableHolding, ballot: LastElectionBallot): boolean {
  if (ballot.certifiedWinnerKeys.size > 0) {
    return holdingMatchesAnyKey(holding, ballot.certifiedWinnerKeys);
  }
  if (ballot.soleNomineeKey !== null) {
    return holdingMatchesAnyKey(holding, new Set([ballot.soleNomineeKey]));
  }
  return false;
}

/**
 * Enforces statutory start/end dates over typed calendar dates on a Texas county sheriff or
 * treasurer holding when `today` is supplied. Preserves mid-term appointment `since` dates, leaves
 * unset (`null`) dates untouched, and only advances dates to a ballot's new term when the holding
 * names the winner of that vote (after term start); otherwise counts the statutory term from the
 * holding's own typed start/end so an outgoing officer never receives the next term.
 */
export function applyTxStatutoryTermDates<T extends ResolvableHolding>(
  holding: T,
  role: TxCountyOfficerRole,
  today: string,
  ballot?: LastElectionBallot,
): { readonly holding: T; readonly adjusted: boolean } {
  const hasTypedStart = holding.since !== undefined && holding.since !== null;
  const hasTypedEnd = holding.termEnd !== undefined && holding.termEnd !== null;
  if (!hasTypedStart && !hasTypedEnd) {
    return { holding, adjusted: false };
  }
  const spec = TX_COUNTY_STATUTORY_SOURCES[role];
  const bounds = txCountyOfficerTermBounds(role, today);
  const wonBallot =
    ballot !== undefined && today >= ballot.termStart && isConfirmedBallotWinner(holding, ballot);

  let electionYear: number;
  if (wonBallot) {
    electionYear = Number(ballot.electionDate.slice(0, 4));
  } else if (hasTypedStart) {
    electionYear = txCountyOfficerTermBounds(
      role,
      normalizePartialTermDate(holding.since, 'start'),
    ).electionYear;
  } else if (hasTypedEnd) {
    electionYear = txCountyOfficerTermBounds(role, priorDayIso(holding.termEnd)).electionYear;
  } else {
    electionYear = bounds.electionYear;
  }

  const resolved = resolveStatutoryTermDates({
    rule: spec.rule,
    electionYear,
    termYears: spec.termYears,
    typedStart: hasTypedStart ? holding.since : null,
    typedEnd: hasTypedEnd ? holding.termEnd : null,
  });

  const adjustStart = hasTypedStart && resolved.typedStartDiffers && resolved.termStart !== null;
  const adjustEnd = hasTypedEnd && resolved.typedEndDiffers && resolved.termEnd !== null;
  if (!adjustStart && !adjustEnd) {
    return { holding, adjusted: false };
  }

  const checkedAt =
    holding.termEndProof?.checked_at ??
    holding.sinceProof?.checked_at ??
    holding.proof?.checked_at ??
    `${today}T00:00:00.000Z`;
  const next: T = {
    ...holding,
    ...(adjustStart
      ? {
          since: resolved.termStart,
          sinceProof: statutoryProofFor(role, checkedAt, holding.since ?? null),
        }
      : {}),
    ...(adjustEnd
      ? {
          termEnd: resolved.termEnd,
          termEndProof: statutoryProofFor(role, checkedAt, holding.termEnd ?? null),
        }
      : {}),
  };
  return { holding: next, adjusted: true };
}

function holdingMatchesAnyKey(holding: ResolvableHolding, keys: ReadonlySet<string>): boolean {
  for (const key of ballotNameKeys(holding.name, holding.first, holding.last)) {
    if (keys.has(key)) return true;
  }
  return false;
}

/**
 * Resolves single-seat clashes between the Texas County Treasurers' Association directory
 * (`tx-ctat-treasurers`) and the Texas Secretary of State county officers directory
 * (`tx-sos-sheriffs-treasurers`) before `mergeRosterHolders`, so two differing names on the
 * same treasurer seat do not cancel each other out and leave the county blank.
 *
 * Ellis County exception: the CTAT association directory listed a member of staff rather than the
 * elected Ellis County Treasurer. In `tx-ellis-county-treasurer`, an uncorroborated CTAT row
 * never overrides the SOS listing and never seats alone; only an agreeing county page / official
 * verdict (or SOS agreement) may corroborate a CTAT entry there.
 *
 * When `today` is supplied, statutory term dates under Tex. Const. art. XVI, § 44(a) and
 * Tex. Gov't Code § 601.003(a) supersede any differing typed calendar dates on kept treasurer rows.
 */
export function resolveTexasCountyTreasurerHoldings<T extends ResolvableHolding>(
  holdings: readonly T[],
  opts?: {
    readonly today?: string;
    readonly ballotsByOffice?: ReadonlyMap<string, LastElectionBallot>;
  },
): {
  readonly holdings: readonly T[];
  readonly resolved: number;
  readonly ellisExcluded: number;
  readonly statutoryDateAdjustments: number;
} {
  const ctatByOffice = new Map<string, T[]>();
  const sosByOffice = new Map<string, T[]>();
  const otherKeysByOffice = new Map<string, Set<string>>();

  for (const holding of holdings) {
    if (holding.kind === 'directory' && holding.directory === TX_CTAT_TREASURERS.key) {
      const list = ctatByOffice.get(holding.officeKey) ?? [];
      list.push(holding);
      ctatByOffice.set(holding.officeKey, list);
    } else if (holding.kind === 'directory' && holding.directory === TX_SOS_COUNTY_OFFICERS.key) {
      const list = sosByOffice.get(holding.officeKey) ?? [];
      list.push(holding);
      sosByOffice.set(holding.officeKey, list);
    } else {
      const keys = ballotNameKeys(holding.name, holding.first, holding.last);
      if (keys.length > 0) {
        const set = otherKeysByOffice.get(holding.officeKey) ?? new Set<string>();
        for (const k of keys) set.add(k);
        otherKeysByOffice.set(holding.officeKey, set);
      }
    }
  }

  const dropped = new Set<T>();
  let resolved = 0;
  let ellisExcluded = 0;

  // Ellis County exception: never allow an uncorroborated CTAT staff entry to seat alone or
  // override the elected County Treasurer.
  const ellisCtat = ctatByOffice.get(TX_ELLIS_COUNTY_TREASURER_OFFICE_KEY) ?? [];
  const ellisSos = sosByOffice.get(TX_ELLIS_COUNTY_TREASURER_OFFICE_KEY) ?? [];
  const ellisOthers = otherKeysByOffice.get(TX_ELLIS_COUNTY_TREASURER_OFFICE_KEY);
  const ellisBallot = opts?.ballotsByOffice?.get(TX_ELLIS_COUNTY_TREASURER_OFFICE_KEY);
  if (ellisCtat.length > 0 && ellisSos.length === 0) {
    for (const ctat of ellisCtat) {
      const ctatCorroboratedByOther =
        ellisOthers !== undefined && holdingMatchesAnyKey(ctat, ellisOthers);
      const ctatOnBallot =
        ellisBallot !== undefined && holdingMatchesAnyKey(ctat, ellisBallot.candidateKeys);
      if (!ctatCorroboratedByOther && !ctatOnBallot) {
        dropped.add(ctat);
        ellisExcluded += 1;
      }
    }
  }

  for (const [officeKey, ctatList] of ctatByOffice) {
    const sosList = sosByOffice.get(officeKey);
    if (!sosList || ctatList.length !== 1 || sosList.length !== 1) continue;
    const ctat = ctatList[0];
    const sos = sosList[0];
    if (!ctat || !sos) continue;
    const ctatKey = primaryHoldingKey(ctat);
    const sosKey = primaryHoldingKey(sos);
    if (ctatKey === null || sosKey === null || ctatKey === sosKey) continue;

    const others = otherKeysByOffice.get(officeKey);
    const ctatCorroborated = others !== undefined && holdingMatchesAnyKey(ctat, others);
    const sosCorroborated = others !== undefined && holdingMatchesAnyKey(sos, others);
    const ctatCarried = ctat.carried === true;
    const sosCarried = sos.carried === true;
    const ballot = opts?.ballotsByOffice?.get(officeKey);
    const ctatOnBallot = ballot !== undefined && holdingMatchesAnyKey(ctat, ballot.candidateKeys);
    const sosOnBallot = ballot !== undefined && holdingMatchesAnyKey(sos, ballot.candidateKeys);
    const isEllis = officeKey === TX_ELLIS_COUNTY_TREASURER_OFFICE_KEY;

    let preferSos = false;
    if (sosCorroborated && !ctatCorroborated) {
      preferSos = true;
    } else if (ctatCorroborated && !sosCorroborated) {
      preferSos = false;
    } else if (isEllis) {
      // Ellis County exception: association directory printed a staff member; SOS wins unless an
      // independent official verdict / county page specifically corroborates CTAT.
      preferSos = true;
      ellisExcluded += 1;
    } else if (sosOnBallot && !ctatOnBallot) {
      preferSos = true;
    } else if (ctatOnBallot && !sosOnBallot) {
      preferSos = false;
    } else if (ctatCarried && !sosCarried) {
      preferSos = true;
    }

    dropped.add(preferSos ? ctat : sos);
    resolved += 1;
  }

  let statutoryDateAdjustments = 0;
  const kept: T[] = [];
  for (const holding of holdings) {
    if (dropped.has(holding)) continue;
    if (
      opts?.today !== undefined &&
      (holding.officeKey.endsWith('-county-treasurer') ||
        (holding.kind === 'directory' && holding.directory === TX_CTAT_TREASURERS.key))
    ) {
      const ballot = opts.ballotsByOffice?.get(holding.officeKey);
      const updated = applyTxStatutoryTermDates(holding, 'county-treasurer', opts.today, ballot);
      if (updated.adjusted) statutoryDateAdjustments += 1;
      kept.push(updated.holding);
    } else {
      kept.push(holding);
    }
  }

  return {
    holdings: dropped.size === 0 && statutoryDateAdjustments === 0 ? holdings : kept,
    resolved,
    ellisExcluded,
    statutoryDateAdjustments,
  };
}

function isTexasSheriffOfficeKey(officeKey: string): boolean {
  return officeKey.startsWith('tx-') && officeKey.endsWith('-county-sheriff');
}

function isTexasSheriffHolding(holding: ResolvableHolding): boolean {
  if (holding.kind === 'directory' && holding.directory === TX_SAT_SHERIFFS.key) return true;
  return isTexasSheriffOfficeKey(holding.officeKey);
}

/**
 * Resolves single-seat clashes on Texas county sheriff seats using the candidate list of the
 * office's last regular general election as first judge across `tx-sos-sheriffs-treasurers`,
 * `tx-sat-sheriffs`, and county/local pages.
 *
 * Rules:
 * - State-directory names absent from the last election's ballot list are recorded as `doubtful`.
 * - Agreeing sources (including post-election appointees named by both state and county pages)
 *   are always preserved so they corroborate cleanly.
 * - When sources disagree on a sheriff seat:
 *   1. A county/local page with a verified post-election start date (`since > termStart`) wins
 *      over older undated or earlier-term state/association listings.
 *   2. A certified winner from `s07-results` wins over competing stale names.
 *   3. A nominee printed by BOTH a county/local page AND the last election's ballot list wins
 *      over a stale state/association directory listing (unless two distinct state+association
 *      directories both corroborate a different ballot candidate).
 *   4. Between `tx-sos-sheriffs-treasurers` and `tx-sat-sheriffs` with no county page, the
 *      ballot-backed listing wins (else fresh beats carried).
 *   5. Any remaining clash (such as a county page naming a person neither on the last ballot list
 *      nor carrying a verified post-election start date) stays DISPUTED: both competing holdings
 *      are kept so `mergeRosterHolders` removes both rather than picking arbitrarily.
 */
export function resolveTexasCountySheriffHoldings<T extends ResolvableHolding>(
  holdings: readonly T[],
  opts?: {
    readonly today?: string;
    readonly ballotsByOffice?: ReadonlyMap<string, LastElectionBallot>;
  },
): {
  readonly holdings: readonly T[];
  readonly resolved: number;
  readonly disputed: readonly string[];
  readonly doubtful: readonly string[];
  readonly statutoryDateAdjustments: number;
} {
  const byOffice = new Map<string, T[]>();
  for (const holding of holdings) {
    if (!isTexasSheriffHolding(holding)) continue;
    const list = byOffice.get(holding.officeKey) ?? [];
    list.push(holding);
    byOffice.set(holding.officeKey, list);
  }

  const dropped = new Set<T>();
  const disputed: string[] = [];
  const doubtful: string[] = [];
  let resolved = 0;

  const fallbackTermStart =
    opts?.today !== undefined ? txCountyOfficerTermBounds('sheriff', opts.today).termStart : null;

  for (const [officeKey, officeHoldings] of byOffice) {
    const ballot = opts?.ballotsByOffice?.get(officeKey);
    const termStart = ballot?.termStart ?? fallbackTermStart;

    // Flag state-page names absent from the last election's ballot list as doubtful.
    if (ballot !== undefined) {
      const sosHoldings = officeHoldings.filter(
        (h) => h.kind === 'directory' && h.directory === TX_SOS_COUNTY_OFFICERS.key,
      );
      if (
        sosHoldings.length > 0 &&
        sosHoldings.every((h) => !holdingMatchesAnyKey(h, ballot.candidateKeys))
      ) {
        doubtful.push(officeKey);
      }
    }

    // Group holdings on this seat into equivalence classes by shared normalized person key.
    type PersonGroup = {
      readonly keys: Set<string>;
      readonly holdings: T[];
      fromSos: boolean;
      fromSat: boolean;
      fromCounty: boolean;
      hasFresh: boolean;
      onBallot: boolean;
      isCertifiedWinner: boolean;
      latestVerifiedSince: string | null;
      hasCountyPostElectionSince: boolean;
      latestSosCheckedDate: string | null;
      latestSatCheckedDate: string | null;
      latestCountyCheckedDate: string | null;
      hasFreshSos: boolean;
      hasFreshSat: boolean;
      hasFreshCounty: boolean;
    };

    const groups: PersonGroup[] = [];
    for (const holding of officeHoldings) {
      const keys = ballotNameKeys(holding.name, holding.first, holding.last);
      if (keys.length === 0) continue;
      let group = groups.find((g) => keys.some((k) => g.keys.has(k)));
      if (group === undefined) {
        group = {
          keys: new Set<string>(),
          holdings: [],
          fromSos: false,
          fromSat: false,
          fromCounty: false,
          hasFresh: false,
          onBallot: false,
          isCertifiedWinner: false,
          latestVerifiedSince: null,
          hasCountyPostElectionSince: false,
          latestSosCheckedDate: null,
          latestSatCheckedDate: null,
          latestCountyCheckedDate: null,
          hasFreshSos: false,
          hasFreshSat: false,
          hasFreshCounty: false,
        };
        groups.push(group);
      }
      for (const k of keys) group.keys.add(k);
      group.holdings.push(holding);
      const isFresh = holding.carried !== true;
      if (isFresh) group.hasFresh = true;

      const isSos =
        holding.kind === 'directory' && holding.directory === TX_SOS_COUNTY_OFFICERS.key;
      const isSat = holding.kind === 'directory' && holding.directory === TX_SAT_SHERIFFS.key;
      const isCounty = !isSos && !isSat;
      const checkedDate =
        holding.proof?.checked_at !== undefined && holding.proof.checked_at.length >= 10
          ? holding.proof.checked_at.slice(0, 10)
          : null;
      if (isSos) {
        group.fromSos = true;
        if (isFresh) group.hasFreshSos = true;
        if (
          checkedDate !== null &&
          (group.latestSosCheckedDate === null || checkedDate > group.latestSosCheckedDate)
        ) {
          group.latestSosCheckedDate = checkedDate;
        }
      }
      if (isSat) {
        group.fromSat = true;
        if (isFresh) group.hasFreshSat = true;
        if (
          checkedDate !== null &&
          (group.latestSatCheckedDate === null || checkedDate > group.latestSatCheckedDate)
        ) {
          group.latestSatCheckedDate = checkedDate;
        }
      }
      if (isCounty) {
        group.fromCounty = true;
        if (isFresh) group.hasFreshCounty = true;
        if (
          checkedDate !== null &&
          (group.latestCountyCheckedDate === null || checkedDate > group.latestCountyCheckedDate)
        ) {
          group.latestCountyCheckedDate = checkedDate;
        }
      }

      if (ballot !== undefined) {
        if (keys.some((k) => ballot.candidateKeys.has(k))) group.onBallot = true;
        if (keys.some((k) => ballot.certifiedWinnerKeys.has(k))) group.isCertifiedWinner = true;
      }

      const verifiedSince =
        holding.since !== undefined &&
        holding.since !== null &&
        ISO_DATE_RE.test(holding.since) &&
        holding.sinceProof !== undefined &&
        holding.sinceProof !== null
          ? holding.since
          : null;
      if (verifiedSince !== null) {
        if (group.latestVerifiedSince === null || verifiedSince > group.latestVerifiedSince) {
          group.latestVerifiedSince = verifiedSince;
        }
        if (isCounty && termStart !== null && verifiedSince > termStart) {
          group.hasCountyPostElectionSince = true;
        }
      }
    }

    // All holdings agree on one person (including post-election appointees agreed on by SOS + county).
    if (groups.length <= 1) continue;

    let winner: PersonGroup | null = null;
    let holdForSingleNewerStateSource = false;

    const isStateReadNewerThanCounty = (
      stateDate: string | null,
      stateFresh: boolean,
      countyGroup: PersonGroup,
    ): boolean => {
      if (!stateFresh) return false;
      if (!countyGroup.hasFreshCounty) return true;
      return (
        stateDate !== null &&
        countyGroup.latestCountyCheckedDate !== null &&
        stateDate > countyGroup.latestCountyCheckedDate
      );
    };

    // 1. County page with a verified post-election start date strictly newer than every competitor.
    const postElectionAppointees = groups.filter((g) => g.hasCountyPostElectionSince);
    if (postElectionAppointees.length === 1) {
      const appointee = postElectionAppointees[0];
      if (appointee !== undefined && appointee.latestVerifiedSince !== null) {
        const appointeeSince = appointee.latestVerifiedSince;
        const strictlyNewer = groups.every(
          (other) =>
            other === appointee ||
            other.latestVerifiedSince === null ||
            other.latestVerifiedSince < appointeeSince,
        );
        if (strictlyNewer) {
          winner = appointee;
        }
      }
    }

    // 1b. Two independent Texas state lists (`tx-sos-sheriffs-treasurers` and `tx-sat-sheriffs`)
    // read after an older county page beat the older county page (e.g. a post-election appointee
    // confirmed by both state lists while the county page still lists the 2024 winner). When only
    // one state source is newer than the county page, hold the seat as disputed rather than letting
    // the older county page win on the 2024 ballot rule.
    if (winner === null) {
      const countyGroups = groups.filter((g) => g.fromCounty);
      if (countyGroups.length > 0) {
        const dualNewerState = groups.filter(
          (g) =>
            g.fromSos &&
            g.fromSat &&
            countyGroups.every(
              (c) =>
                c === g ||
                (isStateReadNewerThanCounty(g.latestSosCheckedDate, g.hasFreshSos, c) &&
                  isStateReadNewerThanCounty(g.latestSatCheckedDate, g.hasFreshSat, c)),
            ),
        );
        if (dualNewerState.length === 1) {
          winner = dualNewerState[0] ?? null;
        } else {
          const singleNewerState = groups.some(
            (g) =>
              !g.fromCounty &&
              countyGroups.some(
                (c) =>
                  isStateReadNewerThanCounty(g.latestSosCheckedDate, g.hasFreshSos, c) ||
                  isStateReadNewerThanCounty(g.latestSatCheckedDate, g.hasFreshSat, c),
              ),
          );
          if (singleNewerState) {
            holdForSingleNewerStateSource = true;
          }
        }
      }
    }

    // 2. Certified general election winner.
    if (winner === null && !holdForSingleNewerStateSource) {
      const certified = groups.filter((g) => g.isCertifiedWinner);
      if (certified.length === 1 && postElectionAppointees.length === 0) {
        winner = certified[0] ?? null;
      }
    }

    // 3. County page + last election's ballot list (two independent proofs).
    if (winner === null && !holdForSingleNewerStateSource) {
      const countyBallotWinners = groups.filter((g) => g.fromCounty && g.onBallot);
      if (countyBallotWinners.length === 1) {
        const candidate = countyBallotWinners[0];
        const rivalHasDualStateProof = groups.some(
          (other) => other !== candidate && other.fromSos && other.fromSat,
        );
        if (candidate !== undefined && !rivalHasDualStateProof) {
          winner = candidate;
        }
      }
    }

    // 4. SOS vs SAT clash with no county page: last-election ballot list is first judge.
    if (winner === null && groups.every((g) => !g.fromCounty)) {
      const ballotBacked = groups.filter((g) => g.onBallot);
      if (ballotBacked.length === 1) {
        winner = ballotBacked[0] ?? null;
      } else {
        const freshGroups = groups.filter((g) => g.hasFresh);
        if (freshGroups.length === 1) {
          winner = freshGroups[0] ?? null;
        }
      }
    }

    if (winner !== null) {
      for (const group of groups) {
        if (group === winner) continue;
        for (const h of group.holdings) dropped.add(h);
      }
      resolved += 1;
    } else {
      // Unresolved conflict (e.g., county page disagrees with state directory and carries neither
      // last-election ballot proof nor a verified post-election start date): leave all competing
      // holdings so mergeRosterHolders holds both as disputed rather than picking arbitrarily.
      disputed.push(officeKey);
    }
  }

  let statutoryDateAdjustments = 0;
  const kept: T[] = [];
  for (const holding of holdings) {
    if (dropped.has(holding)) continue;
    if (opts?.today !== undefined && isTexasSheriffHolding(holding)) {
      const ballot = opts.ballotsByOffice?.get(holding.officeKey);
      const updated = applyTxStatutoryTermDates(holding, 'sheriff', opts.today, ballot);
      if (updated.adjusted) statutoryDateAdjustments += 1;
      kept.push(updated.holding);
    } else {
      kept.push(holding);
    }
  }

  disputed.sort();
  doubtful.sort();
  return {
    holdings: dropped.size === 0 && statutoryDateAdjustments === 0 ? holdings : kept,
    resolved,
    disputed,
    doubtful,
    statutoryDateAdjustments,
  };
}
