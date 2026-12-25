import { describe, expect, it } from 'vitest';
import {
  buildReadFingerprint,
  compareFingerprints,
  computePdfXShift,
  isOfficeWordHolder,
  shiftPdfItems,
  straightenHtmlPage,
  verifyDirectoryRead,
} from './fingerprint.ts';
import { directoryRow, holderName } from './types.ts';
import type { DirectoryRow } from './types.ts';

function makeRow(
  overrides: Partial<DirectoryRow> & {
    readonly name?: string;
    readonly unitName?: string;
    readonly unitKind?: DirectoryRow['unit']['kind'];
  },
): DirectoryRow {
  const { name, unitName = 'Oakwood', unitKind = 'township', ...rest } = overrides;
  return directoryRow({
    directory: 'test-county-townships',
    unit: { state: 'OH', name: unitName, kind: unitKind, county: 'Sample' },
    officeTitle: 'Fiscal Officer',
    holder: name !== undefined ? holderName(name) : holderName('Alice Carter'),
    sourceUrl: 'https://www.samplecounty.gov/officials.html',
    quote: `${unitName} | Fiscal Officer | ${name ?? 'Alice Carter'}`,
    readOn: '2026-12-24',
    ...rest,
  });
}

describe('isOfficeWordHolder', () => {
  it('flags office titles and leading office prefixes', () => {
    expect(isOfficeWordHolder('Vice Chair')).toBe(true);
    expect(isOfficeWordHolder('Town Clerk')).toBe(true);
    expect(isOfficeWordHolder('County Board')).toBe(true);
    expect(isOfficeWordHolder('Ward John Smith')).toBe(true);
    expect(isOfficeWordHolder('Trustee Jane Doe')).toBe(true);
    expect(isOfficeWordHolder('Fiscal Officer')).toBe(true);
  });

  it('allows ordinary surnames that overlap with office terms', () => {
    expect(isOfficeWordHolder('Mary Ward')).toBe(false);
    expect(isOfficeWordHolder('John Judge')).toBe(false);
    expect(isOfficeWordHolder('Sarah Justice')).toBe(false);
    expect(isOfficeWordHolder('Robert Marshal')).toBe(false);
    expect(isOfficeWordHolder('Alice Carter')).toBe(false);
  });
});

describe('verifyDirectoryRead', () => {
  it('passes a clean read matching host, template seat limits, and headings', () => {
    const rows = [
      makeRow({ unitName: 'Oakwood', officeTitle: 'Mayor', name: 'Alice Carter' }),
      makeRow({ unitName: 'Oakwood', officeTitle: 'Trustee', name: 'Brian Lopez' }),
      makeRow({ unitName: 'Oakwood', officeTitle: 'Trustee', name: 'Mary Ward' }),
      makeRow({ unitName: 'Maple', officeTitle: 'Mayor', name: 'David Kim' }),
    ];
    const seatLimits = new Map<string, number>([
      ['mayor', 1],
      ['trustee', 3],
    ]);
    const result = verifyDirectoryRead({
      directory: 'test-county-townships',
      sourceUrl: 'https://www.samplecounty.gov/officials.html',
      rows,
      expectedHosts: ['samplecounty.gov'],
      expectedPageTokens: ['Sample County'],
      pageLeadText: 'Sample County Directory of Public Officials',
      seatLimits,
      expectedPlaceHeadings: 2,
    });
    expect(result.ok).toBe(true);
    expect(result.issues).toEqual([]);
    expect(result.stats).toEqual({
      totalRows: 4,
      holderRows: 4,
      distinctPlaces: 2,
      checkedSeatGroups: 3,
    });
  });

  it('catches wrong-page swaps when neither host nor page lead matches', () => {
    const result = verifyDirectoryRead({
      directory: 'test-circuit-judges',
      sourceUrl: 'https://www.otherdistrict.org/school-directory',
      rows: [makeRow({ unitName: 'Pine', officeTitle: 'Circuit Judge', name: 'Alice Carter' })],
      expectedHosts: ['courts.state.gov'],
      expectedPageTokens: ['Twelfth Judicial Circuit'],
      pageLeadText: 'Pine Unified School District Staff Directory',
    });
    expect(result.ok).toBe(false);
    expect(result.issues.map((i) => i.code)).toContain('wrong_page');
  });

  it('uses template seat limits rather than a hardcoded word list', () => {
    const rows = [
      makeRow({ unitName: 'Oakwood', officeTitle: 'Supervisor', name: 'Alice Carter' }),
      makeRow({ unitName: 'Oakwood', officeTitle: 'Supervisor', name: 'Brian Lopez' }),
      makeRow({ unitName: 'Oakwood', officeTitle: 'Supervisor', name: 'Carol Diaz' }),
    ];
    // Multi-seat soil/township board of 3 supervisors passes when template says 3 seats.
    const multiSeat = verifyDirectoryRead({
      directory: 'test-swcd',
      sourceUrl: 'https://www.samplecounty.gov/swcd',
      rows,
      seatLimits: new Map([['supervisor', 3]]),
    });
    expect(multiSeat.ok).toBe(true);

    // One-seat office with 2 holders fails when template says 1 seat.
    const singleSeat = verifyDirectoryRead({
      directory: 'test-town',
      sourceUrl: 'https://www.samplecounty.gov/towns',
      rows: [
        makeRow({ unitName: 'Oakwood', officeTitle: 'Fiscal Officer', name: 'Alice Carter' }),
        makeRow({ unitName: 'Oakwood', officeTitle: 'Fiscal Officer', name: 'Brian Lopez' }),
      ],
      seatLimits: new Map([['fiscal officer', 1]]),
    });
    expect(singleSeat.ok).toBe(false);
    expect(singleSeat.issues).toMatchObject([
      {
        code: 'seat_over_capacity',
        unit: 'Oakwood',
        office: 'Fiscal Officer',
        expected: 1,
        actual: 2,
      },
    ]);
  });

  it('catches office-word holders, heading mismatches, and leaked contact data', () => {
    const badHolder = directoryRow({
      directory: 'test-county',
      unit: { state: 'WI', name: 'Boulder', kind: 'township', county: 'Sample' },
      officeTitle: 'Supervisor',
      holder: {
        full: 'Vice Chair',
        first: 'Vice',
        middle: null,
        last: 'Chair',
        suffix: null,
        nickname: null,
      },
      sourceUrl: 'https://www.samplecounty.gov/towns.pdf',
      quote: 'Boulder | Supervisor | Vice Chair | 555-234-5678',
      readOn: '2026-12-24',
    });

    const result = verifyDirectoryRead({
      directory: 'test-county',
      sourceUrl: 'https://www.samplecounty.gov/towns.pdf',
      rows: [badHolder],
      expectedPlaceHeadings: 3,
    });
    expect(result.ok).toBe(false);
    expect(result.issues.map((i) => i.code)).toEqual([
      'contact_data',
      'office_word_holder',
      'place_heading_mismatch',
    ]);
  });
});

