// Shared official party affiliation join table: normalizes printed party statements from
// statewide books, candidate lists, and county lists into one exact-match-only lookup joined
// to current holders after all directories have run. Pure, zero PII in logs or conflicts.
import {
  IsoDateSchema,
  IsoInstantSchema,
  PartySchema,
  SafeUrlSchema,
  StateCodeSchema,
  looksPersonal,
  nameKeyReadings,
  parseName,
} from '@citizenrun/shared';
import type { FieldMetaRow } from '@citizenrun/shared';
import { z } from 'zod';

export const PartyStatementKindSchema = z.enum([
  'ballot_line',
  'enrollment',
  'official_directory',
  'candidate_filing',
  'party_list',
  'campaign_registration',
  'listed_by_county',
]);
export type PartyStatementKind = z.infer<typeof PartyStatementKindSchema>;

/** One row in the shared official party table (state, county, place, office, seat, name, party). */
export const OfficialPartyRowSchema = z.strictObject({
  state: StateCodeSchema,
  county: z.string().min(1).max(150).nullable(),
  place: z.string().min(1).max(150).nullable(),
  office: z.string().min(1).max(200),
  seat: z.string().min(1).max(100).nullable(),
  fullName: z.string().min(1).max(300),
  partyPrinted: z.string().min(1).max(100),
  partyKey: PartySchema,
  statementKind: PartyStatementKindSchema,
  electionDate: IsoDateSchema.nullable(),
  sourceUrl: SafeUrlSchema,
  quote: z.string().min(1).max(2000),
  checkedAt: IsoInstantSchema,
});
export type OfficialPartyRow = z.infer<typeof OfficialPartyRowSchema>;

/** One current holder eligible to receive a party fill from the shared table. */
export type PartyJoinTarget = {
  readonly personKey: string;
  readonly officeKey: string;
  readonly state: string;
  readonly county: string | null;
  readonly place: string | null;
  readonly office: string;
  readonly seat: string | null;
  readonly fullName: string;
  readonly firstName: string | null;
  readonly lastName: string | null;
  readonly currentParty: string | null;
  readonly officePartisan: boolean | null;
};

export type PartyJoinFill = {
  readonly personKey: string;
  readonly officeKey: string;
  readonly partyKey: string;
  readonly partyPrinted: string;
  readonly statementKind: PartyStatementKind;
  readonly electionDate: string | null;
  readonly proof: FieldMetaRow;
};

export type PartyJoinResult = {
  readonly fills: readonly PartyJoinFill[];
  readonly counts: {
    readonly matched: number;
    readonly filled: number;
    readonly already_known: number;
    readonly nonpartisan_skipped: number;
    readonly ambiguous: number;
    readonly personal_skipped: number;
  };
};

function normToken(value: string | null): string {
  if (value === null) return '';
  return value
    .toLowerCase()
    .replace(/\b(?:county|parish|borough|city|town|village|township)\b/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function normOffice(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function normSeat(value: string | null): string {
  if (value === null) return '';
  return value
    .toLowerCase()
    .replace(/\b(?:district|dist|seat|ward|place|position|pos|division|div|no|number)\b/gu, '')
    .replace(/[^a-z0-9]+/gu, ' ')
    .trim();
}

function scopeKey(input: {
  readonly state: string;
  readonly county: string | null;
  readonly place: string | null;
  readonly office: string;
  readonly seat: string | null;
}): string {
  return [
    input.state.toUpperCase(),
    normToken(input.county),
    normToken(input.place),
    normOffice(input.office),
    normSeat(input.seat),
  ].join('|');
}

function targetNameReadings(target: PartyJoinTarget): readonly string[] {
  const parts =
    target.firstName !== null || target.lastName !== null
      ? { first: target.firstName, middle: null, last: target.lastName }
      : parseName(target.fullName, 'auto');
  return nameKeyReadings(parts);
}

/**
 * Joins an official party table to current holders on exact state, county, place, office, seat,
 * and normalized full name. Fill-only: never overwrites an existing party, never assigns a party
 * to a nonpartisan office, and drops any ambiguous multi-party match.
 */
export function joinOfficialPartyTable(
  targets: readonly PartyJoinTarget[],
  table: readonly OfficialPartyRow[],
): PartyJoinResult {
  const counts = {
    matched: 0,
    filled: 0,
    already_known: 0,
    nonpartisan_skipped: 0,
    ambiguous: 0,
    personal_skipped: 0,
  };

  const index = new Map<string, OfficialPartyRow[]>();
  for (const row of table) {
    if (looksPersonal(row.quote) || looksPersonal(row.sourceUrl)) {
      counts.personal_skipped += 1;
      continue;
    }
    const base = scopeKey(row);
    const readings = nameKeyReadings(parseName(row.fullName, 'auto'));
    for (const nk of readings) {
      const k = `${base}|${nk}`;
      const list = index.get(k) ?? [];
      list.push(row);
      index.set(k, list);
    }
  }

  const fills: PartyJoinFill[] = [];
  const seenPersons = new Set<string>();

  for (const target of targets) {
    const base = scopeKey(target);
    const readings = targetNameReadings(target);
    const matches: OfficialPartyRow[] = [];
    const seenRows = new Set<OfficialPartyRow>();
    for (const nk of readings) {
      for (const row of index.get(`${base}|${nk}`) ?? []) {
        if (!seenRows.has(row)) {
          seenRows.add(row);
          matches.push(row);
        }
      }
    }
    if (matches.length === 0) continue;
    counts.matched += 1;
    if (target.officePartisan === false) {
      counts.nonpartisan_skipped += 1;
      continue;
    }
    if (target.currentParty !== null) {
      counts.already_known += 1;
      continue;
    }
    const distinctParties = new Set(matches.map((m) => m.partyKey));
    if (distinctParties.size !== 1) {
      counts.ambiguous += 1;
      continue;
    }
    if (seenPersons.has(target.personKey)) continue;
    // Prefer the row with the newest election date, then newest check timestamp.
    const sorted = [...matches].sort((a, b) => {
      const dateCmp = (b.electionDate ?? '').localeCompare(a.electionDate ?? '');
      if (dateCmp !== 0) return dateCmp;
      return b.checkedAt.localeCompare(a.checkedAt);
    });
    const best = sorted[0];
    if (best === undefined) continue;
    seenPersons.add(target.personKey);
    const second = sorted.find((row) => row.sourceUrl !== best.sourceUrl);
    fills.push({
      personKey: target.personKey,
      officeKey: target.officeKey,
      partyKey: best.partyKey,
      partyPrinted: best.partyPrinted,
      statementKind: best.statementKind,
      electionDate: best.electionDate,
      proof: {
        source_url: best.sourceUrl,
        quote: best.quote,
        confidence: second !== undefined ? 'high' : 'medium',
        checked_at: best.checkedAt,
        ...(second !== undefined ? { second_source_url: second.sourceUrl } : {}),
      },
    });
    counts.filled += 1;
  }

  return { fills, counts };
}
