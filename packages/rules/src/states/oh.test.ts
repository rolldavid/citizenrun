import { eachZone } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';
import {
  APPEALS_TENTH,
  COMMON_PLEAS_FRANKLIN,
  SUPREME_COURT_JUSTICE,
} from '../__fixtures__/oh/courts/offices.ts';
import { OH_FAMILY_FIXTURES, OH_FIXTURES } from '../__fixtures__/oh/index.ts';
import { runStateRulesSuite } from '../testing/check-fixtures.ts';
import type { RuleDeclaration, StateSuiteInput } from '../testing/check-fixtures.ts';
import type { Computed, OfficeRef, TrackOut } from '../types.ts';
import { ohRules } from './oh.ts';
import { ohBaseRules } from './oh/base.ts';
import { OH_COURT_APPEALS, OH_COURT_COUNTY, OH_COURT_MUNICIPAL } from './oh/courts.ts';
import { assertRunPlanTemplate } from './run-plan-table.ts';
import {
  PROBE_CYCLES,
  contestsByYear,
  fixtureDerivedCycle,
  fixtureRef,
  generalYears,
  withDerivedCycle,
} from '../testing/derived-cycle.ts';

const declaredRules: readonly RuleDeclaration[] = [
  {
    id: 'oh.oh_partisan.party_primary',
    trackSet: 'oh_partisan',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'R.C. 3513.05 makes the declaration due on the 90th day before a Tuesday primary, a Wednesday: 1 to 7 February before a May primary, 16 to 22 December before a March primary; no legal holiday of R.C. 1.14 falls on a Wednesday in those ranges',
    },
  },
  {
    id: 'oh.oh_partisan.independent',
    trackSet: 'oh_partisan',
    track: 'independent',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'R.C. 3513.257 makes the petition due the day before the primary, a Monday: 1 to 7 May or 15 to 21 March; no Monday holiday of R.C. 1.14 (third Monday of January or February, last of May, first of September, second of October) falls there',
    },
  },
  {
    id: 'oh.oh_partisan.write_in',
    trackSet: 'oh_partisan',
    track: 'write_in',
    rolled: {
      caseId: 'oh-2026-primary-write-in',
      field: 'closesOn',
      unrolled: '2026-02-22',
      direction: 'next_business_day',
    },
  },
  {
    id: 'oh.oh_nonpartisan.nonpartisan',
    trackSet: 'oh_nonpartisan',
    track: 'nonpartisan',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'R.C. 3513.251, 3513.253 and 3513.254 make petitions due on the 90th day before the November general, a Wednesday from 4 to 10 August, when no legal holiday of R.C. 1.14 falls',
    },
  },
  {
    id: 'oh.oh_nonpartisan.write_in',
    trackSet: 'oh_nonpartisan',
    track: 'write_in',
    rolled: {
      caseId: 'oh-2021-township-trustee',
      field: 'closesOn',
      unrolled: '2021-08-22',
      direction: 'next_business_day',
    },
  },
  {
    id: 'oh.oh_precinct_committee.party_primary',
    trackSet: 'oh_precinct_committee',
    track: 'party_primary',
    rolled: {
      never: true,
      fields: ['closesOn', 'petitionDue'],
      reason:
        'county central committee candidates file the declaration of R.C. 3513.05 on the 90th day before the primary, a Wednesday in 1 to 7 February or 16 to 22 December, when no legal holiday of R.C. 1.14 falls',
    },
  },
];

/**
 * The office types the Revised Code nominates at party primaries, each with a party-primary and an
 * independent case. Left out: the county central committee (party members only, R.C. 3517.03) and
 * the city council, partisan only where a charter keeps primaries.
 */
const partisanOfficeTypes = [
  'county-commission',
  'county-clerk',
  'county-treasurer',
  'district-attorney',
  'sheriff',
  'county-row-other',
  'governor',
  'secretary-of-state',
  'attorney-general',
  'statewide-executive-other',
  'state-treasurer',
  'us-senate',
  'us-house',
  'state-senate',
  'state-house',
];

const NEVER_ROLLS_DECLARATION =
  'R.C. 3513.05 makes the declaration due on the 90th day before a Tuesday primary, a Wednesday: 1 to 7 February before a May primary, 16 to 22 December before a March primary; no legal holiday of R.C. 1.14 falls on a Wednesday in those ranges';
const NEVER_ROLLS_INDEPENDENT =
  'R.C. 3513.257 makes the petition due the day before the primary, a Monday: 1 to 7 May or 15 to 21 March; no Monday holiday of R.C. 1.14 (third Monday of January or February, last of May, first of September, second of October) falls there';

/**
 * The rules the courts family's fixtures exercise (D-950), declared as the family's own test
 * declares them: the judges' papers on the base's `oh_judicial` and the courts part's
 * `oh_court_appeals`. The counties family's fixtures hold contests only.
 */
const familyDeclaredRules: readonly RuleDeclaration[] = [
  {
    id: 'oh.oh_judicial.party_primary',
    trackSet: 'oh_judicial',
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER_ROLLS_DECLARATION },
  },
  {
    id: 'oh.oh_judicial.independent',
    trackSet: 'oh_judicial',
    track: 'independent',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER_ROLLS_INDEPENDENT },
  },
  {
    id: 'oh.oh_judicial.write_in',
    trackSet: 'oh_judicial',
    track: 'write_in',
    rolled: {
      caseId: 'oh-2026-primary-common-pleas-write-in',
      field: 'closesOn',
      unrolled: '2026-02-22',
      direction: 'next_business_day',
    },
  },
  {
    id: 'oh.oh_court_appeals.party_primary',
    trackSet: OH_COURT_APPEALS,
    track: 'party_primary',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER_ROLLS_DECLARATION },
  },
  {
    id: 'oh.oh_court_appeals.independent',
    trackSet: OH_COURT_APPEALS,
    track: 'independent',
    rolled: { never: true, fields: ['closesOn', 'petitionDue'], reason: NEVER_ROLLS_INDEPENDENT },
  },
  {
    id: 'oh.oh_court_appeals.write_in',
    trackSet: OH_COURT_APPEALS,
    track: 'write_in',
    rolled: {
      caseId: 'oh-2026-primary-appeals-write-in',
      field: 'closesOn',
      unrolled: '2026-02-22',
      direction: 'next_business_day',
    },
  },
];

const suite: StateSuiteInput = {
  state: 'OH',
  rules: ohRules,
  fixtures: OH_FIXTURES,
  declaredRules,
  officialHosts: ['vote.franklincountyohio.gov', 'codes.ohio.gov'],
  partisanOfficeTypes,
  partyPrimaryExempt: false,
};

describe("every family's fixtures reproduce the published calendars", () => {
  // Every fixture, the families' included, through the composed module under each zone.
  runStateRulesSuite({
    ...suite,
    fixtures: [...OH_FIXTURES, ...OH_FAMILY_FIXTURES],
    declaredRules: [...declaredRules, ...familyDeclaredRules],
    // The counties family's Cuyahoga calendars are the county board's own publications.
    officialHosts: [...suite.officialHosts, 'boe.cuyahogacounty.gov'],
    // Judges are nominated at the party primaries and by independents' petitions (R.C. 3513.05,
    // 3513.257).
    partisanOfficeTypes: [...partisanOfficeTypes, 'state-appellate-judge', 'trial-judge'],
  });
});

describe('the base answers as before', () => {
  // The fixtures the module had before the families, through the base alone: the moved body
  // answers exactly as the single module did.
  runStateRulesSuite({ ...suite, rules: ohBaseRules });
});

