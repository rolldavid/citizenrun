import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { s09Context } from '../../__fixtures__/s09/zz-s09.ts';
import type { Fetcher } from '../../lib/fetch/types.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  NJ_UNION_DEMOCRATIC_COMMITTEE,
  NJ_UNION_REPUBLICAN_COMMITTEE,
  SOURCE_IDS,
  normalizeUnionMemberName,
  parseUnionCommitteePages,
  readNjUnionDemocraticCommittee,
  readNjUnionRepublicanCommittee,
  unionCommitteePdfUrl,
} from './nj-party-batch3.ts';
import type { PdfItem } from './va.ts';

const item = (x: number, y: number, str: string): PdfItem => ({ x, y, width: str.length * 5, str });

const DEM_PDF =
  'https://unioncountyvotes.com/wp-content/uploads/2026/08/Dem-County-Committee-2023-2027-8-11-26-1.pdf';
const REP_PDF =
  'https://unioncountyvotes.com/wp-content/uploads/2026/09/REP-COUNTY-COMMITTEE-2026-2030-9-8-26.pdf';

function listingHtml(extra = ''): string {
  return `<!doctype html><html><body>
    <a href="${DEM_PDF}">Democratic County Committee</a>
    <a href="${REP_PDF}">Republican County Committee</a>
    <a href="https://unioncountyvotes.com/privacy-policy/">Privacy Policy</a>
    ${extra}
  </body></html>`;
}

function refusedStreamFetcher(): Fetcher {
  return {
    fetch: () => Promise.resolve({ kind: 'challenge', status: 403 }),
    download: () => Promise.resolve({ kind: 'challenge', status: 403 }),
    stream: () => Promise.resolve({ kind: 'challenge', status: 403 }),
  };
}

describe('NJ Union County Committee batch3', () => {
  it('exports both Union County source IDs', () => {
    expect(SOURCE_IDS).toEqual([
      NJ_UNION_DEMOCRATIC_COMMITTEE.key,
      NJ_UNION_REPUBLICAN_COMMITTEE.key,
    ]);
  });

  it('normalizes ALL-CAPS names and rejects vacancies', () => {
    expect(normalizeUnionMemberName('JORDAN A. EXAMPLE')?.full).toBe('Jordan A. Example');
    expect(normalizeUnionMemberName('MORGAN SAMPLE JR.')?.full).toBe('Morgan Sample, Jr.');
    expect(normalizeUnionMemberName('VACANT')).toBeNull();
    expect(normalizeUnionMemberName('NO CANDIDATE FILED')).toBeNull();
  });

  it('finds unique PDF links and refuses unexpected Terms links', () => {
    expect(unionCommitteePdfUrl(listingHtml(), 'democratic')).toBe(DEM_PDF);
    expect(unionCommitteePdfUrl(listingHtml(), 'republican')).toBe(REP_PDF);
    expect(
      unionCommitteePdfUrl(listingHtml('<a href="/terms-of-use">Terms of Use</a>'), 'democratic'),
    ).toBeNull();
  });

  it('parses Democratic and Republican Union County committee PDFs and strips addresses/gender', () => {
    const demPages: PdfItem[][] = [
      [
        item(100, 700, 'UNION COUNTY DEMOCRATIC COMMITTEE'),
        item(100, 640, 'JUNE 2023 TO JUNE 2027'),
        item(100, 610, 'Revised 8/11/2026'),
      ],
      [item(100, 700, 'TABLE OF CONTENTS')],
      [
        item(200, 760, 'TOWNSHIP OF BERKELEY HEIGHTS'),
        item(40, 690, '1D'),
        item(130, 690, 'JORDAN EXAMPLE'),
        item(380, 690, '123 Maple St, Berkeley Heights, NJ 07922'),
        item(550, 690, 'M'),
        item(40, 660, '1D'),
        item(130, 660, 'MORGAN F. SAMPLE'),
        item(380, 660, '456 Oak Ave, Berkeley Heights, NJ 07922'),
        item(550, 660, 'F'),
        item(40, 630, '2D'),
        item(130, 630, 'VACANT'),
      ],
    ];

    const dem = parseUnionCommitteePages(demPages, 'democratic', DEM_PDF, '2026-12-23');
    expect(dem.kind).toBe('ok');
    if (dem.kind !== 'ok') return;
    expect(dem.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Berkeley Heights Township District 1', 'Jordan Example'],
      ['Berkeley Heights Township District 1', 'Morgan F. Sample'],
    ]);
    expect(dem.counts.droppedContact).toBe(0);
    for (const r of dem.rows) {
      expect(r.termEnd).toBe('2027-06');
      expect(r.asOf).toBe('2026-08-11');
      expect(r.quote).not.toMatch(/Maple|Oak|07922/u);
      expect(looksPersonal(r.quote)).toBe(false);
    }

    const repPages: PdfItem[][] = [
      [
        item(100, 700, 'UNION COUNTY REPUBLICAN COMMITTEE'),
        item(100, 640, 'JUNE 2026 TO JUNE 2030'),
        item(100, 610, 'Revised 9/8/2026'),
      ],
      [item(100, 700, 'TABLE OF CONTENTS')],
      [
        item(200, 760, 'TOWN OF WESTFIELD'),
        item(200, 730, 'SECOND WARD'),
        item(40, 690, '3D'),
        item(130, 690, 'AVERY FIXTURE'),
        item(380, 690, '789 Pine Rd, Westfield, NJ 07090'),
      ],
    ];
    const rep = parseUnionCommitteePages(repPages, 'republican', REP_PDF, '2026-12-23');
    expect(rep.kind).toBe('ok');
    if (rep.kind !== 'ok') return;
    expect(rep.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
      ['Westfield Town Ward 2 District 3', 'Avery Fixture'],
    ]);
    expect(rep.rows[0]?.termEnd).toBe('2030-06');
    expect(rep.counts.droppedContact).toBe(0);
  });

  it('fails closed on period expiry or HTTP 403 without writing to bucket', async () => {
    const expired = parseUnionCommitteePages([], 'democratic', DEM_PDF, '2027-07-01');
    expect(expired.kind).toBe('format');

    const bucket = createMemoryBucket();
    const ctx = s09Context(bucket, refusedStreamFetcher(), { now: '2026-12-23T03:00:00.000Z' });
    const demRes = await readNjUnionDemocraticCommittee(ctx);
    const repRes = await readNjUnionRepublicanCommittee(ctx);
    expect(demRes.kind).toBe('refused');
    expect(repRes.kind).toBe('refused');
    expect(bucket.keys()).toEqual([]);
  });
});
