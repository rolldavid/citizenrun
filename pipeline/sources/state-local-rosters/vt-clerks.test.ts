import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { writeXlsx } from '../../lib/xlsx.ts';
import type { RunContext } from '../../lib/runner.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import {
  VT_CLERKS_TREASURERS,
  VT_TOWN_CLERKS_URL,
  VT_TOWN_TREASURERS_URL,
  parseVtMunicipality,
  parseVtWorkbook,
  readVtClerksTreasurers,
  vtClerkTreasurerTitle,
} from './vt-clerks.ts';

const HEADERS = [
  'County',
  'Town Name',
  'Title',
  'First Name',
  'Last Name',
  'Email',
  'Phone Number',
  'Office Address',
];

async function makeWorkbook(rows: readonly (readonly (string | number | null)[])[]) {
  return writeXlsx([
    {
      name: 'Sheet1',
      rows: [
        ["Vermont Town Clerks' Contact Information"],
        ['Vermont Secretary of State - Elections Division'],
        ['Last Updated: June 12, 2026'],
        ['Accessibility notice'],
        HEADERS,
        ...rows,
      ],
    },
  ]);
}

describe('vt-clerks', () => {
  it('normalizes Vermont municipalities and canonical titles', () => {
    expect(parseVtMunicipality('Addison', 'Town Clerk')).toEqual({
      name: 'Addison town',
      kind: 'township',
    });
    expect(parseVtMunicipality('Saint Albans City', 'City Clerk')).toEqual({
      name: 'St. Albans city',
      kind: 'city',
    });
    expect(parseVtMunicipality('Saint Albans Town', 'Town Clerk')).toEqual({
      name: 'St. Albans town',
      kind: 'township',
    });
    expect(parseVtMunicipality('Rutland City', 'Treasurer')).toEqual({
      name: 'Rutland city',
      kind: 'city',
    });

    expect(vtClerkTreasurerTitle('Addison town', 'Town Clerk')).toBe('Town clerk, Addison town');
    expect(vtClerkTreasurerTitle('Addison town', 'Town Treasurer')).toBe(
      'Town treasurer, Addison town',
    );
    expect(vtClerkTreasurerTitle('Rutland city', 'City Treasurer')).toBe(
      'City Treasurer, Rutland city',
    );
    expect(vtClerkTreasurerTitle('Burlington city', 'City Clerk')).toBeNull();
  });

  it('parses clerk and treasurer workbooks while discarding contact columns and N/A notes', async () => {
    const clerkBytes = await makeWorkbook([
      [
        'Addison',
        'Addison',
        'Town Clerk',
        'Morgan',
        'Alder',
        'clerk@addisonvt.gov',
        '(802) 555-0100',
        '65 Route 17 W',
      ],
      [
        'Franklin',
        'Saint Albans Town',
        'Town Clerk',
        'Avery',
        'Bouchard',
        'clerk@stalbans.gov',
        '(802) 555-0101',
        '579 Lake Rd',
      ],
      [
        'Washington',
        'Berlin',
        'Interim Town Clerk',
        'Casey',
        'Stone',
        'interim@berlinvt.gov',
        '(802) 555-0102',
        '108 Shed Rd',
      ],
    ]);

    const parsedClerks = await parseVtWorkbook(clerkBytes, 'clerk', {
      sourceUrl: VT_TOWN_CLERKS_URL,
      readOn: '2026-12-22',
    });
    expect(parsedClerks).not.toBeNull();
    expect(parsedClerks?.rows).toHaveLength(2);
    expect(parsedClerks?.droppedContact).toBe(0);
    expect(parsedClerks?.rows[0]).toMatchObject({
      directory: VT_CLERKS_TREASURERS.key,
      unit: { state: 'VT', name: 'Addison town', kind: 'township', county: 'Addison' },
      officeTitle: 'Town Clerk',
      holder: { full: 'Morgan Alder', first: 'Morgan', last: 'Alder' },
      asOf: '2026-06-12',
    });
    expect(parsedClerks?.rows[0]?.quote).not.toContain('clerk@addisonvt.gov');
    expect(parsedClerks?.rows[0]?.quote).not.toContain('802');

    const treasBytes = await makeWorkbook([
      [
        'Rutland',
        'Rutland City',
        'Treasurer',
        'Jordan',
        'Mercer',
        'treasurer@rutlandcity.org',
        '(802) 555-0110',
        '52 Washington St',
      ],
      [
        'Orleans',
        'Albany',
        'Note: Contact Town Clerk for more information',
        'N/A',
        'N/A',
        '',
        '',
        '',
      ],
    ]);

    const parsedTreas = await parseVtWorkbook(treasBytes, 'treasurer', {
      sourceUrl: VT_TOWN_TREASURERS_URL,
      readOn: '2026-12-22',
    });
    expect(parsedTreas?.rows).toHaveLength(1);
    expect(parsedTreas?.rows[0]).toMatchObject({
      unit: { state: 'VT', name: 'Rutland city', kind: 'city', county: 'Rutland' },
      officeTitle: 'City Treasurer',
      holder: { full: 'Jordan Mercer', first: 'Jordan', last: 'Mercer' },
    });
  });

  it('streams both workbooks in memory via transientStream', async () => {
    const clerkBytes = await makeWorkbook([
      ['Addison', 'Addison', 'Town Clerk', 'Morgan', 'Alder', '', '', ''],
    ]);
    const treasBytes = await makeWorkbook([
      ['Addison', 'Addison', 'Treasurer', 'Taylor', 'Brooks', '', '', ''],
    ]);

    const fetcher: Pick<Fetcher, 'stream'> = {
      async stream(request, consumer) {
        expect(request.transientStream).toBe(true);
        const payload = request.url === VT_TOWN_CLERKS_URL ? clerkBytes : treasBytes;
        await consumer(Readable.from([payload]), {
          status: 200,
          contentType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          etag: null,
          lastModified: null,
          contentRange: null,
          contentLength: payload.length,
        });
        return {
          kind: 'streamed',
          finalUrl: request.url,
          status: 200,
          bytes: payload.length,
          aborted: false,
        };
      },
    };

    const ctx = { today: '2026-12-22', fetcher } as unknown as RunContext;
    const result = await readVtClerksTreasurers(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind === 'ok') {
      expect(result.counts).toMatchObject({ documents: 2, rows: 2, holders: 2, droppedContact: 0 });
    }
  });
});
