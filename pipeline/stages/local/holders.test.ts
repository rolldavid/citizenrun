import { BOfficeholderSchema, BPersonSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { ConflictRowSchema } from '../../lib/conflicts.ts';
import type { LocalPositionHolder } from '../../sources/wikidata-local.ts';
import {
  PAST_HOLDER_FLOOR,
  isRecentlyEnded,
  localHolders,
  sameTenure,
  wikidataItemUrl,
} from './holders.ts';
import type { LocalHoldersInput, LocalPersonNames } from './holders.ts';
import type { LocalOffice } from './match.ts';
import type { StoredRecord } from './state.ts';

const TODAY = '2026-12-06';
const CHECKED = '2026-12-06T03:17:00.000Z';
const WIKIDATA_AT = '2026-12-06T03:20:00.000Z';
const RECORDS_URL = 'https://webapi.legistar.com/v1/fixtureville/Bodies/12/OfficeRecords';
const MAYOR = 'zz-fixtureville-mayor';
const COUNCIL = 'zz-fixtureville-city-council';

const OFFICES: readonly LocalOffice[] = [
  { slug: MAYOR, officeTypeId: 'mayor', jurisdictionKind: 'city', label: null },
  { slug: COUNCIL, officeTypeId: 'city-council', jurisdictionKind: 'city', label: null },
];

function rec(
  id: string,
  personId: string,
  title: string,
  start: string | null,
  end: string | null,
  extra: Partial<StoredRecord> = {},
): StoredRecord {
  return {
    recordId: id,
    personId,
    personName: `Fixture Member ${personId}`,
    title,
    memberType: 'Member',
    start,
    end,
    ...extra,
  };
}

function names(...ids: string[]): Map<string, LocalPersonNames> {
  return new Map(
    ids.map((id) => [
      id,
      { firstName: 'Fixture', lastName: `Member ${id}`, fullName: `Fixture Member ${id}` },
    ]),
  );
}

function wikidata(label: string, extra: Partial<LocalPositionHolder> = {}): LocalPositionHolder {
  return {
    unitFips: '9900100',
    unitKind: 'place',
    positionQid: 'Q990001',
    role: 'mayor',
    personQid: 'Q990002',
    label,
    start: '2026-01-01',
    end: null,
    reference: null,
    photoFile: 'Fixture Mayor portrait.jpg',
    ...extra,
  };
}

function input(overrides: Partial<LocalHoldersInput> = {}): LocalHoldersInput {
  return {
    client: 'fixtureville',
    records: [],
    persons: new Map(),
    offices: OFFICES,
    wikidata: [],
    today: TODAY,
    checkedAt: CHECKED,
    wikidataCheckedAt: WIKIDATA_AT,
    requestUrls: { officeRecords: RECORDS_URL },
    ...overrides,
  };
}

describe('localHolders', () => {
  it('current records give holders with since and term end', () => {
    const out = localHolders(
      input({
        records: [
          rec('1', '7', 'Councilmember', '2024-01-02', '2027-12-31'),
          rec('2', '8', 'Councilmember', '2026-01-05', null),
          rec('3', '9', 'Councilmember', '2027-01-01', null), // not started yet
          rec('4', '10', 'Councilmember', '2014-01-01', '2017-12-31'), // ended before 2018
        ],
        persons: names('7', '8'),
      }),
    );
    expect(out.officeholders.map((row) => row.source_key)).toEqual([
      `${COUNCIL}|legistar:fixtureville:7|2024-01-02`,
      `${COUNCIL}|legistar:fixtureville:8|2026-01-05`,
    ]);
    const [first, second] = out.officeholders;
    expect(first).toMatchObject({ since: '2024-01-02', until: null, term_end: '2027-12-31' });
    expect(first?.field_meta.person).toEqual({
      source_url: RECORDS_URL,
      quote: 'Fixture Member 7, Councilmember, 2024-01-02 to 2027-12-31',
      confidence: 'medium',
      checked_at: CHECKED,
    });
    expect(first?.field_meta.since?.quote).toBe(first?.field_meta.person?.quote);
    expect(first?.field_meta.term_end?.source_url).toBe(RECORDS_URL);
    expect(second).toMatchObject({ term_end: null });
    expect(second?.field_meta.term_end).toBeUndefined();
    expect(
      out.people.map((person) => [person.source_key, person.first_name, person.last_name]),
    ).toEqual([
      ['legistar:fixtureville:7', 'Fixture', 'Member 7'],
      ['legistar:fixtureville:8', 'Fixture', 'Member 8'],
    ]);
    expect(out.people[0]?.origin.datasets).toEqual(['legistar']);
    expect(out.aliases.map((alias) => alias.alias)).toEqual([
      'Fixture Member 7',
      'Fixture Member 8',
    ]);
    expect(out.counts).toMatchObject({ holders_legistar: 2, past_holders: 0 });
    for (const row of out.officeholders) expect(BOfficeholderSchema.parse(row)).toEqual(row);
    for (const row of out.people) expect(BPersonSchema.parse(row)).toEqual(row);
  });

  it('a record ended 30 days ago gives a past holder with until', () => {
    const out = localHolders(
      input({
        records: [rec('1', '7', 'Councilmember', '2024-01-02', '2026-11-06')],
        persons: names('7'),
      }),
    );
    expect(out.officeholders).toHaveLength(1);
    expect(out.officeholders[0]).toMatchObject({
      source_key: `${COUNCIL}|legistar:fixtureville:7|2024-01-02`,
      since: '2024-01-02',
      until: '2026-11-06',
      term_end: null,
    });
    expect(Object.keys(out.officeholders[0]?.field_meta ?? {}).sort()).toEqual(['person', 'since']);
    expect(out.counts).toMatchObject({ holders_legistar: 0, past_holders: 1 });
  });

  it('Legistar and Wikidata agreeing give one high holder with both URLs', () => {
    const out = localHolders(
      input({
        records: [rec('1', '3', 'Mayor', '2026-01-01', '2029-12-31')],
        persons: new Map([
          ['3', { firstName: 'Fixture', lastName: 'Mayor', fullName: 'Fixture Q. Mayor' }],
        ]),
        wikidata: [{ officeKey: MAYOR, holder: wikidata('Fixture Mayor') }],
      }),
    );
    expect(out.officeholders).toHaveLength(1);
    const [holder] = out.officeholders;
    expect(holder?.person_key).toBe('legistar:fixtureville:3');
    expect(holder?.field_meta.person).toMatchObject({
      source_url: RECORDS_URL,
      confidence: 'high',
      second_source_url: wikidataItemUrl('Q990002'),
    });
    expect(holder?.field_meta.person?.conflict).toBeUndefined();
    expect(out.conflicts).toEqual([]);
    expect(out.photos).toEqual([
      {
        personKey: 'legistar:fixtureville:3',
        personQid: 'Q990002',
        photoFile: 'Fixture Mayor portrait.jpg',
      },
    ]);
    expect(out.counts).toMatchObject({ holders_both: 1, holders_wikidata: 0, holder_conflict: 0 });
  });

  it('disagreeing keep the Legistar holder at medium with the Wikidata name in field_meta.person.conflict and a conflicts row', () => {
    const out = localHolders(
      input({
        records: [rec('1', '3', 'Mayor', '2026-01-01', '2029-12-31')],
        persons: names('3'),
        wikidata: [{ officeKey: MAYOR, holder: wikidata('Fixture Former Mayor') }],
      }),
    );
    expect(out.officeholders).toHaveLength(1);
    const [holder] = out.officeholders;
    expect(holder?.person_key).toBe('legistar:fixtureville:3');
    expect(holder?.field_meta.person).toMatchObject({
      confidence: 'medium',
      conflict: [
        {
          value: 'Fixture Former Mayor',
          source_url: wikidataItemUrl('Q990002'),
          quote: null,
          checked_at: WIKIDATA_AT,
        },
      ],
    });
    expect(holder?.field_meta.person?.second_source_url).toBeUndefined();
    expect(out.conflicts).toEqual([
      {
        table: 'officeholders',
        row_key: holder?.source_key,
        field: 'person',
        chosen: { value: 'legistar:fixtureville:3', source_url: RECORDS_URL, checked_at: CHECKED },
        others: [
          {
            value: 'wikidata:Q990002',
            source_url: wikidataItemUrl('Q990002'),
            quote: null,
            checked_at: WIKIDATA_AT,
          },
        ],
      },
    ]);
    // The row names person keys only, which the conflicts file accepts.
    expect(ConflictRowSchema.safeParse(out.conflicts[0]).success).toBe(true);
    expect(out.review).toEqual([
      expect.objectContaining({
        legistar_name: 'Fixture Member 3',
        wikidata_label: 'Fixture Former Mayor',
      }),
    ]);
    expect(out.photos).toEqual([]);
    expect(out.counts).toMatchObject({ holder_conflict: 1, holders_both: 0 });
  });

  it('Wikidata alone gives a medium holder', () => {
    const out = localHolders(
      input({
        client: null,
        requestUrls: { officeRecords: null },
        wikidata: [{ officeKey: MAYOR, holder: wikidata('Fixture Mayor') }],
      }),
    );
    expect(
      out.people.map((person) => [person.source_key, person.name, person.origin.datasets]),
    ).toEqual([['wikidata:Q990002', 'Fixture Mayor', ['wikidata']]]);
    expect(out.officeholders).toEqual([
      expect.objectContaining({
        source_key: `${MAYOR}|wikidata:Q990002|2026-01-01`,
        since: '2026-01-01',
        term_end: null,
      }),
    ]);
    expect(out.officeholders[0]?.field_meta.person).toMatchObject({
      source_url: wikidataItemUrl('Q990002'),
      confidence: 'medium',
      checked_at: WIKIDATA_AT,
    });
    expect(out.photos).toEqual([
      {
        personKey: 'wikidata:Q990002',
        personQid: 'Q990002',
        photoFile: 'Fixture Mayor portrait.jpg',
      },
    ]);
    expect(out.counts).toMatchObject({ holders_wikidata: 1, holders_legistar: 0 });
  });

  it('vacant, clerk and unmatched records give no holder', () => {
    const wards: readonly LocalOffice[] = [
      {
        slug: 'zz-fixtureville-city-council-ward-1',
        officeTypeId: 'city-council',
        jurisdictionKind: 'city',
        label: 'ward-1',
      },
      {
        slug: 'zz-fixtureville-city-council-ward-2',
        officeTypeId: 'city-council',
        jurisdictionKind: 'city',
        label: 'ward-2',
      },
    ];
    const out = localHolders(
      input({
        offices: wards,
        records: [
          rec('1', '90', 'Alderperson, Ward 2', '2026-11-25', '2027-04-30', {
            personName: 'Vacant',
          }),
          rec('2', '91', 'City Clerk', '2020-01-01', null, { memberType: 'Clerk' }),
          rec('3', '92', 'Council President', '2025-01-01', null),
          rec('4', '93', 'Alderperson, Ward 1', '2025-01-01', null),
        ],
        persons: names('93'),
      }),
    );
    expect(out.vacancies).toEqual([
      {
        office_key: 'zz-fixtureville-city-council-ward-2',
        seat_label: 'Ward 2',
        start: '2026-11-25',
        end: '2027-04-30',
        source_url: RECORDS_URL,
        checked_at: CHECKED,
      },
    ]);
    expect(out.officeholders.map((row) => [row.office_key, row.seat_label])).toEqual([
      ['zz-fixtureville-city-council-ward-1', 'Ward 1'],
    ]);
    expect(out.counts).toMatchObject({ vacancy_statements: 1, non_member: 1, seat_unknown: 1 });
  });

  it('no contact field reaches any output', () => {
    // Built at run time, so no address-like string sits in the repository.
    const email = ['member7', 'fixtureville.example'].join('@');
    // Made-up inputs carrying contact fields the readers never pass on.
    const records = [
      {
        ...rec('1', '7', 'Mayor', '2026-01-01', null),
        OfficeRecordEmail: email,
      } as StoredRecord,
    ];
    const persons = new Map([
      [
        '7',
        {
          ...names('7').get('7'),
          PersonEmail: email,
          PersonPhone: '555-0100',
        } as LocalPersonNames,
      ],
    ]);
    const out = localHolders(
      input({
        records,
        persons,
        wikidata: [{ officeKey: MAYOR, holder: wikidata('Fixture Member 7') }],
      }),
    );
    expect(out.officeholders).toHaveLength(1);
    const text = JSON.stringify(out);
    expect(text).not.toContain('@');
    expect(text).not.toContain('555-0100');
  });
});

describe('localHolders history since 2018 (D-1024)', () => {
  it('a record ended in 2018-06 gives a past holder and one ended in 2017-12 does not', () => {
    expect(PAST_HOLDER_FLOOR).toBe('2018-01-01');
    const out = localHolders(
      input({
        records: [
          rec('1', '7', 'Councilmember', '2014-01-06', '2018-06-30'),
          rec('2', '8', 'Councilmember', '2014-01-06', '2017-12-31'),
          rec('3', '9', 'Councilmember', '2016-01-04', '2018-01-01'), // on the floor
          // a past record still matches only today's offices: this city has no mayor office today
          rec('4', '10', 'Mayor', '2016-01-04', '2019-12-31'),
        ],
        offices: OFFICES.filter((office) => office.slug === COUNCIL),
        persons: names('7', '8', '9', '10'),
      }),
    );
    expect(out.officeholders.map((row) => [row.source_key, row.since, row.until])).toEqual([
      [`${COUNCIL}|legistar:fixtureville:7|2014-01-06`, '2014-01-06', '2018-06-30'],
      [`${COUNCIL}|legistar:fixtureville:9|2016-01-04`, '2016-01-04', '2018-01-01'],
    ]);
    expect(out.people.map((person) => person.source_key)).toEqual([
      'legistar:fixtureville:7',
      'legistar:fixtureville:9',
    ]);
    expect(out.counts).toMatchObject({ past_holders: 2, holders_legistar: 0 });
    expect(isRecentlyEnded({ end: '2018-06-30' }, TODAY)).toBe(true);
    expect(isRecentlyEnded({ end: '2017-12-31' }, TODAY)).toBe(false);
    expect(isRecentlyEnded({ end: TODAY }, TODAY)).toBe(false);
    expect(isRecentlyEnded({ end: null }, TODAY)).toBe(false);
  });

  it('a past Wikidata mayor alone gives a past holder citing the item and its reference', () => {
    const past = wikidata('Fixture Former Mayor', {
      personQid: 'Q990003',
      start: '2018-01-02',
      end: '2022-01-03',
      reference: 'https://www.example.gov/fixtureville-mayors',
      photoFile: null,
    });
    const out = localHolders(
      input({
        client: null,
        requestUrls: { officeRecords: null },
        wikidata: [
          { officeKey: MAYOR, holder: wikidata('Fixture Mayor') },
          { officeKey: MAYOR, holder: past },
        ],
      }),
    );
    expect(out.officeholders.map((row) => [row.source_key, row.since, row.until])).toEqual([
      [`${MAYOR}|wikidata:Q990002|2026-01-01`, '2026-01-01', null],
      [`${MAYOR}|wikidata:Q990003|2018-01-02`, '2018-01-02', '2022-01-03'],
    ]);
    const quote =
      'Q990003 Fixture Former Mayor: position held Q990001, start time 2018-01-02, ' +
      'end time 2022-01-03, reference https://www.example.gov/fixtureville-mayors';
    const row = out.officeholders[1];
    expect(row?.field_meta.person).toEqual({
      source_url: wikidataItemUrl('Q990003'),
      quote,
      confidence: 'medium',
      checked_at: WIKIDATA_AT,
    });
    expect(row?.field_meta.since).toEqual(row?.field_meta.person);
    expect(row?.term_end).toBeNull();
    expect(out.people.map((person) => person.source_key)).toEqual([
      'wikidata:Q990002',
      'wikidata:Q990003',
    ]);
    // a past holder is no current one: no conflict with the current holder and no photo request
    expect(out.conflicts).toEqual([]);
    expect(out.photos.map((photo) => photo.personKey)).toEqual(['wikidata:Q990002']);
    expect(out.counts).toMatchObject({ holders_wikidata: 1, past_holders_wikidata: 1 });
    for (const officeholder of out.officeholders) {
      expect(BOfficeholderSchema.parse(officeholder)).toEqual(officeholder);
    }
  });

  it('a past Wikidata holding that has not ended by today, or has no start, gives no row', () => {
    const out = localHolders(
      input({
        client: null,
        requestUrls: { officeRecords: null },
        wikidata: [
          {
            officeKey: MAYOR,
            holder: wikidata('Fixture Mayor', { start: '2022-01-03', end: TODAY }),
          },
          {
            officeKey: MAYOR,
            holder: wikidata('Fixture Former Mayor', { start: null, end: '2021-12-31' }),
          },
        ],
      }),
    );
    expect(out.officeholders).toEqual([]);
    expect(out.people).toEqual([]);
  });

  it('a past Wikidata holding that agrees with a past Legistar record raises it to high', () => {
    const out = localHolders(
      input({
        records: [rec('1', '3', 'Mayor', '2018-01-01', '2021-12-31')],
        persons: new Map([
          ['3', { firstName: 'Fixture', lastName: 'Mayor', fullName: 'Fixture Q. Mayor' }],
        ]),
        wikidata: [
          {
            officeKey: MAYOR,
            holder: wikidata('Fixture Mayor', { start: '2018-01-02', end: '2022-01-03' }),
          },
        ],
      }),
    );
    expect(out.officeholders).toHaveLength(1);
    expect(out.officeholders[0]).toMatchObject({
      person_key: 'legistar:fixtureville:3',
      until: '2021-12-31',
    });
    expect(out.officeholders[0]?.field_meta.person).toMatchObject({
      source_url: RECORDS_URL,
      confidence: 'high',
      second_source_url: wikidataItemUrl('Q990002'),
    });
    expect(out.counts).toMatchObject({ past_holders: 1, past_holders_both: 1 });
  });

  it('a past Wikidata holding naming someone else keeps the Legistar holder and records the conflict', () => {
    const out = localHolders(
      input({
        records: [rec('1', '3', 'Mayor', '2018-01-01', '2021-12-31')],
        persons: names('3'),
        wikidata: [
          {
            officeKey: MAYOR,
            holder: wikidata('Fixture Other Mayor', { start: '2018-01-02', end: '2022-01-03' }),
          },
        ],
      }),
    );
    expect(out.officeholders.map((row) => row.person_key)).toEqual(['legistar:fixtureville:3']);
    const [holder] = out.officeholders;
    expect(holder?.field_meta.person).toMatchObject({
      confidence: 'medium',
      conflict: [
        expect.objectContaining({
          value: 'Fixture Other Mayor',
          source_url: wikidataItemUrl('Q990002'),
          checked_at: WIKIDATA_AT,
        }),
      ],
    });
    expect(out.conflicts).toHaveLength(1);
    expect(ConflictRowSchema.safeParse(out.conflicts[0]).success).toBe(true);
    expect(out.review).toEqual([
      expect.objectContaining({ wikidata_label: 'Fixture Other Mayor' }),
    ]);
    expect(out.counts).toMatchObject({ past_holder_conflict: 1, past_holders_wikidata: 0 });
  });

  it('a predecessor whose dates only touch the Legistar holder is a past holder, not a conflict', () => {
    const out = localHolders(
      input({
        records: [rec('1', '3', 'Mayor', '2022-01-03', '2025-12-31')],
        persons: names('3'),
        wikidata: [
          {
            officeKey: MAYOR,
            holder: wikidata('Fixture Former Mayor', { start: '2018-01-02', end: '2022-01-03' }),
          },
        ],
      }),
    );
    expect(out.conflicts).toEqual([]);
    expect(out.officeholders.map((row) => [row.person_key, row.until])).toEqual([
      ['legistar:fixtureville:3', '2025-12-31'],
      ['wikidata:Q990002', '2022-01-03'],
    ]);
    expect(
      sameTenure(
        { since: '2018-01-02', until: '2022-01-03' },
        { since: '2022-01-03', until: '2025-12-31' },
      ),
    ).toBe(false);
    expect(
      sameTenure(
        { since: '2018-01-02', until: '2022-01-03' },
        { since: '2018-01-01', until: '2021-12-31' },
      ),
    ).toBe(true);
  });

  it('gives a rescued multi-holder Wikidata mayor low confidence and never overrides an official list', () => {
    const emptySeat = localHolders(
      input({
        records: [],
        persons: new Map(),
        wikidata: [
          {
            officeKey: MAYOR,
            holder: wikidata('Fixture Recent Mayor', {
              start: '2026-12-14',
              lowConfidence: true,
            }),
          },
        ],
      }),
    );
    expect(emptySeat.officeholders).toHaveLength(1);
    expect(emptySeat.officeholders[0]?.field_meta.person?.confidence).toBe('low');
    expect(emptySeat.officeholders[0]?.field_meta.since?.confidence).toBe('low');

    const withList = localHolders(
      input({
        records: [rec('1', '3', 'Mayor', '2024-01-01', null)],
        persons: names('3'),
        wikidata: [
          {
            officeKey: MAYOR,
            holder: wikidata('Fixture Different Mayor', {
              start: '2026-12-14',
              lowConfidence: true,
            }),
          },
        ],
      }),
    );
    expect(withList.officeholders.map((row) => row.person_key)).toEqual([
      'legistar:fixtureville:3',
    ]);
    expect(withList.officeholders[0]?.field_meta.person?.confidence).toBe('medium');
    expect(withList.officeholders[0]?.field_meta.person?.conflict).toBeUndefined();
    expect(withList.conflicts).toEqual([]);
  });
});