function office(
  overrides: Partial<OfficeRef> & Pick<OfficeRef, 'schedule' | 'trackSet'>,
): OfficeRef {
  return {
    state: 'OH',
    templateKey: 'fixture-office',
    officeTypeId: 'county-commission',
    jurisdictionKind: 'county',
    countyGeoid: null,
    partisan: true,
    staggerGroup: null,
    termYears: null,
    payAnnualCents: null,
    population: null,
    derivedCycle: null,
    ...overrides,
  };
}

const COMMISSIONER = office({
  templateKey: 'county-commissioner',
  schedule: 'oh_general',
  trackSet: 'oh_partisan',
});
const TOWNSHIP_TRUSTEE = office({
  templateKey: 'township-trustee',
  officeTypeId: 'township-board',
  jurisdictionKind: 'township',
  partisan: false,
  schedule: 'oh_township',
  trackSet: 'oh_nonpartisan',
});

function byTrack(tracks: readonly TrackOut[]): Record<string, TrackOut> {
  return Object.fromEntries(tracks.map((t) => [t.track, t]));
}

function cited(computed: Computed<unknown> | null): void {
  if (computed !== null) {
    expect(computed.citation.citation).not.toBe('');
    expect(computed.citation.quote).not.toBe('');
    expect(computed.citation.sourceUrl.startsWith('https://')).toBe(true);
  }
}

function allCited(track: TrackOut): void {
  for (const field of [
    track.opensOn,
    track.closesOn,
    track.closesTime,
    track.petitionOpens,
    track.petitionDue,
    track.fee,
    track.signatures,
    track.whereToFile,
    track.withdrawalDeadline,
  ]) {
    cited(field);
  }
}

describe('Ohio regular county and district filings', () => {
  const county = { ...COMMISSIONER, countyGeoid: '39049' };
  const legislative = (type: string) =>
    office({
      jurisdictionKind: 'state',
      templateKey: type,
      officeTypeId: type,
      schedule: 'oh_general',
      trackSet: 'oh_partisan',
    });
  const all = (ref: OfficeRef) =>
    ohRules
      .contests({ office: ref, year: 2028 })
      .flatMap((contest) => ohRules.filingTracks({ office: ref, contest }));
  it('combines both fees on declarations, independent petitions and write-ins for each regular office', () => {
    for (const [ref, cents] of [
      [county, 8000],
      [{ ...county, templateKey: 'county-auditor', officeTypeId: 'county-clerk' }, 8000],
      [{ ...county, templateKey: 'clerk-of-courts', officeTypeId: 'county-row-other' }, 8000],
      [legislative('us-house'), 8500],
      [legislative('state-senate'), 8500],
      [legislative('state-house'), 8500],
      [legislative('us-senate'), 15000],
      [legislative('secretary-of-state'), 15000],
      [legislative('attorney-general'), 15000],
      [
        {
          ...legislative('state-treasurer'),
          templateKey: 'treasurer-of-state',
        },
        15000,
      ],
      [
        {
          ...legislative('statewide-executive-other'),
          templateKey: 'auditor-of-state',
        },
        15000,
      ],
    ] as const) {
      const tracks = all(ref);
      expect(tracks.map((t) => t.track)).toEqual([
        'party_primary',
        'write_in',
        'party_primary',
        'write_in',
        'independent',
        'write_in',
      ]);
      for (const t of tracks) {
        expect(t.fee?.value).toEqual({ kind: 'fixed', cents });
        expect(t.fee?.citation.sourceUrl).toBe(
          'https://codes.ohio.gov/ohio-revised-code/section-3513.10',
        );
        expect(t.fee?.citation.quote).toContain('additional fee');
        if (t.track === 'independent') expect(t.fee?.citation.citation).toContain('3513.261');
        if (ref.jurisdictionKind === 'county') expect(t.whereToFile?.value).toContain('county');
        if (cents === 15000) expect(t.whereToFile?.value).toBe('the Ohio Secretary of State');
      }
    }
  });
  it('keeps district filing authorities conditional on each route’s statutory county test', () => {
    for (const t of all(legislative('state-house'))) {
      const section =
        t.track === 'independent'
          ? '3513.257'
          : t.track === 'party_primary'
            ? '3513.05'
            : '3513.041';
      expect(t.whereToFile?.citation.sourceUrl).toBe(
        'https://codes.ohio.gov/ohio-revised-code/section-' + section,
      );
      expect(t.whereToFile?.value).toContain('county board of elections');
      expect(t.whereToFile?.value).toContain(
        t.track === 'independent'
          ? 'portions inside the district'
          : t.track === 'party_primary'
            ? 'district population'
            : 'most populous county',
      );
      expect(t.whereToFile?.citation.quote.length).toBeLessThanOrEqual(500);
    }
  });
  it('holds mismatched offices, charter counties, joint tickets, other elections and wrong parties', () => {
    const ref = legislative('state-house');
    for (const o of [
      { ...ref, state: 'IL' },
      { ...ref, partisan: null },
      { ...ref, templateKey: 'other' },
      legislative('governor'),
      legislative('statewide-executive-other'),
      { ...county, countyGeoid: null },
      { ...county, countyGeoid: '39035' },
      { ...county, countyGeoid: '39153' },
      { ...county, countyGeoid: '99999' },
      { ...county, officeTypeId: 'county-executive' },
    ])
      for (const t of all(o)) expect(t.fee).toBeNull();
    for (const contest of [
      { date: '2028-03-21', kind: 'primary', party: null },
      { date: '2028-03-21', kind: 'primary', party: 'other' },
      { date: '2028-03-22', kind: 'primary', party: 'democratic' },
      { date: '2028-11-07', kind: 'general', party: 'republican' },
      { date: '2028-11-06', kind: 'general', party: null },
      { date: '2024-11-05', kind: 'general', party: null },
      { date: '2027-11-02', kind: 'general', party: null },
    ] as const)
      for (const track of ohRules.filingTracks({ office: ref, contest })) {
        expect(track.fee).toBeNull();
        expect(track.whereToFile).toBeNull();
      }
  });
});

