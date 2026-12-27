// Statutory ballot-name and name-change disclosure rules applied to the run plan's
// `prepare_declaration` step (D-330, D-479). Every rule carries a verbatim statutory or official
// guide quote, an official https source URL, and its statutory citation.
//
// Exclusions enforced here:
// - New Hampshire RSA 655:14-b governs state and federal offices only; local offices are excluded.
// - Wisconsin is excluded until its nomination-paper and caucus statutes are verified.
// - Arizona A.R.S. § 16-311(G) excludes school and special-district offices.
// - Florida s. 99.021(1)(a), (1)(b)4., and (1)(c)2., F.S., bind partisan and no-party-affiliation
//   filings only and do not bind nonpartisan races.
// - Ohio R.C. 3513.06 requires disclosure of a former name on the declaration of candidacy and
//   petition (not on the ballot), excluding name changes by marriage.
import type { RunPlanTemplate, RunPlanTemplateStep } from './run-plan.ts';
import type { IsoDate, TrackKind } from './types.ts';

export type BallotNameNote = NonNullable<RunPlanTemplateStep['note']>;

/** Effective date of the 2026 Florida Division of Elections directive on s. 99.021(1)(b)4. and (c)2. */
export const FL_CHANGED_NAME_FROM: IsoDate = '2026-04-22';

const AZ_EXCLUDED_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'school-board',
  'community-college-board',
  'water-district-board',
  'soil-water-conservation-board',
  'hospital-district-board',
  'transit-board',
  'public-power-board',
  'fire-district-board',
  'special-district-other',
]);

/** State and federal offices covered by RSA 655:14-b; local NH offices are excluded. */
const NH_STATE_FEDERAL_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'us-senate',
  'us-house',
  'governor',
  'statewide-executive-other',
  'state-senate',
  'state-house',
]);

/** Florida offices that qualify on nonpartisan ballots outside s. 99.021(1)(b)-(c). */
const FL_NONPARTISAN_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'school-board',
  'trial-judge',
  'state-appellate-judge',
  'mayor',
  'city-council',
  'city-officer',
  'water-district-board',
  'soil-water-conservation-board',
  'hospital-district-board',
  'transit-board',
  'public-power-board',
  'fire-district-board',
  'special-district-other',
]);

const AZ_NOTE: BallotNameNote = {
  ruleCitation: 'A.R.S. § 16-311(G)',
  sourceUrl: 'https://www.azleg.gov/ars/16/00311.htm',
  quote:
    'The nomination paper shall include the exact manner in which the candidate desires to have the person\'s name printed on the official ballot and shall be limited to the candidate\'s surname and given name or names, an abbreviated version of such names or appropriate initials such as "Bob" for "Robert", "Jim" for "James", "Wm." for "William" or "S." for "Samuel". Nicknames are permissible, but nicknames, abbreviated versions or initials of given names may not suggest reference to professional, fraternal, religious or military titles and may not include a slogan, a promotional word or phrase or any word that does not actually constitute a nickname.',
};

const CA_NOTE: BallotNameNote = {
  ruleCitation: 'Cal. Elections Code § 13106',
  sourceUrl:
    'https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=ELEC&sectionNum=13106.',
  quote:
    "No title or degree shall appear on the same line on a ballot as a candidate's name, either before or after the candidate's name, in the case of any election to any office.",
};

const FL_BALLOT_NAME_NOTE: BallotNameNote = {
  ruleCitation: 's. 99.021(1)(a)1., F.S.',
  sourceUrl: 'https://www.flsenate.gov/Laws/Statutes/2026/99.021',
  quote:
    'Before me, an officer authorized to administer oaths, personally appeared (please print name as you wish it to appear on the ballot), to me well known, who, being sworn, says that he or she is a candidate for the office of',
};

const FL_BALLOT_AND_CHANGED_NAME_NOTE: BallotNameNote = {
  ruleCitation: 's. 99.021(1)(a)1., (1)(b)4., (1)(c)2., F.S.',
  sourceUrl: 'https://www.flsenate.gov/Laws/Statutes/2026/99.021',
  quote:
    'Before me, an officer authorized to administer oaths, personally appeared (please print name as you wish it to appear on the ballot)... 4. That the person has not legally changed his or her name through a petition pursuant to s. 68.07 during the 365-day period preceding the beginning of qualifying. This subparagraph does not apply to any change of name in proceedings for dissolution of marriage or adoption of children or based on a change of name conducted with a marriage certificate.',
};

