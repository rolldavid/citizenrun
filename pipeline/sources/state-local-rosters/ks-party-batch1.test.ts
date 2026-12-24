import { describe, expect, it } from 'vitest';
import {
  KS_WYANDOTTE_PRECINCT_COMMITTEE,
  SOURCE_IDS,
  extractWyandotteCommitteePdfUrl,
  ksWyandottePeriod,
  parseWyandotteCommitteePdf,
} from './ks-party-batch1.ts';
import type { PdfItem } from './va.ts';

function buildWyandotteFixturePages(): PdfItem[][] {
  const items: PdfItem[] = [
    { str: 'Precinct Party Office', x: 8, y: 561, width: 100 },
    { str: 'Name', x: 135, y: 561, width: 40 },
    { str: 'Address', x: 222, y: 561, width: 50 },
    { str: 'Mailing Address', x: 415, y: 561, width: 80 },
    { str: 'Phone', x: 580, y: 561, width: 40 },
    { str: 'E-Mail', x: 671, y: 561, width: 40 },
  ];

  const entries = [
    ['BS01-01 Democratic Precinct', 'Committeewoman', 'Alice Example'],
    ['BS01-01 Democratic Precinct', 'Committeeman', 'Vacant'],
    ['BS02-01 Democratic Precinct', 'Committeewoman', 'Bob Sample'],
    ['BS04-01 Democratic Precinct', 'Committeeman', 'Carol Tester'],
    ['BS04-01 Democratic Precinct', 'Committeewoman', 'David Mock'],
    ['KC01-01 Democratic Precinct', 'Committeeman', 'Eve Fixture'],
    ['BS01-01 Republican Precinct', 'Committeeman', 'Frank Demo'],
    ['BS01-01 Republican Precinct', 'Committeewoman', 'Grace Alpha'],
    ['BS02-01 Republican Precinct', 'Committeewoman', 'Henry Beta'],
    ['BS04-01 Republican Precinct', 'Committeeman', 'Irene Gamma'],
    ['BS04-01 Republican Precinct', 'Committeewoman', 'Jack Delta'],
  ] as const;

  let y = 550;
  for (const [line1, line2, name] of entries) {
    items.push({ str: line1, x: 8, y, width: 110 });
    items.push({ str: line2, x: 8, y: y - 11, width: 70 });
    items.push({ str: name, x: 135, y: y - 5, width: 80 });
    if (name !== 'Vacant') {
      items.push({ str: '123 Main St, Kansas City, KS 66101', x: 222, y: y - 5, width: 150 });
      items.push({ str: '(913) 555-0100', x: 562, y: y - 5, width: 70 });
      items.push({ str: 'test@example.org', x: 642, y: y - 5, width: 90 });
    }
    y -= 24;
  }

  return [items];
}

describe('ks-party-batch1', () => {
  it('extracts Wyandotte County committee PDF link and validates 2026-2028 term window', () => {
    expect(SOURCE_IDS).toEqual(['ks-wyandotte-precinct-committee']);
    expect(ksWyandottePeriod('2026-12-23')).toBe(true);
    expect(ksWyandottePeriod('2026-07-01')).toBe(false);
    const url = extractWyandotteCommitteePdfUrl(
      '<a href="/s/Precinct-Committee-Offices-8-21-26-fpap.pdf">Dem/Rep Precinct Committee Persons</a>',
    );
    expect(url).toBe('https://wycovoteskck.gov/s/Precinct-Committee-Offices-8-21-26-fpap.pdf');
  });

  it('parses sitting Dem and Rep precinct committeemen/women and strips PII columns', () => {
    const pdfUrl = 'https://wycovoteskck.gov/s/Precinct-Committee-Offices-8-21-26-fpap.pdf';
    const res = parseWyandotteCommitteePdf(buildWyandotteFixturePages(), pdfUrl, '2026-12-23');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.directory).toBe(KS_WYANDOTTE_PRECINCT_COMMITTEE.key);
    expect(res.rows).toHaveLength(10);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows.filter((r) => r.party === 'democratic')).toHaveLength(5);
    expect(res.rows.filter((r) => r.party === 'republican')).toHaveLength(5);
    expect(res.rows.every((r) => !/Main St|555-|@example/i.test(r.quote))).toBe(true);
  });
});
