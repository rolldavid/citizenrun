import type { DeclarationView, RunPlan } from '../schemas/civic.ts';

// Minnesota Secretary of State, reviewed 2026-12-21 UTC. The cover identifies
// these municipal and school roles. Page 4 directs special districts to their
// own filing offices. This is an external reference, never a file to prefetch.
// Minn. Stat. 205.13 and 205A.06. Under 205.075, subds. 2–3, a town can change
// its election month by local action, so a March calendar needs confirmation.
const affidavit =
  'https://www.sos.mn.gov/media/13tfz2xq/affidavit-of-candidacy-for-city-town-school-district-and-special-district.pdf';

export function minnesotaLocalAffidavit(
  declaration: DeclarationView,
  plan: RunPlan,
): { url: string; confirmTownCalendar: boolean } | null {
  const { office } = declaration;
  const { election, track } = plan;
  if (
    plan.state !== 'MN' ||
    office.state !== 'MN' ||
    office.jurisdiction.state !== 'MN' ||
    office.placeholder ||
    office.partisan !== false ||
    declaration.endedAt !== null ||
    plan.declarationId !== declaration.id ||
    declaration.ballotLine !== null ||
    plan.ballotLine !== null ||
    !election ||
    election.id !== declaration.electionId ||
    election.officeId !== office.id ||
    election.party !== null ||
    election.deadlineConflict !== null ||
    plan.deadlineConflict !== null ||
    track?.track !== 'nonpartisan' ||
    !election.tracks.some((t) => t.id === track.id && t.track === 'nonpartisan')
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
