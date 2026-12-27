import { describe, expect, it } from 'vitest';
import { TX_TCEQ_WATER_REPORTS } from '../../sources/state-local-rosters/tx-tceq-water-reports.ts';
import { TX_DISTRICT_DIRECTORIES } from '../../sources/state-local-rosters/tx-district-directories.ts';
import {
  TX_CENSUS_DISTRICT_SITES,
  TX_WILLIAMSON_DISTRICTS,
} from '../../sources/state-local-rosters/tx-county-tax-districts.ts';
import { districtHoldings, mergeRosterHolders } from '../s09-local.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { SdLink } from '../../sources/sd-rosters.ts';

function holding(
  overrides: Partial<RosterHolding> & Pick<RosterHolding, 'officeKey' | 'name'>,
): RosterHolding {
  const parts = overrides.name.split(' ');
  return {
    kind: 'body_page',
    first: parts[0] ?? null,
    middle: null,
    last: parts[parts.length - 1] ?? null,
    suffix: null,
    seatLabel: null,
    since: null,
    termEnd: '2028-05-06',
    website: null,
    sinceProof: null,
    termEndProof: {
      source_url: 'https://example-district.org/board',
      quote: `${overrides.name} | Term May 2028`,
      confidence: 'medium',
      checked_at: '2026-12-20T00:00:00.000Z',
    },
    proof: {
      source_url: 'https://example-district.org/board',
      quote: `${overrides.name} | Board of Directors`,
      confidence: 'medium',
      checked_at: '2026-12-20T00:00:00.000Z',
    },
    ...overrides,
  };
}

describe('TX/CO special-district precedence and month-term guards', () => {
  it('NEVER lets a state TCEQ report or county tax list overwrite a full district own official page', () => {
    const officeKey = 'tx-example-mud-1-director';
    const ownPageHoldings: RosterHolding[] = [
      holding({ officeKey, name: 'Jordan Alvarez', kind: 'body_page' }),
      holding({ officeKey, name: 'Morgan Reid', kind: 'body_page' }),
      holding({ officeKey, name: 'Casey Lane', kind: 'body_page' }),
    ];
    const tceqReportHoldings: RosterHolding[] = [
      holding({
        officeKey,
        name: 'Stale Report Person',
        kind: 'directory',
        directory: TX_TCEQ_WATER_REPORTS.key,
        proof: {
          source_url: 'https://www14.tceq.texas.gov/iwud/reports/index.cfm?districtnumber=12345',
          quote: 'EXAMPLE MUD 1 | Stale Report Person',
          confidence: 'medium',
          checked_at: '2026-12-26T00:00:00.000Z',
        },
      }),
    ];
    const countyListHoldings: RosterHolding[] = [
      holding({
        officeKey,
        name: 'County List Person',
        kind: 'directory',
        directory: TX_WILLIAMSON_DISTRICTS.key,
        proof: {
          source_url: 'https://tax.wilcotx.gov/Portals/0/2026.pdf',
          quote: 'EXAMPLE MUD 1 | County List Person',
          confidence: 'medium',
          checked_at: '2026-12-26T00:00:00.000Z',
        },
      }),
    ];

    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      derived: [],
      holdings: [...tceqReportHoldings, ...countyListHoldings, ...ownPageHoldings],
      seats: new Map([[officeKey, 3]]),
    });

    const seatedNames = merged.officeholders
      .map((h) => merged.people.find((p) => p.source_key === h.person_key)?.name)
      .sort();
    expect(seatedNames).toEqual(['Casey Lane', 'Jordan Alvarez', 'Morgan Reid']);
    expect(merged.counts['roster_fallback_superseded']).toBe(2);
  });

  it('lets TCEQ state report fill open seats instead of dropping a 5-member board to 1 when another list has a partial roster', () => {
    const officeKey = 'tx-partial-mud-5-director';
    const reportNames = [
      'Alice Mercer',
      'Brian Holloway',
      'Carla Bennett',
      'David Foster',
      'Elena Morales',
    ];
    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      derived: [],
      holdings: [
        holding({ officeKey, name: 'Other Page Name', kind: 'body_page' }),
        ...reportNames.map((name) =>
          holding({
            officeKey,
            name,
            kind: 'directory',
            directory: TX_TCEQ_WATER_REPORTS.key,
            proof: {
              source_url: 'https://www14.tceq.texas.gov/iwud/reports/index.cfm?districtnumber=999',
              quote: `PARTIAL MUD 5 | ${name}`,
              confidence: 'medium',
              checked_at: '2026-12-26T00:00:00.000Z',
            },
          }),
        ),
      ],
      seats: new Map([[officeKey, 5]]),
    });

    expect(merged.officeholders).toHaveLength(5);
    expect(merged.counts['roster_fallback_superseded']).toBe(1);
  });

  it('allows TCEQ state report to fill an open board that no other source names, and protects full Census own-site boards', () => {
    const openOffice = 'tx-open-mud-9-director';
    const censusSiteOffice = 'tx-bridgestone-mud-director';
    const merged = mergeRosterHolders({
      people: [],
      officeholders: [],
      derived: [],
      holdings: [
        holding({
          officeKey: openOffice,
          name: 'Avery Brooks',
          kind: 'directory',
          directory: TX_TCEQ_WATER_REPORTS.key,
        }),
        holding({
          officeKey: censusSiteOffice,
          name: 'Riley Wilson',
          kind: 'directory',
          directory: TX_CENSUS_DISTRICT_SITES.key,
        }),
        holding({
          officeKey: censusSiteOffice,
          name: 'Other Report Name',
          kind: 'directory',
          directory: TX_TCEQ_WATER_REPORTS.key,
        }),
      ],
      seats: new Map([
        [openOffice, 5],
        [censusSiteOffice, 1],
      ]),
    });

    const byOffice = new Map<string, string[]>();
    for (const row of merged.officeholders) {
      const name = merged.people.find((p) => p.source_key === row.person_key)?.name ?? '';
      byOffice.set(row.office_key, [...(byOffice.get(row.office_key) ?? []), name]);
    }
    expect(byOffice.get(openOffice)).toEqual(['Avery Brooks']);
    expect(byOffice.get(censusSiteOffice)).toEqual(['Riley Wilson']);
    expect(TX_DISTRICT_DIRECTORIES.key).toBe('tx-district-directory');
  });

  it('resolves Texas even-year May/November month-only term ends in districtHoldings', () => {
    const link: SdLink = {
      unitKey: 'census:218506',
      officeSlug: 'tx-fort-bend-county-mud-151-director',
      seatLabel: null,
      holder: {
        source: 'tx-district-directory',
        state: 'TX',
        district_id: '151',
        district_name: 'Fort Bend County MUD 151',
        full_name: 'Jordan Alvarez',
        first_name: 'Jordan',
        middle_name: null,
        last_name: 'Alvarez',
        suffix: null,
        title: 'President',
        seat: null,
        term_start: null,
        term_end: '2028-05',
        selection: 'elected',
        report_year: 2026,
        as_of: '2026-11-10',
        source_url: 'https://districtdirectory.org/fort-bend-mud-151/',
        quote: 'Fort Bend County MUD 151 | Jordan Alvarez | May 2028',
        read_on: '2026-12-26',
      },
    };
    const out = districtHoldings([link], '2026-12-26T00:00:00.000Z');
    expect(out).toHaveLength(1);
    expect(out[0]?.termEnd).toBe('2028-05-06');
  });
});
