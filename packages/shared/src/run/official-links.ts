import type {
  DeclarationView,
  ElectionView,
  FilingTrack,
  JurisdictionRef,
  OfficeSummary,
  RunPlan,
} from '../schemas/civic.ts';

type Office = Pick<OfficeSummary, 'id' | 'officeTypeId' | 'state' | 'partisan' | 'placeholder'> & {
  jurisdiction: Pick<JurisdictionRef, 'kind' | 'state'>;
};
type OfficialLink = {
  id: 'mn-affidavit' | 'ny-independent' | 'mi-affidavit' | 'mi-write-in' | 'mo-primary-example';
  url: string;
  confirmTownCalendar: boolean;
};

// Minnesota Secretary of State, reviewed 2026-12-21 UTC. The cover identifies
// these municipal and school roles. Page 4 directs special districts to their
// own filing offices. Minn. Stat. 205.13 and 205A.06. Under 205.075, subds. 2–3,
// a town can change its election month by local action.
const affidavit =
  'https://www.sos.mn.gov/media/13tfz2xq/affidavit-of-candidacy-for-city-town-school-district-and-special-district.pdf';

function minnesotaLocal(office: Office): boolean {
  const { kind } = office.jurisdiction;
  const type = office.officeTypeId;
  return (
    (kind === 'city' && (type === 'mayor' || type === 'city-council')) ||
    (kind === 'school_district' && type === 'school-board') ||
    (kind === 'township' && (type === 'township-board' || type === 'township-officer'))
  );
}

// NY State Board of Elections, https://elections.ny.gov/petition-information,
// reviewed 2026-12-21 UTC. The sample identifies § 6-140. Require the ordinary
// independent general-election route under § 6-158(9). Villages share office
// types with cities but have separate forms under §§ 6-206 and 15-108.
const independentPetition =
  'https://elections.ny.gov/system/files/documents/2023/10/sample-independentnominatingpetition.pdf';

