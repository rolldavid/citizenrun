import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { ContestOffice, ParseContext } from '../../../filings/types.ts';
import { SOURCE as alSource } from '../al.ts';
import { resolveResultContest } from '../contest.ts';
import type { InventoryResolveContext } from '../contest.ts';
import { resolveOffice } from './al.ts';

const DIR = join(import.meta.dirname, '../../__fixtures__/state-results-3/al');
const URL_OF = 'https://www.sos.alabama.gov/sites/default/files/election-2024/2024-General.zip';
const EMPTY_INVENTORY: InventoryResolveContext = { rules: [], units: [], offices: [] };

const OFFICES: readonly ContestOffice[] = [
  {
    slug: 'al-us-senator-class-2',
    title: 'U.S. Senator, Class 2',
    jurisdictionKey: 'state:AL',
    districtKey: 'tiger:state:01',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'al-us-senator-class-3',
    title: 'U.S. Senator, Class 3',
    jurisdictionKey: 'state:AL',
    districtKey: 'tiger:state:01',
    officeTypeId: 'us-senate',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'al-us-house-6',
    title: 'U.S. Representative, Congressional District 6',
    jurisdictionKey: 'state:AL',
    districtKey: 'tiger:cd:0106',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'al-us-house-7',
    title: 'U.S. Representative, Congressional District 7',
    jurisdictionKey: 'state:AL',
    districtKey: 'tiger:cd:0107',
    officeTypeId: 'us-house',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'al-psc-president',
    title: 'President, Public Service Commission',
    jurisdictionKey: 'state:AL',
    districtKey: 'tiger:state:01',
    officeTypeId: 'utility-commission',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'al-chief-justice',
    title: 'Chief Justice of the Supreme Court of Alabama',
    jurisdictionKey: 'state:AL',
    districtKey: 'tiger:state:01',
    officeTypeId: 'state-appellate-judge',
    seats: 1,
    placeholder: false,
  },
  {
    slug: 'al-associate-justice',
    title: 'Associate Justice of the Supreme Court of Alabama',
    jurisdictionKey: 'state:AL',
    districtKey: 'tiger:state:01',
    officeTypeId: 'state-appellate-judge',
    seats: 8,
    placeholder: false,
  },
];

const PARSE: ParseContext = {
  state: 'AL',
  today: '2026-12-21',
  checkedAt: '2026-12-21T00:00:00Z',
  jurisdictions: [],
  districts: [],
  offices: [...OFFICES],
  elections: [],
  tracks: [],
  officeholders: [],
};

describe('Alabama results contest map', () => {
  it('places measured 2024 general and 2020 primary runoff federal and statewide contests', async () => {
    const general = await alSource.parse(
      new Uint8Array(readFileSync(join(DIR, '2024-General-Precinct-Level-Results.zip'))),
      '2024-11-05',
    );
    const find = (list: typeof general, name: string, party: string | null = null) => {
      const tally = list.find((t) => t.contestName === name && t.partyText === party);
      if (tally === undefined) throw new Error(`missing tally ${name} ${party ?? ''}`);
      return tally;
    };

    expect(
      resolveResultContest(
        'AL',
        find(general, 'UNITED STATES REPRESENTATIVE, 6TH CONGRESSIONAL DISTRICT'),
        '2024-11-05',
        URL_OF,
        PARSE,
        alSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({ officeSlug: 'al-us-house-6', kind: 'general', party: null, electionKey: null });
    expect(
      resolveResultContest(
        'AL',
        find(general, 'UNITED STATES REPRESENTATIVE, 7TH CONGRESSIONAL DISTRICT'),
        '2024-11-05',
        URL_OF,
        PARSE,
        alSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({ officeSlug: 'al-us-house-7', kind: 'general', party: null, electionKey: null });
    expect(
      resolveResultContest(
        'AL',
        find(general, 'PRESIDENT, PUBLIC SERVICE COMMISSION'),
        '2024-11-05',
        URL_OF,
        PARSE,
        alSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({ officeSlug: 'al-psc-president', kind: 'general', party: null, electionKey: null });
    expect(
      resolveResultContest(
        'AL',
        find(general, 'CHIEF JUSTICE OF THE SUPREME COURT'),
        '2024-11-05',
        URL_OF,
        PARSE,
        alSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({ officeSlug: 'al-chief-justice', kind: 'general', party: null, electionKey: null });
    // Multi-seat Associate Justice places are never collapsed onto the multi-seat template office.
    expect(
      resolveResultContest(
        'AL',
        find(general, 'ASSOCIATE JUSTICE OF THE SUPREME COURT, PLACE 1'),
        '2024-11-05',
        URL_OF,
        PARSE,
        alSource,
        EMPTY_INVENTORY,
      ),
    ).toBeNull();

    const runoff = await alSource.parse(
      new Uint8Array(readFileSync(join(DIR, '2020-Primary-Runoff-Precinct-Results.zip'))),
      '2020-07-14',
    );
    expect(
      resolveResultContest(
        'AL',
        find(runoff, 'UNITED STATES SENATOR', 'REP'),
        '2020-07-14',
        URL_OF,
        PARSE,
        alSource,
        EMPTY_INVENTORY,
      ),
    ).toEqual({
      officeSlug: 'al-us-senator-class-2',
      kind: 'primary_runoff',
      party: 'republican',
      electionKey: null,
    });
    // Pre-2024 congressional districts (before the court-ordered remedial map) are refused.
    expect(
      resolveResultContest(
        'AL',
        find(runoff, 'UNITED STATES REPRESENTATIVE, 1ST CONGRESSIONAL DISTRICT', 'DEM'),
        '2020-07-14',
        URL_OF,
        PARSE,
        alSource,
        EMPTY_INVENTORY,
      ),
    ).toBeNull();
  });

  it('rejects pre-2024 U.S. House dates and invalid ordinals', () => {
    const baseRow = {
      name: 'Fixture',
      first_name: null,
      middle_name: null,
      last_name: null,
      suffix: null,
      office_text: 'UNITED STATES REPRESENTATIVE, 6TH CONGRESSIONAL DISTRICT',
      district_text: null,
      jurisdiction_text: null,
      party: null,
      filed_on: null,
      status: 'filed' as const,
      election_date: '2022-11-08',
      source_url: URL_OF,
    };
    expect(resolveOffice(baseRow, PARSE)).toBeNull();
    expect(
      resolveOffice(
        {
          ...baseRow,
          election_date: '2024-11-05',
          office_text: 'UNITED STATES REPRESENTATIVE, 6ND CONGRESSIONAL DISTRICT',
        },
        PARSE,
      ),
    ).toBeNull();
  });
});
