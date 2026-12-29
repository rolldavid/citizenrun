import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  KS_KSDE_ORGS_URL,
  KS_KSDE_SCHOOL_BOARDS,
  ksdeProfileUrl,
  parseKsdeOrgIndex,
  parseKsdeProfileBoard,
  readKansasKsdeSchoolBoards,
} from './ks-ksde-schools.ts';
import { cleanRows } from './types.ts';
import type { PdfItem } from './va.ts';

const READ_ON = '2026-12-24';
const NOW = new Date('2026-12-24T15:00:00.000Z');
const cell = (x: number, y: number, str: string, width = 80): PdfItem => ({ x, y, str, width });

const SAMPLE_ORGS_JSON = JSON.stringify({
  d: JSON.stringify([
    { orgNo: 'D0101', orgName: 'Erie-Galesburg' },
    { orgNo: 'D0207', orgName: 'Fort Leavenworth' },
    { orgNo: 'D0239', orgName: 'North Ottawa County' },
    { orgNo: 'D0309', orgName: 'Nickerson' },
  ]),
});

const USD_101_PAGE: PdfItem[] = [
  cell(40, 760, 'USD 101 Erie-Galesburg — Budget at a Glance 2026-27'),
  cell(40, 710, 'Board Members'),
  cell(340, 710, 'Key Staff'),
  cell(40, 690, 'Alex Rivera, President'),
  cell(180, 690, '104 Oak Lane, Erie, KS 66733  (620) 555-0101  arivera@example.test'),
  cell(340, 690, 'Pat Admin, Superintendent'),
  cell(40, 670, 'Morgan Lee - Vice President'),
  cell(180, 670, 'PO Box 42, Galesburg, KS 66740  mlee@example.test'),
  cell(340, 670, 'Robin Clerk, Board Clerk'),
  cell(40, 650, 'Casey Patel, Position 3'),
  cell(40, 638, '212 Main Street, Erie, KS 66733'),
  cell(40, 620, 'Jordan Kim'),
  cell(40, 608, 'RR 2 Box 18, Erie, KS 66733  620-555-0144'),
  cell(40, 590, 'Taylor Brooks, Jr., District 5'),
  cell(40, 570, 'Samira Vance, At-Large'),
  cell(40, 550, 'Devon Ortiz'),
  cell(40, 530, 'Board Clerk: Dana Helper'),
  cell(40, 500, 'Key Staff'),
  cell(40, 480, 'Superintendent: Chris Leader'),
];

const USD_309_PAGE: PdfItem[] = [
  cell(40, 740, 'Board of Education'),
  cell(40, 720, 'Elena Cruz — President'),
  cell(40, 705, 'Marcus Delgado — Vice President'),
  cell(40, 690, 'Hannah Meyer'),
  cell(40, 675, 'Isaac Grant'),
  cell(40, 660, 'Nadia Park'),
  cell(40, 645, 'Owen Reed'),
  cell(40, 620, 'District Office'),
  cell(40, 605, 'Superintendent: Avery Boss'),
];

const USD_239_EMPTY_PAGE: PdfItem[] = [
  cell(40, 740, 'Board Members'),
  cell(40, 720, 'Key Staff'),
  cell(40, 700, 'Superintendent: Terry Staff'),
];

