import { BOfficeholderSchema, BPersonSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { ConflictRowSchema } from '../../lib/conflicts.ts';
import type { LocalPositionHolder } from '../../sources/wikidata-local.ts';
import { localHolders, wikidataItemUrl } from './holders.ts';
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
          rec('4', '10', 'Councilmember', '2020-01-01', '2023-12-31'), // ended long ago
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
    // The row names person keys only; until conflicts.ts accepts them, the stage counts it refused.
    expect(ConflictRowSchema.safeParse(out.conflicts[0]).success).toBe(false);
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