describe('Ohio municipal council party petitions', () => {
  const ward = office({
    officeTypeId: 'city-council',
    templateKey: 'city-council-4-wards',
    jurisdictionKind: 'city',
    schedule: 'oh_municipal_primary',
    trackSet: 'oh_partisan',
    partisan: true,
  });
  const primary = (ref: OfficeRef, party: string | null, date = '2027-05-04') =>
    byTrack(ohRules.filingTracks({ office: ref, contest: { date, kind: 'primary', party } }));

  const general = (ref: OfficeRef, date = '2027-11-02', party: string | null = null) =>
    byTrack(ohRules.filingTracks({ office: ref, contest: { date, kind: 'general', party } }));

  it('uses the 2027 guide total on statutory city primary and independent tracks only', () => {
    for (const ref of [
      ward,
      { ...ward, templateKey: 'city-council-at-large' },
      { ...ward, templateKey: 'city-council-president', officeTypeId: 'city-officer' },
    ]) {
      for (const party of ['democratic', 'republican']) {
        const tracks = primary(ref, party);
        expect(tracks['party_primary']?.fee).toMatchObject({
          value: { kind: 'fixed', cents: 4500 },
          citation: {
            quote: 'Filing Fee $45 (R.C. 3513.10, R.C. 3513.261).',
            validTo: '2027-12-31',
          },
        });
        expect(tracks['party_primary']?.opensOn).toMatchObject({
          kind: 'not_set_by_law',
          value: null,
        });
        expect(tracks['write_in']?.fee).toBeNull();
      }
      const second = general({ ...ref, population: 105000 });
      expect(second['independent']).toMatchObject({
        fee: { value: { kind: 'fixed', cents: 4500 } },
        closesOn: { value: '2027-05-03' },
        // Population does not identify the last vote in the ward or municipality.
        signatures: null,
      });
      expect(second['write_in']?.fee).toBeNull();
    }
  });

  it('keeps the two statutory village routes distinct', () => {
    const large = { ...ward, templateKey: 'larger-village-council', population: 2000 };
    expect(primary(large, 'republican')['party_primary']?.fee?.value).toEqual({
      kind: 'fixed',
      cents: 3000,
    });
    expect(general({ ...large, population: 4999 })['independent']?.fee?.value).toEqual({
      kind: 'fixed',
      cents: 3000,
    });
    for (const population of [null, 1999, 5000]) {
      expect(primary({ ...large, population }, 'republican')['party_primary']?.fee).toBeNull();
    }
    const small = {
      ...ward,
      templateKey: 'village-council',
      population: 1999,
      schedule: 'oh_municipal_general',
      trackSet: 'oh_nonpartisan',
      partisan: false,
    };
    expect(general(small)['nonpartisan']).toMatchObject({
      closesOn: { value: '2027-08-04' },
      fee: { value: { kind: 'fixed', cents: 3000 } },
      signatures: { value: { kind: 'fixed', count: 10 } },
      whereToFile: {
        value: 'the board of elections',
        citation: { sourceUrl: 'https://codes.ohio.gov/ohio-revised-code/section-3513.251' },
      },
    });
    for (const ref of [
      { ...small, population: 2000 },
      { ...small, templateKey: 'village-council-other' },
      { ...small, partisan: true },
      { ...small, partisan: null },
    ]) {
      expect(general(ref)['nonpartisan']).toMatchObject({ fee: null, whereToFile: null });
    }
  });

  it('does not infer a partisan filing fee from a default municipal schedule', () => {
    for (const templateKey of [
      'city-council-4-wards',
      'city-council-at-large',
      'larger-village-council',
    ]) {
      const unverified = { ...ward, templateKey, population: 3200, partisan: null };
      expect(primary(unverified, 'democratic')['party_primary']?.fee).toBeNull();
      expect(general(unverified)['independent']?.fee).toBeNull();
    }
  });

  it('rejects a fee outside the evidenced office and election', () => {
    for (const patch of [
      { state: 'MO' },
      { officeTypeId: 'mayor' },
      { schedule: 'oh_city_charter' },
      { jurisdictionKind: 'county' as const },
      { partisan: false },
      { templateKey: 'columbus-council-at-large' },
    ])
      expect(primary({ ...ward, ...patch }, 'democratic')['party_primary']?.fee).toBeNull();
    for (const party of [null, 'other'])
      expect(primary(ward, party)['party_primary']?.fee).toBeNull();
    for (const date of ['2027-05-05', '2025-05-06', '2029-05-08'])
      expect(primary(ward, 'republican', date)['party_primary']?.fee).toBeNull();
    expect(general(ward, '2027-11-02', 'democratic')['independent']?.fee).toBeNull();
    expect(general(ward, '2029-11-06')['independent']?.fee).toBeNull();
  });

  it('uses the ward minimum on both versions of R.C. 3513.05 and retains the cited deadline', () => {
    for (const wards of [4, 6, 7, 8, 9, 10, 11, 12, 13, 14]) {
      const ref = { ...ward, templateKey: `city-council-${String(wards)}-wards` };
      for (const party of ['democratic', 'republican']) {
        const tracks = primary(ref, party);
        expect(tracks['party_primary']).toMatchObject({
          opensOn: { kind: 'not_set_by_law', value: null },
          closesOn: { value: '2027-02-03' },
          closesTime: { value: '16:00' },
          signatures: {
            value: { kind: 'fixed', count: 25 },
            citation: {
              sourceUrl: 'https://codes.ohio.gov/ohio-revised-code/section-3513.05',
              validFrom: '2026-06-16',
            },
          },
        });
        expect(tracks['write_in']?.signatures?.value).toEqual({ kind: 'none' });
        expect(tracks['write_in']?.signatures?.citation.citation).toBe('R.C. 3513.041');
      }
    }
    expect(primary(ward, 'republican', '2025-05-06')['party_primary']?.signatures).toMatchObject({
      value: { kind: 'fixed', count: 25 },
      citation: { validFrom: '2014-02-05', validTo: '2026-06-15' },
    });
  });

  it('uses the explicit 2027 minor-party count only for that guide year without adding a primary', () => {
    expect(primary(ward, 'libertarian')['party_primary']?.signatures).toMatchObject({
      value: { kind: 'fixed', count: 13 },
      citation: {
        validTo: '2027-12-31',
        sourceUrl: 'https://www.ohiosos.gov/assets/candidate-requirement-guide-2027.pdf',
      },
    });
    expect(primary(ward, 'libertarian', '2029-05-08')['party_primary']?.signatures).toBeNull();
    expect(ohRules.contests({ office: ward, year: 2027 }).map((c) => c.party)).toEqual([
      'democratic',
      'republican',
      null,
    ]);
  });

  it('preserves at-large and village counts and withholds ambiguous or mismatched rules', () => {
    for (const templateKey of ['city-council-at-large', 'larger-village-council']) {
      const ref = { ...ward, templateKey };
      expect(primary(ref, 'democratic')['party_primary']?.signatures?.value).toEqual({
        kind: 'fixed',
        count: 50,
      });
      expect(primary(ref, 'libertarian')['party_primary']?.signatures?.value).toEqual({
        kind: 'fixed',
        count: 25,
      });
    }
    for (const override of [
      { templateKey: 'city-council' },
      { templateKey: 'city-council-5-wards' },
      { schedule: 'oh_city_charter' },
      { partisan: false },
    ]) {
      expect(
        primary({ ...ward, ...override }, 'republican')['party_primary']?.signatures,
      ).toBeNull();
    }
    expect(primary(ward, null)['party_primary']?.signatures).toBeNull();
    expect(
      primary({ ...ward, schedule: 'oh_city_charter', trackSet: 'oh_city_charter' }, 'democratic'),
    ).toEqual({});
  });
});

