import { deflateRawSync } from 'node:zlib';
import { BFilingSchema, filingRowLooksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { buildFilingRows } from '../../run.ts';
import { filingsRunContext, memoryBucket } from '../../../testing/filings.ts';
import { FilingFormatError } from '../../types.ts';
import type { ParseContext } from '../../types.ts';
import {
  OK_FILINGS_DROPPED_COLUMNS,
  OK_FILINGS_EXTRACT_URL,
  OK_FILINGS_SOURCE_ID,
  combineOkFilingsParts,
  createOkFilings,
  extractOkCsvFromZip,
  extractOkSchoolContests,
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
        filingCounty: 'Oklahoma',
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
    expect(extracted.heldReplacedOfficials).toEqual([]);
    expect(extracted.replacedChairs).toEqual([]);

    // City of Bixby Ward 2 has 2 active filers for 1 seat -> contested
    expect(extracted.contestedSeats).toBe(1);
    expect(extracted.contestedByType).toEqual({ COUN: 1 });
  });

  it('keeps full-term renewal incumbents seated while holding prior sole filers when another person files for an unexpired remainder', () => {
    const csv =
      [
        csvLine(RAW_OK_HEADER),
        // 1. Normal full-term renewal (2022–2027 seat, regular Dec 2026 filing for April 2027 term):
        //    prior incumbent stays seated on 2027-01-20; new filer stays pending until 2027-04-06.
        csvLine([
          'Grady',
          '02',
          '12/06/2021 09:00:00 AM',
          'Regular',
          'SBI',
          'REP',
          'Office No. 2',
          'Amber-Pocasset Public Schools',
          '',
          '',
          'Alice',
          '',
          'Morgan',
          '',
          '',
          '',
          '',
          '',
        ]),
        csvLine([
          'Grady',
          '02',
          '12/07/2026 09:30:00 AM',
          'Regular',
          'SBI',
          'IND',
          'Office No. 2',
          'Amber-Pocasset Public Schools',
          '',
          '',
          'Robert',
          '',
          'Carter',
          '',
          '',
          '',
          '',
          '',
        ]),
        // 2. Replaced member (sole filer in 2024 term; different person files Dec 2026 for unexpired term):
        //    old sole filer MUST be held, and new unexpired filer stays pending_future (not seated early).
        csvLine([
          'Grady',
          '04',
          '12/04/2023 10:00:00 AM',
          'Regular',
          'SBI',
          'REP',
          'Office No. 4',
          'Amber-Pocasset Public Schools',
          '',
          '',
          'Jordan',
          '',
          'Hale',
          '',
          '',
          '',
          '',
          '',
        ]),
        csvLine([
          'Grady',
          '04',
          '12/07/2026 11:00:00 AM',
          'Regular',
          'SBI',
          'DEM',
          'Office No. 4 (Unexpired)',
          'Amber-Pocasset Public Schools',
          '',
          '',
          'Dana',
          '',
          'Mercer',
          '',
          '',
          '',
          '',
          '',
        ]),
        // 3. Replaced member with contested Dec 2026 unexpired-term filing (2 different filers):
        //    old sole filer MUST still be held.
        csvLine([
          'Caddo',
          '05',
          '12/02/2024 09:00:00 AM',
          'Regular',
          'SBI',
          'DEM',
          'Office No. 5',
          'Anadarko Public Schools',
          '',
          '',
          'Samuel',
          '',
          'Patel',
          '',
          '',
          '',
          '',
          '',
        ]),
        csvLine([
          'Caddo',
          '05',
          '12/09/2026 10:00:00 AM',
          'Regular',
          'SBI',
          'REP',
          'Office No. 5 (Unexpired)',
          'Anadarko Public Schools',
          '',
          '',
          'Claire',
          '',
          'Benton',
          '',
          '',
          '',
          '',
          '',
        ]),
        csvLine([
          'Caddo',
          '05',
          '12/09/2026 02:00:00 PM',
          'Regular',
          'SBI',
          'IND',
          'Office No. 5 (Unexpired)',
          'Anadarko Public Schools',
          '',
          '',
          'Owen',
          '',
          'Dawson',
          '',
          '',
          '',
          '',
          '',
        ]),
        // 4. Same-surname unexpired filing (no replacement change): prior sole filer is NOT held.
        csvLine([
          'Lincoln',
          '02',
          '12/01/2025 09:00:00 AM',
          'Regular',
          'SBD',
          'REP',
          'Office No. 2',
          'White Rock Public School',
          '',
          '',
          'Nora',
          '',
          'Keller',
          '',
          '',
          '',
          '',
          '',
        ]),
        csvLine([
          'Lincoln',
          '02',
          '12/07/2026 09:00:00 AM',
          'Regular',
          'SBD',
          'REP',
          'Office No. 2 (Unexpired)',
          'White Rock Public School',
          '',
          '',
          'Nora',
          '',
          'Keller',
          '',
          '',
          '',
          '',
          '',
        ]),
        // 5. Two Wilson districts in different counties must stay separated by county key.
        csvLine([
          'Carter',
          '04',
          '12/02/2024 09:00:00 AM',
          'Regular',
          'SBI',
          'REP',
          'Office No. 4',
          'Wilson Public Schools',
          '',
          '',
          'Hannah',
          '',
          'Brooks',
          '',
          '',
          '',
          '',
          '',
        ]),
        csvLine([
          'Okmulgee',
          '04',
          '12/02/2024 09:00:00 AM',
          'Regular',
          'SBI',
          'DEM',
          'Office No. 4',
          'Wilson Public Schools',
          '',
          '',
          'David',
          '',
          'Gomez',
          '',
          '',
          '',
          '',
          '',
        ]),
      ].join('\r\n') + '\r\n';

    const zip = makeSingleEntryZip('ok-unexpired.csv', csv);

    // On 2027-01-20 (>30 days after Dec 7, 2026, before April 6, 2027):
    // no December 2026 filer may be seated early.
    const extracted = extractOkUnopposedOfficials(zip, { asOf: '2027-01-20' });

    const seatedNames = extracted.officials.map((o) => [
      o.filingCounty,
      o.entityName,
      o.candidateName,
    ]);
    expect(seatedNames).toContainEqual(['Grady', 'Amber-Pocasset Public Schools', 'Morgan, Alice']);
    expect(seatedNames).toContainEqual(['Lincoln', 'White Rock Public School', 'Keller, Nora']);
    expect(seatedNames).toContainEqual(['Carter', 'Wilson Public Schools', 'Brooks, Hannah']);
    expect(seatedNames).toContainEqual(['Okmulgee', 'Wilson Public Schools', 'Gomez, David']);

    // Departed sole filers with different-surname unexpired filings MUST NOT be seated.
    expect(extracted.officials.some((o) => o.candidateName === 'Hale, Jordan')).toBe(false);
    expect(extracted.officials.some((o) => o.candidateName === 'Patel, Samuel')).toBe(false);
    // December 2026 filers MUST NOT be seated before 2027-04-06.
    expect(extracted.officials.some((o) => o.candidateName === 'Carter, Robert')).toBe(false);
    expect(extracted.officials.some((o) => o.candidateName === 'Mercer, Dana')).toBe(false);

    expect(extracted.heldReplacedOfficials).toEqual([
      expect.objectContaining({
        filingCounty: 'Grady',
        entityName: 'Amber-Pocasset Public Schools',
        officeDescription: 'Office No. 4',
        priorCandidateName: 'Hale, Jordan',
        unexpiredFilers: ['Mercer, Dana'],
        reason: 'unexpired_term_replacement_filed',
      }),
      expect.objectContaining({
        filingCounty: 'Caddo',
        entityName: 'Anadarko Public Schools',
        officeDescription: 'Office No. 5',
        priorCandidateName: 'Patel, Samuel',
        unexpiredFilers: ['Benton, Claire', 'Dawson, Owen'],
        reason: 'unexpired_term_replacement_filed',
      }),
    ]);

    expect(extracted.replacedChairs).toHaveLength(2);
    expect(extracted.pendingOfficials.map((o) => [o.candidateName, o.unexpired])).toContainEqual([
      'Carter, Robert',
      false,
    ]);
    expect(extracted.pendingOfficials.map((o) => [o.candidateName, o.unexpired])).toContainEqual([
      'Mercer, Dana',
      true,
    ]);

    // Verify per-chair school contest extraction computes term ends and replacement flags cleanly.
    const contests = extractOkSchoolContests(zip, { asOf: '2027-01-20' });
    const amberSeat2 = contests.find(
      (c) => c.entityName === 'Amber-Pocasset Public Schools' && c.seatNumber === 2,
    );
    expect(amberSeat2?.hasReplacedMember).toBe(false);
    expect(amberSeat2?.latestCompleted?.termEndDate).toBe('2027-04-06');
    expect(amberSeat2?.pendingRegular?.filers).toEqual(['Carter, Robert']);

    const amberSeat4 = contests.find(
      (c) => c.entityName === 'Amber-Pocasset Public Schools' && c.seatNumber === 4,
    );
    expect(amberSeat4?.hasReplacedMember).toBe(true);
    expect(amberSeat4?.pendingUnexpired?.filers).toEqual(['Mercer, Dana']);

    const wilsonContests = contests.filter((c) => c.entityName === 'Wilson Public Schools');
    expect(wilsonContests.map((c) => c.filingCounty)).toEqual(['Carter', 'Okmulgee']);

    // Day before April general election: December 2026 sole filers remain pending_future.
    const dayBefore = extractOkUnopposedOfficials(zip, { asOf: '2027-04-05' });
    expect(dayBefore.officials.some((o) => o.candidateName === 'Carter, Robert')).toBe(false);
    expect(dayBefore.pendingOfficials.some((o) => o.candidateName === 'Carter, Robert')).toBe(true);

    // On April 6, 2027 (statutory general election date): December 2026 sole filers become seated.
    const onElectionDay = extractOkUnopposedOfficials(zip, { asOf: '2027-04-06' });
    expect(onElectionDay.officials.some((o) => o.candidateName === 'Carter, Robert')).toBe(true);
    expect(onElectionDay.officials.some((o) => o.candidateName === 'Mercer, Dana')).toBe(true);
    expect(onElectionDay.officials.some((o) => o.candidateName === 'Hale, Jordan')).toBe(false);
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
});
