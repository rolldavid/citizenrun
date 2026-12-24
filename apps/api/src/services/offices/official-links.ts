import { parseSafeUrl, SOURCE_URL_MAX } from '@citizenrun/shared';

// D-1110, D-1017: the official pages of an office's governing body. The body page is linked for every
// office; the contact page never for a judge or a prosecutor.

/** The office types whose holders are judges or prosecutors. */
const COURT_OR_PROSECUTOR_TYPES: ReadonlySet<string> = new Set([
  'attorney-general',
  'district-attorney',
  'justice-of-the-peace',
  'state-appellate-judge',
  'trial-judge',
]);

/**
 * The words that name a judge or a prosecutor in a title. A mixed type holds some of them (a city
 * attorney, a city prosecutor), so the title is read whatever the type.
 */
const COURT_OR_PROSECUTOR_TITLE =
  /\b(?:attorneys?|judges?|justices?|magistrates?|prosecut\w*|solicitors?|surrogates?)\b/iu;

/**
 * Whether an office may have a contact link: false for a judge or a prosecutor, by its type or by
 * its title without the place's own name (Justice village has a clerk like any other).
 */
export function mayLinkContact(office: {
  officeTypeId: string;
  title: string;
  jurisdictionName: string;
}): boolean {
  if (COURT_OR_PROSECUTOR_TYPES.has(office.officeTypeId)) {
    return false;
  }
  return !COURT_OR_PROSECUTOR_TITLE.test(office.title.replaceAll(office.jurisdictionName, ' '));
}

/** A stored official link as the page may offer it: a safe link that has its proof; else null. */
export function provenLink(url: string | null, proof: object | undefined): string | null {
  return url === null || proof === undefined
    ? null
    : (parseSafeUrl(url, SOURCE_URL_MAX)?.url ?? null);
}