const GA_NOTE: BallotNameNote = {
  ruleCitation: 'O.C.G.A. § 21-2-132(f)(1)',
  sourceUrl:
    'https://www.legis.ga.gov/api/document/docs/default-source/joint-features-document-library/t21-(v18)-pdf.pdf',
  quote:
    'His or her full name and the name as the candidate desires it to be listed on the ballot. The surname of the candidate shall be the surname of the candidate as it appears on the candidate’s voter registration card unless the candidate provides proof that his or her surname as it appears on the candidate’s registration card is incorrect in which event the correct name shall be listed. After such name is submitted to the Secretary of State or the election superintendent, the form of such name shall not be changed during the election for which such notice of candidacy is submitted;',
};

const IL_PRIMARY_NOTE: BallotNameNote = {
  ruleCitation: '10 ILCS 5/7-10.2',
  sourceUrl: 'https://ilga.gov/Documents/legislation/ilcs/documents/001000050K7-10.2.htm',
  quote:
    "In the designation of the name of a candidate on a petition for nomination or certificate of nomination the candidate's given name or names, initial or initials, a nickname by which the candidate is commonly known, or a combination thereof, may be used in addition to the candidate's surname. If a candidate has changed his or her name, whether by a statutory or common law procedure in Illinois or any other jurisdiction, within 3 years before the last day for filing the petition or certificate for that office, whichever is applicable, then (i) the candidate's name on the petition or certificate must be followed by \"formerly known as (list all prior names during the 3-year period) until name changed on (list date of each such name change)\" and (ii) the petition or certificate must be accompanied by the candidate's affidavit stating the candidate's previous names during the period specified in (i) and the date or dates each of those names was changed... No other designation such as a political slogan, as defined by Section 7-17, title or degree, or nickname suggesting or implying possession of a title, degree or professional status, or similar information may be used in connection with the candidate's surname.",
};

const IL_NONPARTISAN_NOTE: BallotNameNote = {
  ruleCitation: '10 ILCS 5/10-5.1',
  sourceUrl: 'https://ilga.gov/Documents/legislation/ilcs/documents/001000050K10-5.1.htm',
  quote:
    "In the designation of the name of a candidate on a certificate of nomination or nomination papers the candidate's given name or names, initial or initials, a nickname by which the candidate is commonly known, or a combination thereof, may be used in addition to the candidate's surname. If a candidate has changed his or her name, whether by a statutory or common law procedure in Illinois or any other jurisdiction, within 3 years before the last day for filing the certificate of nomination or nomination papers for that office, whichever is applicable, then (i) the candidate's name on the certificate or papers must be followed by \"formerly known as (list all prior names during the 3-year period) until name changed on (list date of each such name change)\" and (ii) the certificate or paper must be accompanied by the candidate's affidavit stating the candidate's previous names during the period specified in (i) and the date or dates each of those names was changed... No other designation such as a political slogan, title, or degree, or nickname suggesting or implying possession of a title, degree or professional status, or similar information may be used in connection with the candidate's surname.",
};

const IN_NOTE: BallotNameNote = {
  ruleCitation: 'IC 3-5-7-5',
  sourceUrl: 'https://www.in.gov/dA/1eada35c3e/2026-Candidate-Guide.FINAL.pdf?language_id=1',
  quote:
    'A candidate is only permitted to use certain “designations” for the form in which the candidate’s legal name appears on the ballot. To implement this requirement, a candidate’s “designation” is defined as referring to the name, nickname, initial, abbreviation, or number used to identify the individual. However, a designation may not be a title or degree or imply a title or degree.',
};

const KY_NOTE: BallotNameNote = {
  ruleCitation: 'KRS 118.129',
  sourceUrl: 'https://apps.legislature.ky.gov/law/statutes/statute.aspx?id=57001',
  quote:
    "A candidate's nickname which is found to be, in the discretion of the Secretary of State or the county clerk, as appropriate, a title, rank, degree, job description, or spurious phrase shall be placed on the ballot only if it is the candidate's bona fide nickname, generally used by acquaintances of the candidate in the county of residence to refer to the candidate, and if the nickname is acknowledged, by affidavit, under oath, by five (5) residents of the county in which the candidate resides, to be a bona fide nickname. A nickname shall always appear set off in quotation marks and immediately before the last name.",
};

