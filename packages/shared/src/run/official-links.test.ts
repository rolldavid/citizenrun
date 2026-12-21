import { expect, it } from 'vitest';
import {
  declarationViewFixture,
  runPlanFixture,
  filingTrackFixture,
  electionViewFixture,
} from '../schemas/civic.fixtures.ts';
import type { DeclarationView, JurisdictionKind, RunPlan } from '../schemas/civic.ts';
import { minnesotaLocalAffidavit, officialFilingLink } from './official-links.ts';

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

function nyRun(kind: JurisdictionKind, officeTypeId: string): DeclarationView {
  const run = declaration(kind, officeTypeId);
  return {
    ...run,
    ballotLine: 'independent',
    office: {
      ...run.office,
      state: 'NY',
      partisan: true,
      jurisdiction: { ...run.office.jurisdiction, state: 'NY' },
    },
  };
}
const independent = {
  ...track,
  track: 'independent' as const,
  sourceUrl: 'https://www.nysenate.gov/legislation/laws/ELN/6-158',
  ruleCitation: 'N.Y. Election Law § 6-158(9)',
};
const general = { ...election, tracks: [independent] };
const nyPlan: RunPlan = {
  ...plan,
  state: 'NY',
  ballotLine: 'independent',
  track: independent,
  election: general,
  ballotLineOptions: [{ line: 'independent', electionId: general.id, available: true }],
};

it.each([
  ['state', 'state-house'],
  ['state', 'state-senate'],
  ['state', 'us-house'],
  ['township', 'township-board'],
  ['township', 'township-officer'],
  ['city', 'mayor'],
  ['city', 'city-council'],
  ['city', 'city-officer'],
] as const)('links the Article 6 independent public sample for a %s %s', (kind, type) => {
  expect(officialFilingLink(nyRun(kind, type), nyPlan)).toEqual({
    id: 'ny-independent',
    url: 'https://elections.ny.gov/system/files/documents/2023/10/sample-independentnominatingpetition.pdf',
    confirmTownCalendar: false,
  });
});

it('withholds the independent sample for village routes, conflicting evidence and other ballot lines', () => {
  const run = nyRun('city', 'mayor');
  for (const other of [
    nyRun('township', 'mayor'),
    nyRun('school_district', 'school-board'),
    nyRun('party', 'party-precinct-committee'),
    nyRun('county', 'sheriff'),
    { ...run, ballotLine: 'write_in' as const },
    { ...run, office: { ...run.office, state: 'MN' } },
    { ...run, office: { ...run.office, partisan: null } },
    { ...run, office: { ...run.office, placeholder: true } },
    { ...run, electionId: null },
    { ...run, endedAt: nyPlan.generatedAt },
  ])
    expect(officialFilingLink(other, nyPlan)).toBeNull();
  for (const t of [
    { ...independent, ruleCitation: 'N.Y. Election Law § 15-108(8)' },
    { ...independent, ruleCitation: 'N.Y. Election Law § 6-206' },
    { ...independent, ruleCitation: null },
    { ...independent, sourceUrl: null },
    { ...independent, track: 'write_in' as const },
    { ...independent, track: 'party_primary' as const },
  ]) {
    expect(
      officialFilingLink(run, { ...nyPlan, track: t, election: { ...general, tracks: [t] } }),
    ).toBeNull();
    expect(
      officialFilingLink(run, { ...nyPlan, election: { ...general, tracks: [t] } }),
    ).toBeNull();
  }
  for (const e of [
    { ...general, kind: 'primary' as const },
    { ...general, party: 'democratic' },
    { ...general, tracks: [independent, independent] },
    { ...general, deadlineConflict: [] },
  ])
    expect(officialFilingLink(run, { ...nyPlan, election: e })).toBeNull();
  expect(officialFilingLink(run, { ...nyPlan, deadlineConflict: [] })).toBeNull();
  for (const options of [
    [],
    [{ line: 'independent' as const, electionId: null, available: true }],
    [{ line: 'independent' as const, electionId: general.id, available: false }],
    [...nyPlan.ballotLineOptions, ...nyPlan.ballotLineOptions],
  ])
    expect(officialFilingLink(run, { ...nyPlan, ballotLineOptions: options })).toBeNull();
  expect(
    officialFilingLink({ ...run, ballotLine: 'write_in' }, { ...nyPlan, ballotLine: 'write_in' }),
  ).toBeNull();
});
