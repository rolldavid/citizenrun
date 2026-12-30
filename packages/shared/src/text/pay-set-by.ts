import type { LocalSetBy } from '../bundle/schemas.ts';
import type { OfficeSummary } from '../schemas/civic.ts';

/** What decides whether a local pay-authority fallback label is shown. */
export type PaySetByInput = Pick<
  OfficeSummary,
  'payKind' | 'payAnnualCents' | 'payAmountCents' | 'payMaxCents'
> &
  Partial<Pick<OfficeSummary, 'payMinCents'>> & {
    readonly paySetBy?: LocalSetBy | null | undefined;
  };

const LOCAL_SET_BY_LABELS: Readonly<Record<LocalSetBy, string>> = Object.freeze({
  governing_body: 'Set by the governing body',
  town_board: 'Set by the town board',
  township_board: 'Set by the township board',
  council: 'Set by the council',
  county_commission: 'Set by the county commission',
  county_board: 'Set by the county board',
  school_board: 'Set by the school board',
  district_board: 'Set by the district board',
  voters: 'Set by voters',
  town_meeting: 'Set by the town meeting',
  charter: 'Set by local charter',
  ordinance: 'Set by local ordinance',
  commission: 'Set by a local compensation commission',
});

/** Plain-English label naming who sets the office's pay under state law. */
export function paySetByLabel(setBy: LocalSetBy): string {
  return LOCAL_SET_BY_LABELS[setBy];
}

/**
 * Fallback pay-authority label for an office whose pay is set locally by statute, or null when a
 * concrete dollar amount, unpaid status, statutory maximum, or statutory minimum is already known.
 */
export function paySetByFallback(office: PaySetByInput): string | null {
  if (
    office.payKind === 'none' ||
    office.payAnnualCents !== null ||
    office.payAmountCents !== null ||
    office.payMaxCents !== null ||
    (typeof office.payMinCents === 'number' && office.payMinCents > 0) ||
    office.paySetBy === null ||
    office.paySetBy === undefined
  ) {
    return null;
  }
  return paySetByLabel(office.paySetBy);
}