const MD_NOTE: BallotNameNote = {
  ruleCitation: 'Md. Code, Election Law § 5-301(c)',
  sourceUrl:
    'https://mgaleg.maryland.gov/mgawebsite/Laws/StatuteText?article=gel&section=5-301&enactments=false',
  quote:
    '(1) On the certificate of candidacy, a candidate shall designate how the candidate’s name is to appear on the ballot. (2) Except as provided in paragraph (3) of this subsection, a candidate shall file a certificate of candidacy in which the candidate lists any given name, an initial letter of any other given name, and surname. (3) A candidate may file a certificate of candidacy in a name different than that specified under paragraph (2) of this subsection if the candidate files an affidavit, under penalties of perjury, attesting that the candidate is generally known by that other name',
};

const MI_NOTE: BallotNameNote = {
  ruleCitation: 'MCL 168.560b; MCL 168.558',
  sourceUrl: 'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-168-560b',
  quote:
    "(1) A candidate required to indicate a name change on the affidavit of identity under section 558 shall be listed on the ballot with his or her current name and former name as prescribed by the secretary of state. (2) Subject to subsections (3) and (4), both a candidate's given name and surname that he or she was given at birth, and only those names, shall appear on the ballot, except under 1 of the following circumstances: (a) The name in question, whether a given name, a surname, or otherwise, is a name that was formally changed.",
};

const MN_NOTE: BallotNameNote = {
  ruleCitation: 'Minn. Stat. § 204B.06, subd. 1(b)',
  sourceUrl: 'https://www.revisor.mn.gov/statutes/cite/204B.06',
  quote:
    "(b) An affidavit of candidacy must include a statement that the candidate's name as written on the affidavit for ballot designation is the candidate's true name or the name by which the candidate is commonly and generally known in the community and: (1) the phonetic spelling or an explanation for the pronunciation of the full name designated for the ballot; or (2) a certification that the candidate is directing the official responsible for programming materials for the election to use the applicable technology's default pronunciation of the candidate's name.",
};

const NH_NOTE: BallotNameNote = {
  ruleCitation: 'RSA 655:14-b',
  sourceUrl: 'https://gc.nh.gov/rsa/html/LXIII/655/655-14-b.htm',
  quote:
    "Every candidate for state or federal office who intends to have his or her name printed upon the ballot of any party for a primary shall designate in the declaration of candidacy, or on the primary petitions and assents to candidacy, the form in which the candidate's name shall be printed on the ballot. The designated name may include the candidate's given name or a shortened form of the candidate's given name or a one-word nickname customarily related to the candidate, and by which the candidate is commonly recognized. No candidate may designate a nickname that implies that the candidate is some other person, that constitutes a slogan or otherwise associates the candidate with a cause or issue, that has an offensive or profane meaning, or that creates a perception of a professional or vocational affiliation",
};

const NV_NOTE: BallotNameNote = {
  ruleCitation: 'NRS 293.256; NRS 293.2565(1)',
  sourceUrl: 'https://www.leg.state.nv.us/NRS/NRS-293.html',
  quote:
    'In any election regulated by this chapter, the names of candidates as printed on the ballot shall not include any title, designation or other reference which will indicate the profession or occupation of such candidates. The name of a candidate printed on a ballot may be the given name and surname of the candidate or a contraction or familiar form of his or her given name followed by his or her surname. A nickname of not more than 10 letters may be incorporated into the name of a candidate. The nickname must be in quotation marks and appear immediately before the surname of the candidate.',
};

// R.C. 3513.06 governs the declaration of candidacy and petition (not the printed ballot) and
// excludes changes of name by marriage.
const OH_NOTE: BallotNameNote = {
  ruleCitation: 'R.C. 3513.06 (former name on declaration and petition, not on ballot)',
  sourceUrl: 'https://codes.ohio.gov/ohio-revised-code/section-3513.06',
  quote:
    "If any person desiring to become a candidate for public office has had a change of name within five years immediately preceding the filing of the person's declaration of candidacy, the person's declaration of candidacy and petition shall both contain, immediately following the person's present name, the person's former names. Any person who has been elected under the person's changed name, without submission of the person's former name, shall be immediately suspended from the office and the office declared vacated, and shall be liable to the state for any salary he has received while holding such office. This section does not apply to a change of name by reason of marriage;",
};

