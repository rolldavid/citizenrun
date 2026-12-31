import type { AllowedFilingRow } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { resolveResultContest } from '../contest.ts';
import { SOURCE } from '../ok.ts';
import { resolveOffice } from './ok.ts';

const date = '2026-11-03';

function row(office: string, place: string | null = null): AllowedFilingRow {
  return {
    name: 'Fixture',
    first_name: null,
    middle_name: null,
    last_name: null,
    suffix: null,
    office_text: office,
    jurisdiction_text: place,
    district_text: null,
    election_date: date,
    party: null,
    status: 'filed',
    filed_on: null,
    source_url: 'https://example.org/',
  };
}

function seat(
  slug: string,
  officeTypeId: string,
  title: string,
  districtKey = 'tiger:state:40',
  jurisdictionKey = 'state:OK',
): ContestOffice {
  return { slug, officeTypeId, title, districtKey, jurisdictionKey, seats: 1, placeholder: false };
}

function context(...offices: ContestOffice[]): ParseContext {
  return {
    state: 'OK',
    today: date,
    checkedAt: date + 'T00:00:00Z',
    offices,
    jurisdictions: [],
    districts: [],
    elections: [],
    officeholders: [],
    tracks: [],
  };
}

describe('Oklahoma general results contest map', () => {
  const house = seat(
    'lower',
    'state-house',
    'State Representative, District 1',
    'tiger:sldl:40001',
  );
  const chambers = context(
    house,
    seat('upper', 'state-senate', 'State Senator, District 1', 'tiger:sldu:40001'),
    seat('federal', 'us-house', 'U.S. Representative, Congressional District 1', 'tiger:cd:4001'),
    seat('last', 'state-house', 'State Representative, District 101', 'tiger:sldl:40101'),
  );

  it('requires a distinct special ballot for an unexpired term and never borrows the general election', () => {
    const race = {
      officeSlug: house.slug,
      key: 'full',
      date,
      kind: 'general' as const,
      party: null,
    };
    const tally = {
      contestName: 'FOR STATE REPRESENTATIVE DISTRICT 1',
      jurisdictionText: null,
      districtText: null,
      partyText: null,
      electionLabel: null,
      magnitude: 1,
      writeInTotal: 0,
      candidates: [{ name: 'Fixture', partyText: null, votes: 9, writeIn: false }],
    };
    const read = (partial: boolean, elections: ParseContext['elections']) =>
      resolveResultContest(
        'OK',
        { ...tally, contestName: tally.contestName + (partial ? ' (UNEXPIRED TERM)' : '') },
        date,
        'https://example.org/',
        { ...chambers, elections },
        SOURCE,
      );
    expect(read(false, [])).toEqual({
      officeSlug: house.slug,
      kind: 'general',
      electionKey: null,
      party: null,
    });
    expect(read(true, [race])).toBeNull();
    expect(read(false, [race, race])).toBeNull();
    expect(read(true, [race, { ...race, kind: 'special', key: 'partial' }])?.electionKey).toBe(
      'partial',
    );
  });

  it('keeps district 1 in each chamber separate and handles padding and unexpired terms', () => {
    expect(resolveOffice(row('FOR UNITED STATES REPRESENTATIVE DISTRICT 01'), chambers)).toBe(
      'federal',
    );
    expect(resolveOffice(row('FOR STATE SENATOR DISTRICT 1 (UNEXPIRED TERM)'), chambers)).toBe(
      'upper',
    );
    expect(resolveOffice(row('FOR STATE REPRESENTATIVE DISTRICT 01'), chambers)).toBe('lower');
    expect(resolveOffice(row('FOR STATE REPRESENTATIVE DISTRICT 101'), chambers)).toBe('last');
    expect(resolveOffice(row('FOR STATE REPRESENTATIVE DISTRICT 01A'), chambers)).toBeNull();
    expect(resolveOffice(row('FOR STATE REPRESENTATIVE DISTRICT 00'), chambers)).toBeNull();
  });

  it('rejects a conflicting place or district field, a different state, placeholders and ties', () => {
    const contest = row('FOR STATE REPRESENTATIVE DISTRICT 1');
    expect(resolveOffice({ ...contest, jurisdiction_text: 'ADAIR COUNTY' }, chambers)).toBeNull();
    expect(resolveOffice({ ...contest, district_text: '2' }, chambers)).toBeNull();
    expect(resolveOffice(contest, { ...chambers, state: 'TX' })).toBeNull();
    expect(resolveOffice(contest, context({ ...house, placeholder: true }))).toBeNull();
    expect(resolveOffice(contest, context(house, { ...house, slug: 'duplicate' }))).toBeNull();
  });

  it('checks the complete executive title even if the office type is shared', () => {
    const auditor = seat(
      'auditor',
      'statewide-executive-other',
      'State Auditor and Inspector of Oklahoma',
    );
    const lieutenant = seat('lt', 'statewide-executive-other', 'Lieutenant Governor of Oklahoma');
    const contest = row('FOR LIEUTENANT GOVERNOR');
    expect(resolveOffice(contest, context(auditor, lieutenant))).toBe('lt');
    expect(resolveOffice(contest, context(auditor))).toBeNull();
    expect(
      resolveOffice(row('FOR STATE AUDITOR AND INSPECTOR'), context(auditor, lieutenant)),
    ).toBe('auditor');
    const spi = seat('spi', 'state-education-board', 'State Superintendent of Public Instruction');
    expect(resolveOffice(row('FOR STATE SUPERINTENDENT OF PUBLIC INSTRUCTION'), context(spi))).toBe(
      'spi',
    );
  });

  it('uses the regular Senate class only when consistent with the date and calendar', () => {
    const parse = context(
      seat('two', 'us-senate', 'U.S. Senator, Class 2'),
      seat('three', 'us-senate', 'U.S. Senator, Class 3'),
    );
    const contest = row('FOR UNITED STATES SENATOR');
    expect(resolveOffice(contest, parse)).toBe('two');
    expect(resolveOffice({ ...contest, election_date: '2028-11-07' }, parse)).toBe('three');
    expect(resolveOffice({ ...contest, election_date: '2024-11-05' }, parse)).toBeNull();
    expect(resolveOffice(row('FOR UNITED STATES SENATOR (UNEXPIRED TERM)'), parse)).toBeNull();
    expect(
      resolveOffice(contest, {
        ...parse,
        elections: [{ key: 'other', officeSlug: 'three', date, kind: 'special', party: null }],
      }),
    ).toBeNull();
  });

  it('requires the actual county and district for a commissioner, and the county for countywide roles', () => {
    const parse = context(
      seat(
        'adair',
        'county-commission',
        'Adair County Commissioner, District 1',
        'parent_fallback:census:1:district-1',
        'census:1',
      ),
      seat(
        'other',
        'county-commission',
        'Oklahoma County Commissioner, District 1',
        'parent_fallback:census:2:district-1',
        'census:2',
      ),
      seat(
        'assessor',
        'county-assessor',
        'Adair County Assessor',
        'tiger:county:40001',
        'census:1',
      ),
      seat('sheriff', 'sheriff', 'Adair County Sheriff', 'tiger:county:40001', 'census:1'),
      seat('clerk', 'county-clerk', 'Adair County Clerk', 'tiger:county:40001', 'census:1'),
      seat(
        'court-clerk',
        'county-row-other',
        'Adair County Court Clerk',
        'tiger:county:40001',
        'census:1',
      ),
    );
    const name = 'FOR COUNTY COMMISSIONER DISTRICT NO. 1';
    expect(resolveOffice(row(name, 'ADAIR COUNTY'), parse)).toBe('adair');
    expect(resolveOffice(row('FOR COUNTY COMMISSIONER DISTRICT 1', 'ADAIR COUNTY'), parse)).toBe(
      'adair',
    );
    expect(
      resolveOffice(
        row('FOR COUNTY COMMISSIONER DISTRICT NO. 1 (UNEXPIRED TERM)', 'ADAIR COUNTY'),
        parse,
      ),
    ).toBe('adair');
    expect(resolveOffice(row(name, 'OKLAHOMA COUNTY'), parse)).toBe('other');
    expect(resolveOffice(row(name), parse)).toBeNull();
    expect(resolveOffice(row(name, 'CITY OF ADAIR'), parse)).toBeNull();
    expect(resolveOffice(row('FOR COUNTY ASSESSOR', 'ADAIR COUNTY'), parse)).toBe('assessor');
    expect(resolveOffice(row('FOR COUNTY CLERK', 'ADAIR COUNTY'), parse)).toBe('clerk');
    expect(resolveOffice(row('FOR COURT CLERK', 'ADAIR COUNTY'), parse)).toBe('court-clerk');
    expect(
      resolveOffice(row('FOR COUNTY COURT CLERK (UNEXPIRED TERM)', 'ADAIR COUNTY'), parse),
    ).toBe('court-clerk');
    expect(resolveOffice(row('FOR COUNTY SHERIFF (UNEXPIRED TERM)', 'ADAIR COUNTY'), parse)).toBe(
      'sheriff',
    );
    expect(resolveOffice(row('FOR COUNTY ASSESSOR', 'OKLAHOMA COUNTY'), parse)).toBeNull();
  });

  it('requires both court district and numbered office and treats county associates separately', () => {
    const parse = context(
      seat(
        'one',
        'trial-judge',
        'District Judge, District 14, Office 1',
        'county_union:OK:court-district-14',
      ),
      seat(
        'twelve',
        'trial-judge',
        'District Judge, District 14, Office 12',
        'county_union:OK:court-district-14',
      ),
      seat(
        'two',
        'trial-judge',
        'District Judge, District 4, Office 2',
        'county_union:OK:court-district-4-offices-2-3',
      ),
      seat(
        'county',
        'trial-judge',
        'Alfalfa County Associate District Judge',
        'tiger:county:40003',
        'census:3',
      ),
      seat(
        'okc-judge',
        'trial-judge',
        'District Judge, District 7, Office 5',
        'tiger:county:40109',
        'census:109',
      ),
    );
    expect(resolveOffice(row('FOR DISTRICT JUDGE DISTRICT 14, OFFICE 12'), parse)).toBe('twelve');
    expect(resolveOffice(row('FOR DISTRICT JUDGE DISTRICT 14, OFFICE 4'), parse)).toBeNull();
    expect(resolveOffice(row('FOR DISTRICT JUDGE DISTRICT 4, OFFICE 2'), parse)).toBe('two');
    expect(resolveOffice(row('FOR DISTRICT JUDGE DISTRICT 7, OFFICE 5'), parse)).toBe('okc-judge');
    expect(
      resolveOffice(row('FOR DISTRICT JUDGE DISTRICT 7, OFFICE 5 (UNEXPIRED TERM)'), parse),
    ).toBe('okc-judge');
    expect(resolveOffice(row('FOR ASSOCIATE DISTRICT JUDGE ALFALFA COUNTY'), parse)).toBe('county');
    expect(
      resolveOffice(row('FOR ASSOCIATE DISTRICT JUDGE ALFALFA COUNTY (UNEXPIRED TERM)'), parse),
    ).toBe('county');
    expect(
      resolveOffice(row('FOR ASSOCIATE DISTRICT JUDGE ALFALFA COUNTY', 'ADAIR COUNTY'), parse),
    ).toBeNull();
  });

  it('requires matching city, subdivision and number and declines abbreviations for fire districts', () => {
    const parse = context(
      seat(
        'tulsa',
        'city-council',
        'Tulsa city Council, District 1',
        'ward:4075000:district-1',
        'census:4',
      ),
      seat(
        'lawton',
        'city-council',
        'Lawton city Council, Ward 2',
        'parent_fallback:census:5:ward-2',
        'census:5',
      ),
      seat('tulsa-mayor', 'mayor', 'Tulsa city Mayor', 'tiger:place:4075000', 'census:4'),
      seat(
        'tulsa-auditor',
        'city-officer',
        'Tulsa city City Auditor',
        'tiger:place:4075000',
        'census:4',
      ),
      seat(
        'edmond-council',
        'city-council',
        'Edmond city City Council',
        'tiger:place:4023200',
        'census:6',
      ),
      seat(
        'fixture-town-trustees',
        'city-council',
        'Fixture town Board of Trustees',
        'tiger:place:4099999',
        'census:7',
      ),
      seat(
        'fixture-town-clerk',
        'city-officer',
        'Fixture town Town Clerk',
        'tiger:place:4099999',
        'census:7',
      ),
    );
    const name = 'FOR COUNCIL DISTRICT 1  CITY OF TULSA';
    expect(resolveOffice(row(name, 'CITY OF TULSA'), parse)).toBe('tulsa');
    expect(resolveOffice(row('FOR MAYOR CITY OF TULSA', 'CITY OF TULSA'), parse)).toBe(
      'tulsa-mayor',
    );
    expect(resolveOffice(row('FOR CITY AUDITOR CITY OF TULSA', 'CITY OF TULSA'), parse)).toBe(
      'tulsa-auditor',
    );
    expect(resolveOffice(row('FOR CITY COUNCIL CITY OF EDMOND', 'CITY OF EDMOND'), parse)).toBe(
      'edmond-council',
    );
    expect(
      resolveOffice(row('FOR BOARD OF TRUSTEES TOWN OF FIXTURE', 'TOWN OF FIXTURE'), parse),
    ).toBe('fixture-town-trustees');
    expect(resolveOffice(row('FOR TOWN CLERK TOWN OF FIXTURE', 'TOWN OF FIXTURE'), parse)).toBe(
      'fixture-town-clerk',
    );
    expect(resolveOffice(row('FOR MAYOR CITY OF TULSA', 'CITY OF LAWTON'), parse)).toBeNull();
    expect(resolveOffice(row(name, 'CITY OF LAWTON'), parse)).toBeNull();
    expect(
      resolveOffice(
        row('FOR COUNCIL MEMBER WARD 2 (UNEXPIRED TERM)  CITY OF LAWTON', 'CITY OF LAWTON'),
        parse,
      ),
    ).toBe('lawton');
    expect(
      resolveOffice(row('FOR COUNCIL WARD 1 CITY OF TULSA', 'CITY OF TULSA'), parse),
    ).toBeNull();
    expect(
      resolveOffice(
        row('FOR BOARD MEMBER MEMBER OF THE BOARD OF DIRECTORS VERDIGRIS FIRE', 'VERDIGRIS FIRE'),
        parse,
      ),
    ).toBeNull();
  });

  it('resolves Oklahoma school board, councilmember/ward/office/commissioner, mayor, clerk-treasurer, and Le Flore contests on April/Feb/June/Aug local dates', () => {
    const parse = context(
      seat(
        'ada-school',
        'school-board',
        'Ada Public Schools Board of Education',
        'census:101',
        'census:101',
      ),
      seat(
        'wilson-carter',
        'school-board',
        'Wilson I-43 Board of Education',
        'census:102',
        'census:102',
      ),
      seat(
        'wilson-okmulgee',
        'school-board',
        'Wilson I-7 Board of Education',
        'census:103',
        'census:103',
      ),
      seat(
        'poteau-council',
        'city-council',
        'Poteau city City Council',
        'tiger:place:4060350',
        'census:173476',
      ),
      seat('poteau-mayor', 'mayor', 'Poteau city Mayor', 'tiger:place:4060350', 'census:173476'),
      seat(
        'sperry-clerk-treasurer',
        'city-officer',
        'Sperry town Town Clerk-Treasurer',
        'tiger:place:4069200',
        'census:133051',
      ),
      seat(
        'sperry-trustees',
        'city-council',
        'Sperry town Board of Trustees',
        'tiger:place:4069200',
        'census:133051',
      ),
      seat(
        'leflore-sheriff',
        'sheriff',
        'Le Flore County Sheriff',
        'tiger:county:40079',
        'census:200',
      ),
    );

    // School boards: unique match + numbered Wilson disambiguation + unnumbered Wilson refusal.
    expect(resolveOffice(row('FOR BOARD MEMBER OFFICE NO. 1', 'ADA PUBLIC SCHOOLS'), parse)).toBe(
      'ada-school',
    );
    expect(resolveOffice(row('FOR BOARD MEMBER SEAT 2', 'WILSON I-43'), parse)).toBe(
      'wilson-carter',
    );
    expect(resolveOffice(row('FOR SCHOOL BOARD MEMBER OFFICE NO. 3', 'WILSON I-7'), parse)).toBe(
      'wilson-okmulgee',
    );
    expect(
      resolveOffice(row('FOR BOARD MEMBER OFFICE NO. 1', 'WILSON PUBLIC SCHOOLS'), parse),
    ).toBeNull();

    // Whole-council city accepts councilmember/councilor/ward/office/commissioner titles.
    expect(
      resolveOffice(row('FOR COUNCILMEMBER WARD 2 CITY OF POTEAU', 'CITY OF POTEAU'), parse),
    ).toBe('poteau-council');
    expect(resolveOffice(row('FOR COUNCILOR OFFICE NO. 4', 'CITY OF POTEAU'), parse)).toBe(
      'poteau-council',
    );
    expect(resolveOffice(row('FOR CITY COMMISSIONER WARD 1', 'CITY OF POTEAU'), parse)).toBe(
      'poteau-council',
    );
    expect(resolveOffice(row('FOR MAYOR', 'CITY OF POTEAU'), parse)).toBe('poteau-mayor');
    expect(resolveOffice(row('FOR TOWN CLERK-TREASURER', 'TOWN OF SPERRY'), parse)).toBe(
      'sperry-clerk-treasurer',
    );
    expect(resolveOffice(row('FOR TRUSTEE OFFICE NO. 2', 'TOWN OF SPERRY'), parse)).toBe(
      'sperry-trustees',
    );
    // Leflore -> Le Flore County normalization.
    expect(resolveOffice(row('FOR COUNTY SHERIFF', 'LEFLORE COUNTY'), parse)).toBe(
      'leflore-sheriff',
    );

    // Local election dates (February, April, June, August) resolve via ok-sos-results in contest.ts.
    const aprilTally = {
      contestName: 'FOR BOARD MEMBER OFFICE NO. 1',
      jurisdictionText: 'ADA PUBLIC SCHOOLS',
      districtText: null,
      partyText: null,
      electionLabel: null,
      magnitude: 1,
      writeInTotal: 0,
      candidates: [{ name: 'Morgan Ellis', partyText: null, votes: 412, writeIn: false }],
    };
    for (const localDate of [
      '2026-04-07',
      '2026-02-10',
      '2025-04-01',
      '2024-06-18',
      '2024-08-27',
    ]) {
      expect(
        resolveResultContest(
          'OK',
          aprilTally,
          localDate,
          'https://results.okelections.gov/',
          parse,
          SOURCE,
        ),
        localDate,
      ).toEqual({
        officeSlug: 'ada-school',
        kind: 'general',
        party: null,
        electionKey: null,
      });
    }
    // Non-statutory odd-year November or January date still refused.
    expect(
      resolveResultContest(
        'OK',
        aprilTally,
        '2025-11-04',
        'https://results.okelections.gov/',
        parse,
        SOURCE,
      ),
    ).toBeNull();
  });
});