describe('buildReadFingerprint and compareFingerprints', () => {
  it('stores salted digests with zero raw personal names or contact strings', () => {
    const html = `
      <html><body>
        <table>
          <tr><th>Office</th><th>Official</th></tr>
          <tr><td>Mayor</td><td>Alice Carter</td></tr>
          <tr><td>Clerk</td><td>Brian Lopez</td></tr>
        </table>
      </body></html>
    `;
    const rows = [
      makeRow({ unitName: 'Oakwood', officeTitle: 'Mayor', name: 'Alice Carter' }),
      makeRow({ unitName: 'Oakwood', officeTitle: 'Clerk', name: 'Brian Lopez' }),
    ];

    const fp = buildReadFingerprint({
      directory: 'test-city',
      readOn: '2026-12-24',
      sourceUrl: 'https://www.samplecounty.gov/city',
      byteLength: html.length,
      editionDate: '2026-12-01',
      rows,
      salt: 'unit-test-salt',
      html,
    });

    const serialized = JSON.stringify(fp);
    expect(serialized).not.toContain('Alice');
    expect(serialized).not.toContain('Carter');
    expect(serialized).not.toContain('Brian');
    expect(serialized).not.toContain('Lopez');
    expect(fp.holderHashes).toHaveLength(2);
    expect(fp.structure.kind).toBe('table');
    if (fp.structure.kind === 'table') {
      expect(fp.structure.tables[0]?.headers).toEqual(['Office', 'Official']);
      expect(fp.structure.tables[0]?.cellHashes).toHaveLength(3);
    }
  });

  it('extracts PDF column X positions and filters personal lines from headings', () => {
    const fp = buildReadFingerprint({
      directory: 'test-pdf',
      readOn: '2026-12-24',
      sourceUrl: 'https://www.samplecounty.gov/directory.pdf',
      byteLength: 4096,
      rows: [makeRow({ name: 'Alice Carter' })],
      salt: 'unit-test-salt',
      pdfItems: [
        { str: 'TOWNSHIP OFFICIALS', x: 40, y: 700 },
        { str: 'Town of Oakwood', x: 40, y: 680 },
        { str: 'clerk@oakwood.gov', x: 300, y: 660 },
        { str: 'Fiscal Officer', x: 60, y: 660 },
        { str: 'Trustee', x: 60, y: 640 },
      ],
    });
    expect(fp.structure.kind).toBe('pdf');
    if (fp.structure.kind === 'pdf') {
      expect(fp.structure.columnXs).toEqual([40, 60]);
      expect(fp.structure.headings).toContain('TOWNSHIP OFFICIALS');
      expect(fp.structure.headings).toContain('Town of Oakwood');
      expect(fp.structure.headings.join(' ')).not.toContain('clerk@oakwood.gov');
    }
  });

  it('disables straightening when holder overlap drops below 50%', () => {
    const salt = 'salt-v1';
    const fp1 = buildReadFingerprint({
      directory: 'test-dir',
      readOn: '2026-12-24',
      sourceUrl: 'https://www.samplecounty.gov/dir',
      byteLength: 1000,
      editionDate: '2026',
      rows: [
        makeRow({ officeTitle: 'Trustee', name: 'Alice Carter' }),
        makeRow({ officeTitle: 'Trustee', name: 'Brian Lopez' }),
        makeRow({ officeTitle: 'Trustee', name: 'Carol Diaz' }),
        makeRow({ officeTitle: 'Trustee', name: 'David Kim' }),
      ],
      salt,
    });
    const fpSame = buildReadFingerprint({
      directory: 'test-dir',
      readOn: '2027-01-15',
      sourceUrl: 'https://www.samplecounty.gov/dir',
      byteLength: 1050,
      editionDate: '2027',
      rows: [
        makeRow({ officeTitle: 'Trustee', name: 'Alice Carter' }),
        makeRow({ officeTitle: 'Trustee', name: 'Brian Lopez' }),
        makeRow({ officeTitle: 'Trustee', name: 'Carol Diaz' }),
        makeRow({ officeTitle: 'Trustee', name: 'Elena Novak' }),
      ],
      salt,
    });
    const fpTurnover = buildReadFingerprint({
      directory: 'test-dir',
      readOn: '2027-01-15',
      sourceUrl: 'https://www.samplecounty.gov/dir',
      byteLength: 1050,
      editionDate: '2027',
      rows: [
        makeRow({ officeTitle: 'Trustee', name: 'Alice Carter' }),
        makeRow({ officeTitle: 'Trustee', name: 'Frank Okafor' }),
        makeRow({ officeTitle: 'Trustee', name: 'Grace Patel' }),
        makeRow({ officeTitle: 'Trustee', name: 'Henry Quinn' }),
      ],
      salt,
    });

    const stableDiff = compareFingerprints(fp1, fpSame);
    expect(stableDiff.holderOverlapRatio).toBe(0.75);
    expect(stableDiff.canStraighten).toBe(true);
    expect(stableDiff.editionDateChanged).toBe(true);

    const turnoverDiff = compareFingerprints(fp1, fpTurnover);
    expect(turnoverDiff.holderOverlapRatio).toBe(0.25);
    expect(turnoverDiff.canStraighten).toBe(false);
  });
});

