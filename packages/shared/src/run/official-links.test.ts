import { expect, it } from 'vitest';
import {
  declarationViewFixture,
  runPlanFixture,
  filingTrackFixture,
  electionViewFixture,
} from '../schemas/civic.fixtures.ts';
import type { DeclarationView, JurisdictionKind, RunPlan } from '../schemas/civic.ts';
import {
  minnesotaLocalAffidavit,
  officialFilingLink,
  officialLinkForRoute,
} from './official-links.ts';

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

function miRun(kind: JurisdictionKind, officeTypeId: string, partisan = true): DeclarationView {
  const run = declaration(kind, officeTypeId);
  return {
    ...run,
    ballotLine: partisan ? 'party:democratic' : null,
    office: {
      ...run.office,
      partisan,
      state: 'MI',
      jurisdiction: { ...run.office.jurisdiction, state: 'MI' },
    },
  };
}

function miPlan(
  law: string,
  line: RunPlan['ballotLine'] = 'party:democratic',
  party: string | null = 'democratic',
): RunPlan {
  const t: RunPlan['track'] = {
    ...track,
    track:
      line === null
        ? 'nonpartisan'
        : line === 'write_in'
          ? 'write_in'
          : line === 'independent'
            ? 'independent'
            : 'party_primary',
    ruleCitation: 'MCL ' + law,
    sourceUrl:
      'https://www.legislature.mi.gov/Laws/MCL?objectName=mcl-' +
      law.replace(/\(.*$/u, '').replace('.', '-'),
  };
  return {
    ...plan,
    state: 'MI',
    track: t,
    election: { ...election, kind: party === null ? 'general' : 'primary', party, tracks: [t] },
    ballotLine: line,
    ballotLineOptions: [{ line, electionId: election.id, available: true }],
  };
}

it.each([
  ['township', 'township-board', '168.349(1)'],
  ['township', 'township-officer', '168.349(1)'],
  ['county', 'county-clerk', '168.193(1)'],
  ['county', 'county-commission', '46.411'],
  ['state', 'state-senate', '168.163(1)'],
  ['state', 'us-house', '168.133'],
] as const)(
  'keeps Michigan primary and independent affidavits separate from write-ins for %s %s',
  (kind, type, section) => {
    const run = miRun(kind, type);
    for (const route of [
      miPlan(section),
      miPlan(section, 'party:republican', 'republican'),
      miPlan('168.590c(2)', 'independent', null),
    ]) {
      expect(officialFilingLink({ ...run, ballotLine: route.ballotLine }, route)).toEqual({
        id: 'mi-affidavit',
        url: 'https://www.michigan.gov/sos/-/media/Project/Websites/sos/25delrio/ED104_Aff_ID_Fil_Rec_Vendor_83725_7.pdf',
        confirmTownCalendar: false,
      });
    }
    for (const party of [null, 'democratic', 'republican']) {
      expect(
        officialFilingLink(
          { ...run, ballotLine: 'write_in' },
          miPlan('168.737a(1)', 'write_in', party),
        ),
      ).toEqual({
        id: 'mi-write-in',
        url: 'https://www.michigan.gov/sos/-/media/Project/Websites/sos/25delrio/Dec-Int-Write-In_94360_7.pdf',
        confirmTownCalendar: false,
      });
    }
  },
);

it('confines Michigan nonpartisan affidavits to supported village and education routes', () => {
  const village = miRun('city', 'city-council', false);
  const school = miRun('school_district', 'school-board', false);
  const municipal = miPlan('168.381(4)', null, null);
  expect(officialFilingLink(village, municipal)?.id).toBe('mi-affidavit');
  expect(officialFilingLink(school, miPlan('168.303(1)', null, null))?.id).toBe('mi-affidavit');
  expect(officialFilingLink(school, municipal)).toBeNull();
  expect(
    officialFilingLink({ ...village, office: { ...village.office, partisan: null } }, municipal),
  ).toBeNull();
});

it('holds other Michigan nomination methods, conflicting parties, citations, scopes and duplicate tracks', () => {
  const run = miRun('township', 'township-board');
  const route = miPlan('168.349(1)');
  if (!route.track || !route.election) throw Error('Missing track');
  for (const other of [
    miRun('party', 'party-precinct-committee'),
    miRun('state', 'state-appellate-judge'),
    miRun('state', 'governor'),
    miRun('county', 'township-board'),
    { ...run, office: { ...run.office, retiredAt: route.generatedAt } },
  ]) {
    expect(officialFilingLink(other, route)).toBeNull();
    expect(
      officialFilingLink(
        { ...other, ballotLine: 'write_in' },
        miPlan('168.737a(1)', 'write_in', null),
      ),
    ).toBeNull();
  }
  const bad = { ...route.track, sourceUrl: 'https://example.org/' };
  for (const other of [
    miPlan('168.193(1)'),
    miPlan('168.349(1)', 'party:democratic', 'republican'),
    miPlan('168.349(1)', 'party:democratic', null),
    miPlan('168.737a(1)'),
    miPlan('168.349(1)', 'write_in'),
    miPlan('168.590c(2)', 'independent'),
    { ...route, track: bad, election: { ...route.election, tracks: [bad] } },
    {
      ...route,
      election: { ...route.election, tracks: [route.track, { ...route.track, id: 'another' }] },
    },
    { ...route, ballotLineOptions: [] },
  ]) {
    expect(officialFilingLink({ ...run, ballotLine: other.ballotLine }, other)).toBeNull();
  }
});

it.each(['democratic', 'republican', 'libertarian'] as const)(
  'keeps the Missouri %s party example outside usable blank coverage',
  (party) => {
    const line = ('party:' + party) as RunPlan['ballotLine'];
    const base = declaration('county', 'sheriff');
    const county = {
      ...base.office,
      partisan: true,
      state: 'MO',
      jurisdiction: { ...base.office.jurisdiction, state: 'MO' },
    };
    const run = { ...base, ballotLine: line, office: county };
    const url = 'https://revisor.mo.gov/main/OneSection.aspx?section=115.349';
    const filing = {
      ...track,
      track: 'party_primary' as const,
      opensOn: '2028-02-29',
      closesOn: '2028-03-28',
      closesTime: '17:00',
      ruleCitation: 'RSMo 115.349.1',
      sourceUrl: url,
      whereToFile: 'County election authority',
    };
    const contest = {
      ...election,
      kind: 'primary' as const,
      electionDate: '2028-08-08',
      party,
      tracks: [filing],
    };
    const route: RunPlan = {
      ...plan,
      state: 'MO',
      ballotLine: line,
      ballotLineOptions: [{ line, electionId: contest.id, available: true }],
      track: filing,
      election: contest,
    };
    expect(officialFilingLink(run, route)).toEqual({
      id: 'mo-primary-example',
      url,
      confirmTownCalendar: false,
    });
    expect(officialLinkForRoute(county, contest, filing, line)).toBeNull();
    const state = {
      ...county,
      officeTypeId: 'state-house',
      jurisdiction: { ...county.jurisdiction, kind: 'state' as const },
    };
    const stateTrack = { ...filing, closesTime: '17:00', whereToFile: 'the Secretary of State' };
    expect(
      officialFilingLink(
        { ...run, office: state },
        {
          ...route,
          phase: 'not_open_yet',
          track: stateTrack,
          election: { ...contest, tracks: [stateTrack] },
        },
      )?.id,
    ).toBe('mo-primary-example');
    for (const office of [
      state,
      { ...county, partisan: null },
      { ...county, placeholder: true },
      { ...county, officeTypeId: 'trial-judge' },
      { ...county, officeTypeId: 'party-precinct-committee' },
    ]) {
      expect(officialFilingLink({ ...run, office }, route)).toBeNull();
    }
    for (const other of [
      { ...contest, party: null },
      { ...contest, party: 'other' },
      { ...contest, party: party === 'democratic' ? 'republican' : 'democratic' },
      { ...contest, electionDate: '2026-08-04' },
      { ...contest, kind: 'general' as const },
      { ...contest, tracks: [filing, filing] },
      { ...contest, tracks: [{ ...filing, closesOn: '2028-03-29' }] },
    ])
      expect(officialFilingLink(run, { ...route, election: other })).toBeNull();
    for (const change of [
      { track: 'write_in' as const },
      { track: 'independent' as const },
      { ruleCitation: 'RSMo 115.127.5' },
      { sourceUrl: url + '#other' },
      { opensOn: null },
      { closesTime: '17:01' },
      { whereToFile: null },
    ]) {
      const other = { ...filing, ...change };
      expect(
        officialFilingLink(run, {
          ...route,
          track: other,
          election: { ...contest, tracks: [other] },
        }),
      ).toBeNull();
    }
    expect(officialFilingLink(run, { ...route, phase: 'closed' })).toBeNull();
    expect(officialFilingLink(run, { ...route, deadlineConflict: [] })).toBeNull();
  },
);
