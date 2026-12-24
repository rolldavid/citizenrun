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
});
