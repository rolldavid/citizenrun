import { z } from 'zod';

/**
 * Who is legally eligible to vote for an office or special-district board.
 *
 * - `general_voters`: all qualified registered voters in the jurisdiction (default).
 * - `landowners`: property owners or taxpaying electors in the district.
 * - `water_users`: irrigators, water-right holders, or water-service users in the district.
 * - `members`: cooperative, pension, utility-account, or association members.
 * - `farmers`: land occupiers, livestock owners, or agricultural producers in the district.
 * - `party`: voters or members of a political party (party committees).
 */
export const TEMPLATE_ELECTORATE_KINDS = [
  'general_voters',
  'landowners',
  'water_users',
  'members',
  'farmers',
  'party',
] as const;

export const TemplateElectorateSchema = z.enum(TEMPLATE_ELECTORATE_KINDS);
export type TemplateElectorate = z.infer<typeof TemplateElectorateSchema>;

/** Wire-compatible office-type electorate values (`office_types.electorate`). */
export type WireElectorate = 'public' | 'members' | 'party';

const LIMITED_ELECTORATES: ReadonlySet<TemplateElectorate> = new Set([
  'landowners',
  'water_users',
  'members',
  'farmers',
]);

/**
 * Normalizes any template or wire electorate value into a canonical `TemplateElectorate`,
 * defaulting absent/null values to `general_voters` for backward compatibility.
 */
export function normalizeOfficeElectorate(
  value: TemplateElectorate | WireElectorate | null | undefined,
): TemplateElectorate {
  if (value === undefined || value === null || value === 'public') {
    return 'general_voters';
  }
  return value;
}

/** True when all qualified registered voters in the jurisdiction may vote for the office. */
export function isGeneralVoterElectorate(
  value: TemplateElectorate | WireElectorate | null | undefined,
): boolean {
  return normalizeOfficeElectorate(value) === 'general_voters';
}

/**
 * True when voting is restricted to a non-general statutory group (landowners, water users,
 * members, or farmers/land occupiers).
 */
export function isLimitedElectorate(
  value: TemplateElectorate | WireElectorate | null | undefined,
): boolean {
  return LIMITED_ELECTORATES.has(normalizeOfficeElectorate(value));
}

/** Maps a canonical `TemplateElectorate` to the backward-compatible `office_types.electorate` wire enum. */
export function toWireElectorate(value: TemplateElectorate): WireElectorate {
  if (value === 'general_voters') return 'public';
  if (value === 'party') return 'party';
  return 'members';
}

/** Plain-language summary of who votes for a limited-electorate office, or null for general voters/party. */
export function limitedElectorateSummary(
  value: TemplateElectorate | WireElectorate | null | undefined,
): string | null {
  switch (normalizeOfficeElectorate(value)) {
    case 'landowners':
      return 'Only landowners in this district vote in this election.';
    case 'water_users':
      return 'Only water users or water-rights holders in this district vote in this election.';
    case 'farmers':
      return 'Only farmers or land occupiers in this district vote in this election.';
    case 'members':
      return 'Only members vote in this election.';
    case 'general_voters':
    case 'party':
      return null;
  }
}
