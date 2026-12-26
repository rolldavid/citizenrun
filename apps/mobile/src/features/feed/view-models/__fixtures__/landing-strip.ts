// The people and the post of SCR-landing's sample, shared by the landing fixtures and the landing
// tests. Everyone here is invented, and so is every office they filed for (landing-offices.ts).
import type { LandingStripItem, OfficeSummary, PersonSummary } from '@citizenrun/shared';

import { fixturePost } from '@/lib/view-models/__fixtures__/social';

import { LANDING_OFFICES } from './landing-offices';

export function officeAt(index: number): OfficeSummary {
  const office = LANDING_OFFICES[index];
  if (office === undefined) throw new Error(`No office ${String(index)} in the sample`);
  return office;
}

/** A person who filed for an office of the sample. */
function filing(index: number, name: string, office: OfficeSummary): LandingStripItem {
  const id = (kind: number): string =>
    `01890000-0000-7000-8000-0000000019${String(kind)}${String(index)}`;
  const partyLabel: PersonSummary['partyLabel'] = {
    kind: 'unknown',
    key: null,
    name: null,
    lines: [],
    sourceUrl: null,
    asOf: null,
    stale: false,
    conflict: false,
  };
  return {
    kind: 'candidate',
    office,
    candidacy: {
      id: id(1),
      person: {
        id: id(2),
        slug: name.toLowerCase().replaceAll(' ', '-'),
        name,
        party: null,
        partyLabel,
        photo: null,
        photoCredit: null,
        claimed: false,
        rosterOnly: false,
        retiredAt: null,
        viewer: { following: false },
      },
      office: {
        id: office.id,
        slug: office.slug,
        title: office.title,
        state: office.state,
        jurisdictionName: office.jurisdiction.name,
        retiredAt: null,
      },
      electionId: id(3),
      electionDate: '2027-04-06',
      electionKind: 'general',
      electionParty: null,
      party: null,
      partyLabel,
      status: 'filed',
      statusHistory: [{ status: 'filed', on: '2026-11-20', dayKnown: true, sourceUrl: null }],
      filedOn: '2026-11-20',
      sourceUrl: null,
      campaignLinks: [],
    },
  };
}

/** Five people who filed and one post, as the server would send them. */
export const LANDING_STRIP: readonly LandingStripItem[] = [
  filing(1, 'Dana Fixture', officeAt(1)),
  filing(2, 'Luis Fixture', officeAt(2)),
  { kind: 'post', post: fixturePost() },
  filing(3, 'Renee Fixture', officeAt(3)),
  filing(4, 'Tasha Fixture', officeAt(7)),
  filing(5, 'Omar Fixture', officeAt(9)),
];