function newYorkIndependent(office: Office): boolean {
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

// Michigan Dept. of State originals in data/forms/mi.yaml. Reviewed 2026-12-21 UTC.
// MCL 168.558 and ED-104 instructions distinguish judicial and delegate filings.
// MCL 168.737a(1) uses a separate declaration. No caucus or convention routes.
// https://www.michigan.gov/som/footer/policies permits links, no local copies.
const identity =
  'https://www.michigan.gov/sos/-/media/Project/Websites/sos/25delrio/ED104_Aff_ID_Fil_Rec_Vendor_83725_7.pdf';
const intent =
  'https://www.michigan.gov/sos/-/media/Project/Websites/sos/25delrio/Dec-Int-Write-In_94360_7.pdf';

function michiganSection(office: Office): string | null {
  const type = office.officeTypeId;
  switch (office.jurisdiction.kind) {
    case 'township':
      return type === 'township-board' || type === 'township-officer' ? '168.349(1)' : null;
    case 'county':
      if (type === 'county-commission') return '46.411';
      return [
        'county-row-other',
        'sheriff',
        'district-attorney',
        'county-treasurer',
        'county-clerk',
        'county-executive',
      ].includes(type)
        ? '168.193(1)'
        : null;
    case 'state':
      if (type === 'us-house') return '168.133';
      return type === 'state-house' || type === 'state-senate' ? '168.163(1)' : null;
    case 'city':
      return ['mayor', 'city-council', 'city-officer'].includes(type) ? '168.381(4)' : null;
    case 'school_district':
      return type === 'school-board' || type === 'community-college-board' ? '168.303(1)' : null;
    case 'coop':
    case 'nation':
    case 'party':
    case 'special_district':
      return null;
  }
}

function michiganLink(
  office: Office,
  election: ElectionView,
  track: FilingTrack,
  line: string | null,
): OfficialLink | null {
  const section = michiganSection(office);
  if (!section) return null;
  const partisan =
    office.jurisdiction.kind !== 'city' && office.jurisdiction.kind !== 'school_district';
  const primary =
    election.kind === 'primary' &&
    (election.party === 'democratic' || election.party === 'republican');
  const general = election.kind === 'general' && election.party === null;
  if (office.partisan !== partisan || !(general || (partisan && primary))) return null;
  const matches = (law: string) =>
    track.ruleCitation === 'MCL ' + law &&
    track.sourceUrl ===
      'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-' +
        law.replace(/\(.*$/u, '').replace('.', '-');
  if (track.track === 'write_in' && line === 'write_in' && matches('168.737a(1)'))
    return { id: 'mi-write-in', url: intent, confirmTownCalendar: false };
  if (
    (primary &&
      track.track === 'party_primary' &&
      election.party !== null &&
      line === 'party:' + election.party &&
      matches(section)) ||
    (partisan &&
      general &&
      track.track === 'independent' &&
      line === 'independent' &&
      matches('168.590c(2)')) ||
    (!partisan && general && track.track === 'nonpartisan' && line === null && matches(section))
  )
    return { id: 'mi-affidavit', url: identity, confirmTownCalendar: false };
  return null;
}

// Reviewed December 2026. RSMo 115.349.3 prints a model declaration in the
// statute itself. The office's actual papers and signature procedure still
// come from the appropriate filing officer (115.353, 115.355).
const missouriExample = 'https://revisor.mo.gov/main/OneSection.aspx?section=115.349';
function missouriPrimary(
  office: Office,
  election: ElectionView,
  track: FilingTrack,
  line: string | null,
): boolean {
  const party = election.party;
  if (
    office.partisan !== true ||
    election.kind !== 'primary' ||
    election.electionDate !== '2028-08-08' ||
    (party !== 'democratic' && party !== 'libertarian' && party !== 'republican') ||
    line !== 'party:' + party ||
    track.track !== 'party_primary' ||
    track.ruleCitation !== 'RSMo 115.349.1' ||
    track.sourceUrl !== missouriExample ||
    track.opensOn !== '2028-02-29' ||
    track.closesOn !== '2028-03-28' ||
    track.closesTime !== '17:00'
  )
    return false;
  const type = office.officeTypeId;
  if (office.jurisdiction.kind === 'county') {
    return (
      track.whereToFile === 'County election authority' &&
      [
        'county-row-other',
        'county-commission',
        'sheriff',
        'county-assessor',
        'county-treasurer',
        'district-attorney',
      ].includes(type)
    );
  }
  return (
    office.jurisdiction.kind === 'state' &&
    track.whereToFile === 'the Secretary of State' &&
    [
      'state-house',
      'state-senate',
      'us-house',
      'us-senate',
      'governor',
      'statewide-executive-other',
      'attorney-general',
      'secretary-of-state',
      'state-treasurer',
    ].includes(type)
  );
}

// Only direct publisher references. Never prefetch, cache or turn these into
// hosted form rows.
function resourceForRoute(
  office: Office,
  election: ElectionView,
  track: FilingTrack,
  line: string | null,
): OfficialLink | null {
  const matches = election.tracks.filter((t) => t.id === track.id || t.track === track.track);
  const selected = matches[0];
  if (
    office.placeholder ||
    office.state !== office.jurisdiction.state ||
    election.officeId !== office.id ||
    election.deadlineConflict !== null ||
    matches.length !== 1 ||
    !selected ||
    selected.id !== track.id ||
    selected.track !== track.track ||
    selected.ruleCitation !== track.ruleCitation ||
    selected.sourceUrl !== track.sourceUrl
  )
    return null;
  switch (office.state) {
    case 'MO':
      return missouriPrimary(office, election, track, line) &&
        missouriPrimary(office, election, selected, line)
        ? { id: 'mo-primary-example', url: missouriExample, confirmTownCalendar: false }
        : null;
    case 'MI':
      return michiganLink(office, election, track, line);
    case 'MN':
      return office.partisan === false &&
        election.party === null &&
        line === null &&
        track.track === 'nonpartisan' &&
        minnesotaLocal(office)
        ? {
            id: 'mn-affidavit',
            url: affidavit,
            confirmTownCalendar: office.jurisdiction.kind === 'township',
          }
        : null;
    case 'NY':
      return office.partisan === true &&
        election.party === null &&
        line === 'independent' &&
        election.kind === 'general' &&
        track.track === 'independent' &&
        track.ruleCitation === 'N.Y. Election Law § 6-158(9)' &&
        track.sourceUrl === 'https://www.nysenate.gov/legislation/laws/ELN/6-158' &&
        newYorkIndependent(office)
        ? { id: 'ny-independent', url: independentPetition, confirmTownCalendar: false }
        : null;
    default:
      return null;
  }
}

// Only usable publisher blanks contribute to the official-link coverage metric.
export function officialLinkForRoute(
  office: Office,
  election: ElectionView,
  track: FilingTrack,
  line: string | null,
): OfficialLink | null {
  const resource = resourceForRoute(office, election, track, line);
  return resource?.id === 'mo-primary-example' ? null : resource;
}

export function officialFilingLink(
  declaration: DeclarationView,
  plan: RunPlan,
): OfficialLink | null {
  const { office } = declaration;
  const { election, track, ballotLine } = plan;
  if (
    !election ||
    !track ||
    plan.state !== office.state ||
    office.retiredAt !== null ||
    declaration.endedAt !== null ||
    plan.declarationId !== declaration.id ||
    declaration.ballotLine !== ballotLine ||
    election.id !== declaration.electionId ||
    plan.deadlineConflict !== null
  )
    return null;
  const options = plan.ballotLineOptions.filter((option) => option.line === ballotLine);
  if (options.length !== 1 || !options[0]?.available || options[0].electionId !== election.id)
    return null;
  const resource = resourceForRoute(office, election, track, ballotLine);
  if (
    resource?.id === 'mo-primary-example' &&
    plan.phase !== 'open' &&
    plan.phase !== 'not_open_yet'
  )
    return null;
  return resource;
}

export function minnesotaLocalAffidavit(
  declaration: DeclarationView,
  plan: RunPlan,
): { url: string; confirmTownCalendar: boolean } | null {
  const link = officialFilingLink(declaration, plan);
  return link?.id === 'mn-affidavit'
    ? { url: link.url, confirmTownCalendar: link.confirmTownCalendar }
    : null;
}
