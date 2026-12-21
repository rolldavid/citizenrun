import type { PlanData } from './present-run-plan';

// State guidance for offices whose 2026 packets expired. An index can still
// list those PDFs. Never use it as a blank, a filing step or a route receipt.
function index(state: string, office: string): string | null {
  const legislature = ['us-house', 'state-senate', 'state-house'];
  const executive = [
    'governor',
    'statewide-executive-other',
    'secretary-of-state',
    'state-treasurer',
    'attorney-general',
  ];
  const statewide = [...legislature, ...executive, 'us-senate', 'trial-judge'];
  const county = ['sheriff', 'district-attorney', 'county-row-other'];
  switch (state) {
    case 'AK':
      return [
        ...legislature,
        'us-senate',
        'governor',
        'statewide-executive-other',
        'state-appellate-judge',
        'trial-judge',
      ].includes(office)
        ? 'https://www.elections.alaska.gov/candidates/file-for-candidacy/'
        : null;
    case 'CT':
      return [
        ...legislature,
        ...executive,
        'trial-judge',
        'city-officer',
        'township-officer',
      ].includes(office)
        ? 'https://portal.ct.gov/sots/election-services/candidate-information/candidate-ballot-access'
        : null;
    case 'NM':
      return 'https://www.sos.nm.gov/candidate-and-campaigns/how-to-become-a-candidate/';
    case 'UT':
      return [...legislature, 'state-education-board'].includes(office)
        ? 'https://vote.utah.gov/resources-for-candidates-political-groups-parties/'
        : null;
    case 'VT':
      return [...statewide, ...county].includes(office)
        ? 'https://sos.vermont.gov/elections/election-info-resources/candidates'
        : null;
    case 'WV':
      return [
        ...statewide,
        ...county,
        'state-appellate-judge',
        'county-commission',
        'county-clerk',
        'county-assessor',
        'school-board',
        'soil-water-conservation-board',
        'special-district-other',
        'party-committee',
      ].includes(office)
        ? 'https://sos.wv.gov/election-forms'
        : null;
    default:
      return null;
  }
}

export function filingInstructions({ declaration, plan, forms }: PlanData): string | null {
  const { office } = declaration;
  const { election } = plan;
  if (
    !election ||
    election.electionDate < '2027-01-01' ||
    office.placeholder ||
    office.retiredAt !== null ||
    declaration.endedAt !== null ||
    plan.declarationId !== declaration.id ||
    declaration.ballotLine !== plan.ballotLine ||
    plan.state !== office.state ||
    office.jurisdiction.state !== office.state ||
    election.id !== declaration.electionId ||
    election.officeId !== office.id ||
    plan.deadlineConflict !== null ||
    election.deadlineConflict !== null
  )
    return null;
  const url = index(office.state, office.officeTypeId);
  return url &&
    typeof forms !== 'string' &&
    forms.some(({ form }) => form.sourceUrl.split('#')[0] === url)
    ? null
    : url;
}
