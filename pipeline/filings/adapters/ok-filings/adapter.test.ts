import { deflateRawSync } from 'node:zlib';
import { BFilingSchema, BRAND, filingRowLooksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { makeFetcher } from '../../../lib/fetch/test-fakes.ts';
import { userAgent } from '../../../lib/fetch/user-agent.ts';
import { buildFilingRows } from '../../run.ts';
import { expectNoPersonalData, filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { FilingFormatError } from '../../types.ts';
import type { ParseContext } from '../../types.ts';
import {
  OK_FILINGS_DROPPED_COLUMNS,
  OK_FILINGS_EXTRACT_URL,
  OK_FILINGS_SOURCE_ID,
  combineOkFilingsParts,
  createOkFilings,
  createOkFilingsCookieSession,
  extractOkCsvFromZip,
  extractOkUnopposedOfficials,
  okFilings,
  okSeatsFromOfficeCode,
  okViewCandidatesUrl,
  parseOkFilingDate,
  parseOkFilings,
} from './adapter.ts';

/** Builds a valid single-entry deflated ZIP archive in memory for realistic tests. */
function makeSingleEntryZip(entryName: string, content: string): Uint8Array {
  const nameBuf = Buffer.from(entryName, 'utf8');
  const rawBuf = Buffer.from(content, 'utf8');
  const compressed = deflateRawSync(rawBuf);

  const localHeader = Buffer.alloc(30);
  localHeader.writeUInt32LE(0x04034b50, 0);
  localHeader.writeUInt16LE(20, 4);
  localHeader.writeUInt16LE(8, 8); // deflate
  localHeader.writeUInt32LE(compressed.length, 18);
  localHeader.writeUInt32LE(rawBuf.length, 22);
  localHeader.writeUInt16LE(nameBuf.length, 26);

  const centralOffset = localHeader.length + nameBuf.length + compressed.length;
  const centralHeader = Buffer.alloc(46);
  centralHeader.writeUInt32LE(0x02014b50, 0);
  centralHeader.writeUInt16LE(20, 4);
  centralHeader.writeUInt16LE(20, 6);
  centralHeader.writeUInt16LE(8, 10); // deflate
  centralHeader.writeUInt32LE(compressed.length, 20);
  centralHeader.writeUInt32LE(rawBuf.length, 24);
  centralHeader.writeUInt16LE(nameBuf.length, 28);
  centralHeader.writeUInt32LE(0, 42); // local header offset

  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(1, 8);
  eocd.writeUInt16LE(1, 10);
  eocd.writeUInt32LE(centralHeader.length + nameBuf.length, 12);
  eocd.writeUInt32LE(centralOffset, 16);

  return new Uint8Array(
    Buffer.concat([localHeader, nameBuf, compressed, centralHeader, nameBuf, eocd]),
  );
}

function csvLine(cells: readonly string[]): string {
  return cells.map((cell) => `"${cell.replaceAll('"', '""')}"`).join(',');
}

const RAW_OK_HEADER = [
  'filing_county',
  'office_code',
  'filing_date',
  'type_description',
  'office_type',
  'polit_aff_desc',
  'office_description',
  'entity_name',
  'removal_date',
  'removal_reason',
  'first_name',
  'middle_name',
  'last_name',
  'suffix',
  'birth_date',
  'phone',
  'email',
  'address',
];

function sampleOkCsv(): string {
  return (
    [
      csvLine(RAW_OK_HEADER),
      // Active December 2026 school board sole filer (pending April 2027 seating)
      csvLine([
        'Oklahoma',
        '01',
        '12/02/2026 09:15:00 AM',
        'Regular',
        'SBI',
        'REP',
        'Office No. 1',
        'Edmond Public Schools I-12',
        '',
        '',
        'Elena',
        'M',
        'Vargas',
        '',
        '1981-04-12',
        '405-555-0191',
        'elena.vargas@example.test',
        '401 Private Elm Ln',
      ]),
      // Withdrawn December 2026 filer
      csvLine([
        'Oklahoma',
        '01',
        '12/03/2026 02:30:00 PM',
        'Regular',
        'SBI',
        'DEM',
        'Office No. 1',
        'Edmond Public Schools I-12',
        '12/08/2026',
        'Withdrew',
        'Trevor',
        '',
        'Holloway',
        '',
        '1977-09-22',
        '405-555-0188',
        'trevor@example.test',
        '902 Private Oak Ave',
      ]),
      // Currently seated town board of trustees multi-seat (BOT1B, office_code=3P -> 3 seats, 2 filers -> both elected unopposed)
      csvLine([
        'Cleveland',
        '3P',
        '02/03/2025 10:00:00 AM',
        'Regular',
        'BOT1B',
        'IND',
        'Board of Trustees',
        'Town of Slaughterville',
        '',
        '',
        'Priya',
        '',
        'Subramanian',
        '',
        '1985-01-19',
        '405-555-0177',
        'priya@example.test',
        '55 Rural Rt 1',
      ]),
      csvLine([
        'Cleveland',
        '3P',
        '02/04/2025 11:00:00 AM',
        'Regular',
        'BOT1B',
        'REP',
        'Board of Trustees',
        'Town of Slaughterville',
        '',
        '',
        'Caleb',
        'R',
        'Mendez',
        'Jr.',
        '1979-06-03',
        '405-555-0166',
        'caleb@example.test',
        '77 Rural Rt 1',
      ]),
      // Contested city council ward (2 active filers for 1 seat -> NOT unopposed)
      csvLine([
        'Tulsa',
        '02',
        '02/03/2025 09:00:00 AM',
        'Regular',
        'COUN',
        'DEM',
        'Ward 2',
        'City of Bixby',
        '',
        '',
        'Hannah',
        '',
        'Kowalski',
        '',
        '1990-02-11',
        '918-555-0111',
        'hannah@example.test',
        '12 Main St',
      ]),
      csvLine([
        'Tulsa',
        '02',
        '02/04/2025 03:00:00 PM',
        'Regular',
        'COUN',
        'REP',
        'Ward 2',
        'City of Bixby',
        '',
        '',
        'Marcus',
        '',
        'Delgado',
        '',
        '1983-11-30',
        '918-555-0122',
        'marcus@example.test',
        '34 Main St',
      ]),
    ].join('\r\n') + '\r\n'
  );
}

function parseCtx(): ParseContext {
  return {
    state: 'OK',
    today: '2026-12-24',
    checkedAt: '2026-12-24T12:00:00.000Z',
    jurisdictions: [],
    districts: [],
    offices: [],
    elections: [],
    tracks: [],
    officeholders: [],
  };
}

describe('ok-filings adapter', () => {
  it('unzips Oklahoma extract, strips PII and voter-registration party codes, and parses filings', () => {
    expect(okFilings.id).toBe(OK_FILINGS_SOURCE_ID);
    expect(okViewCandidatesUrl('2026-12-01', '2026-12-24')).toBe(
      'https://filings.okelections.gov/ViewCandidates/2026120120261224/99/all',
    );
    expect(parseOkFilingDate('12/02/2026 09:15:00 AM')).toBe('2026-12-02');

    const zip = makeSingleEntryZip('extract_20261224.csv', sampleOkCsv());
    expect(extractOkCsvFromZip(zip)).toContain('Edmond Public Schools I-12');

    const combined = combineOkFilingsParts([
      {
        url: OK_FILINGS_EXTRACT_URL,
        label: '2026-12-01..2026-12-24',
        fetchedAt: '2026-12-24T12:00:00.000Z',
        body: zip,
      },
    ]);
    const combinedText = new TextDecoder().decode(combined);

    // Zero PII and zero voter-registration party codes survive into the snapshot
    for (const forbidden of [
      '1981-04-12',
      '405-555-0191',
      'elena.vargas@example.test',
      '401 Private Elm Ln',
      'polit_aff_desc',
      ...OK_FILINGS_DROPPED_COLUMNS,
    ]) {
      expect(combinedText).not.toContain(forbidden);
    }

    const parsed = parseOkFilings(combined, parseCtx());
    expect(parsed.errors).toBe(0);
    expect(parsed.rows).toHaveLength(6);
    // Voter-registration party codes are never stored
    expect(parsed.partyLabels).toEqual([]);
    expect(parsed.rows.every((r) => r.row.party === null)).toBe(true);

    const elena = parsed.rows.find((r) => r.row.name.includes('Vargas'));
    expect(elena?.row).toMatchObject({
      name: 'Vargas, Elena M',
      office_text: 'School Board Member - Office No. 1',
      jurisdiction_text: 'Edmond Public Schools I-12',
      filed_on: '2026-12-02',
      status: 'filed',
      election_date: '2027-04-06',
      party: null,
    });

    const trevor = parsed.rows.find((r) => r.row.name.includes('Holloway'));
    expect(trevor?.row.status).toBe('withdrawn');

    const built = buildFilingRows(okFilings, parsed);
    expect(built.dropped).toBe(0);
    expect(built.rows).toHaveLength(6);
    for (const row of built.rows) {
      expect(BFilingSchema.safeParse(row).success).toBe(true);
      expect(filingRowLooksPersonal(row)).toBe(false);
    }
  });

  it('extracts sole-filer unopposed officials, handling 3P multi-seat codes and future seating dates', () => {
    expect(okSeatsFromOfficeCode('BOT1B', '3P')).toBe(3);
    expect(okSeatsFromOfficeCode('BOT1B', '02P')).toBe(2);
    expect(okSeatsFromOfficeCode('BOT1B', '01')).toBe(1);
    expect(okSeatsFromOfficeCode('SBI', '3P')).toBe(1);

    const zip = makeSingleEntryZip('extract.csv', sampleOkCsv());
    const extracted = extractOkUnopposedOfficials(zip, {
      asOf: '2026-12-24',
      upcomingCutoffDate: '2026-12-01',
    });

    // Town of Slaughterville BOT1B 3P: 2 filers for 3 seats -> both seated unopposed
    expect(extracted.officials.map((o) => [o.entityName, o.candidateName, o.seats])).toEqual([
      ['Town of Slaughterville', 'Subramanian, Priya', 3],
      ['Town of Slaughterville', 'Mendez, Caleb R Jr.', 3],
    ]);
    expect(extracted.soleByType).toEqual({ BOT1B: 2 });

    // Edmond Public Schools I-12: Holloway withdrew, leaving Vargas sole filer for April 2027
    expect(extracted.pendingOfficials).toEqual([
      {
        entityName: 'Edmond Public Schools I-12',
        officeType: 'SBI',
        officeLabel: 'School Board Member',
        officeDescription: 'Office No. 1',
        officeCode: '01',
        seats: 1,
        candidateName: 'Vargas, Elena M',
        filingDate: '2026-12-02',
        unexpired: false,
        seatingStatus: 'pending_future',
        expectedSeatingDate: '2027-04-06',
      },
    ]);

    // City of Bixby Ward 2 has 2 active filers for 1 seat -> contested
    expect(extracted.contestedSeats).toBe(1);
    expect(extracted.contestedByType).toEqual({ COUN: 1 });
  });

  it('fetches via injected cookie session and rejects HTML, zip-slip, or malformed files', async () => {
    const zip = makeSingleEntryZip('extract.csv', sampleOkCsv());
    const seenUrls: string[] = [];
    const adapter = createOkFilings({
      lookbackDays: 23,
      session: {
        downloadExtractZip({ viewUrl, extractUrl }) {
          seenUrls.push(viewUrl, extractUrl);
          return Promise.resolve(zip);
        },
      },
    });
    const bucket = memoryBucket();
    const run = filingsRunContext({ bucket, now: '2026-12-24T12:00:00.000Z' });
    const snapshot = await adapter.fetch({ run, parse: parseCtx(), previous: null });
    expect(snapshot).not.toBeNull();
    if (snapshot === null) throw new Error('expected snapshot');
    expect(seenUrls).toEqual([
      'https://filings.okelections.gov/ViewCandidates/2026120120261224/99/all',
      OK_FILINGS_EXTRACT_URL,
    ]);

    const stored = await bucket.getBytes(snapshot.bodyKey);
    if (stored === null) throw new Error('expected stored body');
    expect(adapter.parse(stored, parseCtx()).rows).toHaveLength(6);

    // Empty CSV with valid header sets listedEmpty
    const emptyZip = makeSingleEntryZip('empty.csv', `${csvLine(RAW_OK_HEADER)}\r\n`);
    expect(parseOkFilings(emptyZip, parseCtx())).toEqual({
      rows: [],
      errors: 0,
      partyLabels: [],
      statusLabels: [],
      listedEmpty: true,
    });

    // Zip-slip entry rejected
    const badPathZip = makeSingleEntryZip('../evil.csv', sampleOkCsv());
    expect(() => extractOkCsvFromZip(badPathZip)).toThrow(FilingFormatError);

    // HTML / invalid zip / missing columns rejected
    expect(() =>
      parseOkFilings(new TextEncoder().encode('<html>403 Forbidden</html>'), parseCtx()),
    ).toThrow(FilingFormatError);
    expect(() => extractOkCsvFromZip(new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x00]))).toThrow(
      FilingFormatError,
    );
  });

  it('carries ephemeral session cookies through the shared fetcher using the brand User-Agent', async () => {
    const zip = makeSingleEntryZip('extract.csv', sampleOkCsv());
    const calls: {
      url: string;
      cookie: string | null;
      referer: string | null;
      ua: string | null;
    }[] = [];
    const { fetcher } = await makeFetcher({
      handler: (req) => {
        const u = new URL(req.url);
        if (u.pathname === '/robots.txt') return { status: 404 };
        calls.push({
          url: req.url,
          cookie: req.headers['Cookie'] ?? null,
          referer: req.headers['Referer'] ?? null,
          ua: req.headers['User-Agent'] ?? null,
        });
        if (req.url.includes('/ViewCandidates/')) {
          return {
            status: 200,
            headers: {
              'content-type': 'text/html',
              'set-cookie': 'ASP.NET_SessionId=session123; path=/; HttpOnly; SameSite=Lax',
            },
            body: '<html>ok</html>',
          };
        }
        // Without the session cookie, Oklahoma's endpoint responds 500.
        if (req.headers['Cookie'] !== 'ASP.NET_SessionId=session123') {
          return { status: 500, body: 'Server Error' };
        }
        return { status: 200, headers: { 'content-type': 'application/zip' }, body: zip };
      },
    });

    const adapter = createOkFilings({ session: createOkFilingsCookieSession(fetcher) });
    const bucket = memoryBucket();
    const run = { ...filingsRunContext({ bucket, now: '2026-12-26T12:00:00.000Z' }), fetcher };
    const snapshot = await adapter.fetch({ run, parse: parseCtx(), previous: null });
    expect(snapshot).not.toBeNull();
    const expectedUa = userAgent('0.0.0');
    expect(expectedUa).toContain(BRAND.displayName);
    expect(expectedUa).not.toContain('OpenSeats');
    expect(calls).toEqual([
      {
        url: 'https://filings.okelections.gov/ViewCandidates/2026111120261226/99/all',
        cookie: null,
        referer: null,
        ua: expectedUa,
      },
      {
        url: OK_FILINGS_EXTRACT_URL,
        cookie: 'ASP.NET_SessionId=session123',
        referer: 'https://filings.okelections.gov/ViewCandidates/2026111120261226/99/all',
        ua: expectedUa,
      },
    ]);

    // Also works directly via ctx.run.fetcher without passing a custom session.
    const defaultAdapter = createOkFilings();
    const snapshot2 = await defaultAdapter.fetch({ run, parse: parseCtx(), previous: null });
    expect(snapshot2).not.toBeNull();
  });

  it('omits and counts filings when no filing window or fixed election date matches instead of inventing +60 days', () => {
    const csv =
      [
        csvLine(RAW_OK_HEADER),
        // June 2027 special filing with no matching filing track -> must be omitted, NOT given 2027-08-08.
        csvLine([
          'Oklahoma',
          '01',
          '06/09/2027 10:00:00 AM',
          'Special',
          'COUN',
          'DEM',
          'Ward 1',
          'City of Norman',
          '',
          '',
          'Jordan',
          '',
          'Patel',
          '',
          '',
          '',
          '',
          '',
        ]),
        // April 2027 regular filing with no matching filing track -> must be omitted, NOT given 2027-06-13.
        csvLine([
          'Tulsa',
          '01',
          '04/14/2027 09:00:00 AM',
          'Regular',
          'COUN',
          'REP',
          'Ward 3',
          'City of Broken Arrow',
          '',
          '',
          'Morgan',
          '',
          'Lee',
          '',
          '',
          '',
          '',
          '',
        ]),
        // April 2027 filing that DOES match an explicit filing track -> kept with the track's election date.
        csvLine([
          'Oklahoma',
          '01',
          '04/05/2027 09:00:00 AM',
          'Primary',
          'COUN',
          'DEM',
          'Ward 4',
          'City of Oklahoma City',
          '',
          '',
          'Sam',
          '',
          'Rivera',
          '',
          '',
          '',
          '',
          '',
        ]),
      ].join('\r\n') + '\r\n';
    const zip = makeSingleEntryZip('unmatched.csv', csv);

    const ctxWithTrack: ParseContext = {
      ...parseCtx(),
      elections: [
        {
          key: 'ok-elec-1',
          officeSlug: 'ok-okc-ward-4',
          date: '2027-06-15',
          kind: 'primary',
          party: null,
        },
      ],
      tracks: [
        {
          electionKey: 'ok-elec-1',
          opensOn: '2027-04-04',
          closesOn: '2027-04-06',
        },
      ],
    };

    const parsed = parseOkFilings(zip, ctxWithTrack);
    expectNoPersonalData(parsed.rows);
    expect(parsed.errors).toBe(0);
    expect(parsed.withheld).toBe(2);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]?.row).toMatchObject({
      name: 'Rivera, Sam',
      filed_on: '2027-04-05',
      election_date: '2027-06-15',
    });
  });
});
