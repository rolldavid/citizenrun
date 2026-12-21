import { expect, it } from 'vitest';
import {
  declarationViewFixture,
  runPlanFixture,
  filingTrackFixture,
  electionViewFixture,
} from '../schemas/civic.fixtures.ts';
import type { DeclarationView, JurisdictionKind, RunPlan } from '../schemas/civic.ts';
import { minnesotaLocalAffidavit } from './official-links.ts';

function declaration(kind: JurisdictionKind, officeTypeId: string): DeclarationView {
  const { office } = declarationViewFixture;
  return {
    ...declarationViewFixture,
    ballotLine: null,
    office: {
      ...office,
      state: 'MN',
      officeTypeId,
      partisan: false,
      placeholder: false,
      jurisdiction: { ...office.jurisdiction, state: 'MN', kind },
    },
  };
}
const track = { ...filingTrackFixture, track: 'nonpartisan' as const };
const election = { ...electionViewFixture, kind: 'general' as const, party: null, tracks: [track] };
const plan: RunPlan = {
  ...runPlanFixture,
  state: 'MN',
  election,
  track,
  ballotLine: null,
  ballotLineOptions: [{ line: null, electionId: election.id, available: true }],
  phase: 'open',
  deadlineConflict: null,
};

it.each([
  ['city', 'mayor'],
  ['city', 'city-council'],
  ['township', 'township-board'],
  ['township', 'township-officer'],
  ['school_district', 'school-board'],
] as const)('links only the state source for a %s %s', (kind, type) => {
  expect(minnesotaLocalAffidavit(declaration(kind, type), plan)).toEqual({
    url: 'https://www.sos.mn.gov/media/13tfz2xq/affidavit-of-candidacy-for-city-town-school-district-and-special-district.pdf',
    confirmTownCalendar: kind === 'township',
  });
});

it('requires a matching nonpartisan election, declaration and jurisdiction', () => {
  const run = declaration('city', 'mayor');
  for (const other of [
    declaration('county', 'mayor'),
    declaration('city', 'township-officer'),
    declaration('special_district', 'special-district-other'),
    declaration('city', 'city-clerk'),
    { ...run, office: { ...run.office, state: 'WI' } },
    {
      ...run,
      office: { ...run.office, jurisdiction: { ...run.office.jurisdiction, state: 'WI' } },
    },
    { ...run, office: { ...run.office, placeholder: true } },
    { ...run, office: { ...run.office, partisan: true } },
    { ...run, ballotLine: 'write_in' as const },
    { ...run, endedAt: plan.generatedAt },
    { ...run, electionId: null },
  ])
    expect(minnesotaLocalAffidavit(other, plan)).toBeNull();
  for (const other of [
    { ...plan, state: 'WI' },
    { ...plan, deadlineConflict: [] },
    { ...plan, election: { ...election, deadlineConflict: [] } },
    { ...plan, declarationId: '' },
    { ...plan, track: null },
    { ...plan, election: null },
    { ...plan, ballotLine: 'write_in' as const },
    { ...plan, track: { ...track, track: 'write_in' as const } },
    { ...plan, election: { ...election, officeId: '' } },
    { ...plan, election: { ...election, party: 'republican' } },
    { ...plan, election: { ...election, tracks: [filingTrackFixture] } },
    { ...plan, election: { ...election, tracks: [{ ...track, id: '' }] } },
  ])
    expect(minnesotaLocalAffidavit(run, other)).toBeNull();
});
