import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestJurisdiction, ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveResultContest } from '../contest.ts';
import { resolveOffice } from './mt.ts';

function row(officeText: string, overrides: Partial<AllowedFilingRow> = {}): AllowedFilingRow {
  return {
    name: 'Fixture One',
    first_name: null,
    middle_name: null,
    last_name: null,
    suffix: null,
    office_text: officeText,
    district_text: null,
    jurisdiction_text: null,
    party: null,
    filed_on: null,
    status: 'filed',
    election_date: '2024-11-05',
    source_url: 'https://sosmt.gov/',
    ...overrides,
  };
}

const JURISDICTIONS: readonly ContestJurisdiction[] = [
  { key: 'state:MT', kind: 'state', name: 'Montana', parentKey: null },
  { key: 'census:300001', kind: 'county', name: 'Missoula County', parentKey: null },
  { key: 'census:300003', kind: 'county', name: 'Cascade County', parentKey: null },
  { key: 'census:300002', kind: 'city', name: 'Butte-Silver Bow', parentKey: null },
  { key: 'census:300004', kind: 'county', name: 'Beaverhead County', parentKey: null },
  { key: 'census:300005', kind: 'city', name: 'Anaconda-Deer Lodge County', parentKey: null },
  { key: 'census:300100', kind: 'city', name: 'Missoula city', parentKey: null },
];

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'mt-us-sen-c1',
    title: 'U.S. Senator, Class 1',
    jurisdictionKey: 'state:MT',
    districtKey: 'tiger:state:30',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-us-sen-c2',
    title: 'U.S. Senator, Class 2',
    jurisdictionKey: 'state:MT',
    districtKey: 'tiger:state:30',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-cd-1',
    title: 'U.S. Representative, Montana District 1',
    jurisdictionKey: 'state:MT',
    districtKey: 'tiger:cd:3001',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-gov',
    title: 'Governor of Montana',
    jurisdictionKey: 'state:MT',
    districtKey: 'tiger:state:30',
    officeTypeId: 'governor',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-sos',
    title: 'Montana Secretary of State',
    jurisdictionKey: 'state:MT',
    districtKey: 'tiger:state:30',
    officeTypeId: 'secretary-of-state',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-ag',
    title: 'Attorney General of Montana',
    jurisdictionKey: 'state:MT',
    districtKey: 'tiger:state:30',
    officeTypeId: 'attorney-general',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-aud',
    title: 'Montana State Auditor',
    jurisdictionKey: 'state:MT',
    districtKey: 'tiger:state:30',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-spi',
    title: 'Superintendent of Public Instruction',
    jurisdictionKey: 'state:MT',
    districtKey: 'tiger:state:30',
    officeTypeId: 'state-education-board',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-sc-clerk',
    title: 'Clerk of the Montana Supreme Court',
    jurisdictionKey: 'state:MT',
    districtKey: 'tiger:state:30',
    officeTypeId: 'statewide-executive-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-psc-4',
    title: 'Montana Public Service Commissioner, District 4',
    jurisdictionKey: 'state:MT',
    districtKey: 'parent_fallback:state:MT:psc-4',
    officeTypeId: 'utility-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-sen-48',
    title: 'State Senator, District 48',
    jurisdictionKey: 'state:MT',
    districtKey: 'tiger:sldu:30048',
    officeTypeId: 'state-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-rep-95',
    title: 'State Representative, District 95',
    jurisdictionKey: 'state:MT',
    districtKey: 'tiger:sldl:30095',
    officeTypeId: 'state-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-sc-chief',
    title: 'Chief Justice of the Montana Supreme Court',
    jurisdictionKey: 'state:MT',
    districtKey: 'tiger:state:30',
    officeTypeId: 'state-appellate-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-sc-j3',
    title: 'Montana Supreme Court Justice No. 3',
    jurisdictionKey: 'state:MT',
    districtKey: 'tiger:state:30',
    officeTypeId: 'state-appellate-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-dc-4-dept2',
    title: 'Montana District Court Judge, 4th Judicial District, Department 2',
    jurisdictionKey: 'state:MT',
    districtKey: 'county_union:MT:court-district-4',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-dc-20-dept2',
    title: 'Montana District Court Judge, 20th Judicial District, Department 2',
    jurisdictionKey: 'state:MT',
    districtKey: 'county_union:MT:court-district-20',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-miss-jp-1',
    title: 'Missoula County Justice of the Peace, Department 1',
    jurisdictionKey: 'census:300001',
    districtKey: 'census:300001',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-miss-jp-2',
    title: 'Missoula County Justice of the Peace, Department 2',
    jurisdictionKey: 'census:300001',
    districtKey: 'census:300001',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-beav-jp',
    title: 'Beaverhead County Justice of the Peace',
    jurisdictionKey: 'census:300004',
    districtKey: 'census:300004',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-bsb-jp-1',
    title: 'Butte-Silver Bow Justice of the Peace, Court 1',
    jurisdictionKey: 'census:300002',
    districtKey: 'census:300002',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-adl-jp',
    title: 'Anaconda-Deer Lodge Justice of the Peace',
    jurisdictionKey: 'census:300005',
    districtKey: 'census:300005',
    officeTypeId: 'trial-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-miss-clk-dc',
    title: 'Missoula County Clerk of the District Court',
    jurisdictionKey: 'census:300001',
    districtKey: 'census:300001',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-miss-cr',
    title: 'Missoula County Clerk and Recorder',
    jurisdictionKey: 'census:300001',
    districtKey: 'census:300001',
    officeTypeId: 'county-clerk',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-miss-sheriff',
    title: 'Missoula County Sheriff',
    jurisdictionKey: 'census:300001',
    districtKey: 'census:300001',
    officeTypeId: 'sheriff',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-miss-comm',
    title: 'Missoula County Board of County Commissioners',
    jurisdictionKey: 'census:300001',
    districtKey: 'census:300001',
    officeTypeId: 'county-commission',
    seats: 3,
    placeholder: false,
  },
  {
    slug: 'mt-miss-coroner',
    title: 'Missoula County Coroner',
    jurisdictionKey: 'census:300001',
    districtKey: 'census:300001',
    officeTypeId: 'county-row-other',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-miss-attorney',
    title: 'Missoula County County Attorney',
    jurisdictionKey: 'census:300001',
    districtKey: 'census:300001',
    officeTypeId: 'district-attorney',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-miss-supt',
    title: 'Missoula County Superintendent of Schools',
    jurisdictionKey: 'census:300001',
    districtKey: 'census:300001',
    officeTypeId: 'school-superintendent',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-miss-jp',
    title: 'Missoula County Justice of the Peace',
    jurisdictionKey: 'census:300001',
    districtKey: 'census:300001',
    officeTypeId: 'trial-judge',
    seats: 2,
    placeholder: false,
  },
  {
    slug: 'mt-casc-sheriff',
    title: 'Cascade County Sheriff',
    jurisdictionKey: 'census:300003',
    districtKey: 'census:300003',
    officeTypeId: 'sheriff',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-bsb-exec',
    title: 'Butte-Silver Bow Chief Executive',
    jurisdictionKey: 'census:300002',
    districtKey: 'census:300002',
    officeTypeId: 'county-executive',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-bsb-d7',
    title: 'Butte-Silver Bow Council of Commissioners, District 7',
    jurisdictionKey: 'census:300002',
    districtKey: 'parent_fallback:census:300002:district-7',
    officeTypeId: 'county-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'mt-miss-mayor',
    title: 'Missoula city Mayor',
    jurisdictionKey: 'census:300100',
    districtKey: 'census:300100',
    officeTypeId: 'mayor',
    seats: 1,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  today: '2026-12-20',
  checkedAt: '2026-12-20T00:00:00Z',
  state: 'MT',
  jurisdictions: JURISDICTIONS,
  districts: [],
  offices: OFFICES,
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('MT results contest map', () => {
  it('resolves federal, statewide, PSC, legislative, and judicial contests', () => {
    expect(resolveOffice(row('U.S. Senator'), PARSE)).toBe('mt-us-sen-c1');
    expect(
      resolveOffice(
        row('United States Senator - Republican', { election_date: '2026-06-02' }),
        PARSE,
      ),
    ).toBe('mt-us-sen-c2');
    expect(resolveOffice(row('U.S. Representative District 1 (DEM)'), PARSE)).toBe('mt-cd-1');
    expect(resolveOffice(row('Governor & Lt. Governor'), PARSE)).toBe('mt-gov');
    expect(resolveOffice(row('Secretary of State'), PARSE)).toBe('mt-sos');
    expect(resolveOffice(row('Attorney General'), PARSE)).toBe('mt-ag');
    expect(resolveOffice(row('State Auditor'), PARSE)).toBe('mt-aud');
    expect(resolveOffice(row('State Superintendent of Public Instruction'), PARSE)).toBe('mt-spi');
    expect(resolveOffice(row('Clerk of the Supreme Court'), PARSE)).toBe('mt-sc-clerk');
    expect(resolveOffice(row('Public Service Commissioner District 4'), PARSE)).toBe('mt-psc-4');
    expect(resolveOffice(row('State Senator District 48'), PARSE)).toBe('mt-sen-48');
    expect(resolveOffice(row('State Representative District 95'), PARSE)).toBe('mt-rep-95');
    expect(resolveOffice(row('Supreme Court Chief Justice'), PARSE)).toBe('mt-sc-chief');
    expect(resolveOffice(row('Supreme Court Justice #3'), PARSE)).toBe('mt-sc-j3');
    expect(resolveOffice(row('District Court Judge, 4th Judicial District, Dept. 2'), PARSE)).toBe(
      'mt-dc-4-dept2',
    );
  });

  it('resolves county row officers, Butte-Silver Bow consolidated seats, and city mayors', () => {
    expect(
      resolveOffice(
        row('Clerk of District Court', { jurisdiction_text: 'Missoula County' }),
        PARSE,
      ),
    ).toBe('mt-miss-clk-dc');
    expect(resolveOffice(row('Missoula County Clerk & Recorder'), PARSE)).toBe('mt-miss-cr');
    expect(resolveOffice(row('Sheriff/Coroner', { jurisdiction_text: 'Missoula' }), PARSE)).toBe(
      'mt-miss-sheriff',
    );
    expect(resolveOffice(row('Butte-Silver Bow Chief Executive'), PARSE)).toBe('mt-bsb-exec');
    expect(resolveOffice(row('Butte-Silver Bow Commissioner District 7'), PARSE)).toBe('mt-bsb-d7');
    expect(
      resolveOffice(
        row('COMMISSIONER DISTRICT 7', { jurisdiction_text: 'Silver Bow County' }),
        PARSE,
      ),
    ).toBe('mt-bsb-d7');
    expect(
      resolveOffice(row('CHIEF EXECUTIVE', { jurisdiction_text: 'Silver Bow County' }), PARSE),
    ).toBe('mt-bsb-exec');
    expect(resolveOffice(row('Mayor, City of Missoula'), PARSE)).toBe('mt-miss-mayor');
  });

  it('resolves commissioner district variants, abbreviations, unexpired tails, justices of the peace, and enforces county cross-checks', () => {
    for (const commTitle of [
      'COUNTY COMMISSIONER DISTRICT 1',
      'COUNTY COMMISSIONER DISTRICT #1',
      'COUNTY COMMISSIONER DIST. #2',
      'COUNTY COMMISSIONER II',
      'COUNTY COMMISSIONER WEST END',
      'COUNTY COMMISSIONER DISTRICT 2 (UNEXPIRED TERM)',
      'COUNTY COMMISSIONER - 2 YEAR UNEXPIRED TERM',
    ]) {
      expect(
        resolveOffice(row(commTitle, { jurisdiction_text: 'Missoula County' }), PARSE),
        commTitle,
      ).toBe('mt-miss-comm');
    }
    for (const suptTitle of [
      'SUPT OF SCHOOLS',
      'SUPT. OF SCHOOLS',
      'SUPERINTENDENT OF SCHOOL',
      'COUNTY SUPT OF SCHOOLS',
      'COUNTY SUPERINTENDENT',
    ]) {
      expect(
        resolveOffice(row(suptTitle, { jurisdiction_text: 'Missoula County' }), PARSE),
        suptTitle,
      ).toBe('mt-miss-supt');
    }
    expect(resolveOffice(row('ATTORNEY', { jurisdiction_text: 'Missoula County' }), PARSE)).toBe(
      'mt-miss-attorney',
    );
    expect(resolveOffice(row('CORONER', { jurisdiction_text: 'Missoula County' }), PARSE)).toBe(
      'mt-miss-coroner',
    );
    expect(
      resolveOffice(
        row('JUSTICE OF THE PEACE DEPT. 1', { jurisdiction_text: 'Missoula County' }),
        PARSE,
      ),
    ).toBe('mt-miss-jp-1');
    // Conflicting title county vs page county must be rejected.
    expect(
      resolveOffice(row('Cascade County Sheriff', { jurisdiction_text: 'Missoula County' }), PARSE),
    ).toBeNull();
  });

  it('resolves mt-county-results only for offices wholly within the reporting county and marks unexpired terms special', () => {
    const countySource = {
      id: 'mt-county-results' as const,
      resolver: 'inventory' as const,
      severalPerDate: true,
      countyScoped: true,
    };
    const parseWithGeneral: ParseContext = {
      ...PARSE,
      elections: [
        {
          key: 'mt-miss-comm|2026-11-03|general|',
          officeSlug: 'mt-miss-comm',
          kind: 'general',
          party: null,
          date: '2026-11-03',
        },
      ],
    };
    const mkTally = (contestName: string, jurisdictionText: string) => ({
      contestName,
      jurisdictionText,
      districtText: null,
      partyText: null,
      electionLabel: '2026 General Election - November 3, 2026',
      magnitude: null,
      candidates: [
        { name: 'Candidate One', partyText: 'Republican', votes: 12000, writeIn: false },
      ],
      writeInTotal: 0,
    });

    // Regular commissioner binds to scheduled general election; unexpired commissioner on same ballot becomes special.
    expect(
      resolveResultContest(
        'MT',
        mkTally('COUNTY COMMISSIONER DISTRICT 1', 'Missoula County'),
        '2026-11-03',
        'https://electionresults.mt.gov/ResultsSW.aspx?type=CTYALL&cty=32&map=CTY',
        parseWithGeneral,
        countySource,
      ),
    ).toEqual({
      officeSlug: 'mt-miss-comm',
      kind: 'general',
      party: null,
      electionKey: 'mt-miss-comm|2026-11-03|general|',
    });
    expect(
      resolveResultContest(
        'MT',
        mkTally('COUNTY COMMISSIONER DISTRICT 2 (UNEXPIRED TERM)', 'Missoula County'),
        '2026-11-03',
        'https://electionresults.mt.gov/ResultsSW.aspx?type=CTYALL&cty=32&map=CTY',
        parseWithGeneral,
        countySource,
      ),
    ).toEqual({
      officeSlug: 'mt-miss-comm',
      kind: 'special',
      party: null,
      electionKey: null,
      seatKey: 'short-term',
    });
    // Statewide or multi-county district court contests on a CTYALL county page MUST NOT place.
    expect(
      resolveResultContest(
        'MT',
        mkTally('District Court Judge, 4th Judicial District, Dept. 2', 'Missoula County'),
        '2026-11-03',
        'https://electionresults.mt.gov/ResultsSW.aspx?type=CTYALL&cty=32&map=CTY',
        parseWithGeneral,
        countySource,
      ),
    ).toBeNull();
    expect(
      resolveResultContest(
        'MT',
        mkTally('U.S. Senator', 'Missoula County'),
        '2026-11-03',
        'https://electionresults.mt.gov/ResultsSW.aspx?type=CTYALL&cty=32&map=CTY',
        parseWithGeneral,
        countySource,
      ),
    ).toBeNull();
  });

  it('rejects retention, initiatives, presidential tickets, out-of-range districts, and wrong state', () => {
    for (const label of [
      'President and Vice President',
      'Constitutional Initiative CI-128',
      'District Court Judge Retention - Shall Judge Fixture One Be Retained?',
      'U.S. Representative District 3',
      'State Senator District 51',
      'State Representative District 101',
      'Supreme Court Justice #7',
    ]) {
      expect(resolveOffice(row(label), PARSE), label).toBeNull();
    }
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'WY' })).toBeNull();
  });

  it('resolves judicial retention titles for district judges, supreme court justices, county JPs, and consolidated city-county JPs', () => {
    expect(
      resolveOffice(
        row(
          'Shall Judge SHANE A VANNATTA of the DISTRICT COURT JUDGE DISTRICT 4, DEPT 2 of the state of Montana be retained in office for another term?',
        ),
        PARSE,
      ),
    ).toBe('mt-dc-4-dept2');
    expect(resolveOffice(row('DISTRICT COURT JUDGE DISTRICT 20, DEPT 2 UNEXPIRED'), PARSE)).toBe(
      'mt-dc-20-dept2',
    );
    expect(
      resolveOffice(
        row(
          'Shall Justice EXAMPLE JUDGE of the SUPREME COURT JUSTICE #3 of the state of Montana be retained in office for another term?',
        ),
        PARSE,
      ),
    ).toBe('mt-sc-j3');
    expect(
      resolveOffice(row('JUSTICE OF THE PEACE', { jurisdiction_text: 'Beaverhead County' }), PARSE),
    ).toBe('mt-beav-jp');
    expect(
      resolveOffice(
        row('COUNTY JUSTICE OF THE PEACE', { jurisdiction_text: 'Beaverhead County' }),
        PARSE,
      ),
    ).toBe('mt-beav-jp');
    expect(
      resolveOffice(
        row('JUSTICE OF THE PEACE DEPARTMENT 1', { jurisdiction_text: 'Missoula County' }),
        PARSE,
      ),
    ).toBe('mt-miss-jp-1');
    expect(
      resolveOffice(
        row('JUSTICE OF THE PEACE - DEPT. 2', { jurisdiction_text: 'Missoula County' }),
        PARSE,
      ),
    ).toBe('mt-miss-jp-2');
    expect(
      resolveOffice(
        row('JUSTICE OF THE PEACE DEPT. #3', { jurisdiction_text: 'Missoula County' }),
        PARSE,
      ),
    ).toBeNull();
    expect(
      resolveOffice(
        row('JUSTICE OF THE PEACE COURT #1', { jurisdiction_text: 'Silver Bow County' }),
        PARSE,
      ),
    ).toBe('mt-bsb-jp-1');
    expect(
      resolveOffice(
        row('JUSTICE OF THE PEACE COURT #2', { jurisdiction_text: 'Silver Bow County' }),
        PARSE,
      ),
    ).toBeNull();
    expect(
      resolveOffice(row('JUSTICE OF THE PEACE', { jurisdiction_text: 'Deer Lodge County' }), PARSE),
    ).toBe('mt-adl-jp');

    const countySource = {
      id: 'mt-county-results' as const,
      resolver: 'inventory' as const,
      severalPerDate: true,
      countyScoped: true,
    };
    const mkRetentionTally = (
      contestName: string,
      jurisdictionText: string | null,
      retentionCandidate: string,
    ) => ({
      contestName,
      jurisdictionText,
      districtText: null,
      partyText: null,
      electionLabel: '2026 General Election - November 3, 2026',
      magnitude: null,
      candidates: [
        { name: 'YES', partyText: null, votes: 15196, writeIn: false },
        { name: 'NO', partyText: null, votes: 3002, writeIn: false },
      ],
      writeInTotal: 0,
      retentionCandidate,
    });
    // Aggregated districtwide district judge retention resolves with kind: 'retention'.
    expect(
      resolveResultContest(
        'MT',
        mkRetentionTally(
          'DISTRICT COURT JUDGE DISTRICT 20, DEPT 2 UNEXPIRED',
          null,
          'JOHN A MERCER',
        ),
        '2026-11-03',
        'https://electionresults.mt.gov/ResultsSW.aspx?type=CTYALL&cty=24&map=CTY',
        PARSE,
        countySource,
      ),
    ).toEqual({
      officeSlug: 'mt-dc-20-dept2',
      kind: 'retention',
      party: null,
      electionKey: null,
    });
    // Unaggregated single-county district judge retention slice must NOT place.
    expect(
      resolveResultContest(
        'MT',
        mkRetentionTally(
          'DISTRICT COURT JUDGE DISTRICT 20, DEPT 2 UNEXPIRED',
          'Lake County',
          'JOHN A MERCER',
        ),
        '2026-11-03',
        'https://electionresults.mt.gov/ResultsSW.aspx?type=CTYALL&cty=24&map=CTY',
        PARSE,
        countySource,
      ),
    ).toBeNull();
    // County-scoped JP retention resolves cleanly for ordinary counties and consolidated city-counties.
    expect(
      resolveResultContest(
        'MT',
        mkRetentionTally('JUSTICE OF THE PEACE COURT #1', 'Silver Bow County', 'BEN F. PEZDARK'),
        '2026-11-03',
        'https://electionresults.mt.gov/ResultsSW.aspx?type=CTYALL&cty=47&map=CTY',
        PARSE,
        countySource,
      ),
    ).toEqual({
      officeSlug: 'mt-bsb-jp-1',
      kind: 'retention',
      party: null,
      electionKey: null,
    });
    expect(
      resolveResultContest(
        'MT',
        mkRetentionTally('JUSTICE OF THE PEACE', 'Deer Lodge County', 'KENNETH WALUND'),
        '2026-11-03',
        'https://electionresults.mt.gov/ResultsSW.aspx?type=CTYALL&cty=12&map=CTY',
        PARSE,
        countySource,
      ),
    ).toEqual({
      officeSlug: 'mt-adl-jp',
      kind: 'retention',
      party: null,
      electionKey: null,
    });
  });

  it('rejects unnamed retention, initiatives, presidential tickets, out-of-range districts, and wrong state', () => {
    for (const label of [
      'President and Vice President',
      'Constitutional Initiative CI-128',
      'District Court Judge Retention - Shall Judge Fixture One Be Retained?',
      'U.S. Representative District 3',
      'State Senator District 51',
      'State Representative District 101',
      'Supreme Court Justice #7',
    ]) {
      expect(resolveOffice(row(label), PARSE), label).toBeNull();
    }
    expect(resolveOffice(row('Governor'), { ...PARSE, state: 'WY' })).toBeNull();
  });
});