describe('straightenHtmlPage and computePdfXShift', () => {
  it('drops an inserted table column and renames shifted heading tags', () => {
    const oldHtml = `
      <div>
        <h2>Oakwood Township</h2>
        <h2>Maple Township</h2>
        <table>
          <tr><th>Office</th><th>Name</th></tr>
          <tr><td>Mayor</td><td>Alice Carter</td></tr>
          <tr><td>Clerk</td><td>Brian Lopez</td></tr>
          <tr><td>Treasurer</td><td>Carol Diaz</td></tr>
        </table>
      </div>
    `;
    const newHtml = `
      <div>
        <h3>Oakwood Township</h3>
        <h3>Maple Township</h3>
        <table>
          <tr><th>Code</th><th>Office</th><th>Name</th></tr>
          <tr><td>01</td><td>Mayor</td><td>Alice Carter</td></tr>
          <tr><td>02</td><td>Clerk</td><td>Brian Lopez</td></tr>
          <tr><td>03</td><td>Treasurer</td><td>Carol Diaz</td></tr>
        </table>
      </div>
    `;

    const res = straightenHtmlPage(oldHtml, newHtml, { holderOverlapRatio: 1 });
    expect(res.skippedReason).toBeNull();
    expect(res.actions).toContain('drop_columns:0');
    expect(res.actions).toContain('rename_tags:h3>h2');
    expect(res.html).toContain('<h2>Oakwood Township</h2>');
    expect(res.html).not.toContain('<th>Code</th>');
  });

  it('refuses to straighten when holder overlap is below 50%', () => {
    const res = straightenHtmlPage('<h2>A</h2>', '<h3>A</h3>', { holderOverlapRatio: 0.3 });
    expect(res.skippedReason).toBe('low_holder_overlap');
    expect(res.actions).toEqual([]);
    expect(res.html).toBe('<h3>A</h3>');
  });

  it('detects and reverses a uniform PDF horizontal margin shift', () => {
    const oldItems = [
      { str: 'Oakwood Township', x: 50, y: 700 },
      { str: 'Fiscal Officer', x: 70, y: 680 },
      { str: 'Alice Carter', x: 200, y: 680 },
      { str: 'Board Trustee', x: 70, y: 660 },
      { str: 'Brian Lopez', x: 200, y: 660 },
      { str: 'Carol Diaz', x: 200, y: 640 },
    ];
    const shifted = oldItems.map((item) => ({ ...item, x: item.x + 6 }));
    const result = computePdfXShift(oldItems, shifted);
    expect(result.shift).toBe(6);
    expect(result.matchedTokens).toBe(6);
    expect(result.consensusRatio).toBe(1);

    const restored = shiftPdfItems(shifted, result.shift);
    expect(restored).toEqual(oldItems);
  });
});