const TX_NOTE: BallotNameNote = {
  ruleCitation: 'Tex. Elec. Code § 52.031',
  sourceUrl: 'https://tcss.legis.texas.gov/resources/EL/htm/EL.52.htm',
  quote:
    "(a) A candidate's name shall be printed on the ballot with the given name or initials first, followed by a nickname, if any, followed by the surname, in accordance with this section. (c) A nickname of one unhyphenated word of not more than 10 letters by which the candidate has been commonly known for at least three years preceding the election may be used in combination with a candidate's name. A nickname that constitutes a slogan or otherwise indicates a political, economic, social, or religious view or affiliation may not be used. A nickname may not be used unless the candidate executes and files with the application for a place on the ballot an affidavit indicating that the nickname complies with this subsection.",
};

const WA_NOTE: BallotNameNote = {
  ruleCitation: 'RCW 29A.24.060',
  sourceUrl: 'https://app.leg.wa.gov/RCW/default.aspx?cite=29A.24.060',
  quote:
    "When filing for office, a candidate may indicate the manner in which he or she desires his or her name to be printed on the ballot. For filing purposes, a candidate may use a nickname by which he or she is commonly known as his or her first name, but the last name shall be the name under which he or she is registered to vote. No candidate may: (1) Use a nickname that denotes present or past occupation, including military rank; (2) Use a nickname that denotes the candidate's position on issues or political affiliation; (3) Use a nickname designed intentionally to mislead voters.",
};

/**
 * The ballot-name (or name-change filing) note that applies to a declaration for `(state,
 * officeTypeId, track, on)`, or null when the state has no verified rule for that scope.
 */
export function ballotNameRuleFor(
  state: string,
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): BallotNameNote | null {
  if (track === 'write_in' || track === 'incumbent') {
    return null;
  }
  switch (state) {
    case 'AZ':
      return AZ_EXCLUDED_OFFICE_TYPES.has(officeTypeId) ? null : AZ_NOTE;
    case 'CA':
      return CA_NOTE;
    case 'FL': {
      // s. 99.021(1)(b)4. and (1)(c)2. do not bind nonpartisan races.
      if (track === 'nonpartisan' || FL_NONPARTISAN_OFFICE_TYPES.has(officeTypeId)) {
        return null;
      }
      return on >= FL_CHANGED_NAME_FROM ? FL_BALLOT_AND_CHANGED_NAME_NOTE : FL_BALLOT_NAME_NOTE;
    }
    case 'GA':
      return GA_NOTE;
    case 'IL':
      return track === 'party_primary' ? IL_PRIMARY_NOTE : IL_NONPARTISAN_NOTE;
    case 'IN':
      return IN_NOTE;
    case 'KY':
      return KY_NOTE;
    case 'MD':
      return MD_NOTE;
    case 'MI':
      return MI_NOTE;
    case 'MN':
      return MN_NOTE;
    case 'NH':
      return NH_STATE_FEDERAL_OFFICE_TYPES.has(officeTypeId) ? NH_NOTE : null;
    case 'NV':
      return NV_NOTE;
    case 'OH':
      return OH_NOTE;
    case 'TX':
      return TX_NOTE;
    case 'WA':
      return WA_NOTE;
    default:
      return null;
  }
}

/**
 * Attaches the state's verified ballot-name rule to the template's `prepare_declaration` step,
 * preserving any existing declaration quote and citation. Idempotent.
 */
export function withBallotNameRule(
  template: RunPlanTemplate | null,
  state: string,
  officeTypeId: string,
  track: TrackKind | null,
  on: IsoDate,
): RunPlanTemplate | null {
  if (template === null) {
    return null;
  }
  const rule = ballotNameRuleFor(state, officeTypeId, track, on);
  if (rule === null) {
    return template;
  }
  const citation = rule.ruleCitation;
  const steps = template.steps.map((step): RunPlanTemplateStep => {
    if (step.id !== 'prepare_declaration') {
      return step;
    }
    if (step.note === null) {
      return { ...step, note: rule };
    }
    if (citation !== null && step.note.ruleCitation?.includes(citation) === true) {
      return step;
    }
    const ruleCitation = [step.note.ruleCitation, citation]
      .filter((part): part is string => part !== null && part !== '')
      .join('; ');
    return {
      ...step,
      note: {
        quote: `${step.note.quote}\n\n${rule.quote}`,
        sourceUrl: rule.sourceUrl,
        ruleCitation,
      },
    };
  });
  return steps.some((step, index) => step !== template.steps[index])
    ? { ...template, steps }
    : template;
}