describe('Ohio rules beyond the fixtures', () => {
  it('the 2026 primary windows', async () => {
    await eachZone(() => {
      // 2026-primary.fixtures.ts and 2026-general.fixtures.ts: filing deadline 4:00 p.m., February
      // 4, 2026; independent filing deadline 4:00 p.m., May 4, 2026.
      const primary = byTrack(
        ohRules.filingTracks({
          office: COMMISSIONER,
          contest: { date: '2026-05-05', kind: 'primary', party: 'republican' },
        }),
      );
      expect(primary['party_primary']?.closesOn.value).toBe('2026-02-04');
      expect(primary['party_primary']?.closesTime?.value).toBe('16:00');
      const general = byTrack(
        ohRules.filingTracks({
          office: COMMISSIONER,
          contest: { date: '2026-11-03', kind: 'general', party: null },
        }),
      );
      expect(general['independent']?.closesOn.value).toBe('2026-05-04');
      expect(general['independent']?.closesTime?.value).toBe('16:00');
    });
  });

  it('a township office files a nonpartisan petition', () => {
    const tracks = ohRules.filingTracks({
      office: TOWNSHIP_TRUSTEE,
      contest: { date: '2025-11-04', kind: 'general', party: null },
    });
    expect(tracks.map((t) => t.track)).toEqual(['nonpartisan', 'write_in']);
    // 2025-municipal-general.fixtures.ts: petitions by August 6, write-ins by August 25, 2025.
    expect(tracks.map((t) => t.closesOn.value)).toEqual(['2025-08-06', '2025-08-25']);
    expect(tracks[0]?.signatures?.value).toEqual({ kind: 'fixed', count: 25 });
    for (const track of tracks) {
      allCited(track);
    }
  });

  it('cites separate petition and write-in evidence for regular 2027 township offices', () => {
    const tracks = (ref: OfficeRef, date = '2027-11-02', party: string | null = null) =>
      byTrack(ohRules.filingTracks({ office: ref, contest: { date, kind: 'general', party } }));
    const fiscal = {
      ...TOWNSHIP_TRUSTEE,
      templateKey: 'township-fiscal-officer',
      officeTypeId: 'township-officer',
    };
    for (const ref of [TOWNSHIP_TRUSTEE, fiscal]) {
      expect(tracks(ref)['nonpartisan']).toMatchObject({
        fee: {
          value: { kind: 'fixed', cents: 3000 },
          citation: {
            sourceUrl: 'https://www.ohiosos.gov/assets/candidate-requirement-guide-2027.pdf',
            quote: 'Filing Fee $30 (R.C. 3513.10, R.C. 3513.261).',
            validFrom: '2027-01-01',
            validTo: '2027-12-31',
          },
        },
        signatures: { value: { kind: 'fixed', count: 25 } },
        closesOn: { value: '2027-08-04' },
        closesTime: { value: '16:00' },
        opensOn: { kind: 'not_set_by_law', value: null },
      });
      expect(tracks(ref)['write_in']).toMatchObject({
        fee: {
          value: { kind: 'fixed', cents: 3000 },
          citation: {
            citation: expect.stringContaining('p. 22'),
            quote: 'Filing Fee Same fee as any other candidate for that office (R.C. 3513.10).',
          },
        },
        signatures: { value: { kind: 'none' }, citation: { citation: 'R.C. 3513.041' } },
        petitionDue: null,
        closesOn: { value: '2027-08-23' },
      });
      for (const override of [
        { state: 'MO' },
        { partisan: true },
        { partisan: null },
        { templateKey: 'other' },
        { officeTypeId: 'other' },
        { schedule: 'oh_school' },
      ]) {
        for (const track of Object.values(tracks({ ...ref, ...override })))
          expect(track.fee).toBeNull();
      }
      for (const date of ['2025-11-04', '2027-11-03', '2029-11-06'])
        expect(tracks(ref, date)['nonpartisan']?.fee).toBeNull();
      expect(tracks(ref, '2027-11-02', 'republican')['nonpartisan']?.fee).toBeNull();
    }
  });

  it('uses the guide total for 2027 city, local and exempted village boards only', () => {
    const fees = (ref: Partial<OfficeRef>, date = '2027-11-02', party: string | null = null) =>
      ohRules
        .filingTracks({
          office: office({
            officeTypeId: 'school-board',
            templateKey: 'city-board-of-education',
            jurisdictionKind: 'school_district',
            partisan: false,
            schedule: 'oh_school',
            trackSet: 'oh_nonpartisan',
            ...ref,
          }),
          contest: { date, kind: 'general', party },
        })
        .map((t) => t.fee);
    for (const templateKey of [
      'city-board-of-education',
      'board-of-education',
      'edison-local-board-of-education',
    ]) {
      const result = fees({ templateKey });
      expect(result.map((f) => f?.value)).toEqual([
        { kind: 'fixed', cents: 3000 },
        { kind: 'fixed', cents: 3000 },
      ]);
      expect(result[0]?.citation.quote).toContain('$30');
      expect(result[1]?.citation.quote).toContain('Same fee');
      for (const fee of result) expect(fee?.citation.citation).toContain('p. 24');
    }
    for (const patch of [
      { state: 'IN' },
      { templateKey: 'non-operating-board-of-education' },
      { partisan: null },
      { partisan: true },
      { officeTypeId: 'other' },
      { schedule: 'oh_municipal_general' },
    ]) {
      expect(fees(patch)).toEqual([null, null]);
    }
    expect(fees({}, '2027-11-02', 'democratic')).toEqual([null, null]);
    expect(fees({}, '2029-11-06')).toEqual([null, null]);
  });

  it('the presidential-year primary date', () => {
    const dates = (year: number) =>
      ohRules.contests({ office: COMMISSIONER, year }).map((c) => [c.date, c.kind, c.party]);
    expect(dates(2024)).toEqual([
      ['2024-03-19', 'primary', 'democratic'],
      ['2024-03-19', 'primary', 'republican'],
      ['2024-11-05', 'general', null],
    ]);
    expect(dates(2026)).toEqual([
      ['2026-05-05', 'primary', 'democratic'],
      ['2026-05-05', 'primary', 'republican'],
      ['2026-11-03', 'general', null],
    ]);
    expect(dates(2025)).toEqual([]);
  });

  it('a rule nobody could read is absent, not guessed', () => {
    // Every track set gives every contest kind of its schedule only cited tracks; the two whose
    // statute leaves the date to the district or the board give none.
    const cases: { office: OfficeRef; year: number }[] = [
      { office: COMMISSIONER, year: 2026 },
      { office: { ...COMMISSIONER, schedule: 'oh_judicial', trackSet: 'oh_judicial' }, year: 2026 },
      {
        office: office({
          officeTypeId: 'party-precinct-committee',
          jurisdictionKind: 'party',
          schedule: 'oh_primary',
          trackSet: 'oh_precinct_committee',
        }),
        year: 2026,
      },
      { office: TOWNSHIP_TRUSTEE, year: 2025 },
      {
        office: office({
          officeTypeId: 'school-board',
          jurisdictionKind: 'school_district',
          partisan: false,
          population: 30_000,
          schedule: 'oh_school',
          trackSet: 'oh_nonpartisan',
        }),
        year: 2025,
      },
      {
        office: office({
          officeTypeId: 'mayor',
          jurisdictionKind: 'city',
          partisan: null,
          schedule: 'oh_municipal_general',
          trackSet: 'oh_nonpartisan',
        }),
        year: 2025,
      },
    ];
    for (const { office: o, year } of cases) {
      const contests = ohRules.contests({ office: o, year });
      expect(contests.length, o.trackSet).toBeGreaterThan(0);
      for (const c of contests) {
        cited({ value: c.date, citation: c.dateCitation });
        const tracks = ohRules.filingTracks({ office: o, contest: c });
        expect(tracks.length, `${o.trackSet} ${c.kind}`).toBeGreaterThan(0);
        tracks.forEach(allCited);
      }
    }
    const swcd = office({
      officeTypeId: 'soil-water-conservation-board',
      jurisdictionKind: 'special_district',
      partisan: false,
      schedule: 'oh_swcd',
      trackSet: 'oh_swcd',
    });
    expect(ohRules.contests({ office: swcd, year: 2026 })).toEqual([]);
    expect(
      ohRules.filingTracks({
        office: swcd,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toEqual([]);
  });

  it('pension trustees have no contest', () => {
    const trustee = office({
      officeTypeId: 'pension-board',
      jurisdictionKind: 'state',
      partisan: false,
      schedule: 'oh_pension_board',
      trackSet: 'oh_pension_board',
    });
    for (const year of [2024, 2025, 2026, 2027]) {
      expect(ohRules.contests({ office: trustee, year })).toEqual([]);
    }
    expect(
      ohRules.filingTracks({
        office: trustee,
        contest: { date: '2026-11-03', kind: 'general', party: null },
      }),
    ).toEqual([]);
  });

  it('county pay by population class', () => {
    const auditor = (population: number) =>
      office({
        templateKey: 'county-auditor',
        officeTypeId: 'county-clerk',
        population,
        schedule: 'oh_general',
        trackSet: 'oh_partisan',
      });
    // R.C. 325.03, calendar year 2020: class 1 (1 - 55,000) $70,660; class 4 (200,001 - 400,000)
    // $104,666.
    const small = ohRules.countyPay({ office: auditor(40_000), year: 2020 });
    const large = ohRules.countyPay({ office: auditor(300_000), year: 2020 });
    expect(small?.value).toEqual({ amountCents: 7_066_000, period: 'year' });
    expect(large?.value).toEqual({ amountCents: 10_466_600, period: 'year' });
    expect(small?.citation.citation).toBe('R.C. 325.03');
    // A sheriff's pay has a further share that depends on an appropriation (R.C. 325.06(B)): not
    // computed.
    expect(
      ohRules.countyPay({
        office: {
          ...COMMISSIONER,
          templateKey: 'sheriff',
          officeTypeId: 'sheriff',
          population: 40_000,
        },
        year: 2020,
      }),
    ).toBeNull();
  });

  // The generic steps, with the treasurer's designation of R.C. 3517.10(D)(1) after the declaration.
  const GENERIC_IDS = [
    'check_eligibility',
    'choose_ballot_line',
    'collect_signatures',
    'prepare_declaration',
    'register_committee',
    'pay_filing_fee',
    'file_paperwork',
    'confirm_on_ballot',
  ];
  // The declaration and its petition are filed together by the deadline (R.C. 3513.05), and the
  // module states that date as both petitionDue and closesOn, so each step keeps its generic anchor;
  // the designation is due before the first contribution, a date the data does not hold.
  const ANCHORS = [null, null, 'petition_due', 'closes_on', null, 'closes_on', 'closes_on', null];

  it('run plan for a party-primary filer', () => {
    const plan = ohRules.runPlan('county-commission', 'party_primary', '2026-02-04');
    expect(plan).not.toBeNull();
    if (plan === null) {
      return;
    }
    expect(() => {
      assertRunPlanTemplate(plan, 'OH');
    }).not.toThrow();
    expect(plan.steps.map((s) => s.id)).toEqual(GENERIC_IDS);
    expect(plan.steps.map((s) => s.anchor)).toEqual(ANCHORS);
  });

  it('run plan for an independent filer', () => {
    const plan = ohRules.runPlan('county-commission', 'independent', '2026-05-04');
    expect(plan).not.toBeNull();
    if (plan === null) {
      return;
    }
    expect(() => {
      assertRunPlanTemplate(plan, 'OH');
    }).not.toThrow();
    expect(plan.steps.map((s) => s.id)).toEqual(GENERIC_IDS);
    expect(plan.steps.map((s) => s.anchor)).toEqual(ANCHORS);
    const nonpartisan = ohRules.runPlan('township-board', 'nonpartisan', '2025-08-06');
    expect(nonpartisan).not.toBeNull();
    if (nonpartisan !== null) {
      assertRunPlanTemplate(nonpartisan, 'OH');
    }
  });

  it('uses declarations of intent on existing write-in routes and keeps committee scope exact', () => {
    for (const type of [
      'party-precinct-committee',
      'county-commission',
      'city-council',
      'township-officer',
      'school-board',
      'state-appellate-judge',
      'us-house',
    ]) {
      const plan = ohRules.runPlan(type, 'write_in', '2026-12-20');
      expect(plan, type).not.toBeNull();
      if (plan === null) continue;
      assertRunPlanTemplate(plan, 'OH');
      expect(plan.steps.find((s) => s.id === 'prepare_declaration')).toMatchObject({
        anchor: 'closes_on',
        formKinds: ['declaration'],
        note: {
          ruleCitation: 'R.C. 3513.041',
          quote: expect.stringContaining('declaration of intent'),
        },
      });
      expect(plan.steps.find((s) => s.id === 'check_eligibility')?.note?.ruleCitation).toBe(
        type === 'party-precinct-committee' ? 'R.C. 3517.02' : undefined,
      );
      expect(plan.steps.some((s) => s.id === 'register_committee')).toBe(false);
      expect(ohRules.runPlan(type, 'write_in', '2021-08-03')).toBeNull();
    }
    for (const type of [
      'party-committee',
      'pension-board',
      'soil-water-conservation-board',
      'unknown',
    ]) {
      expect(ohRules.runPlan(type, 'write_in', '2026-12-20')).toBeNull();
    }
  });

  it('minor parties hold primaries in the years a schedule names them', async () => {
    await eachZone(() => {
      const parties = (year: number) =>
        ohRules
          .contests({ office: COMMISSIONER, year })
          .filter((c) => c.kind === 'primary')
          .map((c) => c.party);
      // 2020-primary-parties.fixtures.ts and 2022-primary.fixtures.ts: the Green and Libertarian
      // primaries of 2020 and the Green primary of 2022.
      expect(parties(2020)).toEqual(['democratic', 'republican', 'green', 'libertarian']);
      expect(parties(2022)).toEqual(['democratic', 'republican', 'green']);
      // The 2024 and 2026 schedules name no minor party; no 2028 schedule is published.
      expect(parties(2024)).toEqual(['democratic', 'republican']);
      expect(parties(2026)).toEqual(['democratic', 'republican']);
      expect(parties(2028)).toEqual(['democratic', 'republican']);
    });
  });

  it("a minor party's candidate needs half the signers", () => {
    const signers = (o: OfficeRef, date: string, party: string) =>
      ohRules
        .filingTracks({ office: o, contest: { date, kind: 'primary', party } })
        .find((t) => t.track === 'party_primary')?.signatures ?? null;
    // R.C. 3513.05: fifty signers and one thousand statewide, half each for a minor party (the 2026
    // schedule: "Min. 25 – Max. 75" for county offices, 500 for the United States Senate).
    const green = signers(COMMISSIONER, '2022-05-03', 'green');
    expect(green?.value).toEqual({ kind: 'fixed', count: 25 });
    expect(green?.citation.quote).toContain('as a candidate of a minor party');
    expect(green?.citation.sourceUrl).toBe(
      'https://codes.ohio.gov/ohio-revised-code/section-3513.05/2-5-2014',
    );
    expect(signers(COMMISSIONER, '2022-05-03', 'republican')?.value).toEqual({
      kind: 'fixed',
      count: 50,
    });
    const senate = office({
      officeTypeId: 'us-senate',
      jurisdictionKind: 'state',
      schedule: 'oh_general',
      trackSet: 'oh_partisan',
    });
    // The statewide number is read in the text in force from 2026-06-16 only: the 2028 primary
    // (2028-03-21) is the first it governs, and before it the number is not known.
    expect(signers(senate, '2028-03-21', 'libertarian')?.value).toEqual({
      kind: 'fixed',
      count: 500,
    });
    expect(signers(senate, '2028-03-21', 'democratic')?.value).toEqual({
      kind: 'fixed',
      count: 1000,
    });
    expect(signers(senate, '2022-05-03', 'green')).toBeNull();
    // A minor party is subject to the same county committee exception in R.C. 3513.051.
    const committee = office({
      officeTypeId: 'party-precinct-committee',
      jurisdictionKind: 'party',
      schedule: 'oh_primary',
      trackSet: 'oh_precinct_committee',
    });
    expect(signers(committee, '2028-03-21', 'green')).toBeNull();
  });

  it('records the statutory absence of a county central committee filing fee only on a matching regular primary', () => {
    const ref = office({
      templateKey: 'county-central-committee-member',
      officeTypeId: 'party-precinct-committee',
      jurisdictionKind: 'party',
      partisan: true,
      schedule: 'oh_primary',
      trackSet: 'oh_precinct_committee',
    });
    const tracks = (o: OfficeRef, date = '2028-03-21', party: string | null = 'democratic') =>
      byTrack(ohRules.filingTracks({ office: o, contest: { date, party, kind: 'primary' } }));
    for (const party of ['democratic', 'republican']) {
      for (const date of ['2026-05-05', '2028-03-21']) {
        const result = tracks(ref, date, party);
        expect(result['party_primary']).toMatchObject({
          fee: {
            value: { kind: 'none' },
            citation: {
              sourceUrl: 'https://codes.ohio.gov/ohio-revised-code/section-3513.10',
              validFrom: '2025-09-30',
            },
          },
          signatures: null,
          petitionDue: null,
          alternatives: [],
          opensOn: { kind: 'not_set_by_law', value: null },
        });
        expect(result['write_in']?.fee).toEqual(result['party_primary']?.fee);
        expect(result['write_in']?.fee?.citation.quote).toContain(
          'member of the county central committee',
        );
        expect(result['write_in']).toMatchObject({
          signatures: { value: { kind: 'none' }, citation: { citation: 'R.C. 3513.041' } },
          petitionDue: null,
        });
      }
    }
    const franklin = {
      ...ref,
      templateKey: 'franklin-democratic-county-central-committee-member',
      countyGeoid: '39049',
      schedule: 'oh_committee_presidential',
    };
    expect(tracks(franklin)['party_primary']?.fee?.value).toEqual({ kind: 'none' });
    expect(tracks(franklin)['write_in']?.fee?.value).toEqual({ kind: 'none' });
    expect(tracks(franklin, '2028-03-21', 'republican')['write_in']?.fee).toBeNull();
    expect(tracks(franklin, '2026-05-05')['write_in']?.fee).toBeNull();
    expect(tracks(franklin, '2028-03-21', 'republican')['party_primary']?.fee).toBeNull();
    expect(tracks(franklin, '2026-05-05')['party_primary']?.fee).toBeNull();
    for (const o of [
      { ...franklin, countyGeoid: '39001' },
      { ...ref, state: 'MO' },
      { ...ref, partisan: false },
      { ...ref, templateKey: 'other' },
      { ...ref, schedule: 'oh_general' },
      { ...ref, officeTypeId: 'party-committee' },
    ]) {
      for (const track of Object.values(tracks(o))) expect(track.fee).toBeNull();
    }
    for (const date of ['2024-03-19', '2027-05-04', '2028-03-22'])
      for (const track of Object.values(tracks(ref, date))) expect(track.fee).toBeNull();
    for (const party of [null, 'other'])
      for (const track of Object.values(tracks(ref, '2028-03-21', party)))
        expect(track.fee).toBeNull();
  });

  it('uses only the county, party and election for which the board actually published Form 2-L', () => {
    const republican = office({
      templateKey: 'county-central-committee-member',
      officeTypeId: 'party-precinct-committee',
      jurisdictionKind: 'party',
      countyGeoid: '39049',
      schedule: 'oh_primary',
      trackSet: 'oh_precinct_committee',
    });
    const democratic = {
      ...republican,
      schedule: 'oh_committee_presidential',
      templateKey: 'franklin-democratic-county-central-committee-member',
    };
    const tracks = (o: OfficeRef, date: string, party: string) =>
      byTrack(ohRules.filingTracks({ office: o, contest: { kind: 'primary', party, date } }));
    for (const date of ['2020-03-17', '2024-03-19', '2026-05-05']) {
      const primary = tracks(republican, date, 'republican')['party_primary'];
      expect(primary?.signatures?.value).toEqual({ kind: 'range', min: 5, max: 15 });
      expect(primary?.signatures?.citation.validTo).toBe(date);
      expect(primary?.signatures?.citation.citation).toContain('Form 2-L');
      expect(primary?.petitionDue?.value).toBe(primary?.closesOn.value);
      expect(tracks(democratic, date, 'democratic')['party_primary']?.signatures !== null).toBe(
        date !== '2026-05-05',
      );
    }
    for (const x of [
      tracks(republican, '2028-03-21', 'republican'),
      tracks(republican, '2026-05-05', 'democratic'),
      tracks(republican, '2026-05-06', 'republican'),
      tracks({ ...republican, countyGeoid: '39107' }, '2026-05-05', 'republican'),
      tracks(republican, '2020-03-17', 'libertarian'),
    ]) {
      expect(x['party_primary']?.signatures).toBeNull();
      expect(x['party_primary']?.petitionDue).toBeNull();
      expect(x['party_primary']?.closesOn.value).toBeTruthy();
      expect(x['write_in']).toBeDefined();
    }
    const state = tracks(
      {
        ...republican,
        officeTypeId: 'party-committee',
        templateKey: 'state-central-committee-member',
        schedule: 'oh_committee_gubernatorial',
      },
      '2030-05-07',
      'democratic',
    );
    expect(state['party_primary']?.signatures?.value).toEqual({ kind: 'fixed', count: 5 });
    expect(state['party_primary']?.fee?.value).toEqual({ kind: 'none' });
    expect(state['party_primary']?.fee?.citation.citation).toContain('state central committee');
    expect(state['write_in']).toBeUndefined();
  });

  it('explains both county filing paths even when the signature step is hidden', () => {
    const plan = ohRules.runPlan('party-precinct-committee', 'party_primary', '2026-12-20');
    if (plan === null) throw new Error('missing committee plan');
    assertRunPlanTemplate(plan, 'OH');
    const notes = plan.steps.filter((s) => s.when === 'always').map((s) => s.note);
    expect(notes.some((n) => n?.sourceUrl.endsWith('section-3513.051'))).toBe(true);
    expect(notes.some((n) => n?.quote.includes('2-L') && n.quote.includes('2-M'))).toBe(true);
    expect(
      notes.some(
        (n) =>
          n?.quote.includes('five qualified electors') && n.ruleCitation?.includes('only when'),
      ),
    ).toBe(true);
    for (const earlier of [
      ohRules.runPlan('party-precinct-committee', 'party_primary', '2026-12-19'),
      ohRules.runPlan('party-committee', 'party_primary', '2026-12-20'),
    ]) {
      expect(earlier?.steps.some((s) => s.note?.quote.includes('2-M'))).toBe(false);
    }
  });

  it('party committees are elected for their party terms', () => {
    const committee = (officeTypeId: string, schedule: string) =>
      office({
        officeTypeId,
        jurisdictionKind: 'party',
        schedule,
        trackSet: 'oh_precinct_committee',
      });
    const years = (schedule: string) =>
      [2023, 2024, 2025, 2026, 2027, 2028, 2029, 2030].filter(
        (year) =>
          ohRules.contests({ office: committee('party-precinct-committee', schedule), year })
            .length > 0,
      );
    // The Franklin County schedules: the Democratic county central committee (four-year terms) on
    // the 2020 and 2024 ballots and not up in 2022 or 2026, the Republican one (two-year terms) on
    // every even year's, the Democratic state central committee not up in 2024 and on 2026's.
    expect(years('oh_committee_presidential')).toEqual([2024, 2028]);
    expect(years('oh_committee_gubernatorial')).toEqual([2026, 2030]);
    expect(years('oh_primary')).toEqual([2024, 2026, 2028, 2030]);
    const dates = ohRules
      .contests({ office: committee('party-committee', 'oh_committee_gubernatorial'), year: 2030 })
      .map((c) => [c.date, c.kind, c.dateCitation.citation]);
    // R.C. 3501.01(E)(1): the first Tuesday after the first Monday in May, 2030-05-07.
    expect(dates).toEqual([
      ['2030-05-07', 'primary', 'R.C. 3501.01(E)(1)'],
      ['2030-05-07', 'primary', 'R.C. 3501.01(E)(1)'],
    ]);
  });

  it('the primary elects the party committees outright', () => {
    // R.C. 3517.03: members "shall be elected ... by direct vote at the primary held in an
    // even-numbered year".
    for (const schedule of [
      'oh_primary',
      'oh_committee_presidential',
      'oh_committee_gubernatorial',
    ]) {
      const committee = office({
        officeTypeId: 'party-precinct-committee',
        jurisdictionKind: 'party',
        schedule,
        trackSet: 'oh_precinct_committee',
      });
      const year = schedule === 'oh_committee_gubernatorial' ? 2026 : 2028;
      const contests = ohRules.contests({ office: committee, year });
      expect(contests.map((c) => [c.kind, c.party, c.electsOutright])).toEqual([
        ['primary', 'democratic', true],
        ['primary', 'republican', true],
      ]);
    }
    // A county officer's party primary only nominates.
    const auditor = office({
      officeTypeId: 'county-auditor',
      jurisdictionKind: 'county',
      schedule: 'oh_general',
      trackSet: 'oh_partisan',
    });
    expect(
      ohRules.contests({ office: auditor, year: 2026 }).map((c) => [c.kind, c.electsOutright]),
    ).toEqual([
      ['primary', false],
      ['primary', false],
      ['general', false],
    ]);
  });

  it('county pay after 2020 follows R.C. 325.18', () => {
    const pay = (templateKey: string, population: number | null, year: number) =>
      ohRules.countyPay({ office: { ...COMMISSIONER, templateKey, population }, year });
    const dollars = (templateKey: string, population: number, year: number) => {
      const amount = pay(templateKey, population, year)?.value.amountCents;
      return amount === undefined ? null : amount / 100;
    };
    // The Auditor of State's elected officials compensation research (data for calendar year
    // 2024), its Ohio table, classes 1 (1 - 55,000), 4 (200,001 - 400,000) and 6 (1,000,001 or more).
    expect(dollars('county-auditor', 40_000, 2024)).toBe(75_738);
    expect(dollars('county-auditor', 300_000, 2024)).toBe(112_187);
    expect(dollars('county-treasurer', 40_000, 2024)).toBe(58_865);
    expect(dollars('county-treasurer', 300_000, 2024)).toBe(88_951);
    expect(dollars('county-recorder', 40_000, 2024)).toBe(56_249);
    expect(dollars('county-recorder', 300_000, 2024)).toBe(85_026);
    expect(dollars('county-commissioner', 40_000, 2024)).toBe(57_874);
    expect(dollars('county-commissioner', 1_300_000, 2024)).toBe(120_480);
    // By hand: 70,660 x 1.0175 = 71,896.55, so $71,897 in 2021.
    expect(dollars('county-auditor', 40_000, 2021)).toBe(71_897);
    // From 2026, a generic population without an Ohio county FIPS is insufficient.
    expect(dollars('county-auditor', 40_000, 2026)).toBeNull();
    expect(dollars('county-auditor', 40_000, 2029)).toBeNull();
    expect(pay('county-auditor', 40_000, 2021)?.citation).toMatchObject({
      citation: 'R.C. 325.18(B)',
      validFrom: '2018-12-27',
      validTo: '2025-09-29',
    });
    // R.C. 325.18 names no year after 2029; no class without a population.
    expect(pay('county-auditor', 40_000, 2030)).toBeNull();
    expect(pay('county-auditor', 40_000, 2019)).toBeNull();
    expect(pay('county-auditor', null, 2024)).toBeNull();
  });

  it('uses the 2027 step of the prior schedule for county auditors until March while keeping commissioners withheld', () => {
    const auditorRef = {
      ...COMMISSIONER,
      templateKey: 'county-auditor',
      officeTypeId: 'county-clerk',
      countyGeoid: '39001',
      population: 27_477,
    };
    const commissionerRef = {
      ...COMMISSIONER,
      templateKey: 'county-commissioner',
      officeTypeId: 'county-commission',
      countyGeoid: '39001',
      population: 27_477,
    };
    const jan2027 = ohRules.countyPay({ office: auditorRef, year: 2027, asOf: '2027-01-15' });
    expect(jan2027?.value).toEqual({ amountCents: 7_978_400, period: 'year' });
    expect(jan2027?.citation).toMatchObject({
      sourceUrl: 'https://codes.ohio.gov/ohio-revised-code/section-325.18/12-27-2018',
      validFrom: '2027-01-01',
      validTo: '2027-03-07',
    });
    expect(
      ohRules.countyPay({ office: auditorRef, year: 2027, asOf: '2027-03-07' }),
    ).not.toBeNull();
    expect(ohRules.countyPay({ office: auditorRef, year: 2027, asOf: '2027-03-08' })).toBeNull();
    const comm2027 = ohRules.countyPay({
      office: commissionerRef,
      year: 2027,
      asOf: '2027-01-15',
    });
    expect(comm2027?.value).toMatchObject({
      amountCents: 6_096_600,
      maxAmountCents: 6_492_200,
      period: 'year',
    });
    expect(comm2027?.value.schedules).toHaveLength(2);
  });

  it("the campaign committee's treasurer follows the ordinary declaration", () => {
    const calls = [
      ['county-commission', 'party_primary', '2026-02-04'],
      ['county-commission', 'independent', '2026-05-04'],
      ['township-board', 'nonpartisan', '2025-08-06'],
    ] as const;
    for (const [officeTypeId, track, on] of calls) {
      const plan = ohRules.runPlan(officeTypeId, track, on);
      expect(plan, track).not.toBeNull();
      if (plan === null) {
        continue;
      }
      assertRunPlanTemplate(plan, 'OH');
      const ids = plan.steps.map((s) => s.id);
      expect(ids.indexOf('register_committee')).toBe(ids.indexOf('prepare_declaration') + 1);
      const step = plan.steps.find((s) => s.id === 'register_committee');
      expect(step).toMatchObject({
        when: 'always',
        anchor: null,
        offsetDays: 0,
        formKinds: ['finance_registration'],
      });
      expect(step?.note?.ruleCitation).toBe('R.C. 3517.10(D)(1)');
      expect(step?.note?.sourceUrl).toBe(
        'https://codes.ohio.gov/ohio-revised-code/section-3517.10',
      );
      expect(step?.note?.quote).toContain('shall appoint a treasurer');
    }
  });

  it('no computed date in a fixture', () => {
    const text = JSON.stringify(OH_FIXTURES);
    for (const computed of ['2027-02-03', '2027-08-04', '2027-12-22']) {
      expect(text).not.toContain(computed);
    }
  });
});

describe('result-derived cycles (D-942)', () => {
  it('a derived cycle gives contests when no cited cycle does, and a cited cycle wins', async () => {
    await eachZone(() => {
      const uncited = fixtureRef('OH', {
        templateKey: 'fixture-council-district-1',
        officeTypeId: 'county-commission',
        jurisdictionKind: 'county',
        partisan: true,
        schedule: 'oh_county_charter',
        trackSet: 'oh_partisan',
        termYears: 4,
      });
      const derived = withDerivedCycle(uncited, fixtureDerivedCycle(2024, 4));
      expect(generalYears(ohRules, uncited, [2026, 2028])).toEqual([]);
      expect(generalYears(ohRules, derived, [2026, 2028])).toEqual([2028]);
      // The general's date cites the schedule's own day, never the result.
      for (const contest of ohRules.contests({ office: derived, year: 2028 })) {
        expect(contest.dateCitation.sourceUrl).not.toBe(derived.derivedCycle?.citation.sourceUrl);
      }
      const cited = fixtureRef('OH', {
        templateKey: 'summit-council-district',
        officeTypeId: 'county-commission',
        jurisdictionKind: 'county',
        partisan: true,
        schedule: 'oh_county_charter',
        trackSet: 'oh_partisan',
        termYears: 4,
      });
      const years = [2024, 2026, 2028, 2030];
      expect(generalYears(ohRules, cited, years).length).toBeGreaterThan(0);
      for (const cycle of PROBE_CYCLES) {
        expect(contestsByYear(ohRules, withDerivedCycle(cited, cycle), years)).toEqual(
          contestsByYear(ohRules, cited, years),
        );
      }
    });
  });
});

describe('result-derived cycles in the other uncited branches (D-942)', () => {
  it('a charter city key with no cited years is elected in its derived cycle', async () => {
    await eachZone(() => {
      const office = fixtureRef('OH', {
        templateKey: 'fixture-council-ward-1',
        officeTypeId: 'city-council',
        jurisdictionKind: 'city',
        schedule: 'oh_city_charter',
        trackSet: 'oh_nonpartisan',
        termYears: 4,
      });
      const derived = withDerivedCycle(office, fixtureDerivedCycle(2025, 4));
      expect(generalYears(ohRules, office, [2027, 2029])).toEqual([]);
      expect(generalYears(ohRules, derived, [2027, 2029])).toEqual([2029]);
    });
  });
});

// The courts part as the statute pass left it (D-942, D-950), through the registered composition:
// the county courts' even-year general (R.C. 1907.13(C)), the municipal courts of one city with no
// track yet, and no retention contest anywhere (Ohio Const. art. IV, sec. 6(A) elects every judge).
describe('Ohio courts through the composed module, statute pass', () => {
  const countyCourt = office({
    templateKey: 'county-court-judge-a',
    officeTypeId: 'trial-judge',
    countyGeoid: '39067',
    partisan: false,
    schedule: OH_COURT_COUNTY,
    trackSet: 'oh_nonpartisan',
  });
  const cityCourt = office({
    templateKey: 'municipal-court-judge-lakewood',
    officeTypeId: 'trial-judge',
    jurisdictionKind: 'city',
    countyGeoid: '39035',
    partisan: false,
    schedule: 'oh_municipal_general',
    trackSet: OH_COURT_MUNICIPAL,
  });

  it("the composition exports the courts part's ids", () => {
    expect(ohRules.schedules).toContain(OH_COURT_COUNTY);
    expect(ohRules.trackSets).toEqual(
      expect.arrayContaining([OH_COURT_APPEALS, OH_COURT_MUNICIPAL]),
    );
  });

  it('judicial contests follow their cycle', () => {
    // "at the general election in even-numbered years", nominated only by petition: no primary.
    expect(
      ohRules
        .contests({ office: countyCourt, year: 2026 })
        .map(({ date, kind, party }) => [date, kind, party]),
    ).toEqual([['2026-11-03', 'general', null]]);
    expect(ohRules.contests({ office: countyCourt, year: 2027 })).toEqual([]);
    expect(ohRules.contests({ office: countyCourt, year: 2028 }).map((c) => c.date)).toEqual([
      '2028-11-07',
    ]);
    // R.C. 3513.041's write-in declaration is its only paper.
    expect(
      ohRules
        .filingTracks({
          office: countyCourt,
          contest: { date: '2026-11-03', kind: 'general', party: null },
        })
        .map((t) => t.track),
    ).toEqual(['write_in']);
  });

  it('a municipal court of one city gets no track yet', () => {
    const general = { date: '2027-11-02', kind: 'general', party: null } as const;
    expect(
      ohRules.contests({ office: cityCourt, year: 2027 }).map(({ date, kind }) => [date, kind]),
    ).toEqual([['2027-11-02', 'general']]);
    expect(ohRules.filingTracks({ office: cityCourt, contest: general })).toEqual([]);
  });

  it('no judge stands for retention', () => {
    const judges = [
      office({ ...SUPREME_COURT_JUSTICE }),
      office({ ...APPEALS_TENTH }),
      office({ ...COMMON_PLEAS_FRANKLIN }),
      countyCourt,
      cityCourt,
    ];
    const kinds = new Set<string>();
    for (const judge of judges) {
      for (const year of [2024, 2025, 2026, 2027, 2028, 2029]) {
        for (const contest of ohRules.contests({ office: judge, year })) {
          kinds.add(contest.kind);
        }
      }
    }
    expect([...kinds].sort()).toEqual(['general', 'primary']);
  });
});

describe('Ohio Trumbull County and Fostoria partisan places and Newton Falls charter', () => {
  it('schedules May 4, 2027 partisan primaries for all 8 newly confirmed places and Feb 3 charter filing for Newton Falls independents', () => {
    for (const unitKey of [
      'census:172636', // Warren
      'census:132532', // Niles
      'census:209100', // Girard
      'census:194842', // Hubbard
      'census:110816', // Lordstown village
      'census:172634', // McDonald village
      'census:202339', // Newton Falls village
      'census:194852', // Fostoria
    ]) {
      const ref = office({
        officeTypeId: 'city-council',
        templateKey: 'city-council-at-large',
        jurisdictionKind: 'city',
        jurisdictionKey: unitKey,
        schedule: 'oh_municipal_primary',
        trackSet: 'oh_partisan',
        partisan: true,
      });
      const contests = ohRules.contests({ office: ref, year: 2027 });
      expect(
        contests.some((c) => c.kind === 'primary' && c.date === '2027-05-04'),
        unitKey,
      ).toBe(true);
      const primaryTracks = byTrack(
        ohRules.filingTracks({
          office: ref,
          contest: { date: '2027-05-04', kind: 'primary', party: 'democratic' },
        }),
      );
      expect(primaryTracks['party_primary']?.closesOn.value, unitKey).toBe('2027-02-03');
      expect(primaryTracks['party_primary']?.closesTime?.value, unitKey).toBe('16:00');
    }

    // Newton Falls charter: independent/nonpartisan candidates also file by February 3, 2027 at 16:00.
    const newtonFalls = office({
      officeTypeId: 'city-council',
      templateKey: 'larger-village-council',
      jurisdictionKind: 'city',
      jurisdictionKey: 'census:202339',
      population: 4536,
      schedule: 'oh_municipal_primary',
      trackSet: 'oh_partisan',
      partisan: true,
    });
    const nfGeneralTracks = byTrack(
      ohRules.filingTracks({
        office: newtonFalls,
        contest: { date: '2027-11-02', kind: 'general', party: null },
      }),
    );
    expect(nfGeneralTracks['independent']?.closesOn.value).toBe('2027-02-03');
    expect(nfGeneralTracks['independent']?.closesTime?.value).toBe('16:00');
  });
});
