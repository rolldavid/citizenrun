/** The office types whose holders are judges, prosecutors or public defenders (D-1110, D-1125). */
const COURT_OR_PROSECUTOR_TYPES: ReadonlySet<string> = new Set([
  'attorney-general',
  'district-attorney',
  'justice-of-the-peace',
  'state-appellate-judge',
  'trial-judge',
]);

/**
 * The words that name one in a title. A mixed type holds some of them (a city attorney, a public
 * defender), so the title is read whatever the type.
 */
const COURT_OR_PROSECUTOR_TITLE =
  /\b(?:attorneys?|judges?|justices?|magistrates?|prosecut\w*|solicitors?|surrogates?|chancellors?(?! district)|counsel|defenders?|referees?)\b/iu;

/**
 * Whether an office may have a contact: false for a judge, a prosecutor or a public defender, by its
 * type or by its title without the place's own name (Justice village has a clerk like any other).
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
