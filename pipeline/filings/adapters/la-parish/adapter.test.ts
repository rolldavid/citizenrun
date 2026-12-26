import { BFilingSchema, filingRowLooksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { buildFilingRows } from '../../run.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { FilingFetchError, FilingFormatError } from '../../types.ts';
import type { ParseContext, RawPart } from '../../types.ts';
import type { Fetcher, FetchRequest, FetchResult } from '../../../lib/fetch/types.ts';
import {
  LA_PARISH_EXPORT_URL,
  LA_PARISH_IDS,
  LA_PARISH_INQUIRY_URL,
  LA_PARISH_NAMES,
  LA_PARISH_RAW_COLUMNS,
  LA_PARISH_SOURCE_ID,
  LA_PARISH_STRIPPED_COLUMNS,
  combineLaParishParts,
  createLaParish,
  filterLaElectionsInRange,
  laParish,
  laParishJurisdiction,
  laParishName,
  laParishPartUrl,
  parseLaElectionOptions,
  parseLaParishLists,
} from './adapter.ts';

function csvRow(cells: readonly string[]): string {
  return cells.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(',');
}

const RAW_HEADER = csvRow(LA_PARISH_RAW_COLUMNS);

function parishPart(
  parishId: number,
  label: string,
  rows: readonly (readonly string[])[],
): RawPart {
  const body = [RAW_HEADER, ...rows.map(csvRow)].join('\r\n') + '\r\n';
  return {
    url: laParishPartUrl('850', parishId),
    label,
    fetchedAt: '2026-12-24T12:00:00.000Z',
    body: new TextEncoder().encode(body),
  };
}

function parseCtx(elections: ParseContext['elections'] = []): ParseContext {
  return {
    state: 'LA',
    today: '2026-12-24',
    checkedAt: '2026-12-24T12:00:00.000Z',
    jurisdictions: [],
    districts: [],
    offices: [],
    elections,
    tracks: [],
    officeholders: [],
  };
}

describe('la-parish adapter', () => {
  it('maps all 64 Louisiana parish ids (2..65) and strips every PII/demographic column', () => {
    expect(LA_PARISH_NAMES).toHaveLength(64);
    expect(LA_PARISH_IDS[0]).toBe(2);
    expect(LA_PARISH_IDS.at(-1)).toBe(65);
    expect(laParishName(2)).toBe('Acadia Parish');
    expect(laParishName(18)).toBe('East Baton Rouge Parish');
    expect(laParishName(37)).toBe('Orleans Parish');
    expect(laParishName(65)).toBe('Winn Parish');
    expect(laParishName(1)).toBeNull();
    expect(laParishName(66)).toBeNull();

    const part = parishPart(29, '10/09/2027', [
      [
        '10/09/2027',
        'Council Member',
        'District 2, City of Lafayette',
        '1',
        'Claire',
        'Boudreaux',
        '',
        '1234 Private Oak St',
        'Lafayette',
        'LA',
        '70501',
        'N',
        '337-555-0199',
        'claire@example.test',
        'Democrat',
        'White',
        'Female',
        '08/04/2027',
        '',
      ],
      [
        '10/09/2027',
        'Police Juror',
        'District 5',
        '1',
        'Marcus',
        'Thibodeaux',
        'Jr.',
        '987 Hidden Bayou Rd',
        'Crowley',
        'LA',
        '70526',
        'N',
        '337-555-0144',
        'marcus@example.test',
        'No Party',
        'Black',
        'Male',
        '08/05/2027',
        'Withdrawn',
      ],
    ]);

    const combined = combineLaParishParts([part]);
    const combinedText = new TextDecoder().decode(combined);
    const headerLine = combinedText.split('\r\n')[0] ?? '';

    // Zero PII or demographic columns in header or values in combined snapshot
    for (const col of LA_PARISH_STRIPPED_COLUMNS) {
      expect(headerLine).not.toContain(`"${col}"`);
    }
    for (const forbidden of [
      '1234 Private Oak St',
      '987 Hidden Bayou Rd',
      '337-555-0199',
      'claire@example.test',
      'marcus@example.test',
      '70501',
      '70526',
      'White',
      'Female',
      'Black',
      'Male',
    ]) {
      expect(combinedText).not.toContain(forbidden);
    }

    const parsed = parseLaParishLists(combined, parseCtx());
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(2);
    expect(parsed.rows[0]?.row).toMatchObject({
      name: 'Boudreaux, Claire',
      first_name: 'Claire',
      last_name: 'Boudreaux',
      office_text: 'Council Member',
      district_text: 'District 2, City of Lafayette',
      jurisdiction_text: 'City of Lafayette',
      party: 'democratic',
      filed_on: '2027-08-04',
      status: 'qualified',
      election_date: '2027-10-09',
    });
    expect(parsed.rows[1]?.row).toMatchObject({
      name: 'Thibodeaux, Marcus Jr.',
      office_text: 'Police Juror',
      district_text: 'District 5',
      jurisdiction_text: 'Lafayette Parish',
      party: 'independent',
      filed_on: '2027-08-05',
      status: 'withdrawn',
      election_date: '2027-10-09',
    });

    const built = buildFilingRows(laParish, parsed);
    expect(built.dropped).toBe(0);
    expect(built.rows).toHaveLength(2);
    expectNoPersonalData(parsed.rows);
    expectNoPersonalData(built.rows);
    for (const row of built.rows) {
      expect(BFilingSchema.safeParse(row).success).toBe(true);
      expect(filingRowLooksPersonal(row)).toBe(false);
    }
  });

  it('refuses rows whose allowed fields carry personal contact data', () => {
    const part = parishPart(29, '10/09/2027', [
      [
        '10/09/2027',
        'Council Member',
        'District 2, City of Lafayette',
        '1',
        'Claire',
        'Boudreaux',
        '',
        '1234 Private Oak St',
        'Lafayette',
        'LA',
        '70501',
        'N',
        '337-555-0199',
        'claire@example.test',
        'Democrat',
        'White',
        'Female',
        '08/04/2027',
        '',
      ],
      [
        '10/09/2027',
        'Council Member',
        'District 3',
        '1',
        'leak@example.test',
        'Boudreaux',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        'Democrat',
        '',
        '',
        '08/04/2027',
        '',
      ],
      [
        '10/09/2027',
        'Mayor 337-555-0199',
        'City of Lafayette',
        '1',
        'Jordan',
        'Landry',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        'No Party',
        '',
        '',
        '08/04/2027',
        '',
      ],
      [
        '10/09/2027',
        'Police Juror',
        '1234 Private Oak St',
        '1',
        'Taylor',
        'Broussard',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        '',
        'Republican',
        '',
        '',
        '08/04/2027',
        '',
      ],
    ]);

    const combined = combineLaParishParts([part]);
    const parsed = parseLaParishLists(combined, parseCtx());
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.errors).toBe(3);
    expectNoPersonalData(parsed.rows);
    const built = buildFilingRows(laParish, parsed);
    expect(built.rows).toHaveLength(1);
    expectNoPersonalData(built.rows);
  });

  it('sets listedEmpty on a valid header with zero data rows and rejects bad formats', () => {
    const emptyCombined = combineLaParishParts([parishPart(2, '10/09/2027', [])]);
    const parsed = parseLaParishLists(emptyCombined, parseCtx());
    expect(parsed).toEqual({
      rows: [],
      errors: 0,
      partyLabels: [],
      statusLabels: [],
      listedEmpty: true,
    });

    expect(() =>
      parseLaParishLists(new TextEncoder().encode('<html>Access Denied</html>'), parseCtx()),
    ).toThrow(FilingFormatError);
    expect(() =>
      combineLaParishParts([
        {
          url: laParishPartUrl('850', 2),
          label: '10/09/2027',
          fetchedAt: '2026-12-24T12:00:00.000Z',
          body: new TextEncoder().encode('Wrong,Header\n1,2\n'),
        },
      ]),
    ).toThrow(FilingFormatError);
  });

  it('fetches parish exports via plain HTTP (no browser) across configured parish ids', async () => {
    const bucket = memoryBucket();
    const landingHtml = `
      <select id="ElectionId">
        <option value="">Select</option>
        <option value="810">11/05/2024</option>
        <option value="850">01/16/2027</option>
        <option value="860">10/09/2027</option>
      </select>
    `;
    const options = parseLaElectionOptions(landingHtml);
    expect(filterLaElectionsInRange(options, '2026-12-24').map((o) => o.value)).toEqual([
      '850',
      '860',
    ]);

    const csvBody =
      [
        RAW_HEADER,
        csvRow([
          '01/16/2027',
          'Mayor',
          'Town of Iota',
          '1',
          'Devon',
          'Hebert',
          '',
          '10 Main St',
          'Iota',
          'LA',
          '70543',
          'N',
          '337-555-0100',
          'devon@example.test',
          'Republican',
          'White',
          'Male',
          '12/09/2026',
          'Elected',
        ]),
      ].join('\r\n') + '\r\n';

    const requests: FetchRequest[] = [];
    const fetcher: Fetcher = {
      async fetch(req: FetchRequest): Promise<FetchResult> {
        requests.push(req);
        const bytes =
          req.url === LA_PARISH_INQUIRY_URL
            ? new TextEncoder().encode(landingHtml)
            : new TextEncoder().encode(csvBody);
        const cacheKey = `cache/raw/${String(requests.length)}.bin`;
        const written = await bucket.putBytes(cacheKey, bytes, 'text/plain');
        return {
          kind: 'ok',
          finalUrl: req.url,
          status: 200,
          contentType: 'text/plain',
          etag: null,
          lastModified: null,
          sha256: written.sha256,
          bytes: written.bytes,
          cacheKey,
        };
      },
      download: () => Promise.reject(new Error('not expected')),
      stream: () => Promise.reject(new Error('not expected')),
    };

    const adapter = createLaParish({ parishIds: [2, 3] });
    const run = { ...filingsRunContext({ bucket, now: '2026-12-24T12:00:00.000Z' }), fetcher };
    const snapshot = await adapter.fetch({ run, parse: parseCtx(), previous: null });
    expect(snapshot).not.toBeNull();
    if (snapshot === null) throw new Error('expected snapshot');
    expect(requests.filter((r) => r.url === LA_PARISH_EXPORT_URL)).toHaveLength(4);

    const stored = await bucket.getBytes(snapshot.bodyKey);
    if (stored === null) throw new Error('expected stored body');
    const parsed = adapter.parse(stored, parseCtx());
    expect(parsed.rows.length).toBeGreaterThanOrEqual(2);
    expect(parsed.rows[0]?.row.status).toBe('qualified');
    expect(laParishJurisdiction('District 1, Town of Iota', 'Acadia Parish')).toBe('Town of Iota');
    expect(laParish.id).toBe(LA_PARISH_SOURCE_ID);

    // Challenge response raises FilingFetchError('challenge')
    const challengedFetcher: Fetcher = {
      fetch: () => Promise.resolve({ kind: 'challenge', status: 403 }),
      download: () => Promise.reject(new Error('not expected')),
      stream: () => Promise.reject(new Error('not expected')),
    };
    const challengedRun = {
      ...filingsRunContext({ bucket, now: '2026-12-24T12:00:00.000Z' }),
      fetcher: challengedFetcher,
    };
    await expect(
      adapter.fetch({ run: challengedRun, parse: parseCtx(), previous: null }),
    ).rejects.toThrow(FilingFetchError);
  });

  it('maps Unopposed, Deceased, and Other/Disq parish filing outcomes with zero errors', () => {
    const part = parishPart(18, '10/09/2027', [
      [
        '10/09/2027',
        'Mayor',
        'City of Baker',
        '1',
        'Avery',
        'Broussard',
        '',
        '100 Main St',
        'Baker',
        'LA',
        '70714',
        'N',
        '225-555-0101',
        'avery@example.test',
        'Democrat',
        'Black',
        'Female',
        '08/01/2027',
        'Unopposed',
      ],
      [
        '10/09/2027',
        'Council Member',
        'District 1, City of Baker',
        '1',
        'Jordan',
        'Fontenot',
        '',
        '200 Oak St',
        'Baker',
        'LA',
        '70714',
        'N',
        '225-555-0102',
        'jordan@example.test',
        'Republican',
        'White',
        'Male',
        '08/02/2027',
        'Deceased',
      ],
      [
        '10/09/2027',
        'Council Member',
        'District 2, City of Baker',
        '1',
        'Taylor',
        'Landry',
        '',
        '300 Pine St',
        'Baker',
        'LA',
        '70714',
        'N',
        '225-555-0103',
        'taylor@example.test',
        'No Party',
        'White',
        'Female',
        '08/03/2027',
        'Other/Disq',
      ],
    ]);
    const parsed = parseLaParishLists(combineLaParishParts([part]), parseCtx());
    expect(parsed.errors).toBe(0);
    expect(parsed.rows.map((r) => [r.row.name, r.row.status])).toEqual([
      ['Broussard, Avery', 'qualified'],
      ['Fontenot, Jordan', 'withdrawn'],
      ['Landry, Taylor', 'disqualified'],
    ]);
  });

  it('deduplicates a multi-parish candidate appearing on two parish exports without counting an error', () => {
    const sharedRow = [
      '03/20/2027',
      'District Judge',
      '15th Judicial District Court, Division A',
      '1',
      'Morgan',
      'Guidry',
      '',
      '100 Main St',
      'Lafayette',
      'LA',
      '70501',
      'N',
      '337-555-0111',
      'morgan@example.test',
      'Republican',
      'White',
      'Female',
      '01/13/2027',
      '',
    ];
    const acadia = parishPart(2, '03/20/2027', [sharedRow]);
    const lafayette = parishPart(29, '03/20/2027', [sharedRow]);

    const parsed = parseLaParishLists(combineLaParishParts([acadia, lafayette]), parseCtx());
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.row).toMatchObject({
      name: 'Guidry, Morgan',
      office_text: 'District Judge',
      district_text: '15th Judicial District Court, Division A',
      jurisdiction_text: null,
      status: 'qualified',
    });

    // Conflicting details for the same candidate within the same parish still count as an error.
    const conflict = parishPart(2, '03/20/2027', [
      sharedRow,
      [...sharedRow.slice(0, 14), 'Democrat', ...sharedRow.slice(15)],
    ]);
    const conflicted = parseLaParishLists(combineLaParishParts([conflict]), parseCtx());
    expect(conflicted.errors).toBe(1);
    expect(conflicted.rows).toHaveLength(1);
  });

  it('maps parish governing boards and parish clerks to office hints while keeping Unopposed as qualified and leaving statewide races to la-sos', () => {
    const part = parishPart(2, '10/09/2027', [
      [
        '10/09/2027',
        'Police Juror',
        'District 3',
        '1',
        'Alex',
        'Fontenot',
        '',
        '10 Oak St',
        'Crowley',
        'LA',
        '70526',
        'N',
        '337-555-0101',
        'alex@example.test',
        'Republican',
        'White',
        'Male',
        '08/04/2027',
        'Unopposed',
      ],
      [
        '10/09/2027',
        'Councilman at Large',
        'Division A',
        '1',
        'Blair',
        'Landry',
        '',
        '11 Oak St',
        'Crowley',
        'LA',
        '70526',
        'N',
        '337-555-0102',
        'blair@example.test',
        'Republican',
        'White',
        'Female',
        '08/04/2027',
        '',
      ],
      [
        '10/09/2027',
        'Clerk of Court',
        '',
        '1',
        'Casey',
        'Guidry',
        '',
        '12 Oak St',
        'Crowley',
        'LA',
        '70526',
        'N',
        '337-555-0103',
        'casey@example.test',
        'Democrat',
        'Black',
        'Male',
        '08/04/2027',
        'Unopposed',
      ],
      [
        '10/09/2027',
        'Governor',
        '',
        '1',
        'Devon',
        'Statewide',
        '',
        '13 Oak St',
        'Crowley',
        'LA',
        '70526',
        'N',
        '337-555-0104',
        'devon@example.test',
        'Republican',
        'White',
        'Male',
        '08/04/2027',
        '',
      ],
    ]);
    const ctx: ParseContext = {
      ...parseCtx([
        {
          key: 'la-acadia-board|2027-10-09|primary|open',
          officeSlug: 'la-acadia-parish-governing-authority',
          date: '2027-10-09',
          kind: 'primary',
          party: null,
        },
        {
          key: 'la-bese|2027-10-09|general|open',
          officeSlug: 'la-bese-1',
          date: '2027-10-09',
          kind: 'general',
          party: null,
        },
      ]),
      jurisdictions: [
        { key: 'census:105701', kind: 'county', name: 'Acadia Parish', parentKey: null },
      ],
      offices: [
        {
          slug: 'la-acadia-parish-governing-authority',
          title: 'Acadia Parish Governing Authority',
          officeTypeId: 'county-commission',
          jurisdictionKey: 'census:105701',
          districtKey: 'tiger:county:22001',
          seats: 8,
          placeholder: false,
        },
        {
          slug: 'la-acadia-parish-clerk-of-court',
          title: 'Acadia Parish Clerk of Court',
          officeTypeId: 'county-clerk',
          jurisdictionKey: 'census:105701',
          districtKey: 'tiger:county:22001',
          seats: 1,
          placeholder: false,
        },
        {
          slug: 'la-acadia-parish-coroner',
          title: 'Acadia Parish Coroner',
          officeTypeId: 'county-row-other',
          jurisdictionKey: 'census:105701',
          districtKey: 'tiger:county:22001',
          seats: 1,
          placeholder: false,
        },
      ],
    };

    const parsed = parseLaParishLists(combineLaParishParts([part]), ctx);
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(4);
    expect(parsed.rows[0]).toMatchObject({
      officeHint: 'la-acadia-parish-governing-authority',
      electionKind: 'primary',
      row: { status: 'qualified' },
    });
    expect(parsed.rows[1]).toMatchObject({
      officeHint: 'la-acadia-parish-governing-authority',
    });
    expect(parsed.rows[2]).toMatchObject({
      officeHint: 'la-acadia-parish-clerk-of-court',
      row: { status: 'qualified' },
    });
    // Statewide rows stay unhinted so la-sos handles them.
    expect(parsed.rows[3]?.officeHint).toBeNull();
  });
});
