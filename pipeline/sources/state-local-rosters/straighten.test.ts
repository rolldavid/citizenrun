import { describe, expect, it } from 'vitest';
import { load } from 'cheerio';
import { directoryRow, holderName } from './types.ts';
import type { DirectoryRow } from './types.ts';
import type { PdfItem } from './va.ts';
import {
  buildRosterFingerprint,
  computeHolderOverlap,
  findOfficeWordInName,
  straightenHtml,
  straightenPdfItems,
  straightenPersonName,
  stripLeadingEmailPrefix,
  stripTrailingOfficeRole,
  validateRosterRead,
} from './straighten.ts';

function makeRow(opts: {
  readonly unitName: string;
  readonly officeTitle: string;
  readonly holder?: string | null;
  readonly county?: string | null;
  readonly quote?: string;
}): DirectoryRow {
  const parsed =
    opts.holder === undefined || opts.holder === null
      ? null
      : (holderName(opts.holder) ?? {
          full: opts.holder,
          first: opts.holder.split(' ')[0] ?? null,
          middle: null,
          last: opts.holder.split(' ').at(-1) ?? null,
          suffix: null,
          nickname: null,
        });
  return directoryRow({
    directory: 'test-county-roster',
    unit: {
      state: 'IL',
      name: opts.unitName,
      kind: 'township',
      county: opts.county ?? 'DeKalb',
    },
    officeTitle: opts.officeTitle,
    holder: parsed,
    sourceUrl: 'https://dekalbcounty.org/officials',
    quote: opts.quote ?? `${opts.unitName} ${opts.officeTitle} ${opts.holder ?? ''}`.trim(),
    readOn: '2026-12-24',
  });
}

const BASE_HTML = `<!doctype html>
<html>
  <head><title>DeKalb County Township Officials</title></head>
  <body>
    <h1>DeKalb County Township Officials</h1>
    <h3>Afton Township</h3>
    <table>
      <tr><th>Office</th><th>Official</th><th>Term</th></tr>
      <tr><td>Supervisor</td><td>Alice Bennett</td><td>2029</td></tr>
      <tr><td>Clerk</td><td>Robert Carter</td><td>2029</td></tr>
      <tr><td>Assessor</td><td>Carol Dawson</td><td>2029</td></tr>
      <tr><td>Highway Commissioner</td><td>David Evans</td><td>2029</td></tr>
      <tr><td>Trustee</td><td>Ellen Foster</td><td>2029</td></tr>
      <tr><td>Trustee</td><td>Frank Graham</td><td>2029</td></tr>
      <tr><td>Trustee</td><td>Grace Hughes</td><td>2029</td></tr>
      <tr><td>Trustee</td><td>Henry Irving</td><td>2029</td></tr>
      <tr><td>Collector</td><td>Irene Jenkins</td><td>2029</td></tr>
      <tr><td>Moderator</td><td>James Kelly</td><td>2029</td></tr>
    </table>
    <p><strong>Certified Roster</strong></p>
  </body>
</html>`;

const BASE_HOLDERS = [
  'Alice Bennett',
  'Robert Carter',
  'Carol Dawson',
  'David Evans',
  'Ellen Foster',
  'Frank Graham',
  'Grace Hughes',
  'Henry Irving',
  'Irene Jenkins',
  'James Kelly',
];

const BASE_ROWS: DirectoryRow[] = BASE_HOLDERS.map((name, idx) =>
  makeRow({
    unitName: 'Afton',
    officeTitle:
      idx < 4
        ? (['Supervisor', 'Clerk', 'Assessor', 'Highway Commissioner'][idx] ?? 'Trustee')
        : 'Trustee',
    holder: name,
  }),
);

