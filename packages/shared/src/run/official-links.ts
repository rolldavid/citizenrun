import type { DeclarationView, RunPlan } from '../schemas/civic.ts';

// Only direct publisher references. Never prefetch, cache or turn these into
// hosted form rows. A declaration without a matching active route gets no link.
function activeRoute(declaration: DeclarationView, plan: RunPlan): boolean {
  const { office } = declaration;
  const { election, track } = plan;
  const matched = election?.tracks.filter((t) => t.id === track?.id);
  return (
    plan.state === office.state &&
    office.jurisdiction.state === office.state &&
    !office.placeholder &&
    declaration.endedAt === null &&
    plan.declarationId === declaration.id &&
    declaration.ballotLine === plan.ballotLine &&
    election !== null &&
    election.id === declaration.electionId &&
    election.officeId === office.id &&
    election.party === null &&
    election.deadlineConflict === null &&
    plan.deadlineConflict === null &&
    track !== null &&
    matched?.length === 1 &&
    matched[0]?.track === track.track &&
    matched[0].ruleCitation === track.ruleCitation &&
    matched[0].sourceUrl === track.sourceUrl
  );
}

// Minnesota Secretary of State, reviewed 2026-12-21 UTC. The cover identifies
// these municipal and school roles. Page 4 directs special districts to their
// own filing offices. Minn. Stat. 205.13 and 205A.06. Under 205.075, subds. 2–3,
// a town can change its election month by local action.
const affidavit =
  'https://www.sos.mn.gov/media/13tfz2xq/affidavit-of-candidacy-for-city-town-school-district-and-special-district.pdf';

export function minnesotaLocalAffidavit(
  declaration: DeclarationView,
  plan: RunPlan,
): { url: string; confirmTownCalendar: boolean } | null {
  const { office } = declaration;
  if (
    plan.state !== 'MN' ||
    !activeRoute(declaration, plan) ||
    office.partisan !== false ||
    plan.ballotLine !== null ||
    plan.track?.track !== 'nonpartisan'
  )
    return null;
  const { kind } = office.jurisdiction;
  const type = office.officeTypeId;
  if (
    (kind === 'city' && (type === 'mayor' || type === 'city-council')) ||
    (kind === 'school_district' && type === 'school-board') ||
    (kind === 'township' && (type === 'township-board' || type === 'township-officer'))
  )
    return { url: affidavit, confirmTownCalendar: kind === 'township' };
  return null;
}

// NY State Board of Elections, https://elections.ny.gov/petition-information,
// reviewed 2026-12-21 UTC. The sample identifies § 6-140. Require the ordinary
// independent general-election route under § 6-158(9). Villages share office
// types with cities but have separate forms under §§ 6-206 and 15-108.
const independentPetition =
  'https://elections.ny.gov/system/files/documents/2023/10/sample-independentnominatingpetition.pdf';

function newYorkIndependent(declaration: DeclarationView, plan: RunPlan): boolean {
  const { office } = declaration;
  const { election, track } = plan;
  const options = plan.ballotLineOptions.filter((option) => option.line === 'independent');
  if (
    !activeRoute(declaration, plan) ||
    office.partisan !== true ||
    plan.ballotLine !== 'independent' ||
    election?.kind !== 'general' ||
    options.length !== 1 ||
    !options[0]?.available ||
    options[0].electionId !== election.id ||
    track?.track !== 'independent' ||
    track.ruleCitation !== 'N.Y. Election Law § 6-158(9)' ||
    track.sourceUrl !== 'https://www.nysenate.gov/legislation/laws/ELN/6-158'
  )
    return false;
  const type = office.officeTypeId;
  const { kind } = office.jurisdiction;
  if (kind === 'township') return type === 'township-board' || type === 'township-officer';
  if (kind === 'city')
    return type === 'mayor' || type === 'city-council' || type === 'city-officer';
  return (
    kind === 'state' &&
    [
      'us-senate',
      'us-house',
      'governor',
      'statewide-executive-other',
      'attorney-general',
      'state-treasurer',
      'state-senate',
      'state-house',
    ].includes(type)
  );
}

type OfficialLink = {
  id: 'mn-affidavit' | 'ny-independent';
  url: string;
  confirmTownCalendar: boolean;
};

export function officialFilingLink(
  declaration: DeclarationView,
  plan: RunPlan,
): OfficialLink | null {
  switch (plan.state) {
    case 'MN': {
      const source = minnesotaLocalAffidavit(declaration, plan);
      return source && { id: 'mn-affidavit', ...source };
    }
    case 'NY':
      return newYorkIndependent(declaration, plan)
        ? { id: 'ny-independent', url: independentPetition, confirmTownCalendar: false }
        : null;
    default:
      return null;
  }
}