describe('ks-ksde-schools budget profile reader', () => {
  it('parses WCF orgsByYear index, builds Profile URLs, and excludes USD 207 Fort Leavenworth', () => {
    const districts = parseKsdeOrgIndex(SAMPLE_ORGS_JSON);
    expect(districts).toEqual([
      { orgNo: 'D0101', usdNumber: '101', name: 'Erie-Galesburg' },
      { orgNo: 'D0239', usdNumber: '239', name: 'North Ottawa County' },
      { orgNo: 'D0309', usdNumber: '309', name: 'Nickerson' },
    ]);
    expect(ksdeProfileUrl('101')).toBe(
      'https://www.ksde.gov/Portals/0/School%20Finance/budget/Budget_at_a_Glance/26-27_Summary/Profile101-2027.pdf',
    );
  });

  it('extracts 7 clean board members while stripping home addresses, phones, emails, and Key Staff', () => {
    const parsed = parseKsdeProfileBoard(
      [USD_101_PAGE],
      { orgNo: 'D0101', usdNumber: '101', name: 'Erie-Galesburg' },
      { sourceUrl: ksdeProfileUrl('101'), readOn: READ_ON },
    );
    expect(parsed.reviewNote).toBeNull();
    expect(parsed.rows).toHaveLength(7);
    expect(parsed.rows.map((r) => [r.holder?.full, r.role, r.seat])).toEqual([
      ['Alex Rivera', 'President', null],
      ['Devon Ortiz', null, null],
      ['Jordan Kim', null, null],
      ['Morgan Lee', 'Vice President', null],
      ['Samira Vance', null, 'At-Large'],
      ['Taylor Brooks, Jr.', null, 'District 5'],
      ['Casey Patel', null, 'Position 3'],
    ]);

    const serialized = JSON.stringify(parsed);
    for (const forbidden of [
      '104 Oak Lane',
      '212 Main Street',
      'PO Box 42',
      'RR 2 Box 18',
      '66733',
      '66740',
      '555-0101',
      '555-0144',
      'arivera@example.test',
      'mlee@example.test',
      'Pat Admin',
      'Robin Clerk',
      'Dana Helper',
      'Chris Leader',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });

  it('handles alternate Board of Education headings and sends empty/short boards to review without PII', () => {
    const usd309 = parseKsdeProfileBoard(
      [USD_309_PAGE],
      { orgNo: 'D0309', usdNumber: '309', name: 'Nickerson' },
      { sourceUrl: ksdeProfileUrl('309'), readOn: READ_ON },
    );
    expect(usd309.reviewNote).toBeNull();
    expect(usd309.rows).toHaveLength(6);

    const usd239 = parseKsdeProfileBoard(
      [USD_239_EMPTY_PAGE],
      { orgNo: 'D0239', usdNumber: '239', name: 'North Ottawa County' },
      { sourceUrl: ksdeProfileUrl('239'), readOn: READ_ON },
    );
    expect(usd239.rows).toEqual([]);
    expect(usd239.reviewNote).toBe(
      'USD 239 (North Ottawa County): 0 board members parsed (expected 5-7)',
    );
  });

  it('fetches index and profile PDFs end-to-end and aggregates clean rows + review notes', async () => {
    const pdf101 = Buffer.from('%PDF-1.4 usd-101');
    const pdf239 = Buffer.from('%PDF-1.4 usd-239');
    const pdf309 = Buffer.from('%PDF-1.4 usd-309');

    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [KS_KSDE_ORGS_URL]: { body: SAMPLE_ORGS_JSON, contentType: 'application/json' },
      [ksdeProfileUrl('101')]: { body: pdf101, contentType: 'application/pdf' },
      [ksdeProfileUrl('239')]: { body: pdf239, contentType: 'application/pdf' },
      [ksdeProfileUrl('309')]: { body: pdf309, contentType: 'application/pdf' },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: NOW });

    const res = await readKansasKsdeSchoolBoards(ctx, {
      readPdf: (bytes) => {
        const tag = Buffer.from(bytes).toString('utf8');
        if (tag.includes('usd-101')) return Promise.resolve([USD_101_PAGE]);
        if (tag.includes('usd-309')) return Promise.resolve([USD_309_PAGE]);
        return Promise.resolve([USD_239_EMPTY_PAGE]);
      },
    });

    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.directory).toBe(KS_KSDE_SCHOOL_BOARDS.key);
    expect(res.rows).toHaveLength(13);
    expect(res.counts.documents).toBe(4);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.unreadLines).toEqual([
      'USD 239 (North Ottawa County): 0 board members parsed (expected 5-7)',
    ]);
    expect(res.rows.some((r) => r.unit.name.includes('207'))).toBe(false);
    expect(JSON.stringify(res)).not.toMatch(/example\.test|Oak Lane|Main Street|PO Box|555-01/);
  });

  it('parses USD 272 parenthesized roles cleanly without extra words in names', () => {
    const usd272Page: PdfItem[] = [
      cell(258, 564, 'Board Members', 111),
      cell(72, 548, 'Brandi Duskie (Board President)', 164),
      cell(288, 548, 'Email: bduskie@example.test', 140),
      cell(72, 533, 'Ian Frasier (Vice President)', 136),
      cell(288, 533, 'Email: ifrasier@example.test', 158),
      cell(72, 518, 'Ces Reinert', 58),
      cell(288, 518, 'Email: creinert@example.test', 145),
      cell(72, 503, 'Chandra Doane', 81),
      cell(288, 503, 'Email: cdoane@example.test', 182),
      cell(72, 488, 'Aaron Gasper', 71),
      cell(288, 488, 'Email: agasper@example.test', 172),
      cell(72, 473, 'Steve Ahlvers', 69),
      cell(288, 473, 'Email: sahlvers@example.test', 171),
      cell(72, 458, 'Ashley Clausen', 77),
      cell(288, 458, 'Email: aclausen@example.test', 179),
      cell(282, 410, 'Key Staff', 62),
    ];

    const parsed = parseKsdeProfileBoard(
      [usd272Page],
      { orgNo: 'D0272', usdNumber: '272', name: 'Waconda' },
      { sourceUrl: ksdeProfileUrl('272'), readOn: READ_ON },
    );
    expect(parsed.reviewNote).toBeNull();
    expect(parsed.rows.map((r) => [r.holder?.full, r.role])).toEqual([
      ['Aaron Gasper', null],
      ['Ashley Clausen', null],
      ['Brandi Duskie', 'President'],
      ['Ces Reinert', null],
      ['Chandra Doane', null],
      ['Ian Frasier', 'Vice President'],
      ['Steve Ahlvers', null],
    ]);
    expect(JSON.stringify(parsed)).not.toMatch(/example\.test|\bBoard\s+President\b/u);
  });

  it('holds USD 254 three-column grid and two-list layouts instead of joining two names', () => {
    const usd254Grid: PdfItem[] = [
      cell(259, 401, 'BOARD MEMBERS', 108),
      cell(72, 374, 'Allen Dick', 53),
      cell(216, 374, 'Megan Shinliver', 80),
      cell(375, 374, 'Mark Suchy', 59),
      cell(72, 360, '100 Maple Rd', 120),
      cell(216, 360, '200 Oak St', 80),
      cell(375, 360, '300 Pine St', 80),
      cell(72, 332, 'Phone: 620-555-0101', 120),
      cell(216, 332, 'Phone: 620-555-0102', 120),
      cell(375, 332, 'Phone: 620-555-0103', 120),
      cell(72, 291, 'Jamie Phipps', 64),
      cell(216, 291, 'Andrea Farrar', 68),
      cell(369, 291, 'Micha Werner', 70),
      cell(72, 208, 'Leah Gerdes', 61),
      cell(282, 120, 'Key Staff', 62),
    ];

    const usd254 = parseKsdeProfileBoard(
      [usd254Grid],
      { orgNo: 'D0254', usdNumber: '254', name: 'Barber County North' },
      { sourceUrl: ksdeProfileUrl('254'), readOn: READ_ON },
    );
    expect(usd254.rows).toEqual([]);
    expect(usd254.reviewNote).toBe(
      'USD 254 (Barber County North): 0 board members parsed (expected 5-7)',
    );

    const twoListPages: PdfItem[][] = [
      [
        cell(258, 339, 'Board Members', 111),
        cell(72, 323, 'Ryan Durst (Pos. 6)', 100),
        cell(326, 323, 'Denise McNabb (Pos. 4)', 120),
        cell(72, 219, 'Ashley Edwards (Pos. 1)', 120),
        cell(324, 219, 'Bryon Rosine (Pos. 5)', 110),
        cell(72, 114, 'Todd Wallace (Pos. 2)', 110),
        cell(318, 114, 'Katelyn Haddock (Pos. 7)', 130),
      ],
      [
        cell(72, 500, 'Board of Education:', 110),
        cell(144, 485, 'Todd Wallace (President)', 125),
        cell(144, 470, 'Matt Hopkins (Vice President)', 150),
        cell(72, 426, 'Other Key Staff:', 90),
      ],
    ];
    const usd243 = parseKsdeProfileBoard(
      twoListPages,
      { orgNo: 'D0243', usdNumber: '243', name: 'Lebo-Waverly' },
      { sourceUrl: ksdeProfileUrl('243'), readOn: READ_ON },
    );
    expect(usd243.rows).toEqual([]);
    expect(usd243.reviewNote).toBe('USD 243 (Lebo-Waverly): 0 board members parsed (expected 5-7)');
  });

  it('parses USD 407 inline emails and strips Members: label without keeping Members or emails', () => {
    const usd407Page: PdfItem[] = [
      cell(258, 688, 'Board Members', 111),
      cell(72, 658, 'President:', 56),
      cell(216, 658, 'Brett Mai,', 50),
      cell(269, 658, 'bmai@example.test', 93),
      cell(72, 643, 'Vice President:', 81),
      cell(216, 643, 'Deanna Myers,', 77),
      cell(296, 643, 'dmyers@example.test', 106),
      cell(72, 613, 'Members:', 55),
      cell(216, 613, 'Kathy Wallert,', 71),
      cell(290, 613, 'kwallert@example.test', 108),
      cell(216, 598, 'Mandy Zweifel,', 77),
      cell(296, 598, 'mzweifel@example.test', 113),
      cell(216, 583, 'Joyce Ellis,', 52),
      cell(271, 583, 'jellis@example.test', 90),
      cell(216, 568, 'Nancy Schmitt,', 76),
      cell(295, 568, 'nschmitt@example.test', 112),
      cell(216, 553, 'Ron Wedel,', 58),
      cell(277, 553, 'rwedel@example.test', 103),
      cell(282, 505, 'Key Staff', 62),
    ];

    const parsed = parseKsdeProfileBoard(
      [usd407Page],
      { orgNo: 'D0407', usdNumber: '407', name: 'Russell County' },
      { sourceUrl: ksdeProfileUrl('407'), readOn: READ_ON },
    );
    expect(parsed.reviewNote).toBeNull();
    expect(parsed.rows.map((r) => [r.holder?.full, r.role])).toEqual([
      ['Brett Mai', 'President'],
      ['Deanna Myers', 'Vice President'],
      ['Joyce Ellis', null],
      ['Kathy Wallert', null],
      ['Mandy Zweifel', null],
      ['Nancy Schmitt', null],
      ['Ron Wedel', null],
    ]);
    for (const row of parsed.rows) {
      expect(row.holder?.full).not.toMatch(/\b(?:Members?|Board\s+Member|Clerk)\b/iu);
    }
    expect(JSON.stringify(parsed)).not.toContain('example.test');
  });

  it('keeps Name, Member lines, strips Clerk/Treasurer rows, drops contact-only lines, and passes cleanRows', () => {
    const memberCommaAndClerkPage: PdfItem[] = [
      cell(256, 429, 'Board Members', 114),
      cell(72, 410, 'Name', 30),
      cell(196, 410, 'Role', 25),
      cell(293, 410, 'Email', 30),
      cell(72, 384, 'President- Darren McDorman', 150),
      cell(252, 384, '116 N. Webb, Sample City, KS 67000', 168),
      cell(470, 384, '620-555-0110', 68),
      cell(72, 369, 'Vice President Kordell Kattenberg', 169),
      cell(252, 369, '616 N. Market, Sample City, KS 67000', 174),
      cell(72, 354, 'Eric Eaton, Member', 120),
      cell(72, 339, 'Jake Ginn, Board Member', 135),
      cell(72, 324, 'Andrea Palmer, Member - apalmer@example.test', 230),
      cell(72, 309, 'Laura Ireland - Ph. 620-555-0115', 190),
      cell(72, 294, 'Member-Whitney Rohrbaugh', 149),
      // Contact-only lines must still be dropped.
      cell(72, 282, 'onlycontact@example.test', 140),
      cell(72, 274, '620-555-0199', 80),
      cell(72, 266, 'Email Laura Ireland', 110),
      cell(72, 256, 'Treasurer-Anna Locke', 112),
      cell(72, 241, 'Clerk-Skyler Crumbliss', 114),
      cell(281, 216, 'Key Staff', 65),
    ];

    const parsed = parseKsdeProfileBoard(
      [memberCommaAndClerkPage],
      { orgNo: 'D0375', usdNumber: '375', name: 'Circle' },
      { sourceUrl: ksdeProfileUrl('375'), readOn: READ_ON },
    );
    expect(parsed.reviewNote).toBeNull();
    expect(parsed.rows.map((r) => [r.holder?.full, r.role])).toEqual([
      ['Andrea Palmer', null],
      ['Darren McDorman', 'President'],
      ['Eric Eaton', null],
      ['Jake Ginn', null],
      ['Kordell Kattenberg', 'Vice President'],
      ['Laura Ireland', null],
      ['Whitney Rohrbaugh', null],
    ]);

    // District names containing street-like words (Circle, Santa Fe Trail) must still pass cleanRows.
    const cleaned = cleanRows(parsed.rows);
    expect(cleaned.droppedContact).toBe(0);
    expect(cleaned.rows).toHaveLength(7);

    for (const row of cleaned.rows) {
      expect(row.holder?.full).not.toMatch(/\b(?:Members?|Board\s+Member|Clerk|Treasurer)\b/iu);
    }

    const serialized = JSON.stringify(cleaned.rows);
    for (const forbidden of [
      'Anna Locke',
      'Skyler Crumbliss',
      'Clerk',
      'Treasurer',
      'onlycontact',
      'apalmer',
      '555-01',
      '116 N. Webb',
      '616 N. Market',
    ]) {
      expect(serialized).not.toContain(forbidden);
    }
  });
});