describe('buildRosterFingerprint (zero-PII)', () => {
  it('stores salted hashes and table geometry without persisting any personal name', () => {
    const fp = buildRosterFingerprint({
      directory: 'il-dekalb-townships',
      url: 'https://dekalbcounty.org/officials',
      readOn: '2026-12-24',
      rows: BASE_ROWS,
      html: BASE_HTML,
      salt: 'fixed-test-salt',
    });

    const serialized = JSON.stringify(fp);
    for (const name of BASE_HOLDERS) {
      expect(serialized).not.toContain(name);
      const lastName = name.split(' ')[1] ?? '';
      expect(serialized).not.toContain(lastName);
    }
    expect(fp.holderHashes).toHaveLength(10);
    expect(fp.tables).toHaveLength(1);
    expect(fp.tables[0]?.columnCount).toBe(3);
    expect(fp.tables[0]?.headers).toEqual(['Office', 'Official', 'Term']);
    expect(fp.tagBindings.length).toBeGreaterThan(0);
  });
});

describe('straightenHtml', () => {
  it('mends an inserted first column and restores renamed heading/bold tags when overlap >= 50%', () => {
    const fp = buildRosterFingerprint({
      directory: 'il-dekalb-townships',
      url: 'https://dekalbcounty.org/officials',
      readOn: '2026-12-24',
      rows: BASE_ROWS,
      html: BASE_HTML,
      salt: 'salt-1',
    });

    // Simulate layout drift: inserted leading "#" column, h3 -> h4, strong -> b.
    const drifted = BASE_HTML.replace(/(<tr\b[^>]*>)/gi, '$1<td>#</td>')
      .replace(/<(\/?)h3\b/gi, '<$1h4')
      .replace(/<(\/?)strong\b/gi, '<$1b');

    const result = straightenHtml(fp, drifted);

    expect(result.applied).toBe(true);
    expect(result.refusedReason).toBeNull();
    expect(result.overlap.overlap).toBe(1);
    expect(result.log).toContain('col');
    expect(result.log.some((entry) => entry.startsWith('tag '))).toBe(true);

    const $ = load(result.html);
    const firstDataCells = $('table tr')
      .eq(1)
      .children('td,th')
      .map((_, el) => $(el).text().trim())
      .get();
    expect(firstDataCells).toEqual(['Supervisor', 'Alice Bennett', '2029']);
    expect($('h3').first().text().trim()).toBe('Afton Township');
    expect($('strong').first().text().trim()).toBe('Certified Roster');
  });

  it('restores original column positions when columns are reordered and an extra column is added', () => {
    const fp = buildRosterFingerprint({
      directory: 'il-dekalb-townships',
      url: 'https://dekalbcounty.org/officials',
      readOn: '2026-12-24',
      rows: BASE_ROWS,
      html: BASE_HTML,
      salt: 'salt-reorder',
    });

    const swappedHtml = `<!doctype html>
    <html><body>
      <h3>Afton Township</h3>
      <table>
        <tr><th>Term</th><th>Notes</th><th>Official</th><th>Office</th></tr>
        <tr><td>2029</td><td>Active</td><td>Alice Bennett</td><td>Supervisor</td></tr>
        <tr><td>2029</td><td>Active</td><td>Robert Carter</td><td>Clerk</td></tr>
        <tr><td>2029</td><td>Active</td><td>Carol Dawson</td><td>Assessor</td></tr>
        <tr><td>2029</td><td>Active</td><td>David Evans</td><td>Highway Commissioner</td></tr>
        <tr><td>2029</td><td>Active</td><td>Ellen Foster</td><td>Trustee</td></tr>
        <tr><td>2029</td><td>Active</td><td>Frank Graham</td><td>Trustee</td></tr>
        <tr><td>2029</td><td>Active</td><td>Grace Hughes</td><td>Trustee</td></tr>
        <tr><td>2029</td><td>Active</td><td>Henry Irving</td><td>Trustee</td></tr>
        <tr><td>2029</td><td>Active</td><td>Irene Jenkins</td><td>Collector</td></tr>
        <tr><td>2029</td><td>Active</td><td>James Kelly</td><td>Moderator</td></tr>
      </table>
    </body></html>`;

    const result = straightenHtml(fp, swappedHtml);
    expect(result.applied).toBe(true);
    expect(result.log).toContain('col');

    const $ = load(result.html);
    const firstDataCells = $('table tr')
      .eq(1)
      .children('td,th')
      .map((_, el) => $(el).text().trim())
      .get();
    expect(firstDataCells).toEqual(['Supervisor', 'Alice Bennett', '2029']);
  });

  it('still mends column shift at 70% overlap (30% turnover) above the 50% safety gate', () => {
    const fp = buildRosterFingerprint({
      directory: 'il-dekalb-townships',
      url: 'https://dekalbcounty.org/officials',
      readOn: '2026-12-24',
      rows: BASE_ROWS,
      html: BASE_HTML,
      salt: 'salt-70',
    });

    // Replace 3 of 10 names (70% overlap) and insert a new first column.
    const drifted = BASE_HTML.replace('Henry Irving', 'Nora Peterson')
      .replace('Irene Jenkins', 'Oscar Quinn')
      .replace('James Kelly', 'Paula Ross')
      .replace(/(<tr\b[^>]*>)/gi, '$1<td>1</td>');

    const result = straightenHtml(fp, drifted);
    expect(result.overlap.overlap).toBeCloseTo(0.7, 5);
    expect(result.applied).toBe(true);
    expect(result.refusedReason).toBeNull();
    expect(result.log).toContain('col');
  });

  it('REFUSES to straighten at 30% overlap (70% post-election turnover)', () => {
    const fp = buildRosterFingerprint({
      directory: 'il-dekalb-townships',
      url: 'https://dekalbcounty.org/officials',
      readOn: '2026-12-24',
      rows: BASE_ROWS,
      html: BASE_HTML,
      salt: 'salt-turnover',
    });

    // Replace 7 of 10 names -> 30% overlap (< 50% safety gate).
    const postElectionHtml = BASE_HTML.replace('David Evans', 'Liam Adams')
      .replace('Ellen Foster', 'Maya Brooks')
      .replace('Frank Graham', 'Noah Cooper')
      .replace('Grace Hughes', 'Olivia Diaz')
      .replace('Henry Irving', 'Peter Edwards')
      .replace('Irene Jenkins', 'Quinn Flores')
      .replace('James Kelly', 'Rachel Green')
      .replace(/(<tr\b[^>]*>)/gi, '$1<td>NEW</td>')
      .replace(/<(\/?)h3\b/gi, '<$1h4');

    const overlap = computeHolderOverlap(fp, { html: postElectionHtml });
    expect(overlap.matched).toBe(3);
    expect(overlap.total).toBe(10);
    expect(overlap.overlap).toBeCloseTo(0.3, 5);
    expect(overlap.allowed).toBe(false);

    const result = straightenHtml(fp, postElectionHtml);
    expect(result.applied).toBe(false);
    expect(result.refusedReason).toBe('insufficient_holder_overlap');
    expect(result.html).toBe(postElectionHtml);
    expect(result.log).toEqual([]);
  });
});

