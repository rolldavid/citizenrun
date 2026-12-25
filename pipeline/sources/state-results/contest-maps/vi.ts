// U.S. Virgin Islands election results contest map for the ElectionStats v2 archive
// (`electionarchive.vivote.gov`) and certified VI election files.
// Covers: Delegate to Congress (1), Governor/Lieutenant Governor (1), Legislature (7 St. Croix,
// 7 St. Thomas/St. John, 1 At-Large), Board of Education (2 St. Croix, 2 St. Thomas/St. John),
// Board of Elections (3 St. Croix, 1 St. John, 2 St. Thomas), and Sixth Constitutional Convention
// delegates (7 St. Croix, 7 St. Thomas/St. John, 1 At-Large — gated by `conventionActive`).
import type { AllowedFilingRow } from '@citizenrun/shared';
import { normaliseOfficeText } from '../../../filings/filing-key.ts';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';

export type ViContestDistrict =
  'territory' | 'at-large' | 'st-croix' | 'st-thomas-st-john' | 'st-thomas' | 'st-john';

export type ViContestSpec = {
  readonly officeKey:
    | 'vi-delegate'
    | 'vi-governor'
    | 'vi-legislature'
    | 'vi-board-of-education'
    | 'vi-board-of-elections'
    | 'vi-constitutional-convention';
  readonly district: ViContestDistrict;
  readonly seats: number;
};

const REJECT_PATTERN =
  /\b(?:president(?:ial)?|vice president|ballot (?:measure|question)|referendum|initiative|party\s+committee|territorial\s+committee|national\s+committee)\b/u;

/** Classifies a U.S. Virgin Islands contest heading + district label into its canonical office & seat count. */
export function classifyViContest(
  officeText: string,
  districtText?: string | null,
): ViContestSpec | null {
  const combined = normaliseOfficeText(`${officeText} ${districtText ?? ''}`);
  if (combined === '' || REJECT_PATTERN.test(combined)) return null;

  if (
    /\bdelegate\s+to\s+(?:the\s+)?(?:u\.?\s*s\.?\s+)?house\s+of\s+representatives\b|\bdelegate\s+to\s+congress\b/u.test(
      combined,
    )
  ) {
    return { officeKey: 'vi-delegate', district: 'territory', seats: 1 };
  }
  if (/\bgovernor\b/u.test(combined)) {
    return { officeKey: 'vi-governor', district: 'territory', seats: 1 };
  }

  const isStCroix = /\bst\.?\s*croix\b/u.test(combined);
  const isStThomas = /\bst\.?\s*thomas\b/u.test(combined);
  const isStJohn = /\bst\.?\s*john\b/u.test(combined);
  const isAtLarge = /\bat[- ]large\b/u.test(combined);

  if (/\b(?:legislature|senator)\b/u.test(combined)) {
    if (isAtLarge) return { officeKey: 'vi-legislature', district: 'at-large', seats: 1 };
    if (isStCroix) return { officeKey: 'vi-legislature', district: 'st-croix', seats: 7 };
    if (isStThomas || isStJohn) {
      return { officeKey: 'vi-legislature', district: 'st-thomas-st-john', seats: 7 };
    }
    return null;
  }

  if (/\bboard\s+of\s+education\b/u.test(combined)) {
    if (isStCroix) return { officeKey: 'vi-board-of-education', district: 'st-croix', seats: 2 };
    if (isStThomas || isStJohn) {
      return { officeKey: 'vi-board-of-education', district: 'st-thomas-st-john', seats: 2 };
    }
    return null;
  }

  if (/\bboard\s+of\s+elections\b/u.test(combined)) {
    if (isStCroix) return { officeKey: 'vi-board-of-elections', district: 'st-croix', seats: 3 };
    if (isStJohn && !isStThomas) {
      return { officeKey: 'vi-board-of-elections', district: 'st-john', seats: 1 };
    }
    if (isStThomas) {
      return { officeKey: 'vi-board-of-elections', district: 'st-thomas', seats: 2 };
    }
    return null;
  }

  if (/\b(?:sixth\s+)?constitutional\s+convention\b/u.test(combined)) {
    if (isAtLarge) {
      return { officeKey: 'vi-constitutional-convention', district: 'at-large', seats: 1 };
    }
    if (isStCroix) {
      return { officeKey: 'vi-constitutional-convention', district: 'st-croix', seats: 7 };
    }
    if (isStThomas || isStJohn) {
      return { officeKey: 'vi-constitutional-convention', district: 'st-thomas-st-john', seats: 7 };
    }
    return null;
  }

  return null;
}

function pickSingle(offices: readonly ContestOffice[]): string | null {
  const real = offices.filter((o) => !o.placeholder);
  return real.length === 1 && real[0] !== undefined ? real[0].slug : null;
}

/**
 * Resolves a U.S. Virgin Islands certified results row to its office slug.
 * Constitutional convention seats are resolved ONLY when `options.conventionActive` is true,
 * ensuring the convention is displayed only while confirmed sitting.
 */
export function resolveViOffice(
  row: AllowedFilingRow,
  parse: ParseContext,
  options: { readonly conventionActive?: boolean } = {},
): string | null {
  if (parse.state !== 'VI') return null;
  const spec = classifyViContest(row.office_text, row.district_text);
  if (spec === null) return null;
  if (spec.officeKey === 'vi-constitutional-convention' && options.conventionActive !== true) {
    return null;
  }

  const matchesDistrict = (office: ContestOffice): boolean => {
    const title = normaliseOfficeText(office.title);
    switch (spec.district) {
      case 'territory':
        return true;
      case 'at-large':
        return /\bat[- ]large\b/u.test(title);
      case 'st-croix':
        return /\bst\.?\s*croix\b/u.test(title);
      case 'st-thomas-st-john':
        return /\bst\.?\s*thomas\b/u.test(title) && /\bst\.?\s*john\b/u.test(title);
      case 'st-thomas':
        return /\bst\.?\s*thomas\b/u.test(title) && !/\bst\.?\s*john\b/u.test(title);
      case 'st-john':
        return /\bst\.?\s*john\b/u.test(title) && !/\bst\.?\s*thomas\b/u.test(title);
    }
  };

  const candidates = parse.offices.filter((office) => {
    const title = normaliseOfficeText(office.title);
    switch (spec.officeKey) {
      case 'vi-delegate':
        return (
          office.officeTypeId === 'us-house' ||
          /\bdelegate\s+to\s+(?:the\s+)?(?:u\.?\s*s\.?\s+)?(?:house|congress)\b/u.test(title)
        );
      case 'vi-governor':
        return office.officeTypeId === 'governor' || /\bgovernor\b/u.test(title);
      case 'vi-legislature':
        return (
          (office.officeTypeId === 'state-senate' || /\blegislature\b|\bsenator\b/u.test(title)) &&
          matchesDistrict(office)
        );
      case 'vi-board-of-education':
        return /\bboard\s+of\s+education\b/u.test(title) && matchesDistrict(office);
      case 'vi-board-of-elections':
        return /\bboard\s+of\s+elections\b/u.test(title) && matchesDistrict(office);
      case 'vi-constitutional-convention':
        return /\bconstitutional\s+convention\b/u.test(title) && matchesDistrict(office);
    }
  });

  return pickSingle(candidates);
}