describe('straightenPdfItems', () => {
  const oldPdfItems: PdfItem[] = [
    { str: 'Afton Township', x: 40, y: 720, width: 80 },
    { str: 'Supervisor', x: 40, y: 700, width: 60 },
    { str: 'Alice Bennett', x: 200, y: 700, width: 80 },
    { str: 'Clerk', x: 40, y: 680, width: 40 },
    { str: 'Robert Carter', x: 200, y: 680, width: 80 },
    { str: 'Assessor', x: 40, y: 660, width: 50 },
    { str: 'Carol Dawson', x: 200, y: 660, width: 80 },
    { str: 'Highway Commissioner', x: 40, y: 640, width: 110 },
    { str: 'David Evans', x: 200, y: 640, width: 80 },
    { str: 'Trustee', x: 40, y: 620, width: 50 },
    { str: 'Ellen Foster', x: 200, y: 620, width: 80 },
  ];

  const pdfRows = [
    makeRow({ unitName: 'Afton', officeTitle: 'Supervisor', holder: 'Alice Bennett' }),
    makeRow({ unitName: 'Afton', officeTitle: 'Clerk', holder: 'Robert Carter' }),
    makeRow({ unitName: 'Afton', officeTitle: 'Assessor', holder: 'Carol Dawson' }),
    makeRow({ unitName: 'Afton', officeTitle: 'Highway Commissioner', holder: 'David Evans' }),
    makeRow({ unitName: 'Afton', officeTitle: 'Trustee', holder: 'Ellen Foster' }),
  ];

  it('mends a uniform 6-point horizontal PDF margin shift when >= 5 anchors agree > 60%', () => {
    const fp = buildRosterFingerprint({
      directory: 'mn-morrison-townships',
      url: 'https://co.morrison.mn.us/townships.pdf',
      readOn: '2026-12-24',
      rows: pdfRows,
      pdfItems: oldPdfItems,
      salt: 'pdf-salt',
    });

    const shiftedPdf = oldPdfItems.map((item) => ({ ...item, x: item.x + 6 }));
    const result = straightenPdfItems(fp, shiftedPdf);

    expect(result.applied).toBe(true);
    expect(result.refusedReason).toBeNull();
    expect(result.offsetX).toBe(6);
    expect(result.matchedAnchors).toBeGreaterThanOrEqual(5);
    expect(result.modalAgreement).toBeGreaterThan(0.6);
    expect(result.items[2]?.x).toBe(200);
  });

  it('refuses PDF shift when holder overlap drops below 50%', () => {
    const fp = buildRosterFingerprint({
      directory: 'mn-morrison-townships',
      url: 'https://co.morrison.mn.us/townships.pdf',
      readOn: '2026-12-24',
      rows: pdfRows,
      pdfItems: oldPdfItems,
      salt: 'pdf-salt-low',
    });

    // Only 1 of 5 holders kept (20% overlap).
    const turnedOverPdf = oldPdfItems.map((item) => {
      const replacement: Record<string, string> = {
        'Robert Carter': 'Liam Adams',
        'Carol Dawson': 'Maya Brooks',
        'David Evans': 'Noah Cooper',
        'Ellen Foster': 'Olivia Diaz',
      };
      return { ...item, str: replacement[item.str] ?? item.str, x: item.x + 6 };
    });

    const result = straightenPdfItems(fp, turnedOverPdf);
    expect(result.applied).toBe(false);
    expect(result.refusedReason).toBe('insufficient_holder_overlap');
    expect(result.offsetX).toBe(0);
    expect(result.items).toBe(turnedOverPdf);
  });
});

describe('validateRosterRead (4 Universal Pre-Publish Guards)', () => {
  it('passes a clean read satisfying all four guards', () => {
    const rows = [
      makeRow({ unitName: 'Afton', officeTitle: 'Mayor', holder: 'Mary Ward' }),
      makeRow({ unitName: 'Afton', officeTitle: 'Trustee', holder: 'Thomas Judge' }),
      makeRow({ unitName: 'Afton', officeTitle: 'Trustee', holder: 'Edward Smith' }),
      makeRow({ unitName: 'Malta', officeTitle: 'Mayor', holder: 'John Ward Jr.' }),
    ];

    const verdict = validateRosterRead({
      rows,
      expectedHost: 'dekalbcounty.org',
      expectedJurisdictions: ['DeKalb County'],
      documentUrl: 'https://dekalbcounty.org/township-officials',
      documentHead: 'DeKalb County Elected Officials Directory',
      seatCapacities: { mayor: 1, trustee: 3 },
      expectedPlaceHeadings: 2,
    });

    expect(verdict.ok).toBe(true);
    expect(verdict.violations).toEqual([]);
  });

  it('Guard 1 (Right-Page): catches a page belonging to the wrong county or host', () => {
    const rows = [makeRow({ unitName: 'Afton', officeTitle: 'Mayor', holder: 'Alice Bennett' })];

    const verdict = validateRosterRead({
      rows,
      expectedHost: 'livingstoncounty.us',
      expectedJurisdictions: ['Livingston County'],
      documentUrl: 'https://othercounty.gov/school-directory',
      documentHead: 'Wyoming County School Board Directory',
    });

    expect(verdict.ok).toBe(false);
    expect(verdict.violations.some((v) => v.guard === 'right_page')).toBe(true);
  });

  it('Guard 2 (Template Seat-Capacity): catches 2 holders in a 1-seat office and board overflow', () => {
    const rows = [
      makeRow({ unitName: 'Afton', officeTitle: 'Mayor', holder: 'Alice Bennett' }),
      makeRow({ unitName: 'Afton', officeTitle: 'Mayor', holder: 'Robert Carter' }),
      makeRow({ unitName: 'Afton', officeTitle: 'Township Board', holder: 'Carol Dawson' }),
      makeRow({ unitName: 'Afton', officeTitle: 'Township Board', holder: 'David Evans' }),
      makeRow({ unitName: 'Afton', officeTitle: 'Township Board', holder: 'Ellen Foster' }),
      makeRow({ unitName: 'Afton', officeTitle: 'Township Board', holder: 'Frank Graham' }),
    ];

    const verdict = validateRosterRead({
      rows,
      seatCapacities: { mayor: 1, 'township board': 3 },
    });

    expect(verdict.ok).toBe(false);
    const capacityViolations = verdict.violations.filter((v) => v.guard === 'seat_capacity');
    expect(capacityViolations).toHaveLength(2);
    expect(capacityViolations[0]?.message).toContain('2 holders for 1 template seat');
    expect(capacityViolations[1]?.message).toContain('4 holders for 3 template seat');
  });

  it('Guard 3 (Office-Word-as-Name): rejects office titles and menu/desk phrases while allowing Ward, Justice, Officer, and double surnames', () => {
    // Real surnames and first names that coincide with office words pass cleanly.
    expect(findOfficeWordInName('Mary Ward', 'Ward')).toBeNull();
    expect(findOfficeWordInName('Thomas Judge', 'Judge')).toBeNull();
    expect(findOfficeWordInName('John Ward Jr.', 'Ward')).toBeNull();
    expect(findOfficeWordInName('Edward Howard', 'Howard')).toBeNull();
    expect(findOfficeWordInName('Ward Bennett', 'Bennett')).toBeNull();
    expect(findOfficeWordInName('Justice Parker', 'Parker')).toBeNull();
    expect(findOfficeWordInName('Morgan Officer', 'Officer')).toBeNull();
    expect(findOfficeWordInName('Elena Ward-Miller', 'Ward-Miller')).toBeNull();
    expect(findOfficeWordInName('Elena Smith-Ward', 'Smith-Ward')).toBeNull();
    expect(findOfficeWordInName('Elena Ward Miller', 'Ward Miller')).toBeNull();
    // Space-separated double surname as parsed by `holderName` (`last = 'Miller'`) passes too.
    const doubleLastHolder = holderName('Elena Ward Miller');
    expect(doubleLastHolder).not.toBeNull();
    if (doubleLastHolder !== null) {
      expect(findOfficeWordInName(doubleLastHolder.full, doubleLastHolder.last)).toBeNull();
    }
    expect(findOfficeWordInName('First Ward Miller', 'Miller')).toBe('ward');
    expect(findOfficeWordInName('North Ward Miller', 'Miller')).toBe('ward');
    expect(findOfficeWordInName('Elena Ward 1', '1')).toBe('ward');
    expect(findOfficeWordInName('John Speaker', 'Speaker')).toBeNull();
    expect(findOfficeWordInName('Sarah Parks', 'Parks')).toBeNull();
    expect(findOfficeWordInName('David West', 'West')).toBeNull();
    expect(findOfficeWordInName('Bill West', 'West')).toBeNull();
    expect(findOfficeWordInName('Robert Law', 'Law')).toBeNull();
    expect(findOfficeWordInName('Karen Land', 'Land')).toBeNull();

    // Pure office titles, navigation/menu phrases, and county desk names are stopped.
    expect(findOfficeWordInName('Vice Chair', 'Chair')).toBe('vice');
    expect(findOfficeWordInName('Ward Clerk', 'Clerk')).toBe('ward');
    expect(findOfficeWordInName('North Ward', 'Ward')).toBe('ward');
    expect(findOfficeWordInName('Judge Mary Smith', 'Smith')).toBe('judge');
    expect(findOfficeWordInName('County Clerk', 'Clerk')).toBe('county');
    expect(findOfficeWordInName('Same As Above', 'Above')).toBe('same');
    for (const nonPerson of [
      'Contact Us',
      'Human Resources',
      'Juvenile Probation',
      'Veterans Assistance',
      'Designated Newspapers',
      'Annual Report',
      'Document Center',
      'Powered By',
      'Right To Know',
      'County Seal',
      'Not Available',
      'Meet The Team',
      'Birth Certificates',
      'Civil Process',
      'Dog Control',
      'Animal Control',
      'Dog Control Officer',
      'Land Use',
      'Vital Statistics',
      'Zoning Enforcement',
      'Building Inspector',
      'Behavioral Health',
      'Local Registrar',
      'Town Meeting',
      'Police Officer',
      'Justice Court',
    ]) {
      expect(findOfficeWordInName(nonPerson), nonPerson).not.toBeNull();
    }

    const stoppedEvents: {
      readonly word: string;
      readonly list: string;
      readonly office: string;
    }[] = [];
    const rows = [
      makeRow({ unitName: 'Afton', officeTitle: 'Trustee', holder: 'Vice Chair' }),
      makeRow({ unitName: 'Afton', officeTitle: 'Town Board', holder: 'Dog Control' }),
      makeRow({ unitName: 'Afton', officeTitle: 'Sheriff', holder: 'Ward Bennett' }),
      makeRow({ unitName: 'Afton', officeTitle: 'County Clerk', holder: 'Justice Parker' }),
      makeRow({ unitName: 'Afton', officeTitle: 'Trustee', holder: 'Morgan Officer' }),
      makeRow({ unitName: 'Afton', officeTitle: 'Trustee', holder: 'Mary Ward' }),
      makeRow({ unitName: 'Afton', officeTitle: 'Trustee', holder: 'Thomas Judge' }),
    ];

    const verdict = validateRosterRead({
      rows,
      onStoppedRow: (event) => stoppedEvents.push(event),
    });
    expect(verdict.ok).toBe(false);
    const nameViolations = verdict.violations.filter((v) => v.guard === 'office_word_as_name');
    expect(nameViolations).toHaveLength(2);
    expect(nameViolations.map((v) => v.rowIndex)).toEqual([0, 1]);
    expect(stoppedEvents).toEqual([
      { word: 'vice', list: 'test-county-roster', office: 'Trustee' },
      { word: 'dog', list: 'test-county-roster', office: 'Town Board' },
    ]);
    expect(nameViolations[0]?.list).toBe('test-county-roster');
    expect(nameViolations[0]?.office).toBe('Trustee');
    expect(nameViolations[0]?.word).toBe('vice');
  });

  it('holds a book when one office receives more names than twice its seats', () => {
    const withinDouble = [
      makeRow({ unitName: 'Afton', officeTitle: 'Mayor', holder: 'Alice Bennett' }),
      makeRow({ unitName: 'Afton', officeTitle: 'Mayor', holder: 'Robert Carter' }),
    ];
    const notHeld = validateRosterRead({ rows: withinDouble, seatCapacities: { mayor: 1 } });
    expect(notHeld.holdBook).toBe(false);
    expect(notHeld.violations.some((v) => v.guard === 'over_seat_book')).toBe(false);

    const overDouble = [
      makeRow({ unitName: 'Afton', officeTitle: 'Mayor', holder: 'Alice Bennett' }),
      makeRow({ unitName: 'Afton', officeTitle: 'Mayor', holder: 'Robert Carter' }),
      makeRow({ unitName: 'Afton', officeTitle: 'Mayor', holder: 'Carol Dawson' }),
    ];
    const held = validateRosterRead({ rows: overDouble, seatCapacities: { mayor: 1 } });
    expect(held.ok).toBe(false);
    expect(held.holdBook).toBe(true);
    expect(held.violations.some((v) => v.guard === 'over_seat_book')).toBe(true);
  });

  it('holderName strips leading titles and At Large while preserving Speaker as a surname', () => {
    expect(holderName('Deputy Speaker Jordan Rivera')?.full).toBe('Jordan Rivera');
    expect(holderName('Majority Leader Casey Brooks')?.full).toBe('Casey Brooks');
    expect(holderName('Speaker Morgan Ellis')?.full).toBe('Morgan Ellis');
    expect(holderName('Speaker A. Morgan Ellis')?.full).toBe('A. Morgan Ellis');
    expect(holderName('At Large Taylor Bennett')).toBeNull();
    expect(holderName('Taylor Bennett, At Large')?.full).toBe('Taylor Bennett');
    // Speaker is also a surname: keep it untouched as a last name or when fewer than 2 words follow.
    expect(holderName('John Speaker')?.full).toBe('John Speaker');
    expect(holderName('Speaker Ellis')?.full).toBe('Speaker Ellis');
  });

  it('strips trailing board/office role suffixes from real names while still rejecting pure role strings', () => {
    expect(stripTrailingOfficeRole('Jane Doe Chairperson')).toEqual({
      name: 'Jane Doe',
      role: 'Chairperson',
    });
    expect(stripTrailingOfficeRole('John Smith Vice Chairperson')).toEqual({
      name: 'John Smith',
      role: 'Vice Chairperson',
    });
    expect(stripTrailingOfficeRole('Alice Brown, Vice Chair')).toEqual({
      name: 'Alice Brown',
      role: 'Vice Chair',
    });
    expect(stripTrailingOfficeRole('Robert Carter Jr. Secretary/Treasurer')).toEqual({
      name: 'Robert Carter Jr.',
      role: 'Secretary/Treasurer',
    });

    // Real names with trailing roles pass Guard 3 instead of being dropped.
    expect(findOfficeWordInName('Jane Doe Chairperson', 'Chairperson')).toBeNull();
    expect(findOfficeWordInName('John Smith Vice Chairperson', 'Chairperson')).toBeNull();
    expect(findOfficeWordInName('Alice Brown, Chair', 'Chair')).toBeNull();

    // Pure role strings and leading titles remain rejected.
    expect(stripTrailingOfficeRole('Vice Chairperson')).toEqual({
      name: 'Vice Chairperson',
      role: null,
    });
    expect(findOfficeWordInName('Vice Chairperson', 'Chairperson')).toBe('vice');
    expect(findOfficeWordInName('Chairperson', 'Chairperson')).toBe('chairperson');
    expect(findOfficeWordInName('County Clerk', 'Clerk')).toBe('county');
    expect(findOfficeWordInName('Judge Mary Smith', 'Smith')).toBe('judge');
  });

  it('rejects menu words and leading question words while keeping real surnames in last-word position and stripping glued Email/Alternate affixes', () => {
    // Every surname-bearing menu word passes when it sits in the final surname slot (including before Jr./Sr.).
    for (const realPerson of [
      'Alice Arts',
      'Owen Breach',
      'Mark Chamber',
      'Lisa Channel',
      'John Close',
      'Casey Current',
      'Paul Data',
      'Kevin Files',
      'Amy Joint',
      'Eric Level',
      'Nora Links',
      'Brian Meals',
      'Mary Nurse',
      'Carlos Plaza',
      'Diane Public',
      'Jane Quick',
      'Anna Quick Jr.',
      'Tom Rail',
      'David Roof',
      'Beth Schools',
      'Alex Search',
      'Robert Service',
      'Sarah Session',
      'Sam Space',
      'Chris Stay',
      'Pat Student',
    ]) {
      const last =
        realPerson
          .replace(/\s+Jr\.$/u, '')
          .split(' ')
          .at(-1) ?? null;
      expect(findOfficeWordInName(realPerson, last), realPerson).toBeNull();
    }

    // Those same words are rejected whenever they appear before the last word.
    for (const menuPhrase of [
      'Arts Festival',
      'Breach Notice',
      'Chamber Commerce',
      'Channel Nine',
      'Close Menu',
      'Current Events',
      'Data Portal',
      'Files Ready',
      'Joint Committee',
      'Level Two',
      'Links Below',
      'Meals Program',
      'Nurse Office',
      'Plaza Parking',
      'Public Notice',
      'Quick Links',
      'Rail Transit',
      'Roof Repair',
      'Schools Open',
      'Search Archive',
      'Service Desk',
      'Session Notes',
      'Space Rental',
      'Stay Connected',
      'Student Council',
    ]) {
      expect(findOfficeWordInName(menuPhrase), menuPhrase).not.toBeNull();
    }

    // Unambiguous menu words are rejected in any slot.
    for (const menuPhrase of [
      'Popular Links',
      'Food Services',
      'Sample Ballots',
      'Menu Options',
      'Home Page',
      'Homepage Menu',
      'Homework Help',
      'Contact Form',
      'Voter Turnout',
      'Bargaining Unit',
      'Parent Handbook',
      'Youtube Channel',
    ]) {
      expect(findOfficeWordInName(menuPhrase), menuPhrase).not.toBeNull();
    }

    // Leading menu/question words are rejected in the first-word slot.
    for (const leadingPhrase of [
      'Our Mission',
      'How Voting Works',
      'What We Do',
      'Where To Vote',
      'Who We Are',
      'Why Participate',
      'Load More',
    ]) {
      expect(findOfficeWordInName(leadingPhrase), leadingPhrase).not.toBeNull();
    }

    // Glued leading "Email" and trailing "Alternate" are stripped from real people without
    // letting pure menu phrases pass.
    expect(stripLeadingEmailPrefix('Email Jane Doe')).toBe('Jane Doe');
    expect(stripLeadingEmailPrefix('Email: Jane Doe')).toBe('Jane Doe');
    expect(stripLeadingEmailPrefix('Email Us')).toBe('Email Us');
    expect(stripLeadingEmailPrefix('Email Address')).toBe('Email Address');

    expect(stripTrailingOfficeRole('Jane Doe Alternate')).toEqual({
      name: 'Jane Doe',
      role: 'Alternate',
    });
    expect(stripTrailingOfficeRole('Jane Doe (Alternate)')).toEqual({
      name: 'Jane Doe',
      role: 'Alternate',
    });

    expect(findOfficeWordInName('Email Jane Doe', 'Doe')).toBeNull();
    expect(findOfficeWordInName('Jane Doe Alternate', 'Alternate')).toBeNull();
    expect(findOfficeWordInName('Email Jane Doe Alternate', 'Alternate')).toBeNull();
    expect(findOfficeWordInName('Email Us', 'Us')).not.toBeNull();
    expect(findOfficeWordInName('Email Address', 'Address')).not.toBeNull();
    expect(findOfficeWordInName('Email Our Office', 'Office')).not.toBeNull();
    expect(findOfficeWordInName('Alternate Member', 'Member')).not.toBeNull();
    expect(findOfficeWordInName('John Alternate', 'Alternate')).toBe('alternate');
  });

  it('Guard 4 (Place-Heading Parity + Zero-PII): catches missing places and contact leakage', () => {
    const rows = [
      makeRow({
        unitName: 'Afton',
        officeTitle: 'Supervisor',
        holder: 'Alice Bennett',
        quote: 'Afton Supervisor Alice Bennett alice@example.com 555-234-5678',
      }),
    ];

    const verdict = validateRosterRead({
      rows,
      expectedPlaceHeadings: ['Afton', 'Malta', 'Cortland'],
    });

    expect(verdict.ok).toBe(false);
    expect(verdict.violations.some((v) => v.guard === 'place_heading_parity')).toBe(true);
    expect(verdict.violations.some((v) => v.guard === 'contact_pii')).toBe(true);
  });
});

describe('straightenPersonName', () => {
  it('reverses filed-order names with honorifics while preserving generational suffixes', () => {
    expect(straightenPersonName('Walker, Bradley Mark Mr.')).toBe('Bradley Mark Walker');
    expect(straightenPersonName('Smith, Jane Marie Ms.')).toBe('Jane Marie Smith');
    expect(straightenPersonName('Walker, Bradley Mark Jr.')).toBe('Bradley Mark Walker Jr.');
    expect(straightenPersonName('Walker, Jr., Bradley Mark Mr.')).toBe('Bradley Mark Walker Jr.');
    expect(straightenPersonName('Dr. Elena Maria Gonzalez III')).toBe('Elena Maria Gonzalez III');
  });
});
