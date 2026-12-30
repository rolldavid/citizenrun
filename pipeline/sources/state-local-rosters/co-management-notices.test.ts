import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  CO_MANAGEMENT_FIRM_HOSTS,
  CO_MANAGEMENT_REQUIRED_NEXT_ELECTION,
  classifyCoManagementEmptyLine,
  coManagementNoticeToRows,
  extractCoManagementNoticePdfText,
  filterCoManagementNoticeMedia,
  parseCoManagementNoticeText,
} from './co-management-notices.ts';

async function buildSyntheticNoticePdf(lines: readonly string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  let y = 740;
  for (const line of lines) {
    page.drawText(line, { x: 40, y, size: 10, font });
    y -= 16;
  }
  return new Uint8Array(await doc.save());
}

describe('co-management-notices', () => {
  it('filters WordPress media feeds to C.R.S. 32-1-809 disclosure PDFs only', () => {
    expect(CO_MANAGEMENT_FIRM_HOSTS.length).toBeGreaterThanOrEqual(15);
    const filtered = filterCoManagementNoticeMedia([
      {
        date: '2026-01-08T14:22:00',
        source_url:
          'https://fixture-metro.example.org/wp-content/uploads/2026/01/2026-32-1-809-Notice.pdf',
      },
      {
        date: '2026-01-12T09:00:00',
        source_url:
          'https://fixture-metro.example.org/wp-content/uploads/2026/01/Annual-Disclosure-Notice.pdf',
      },
      {
        date: '2026-01-12T09:00:00',
        source_url:
          'https://fixture-metro.example.org/wp-content/uploads/2026/01/Budget-Resolution.pdf',
      },
      {
        date: '2026-01-12T09:00:00',
        source_url:
          'https://fixture-metro.example.org/wp-content/uploads/2026/01/Disclosure-Banner.png',
      },
    ]);

    expect(filtered).toEqual([
      {
        filedOn: '2026-01-12',
        url: 'https://fixture-metro.example.org/wp-content/uploads/2026/01/Annual-Disclosure-Notice.pdf',
      },
      {
        filedOn: '2026-01-08',
        url: 'https://fixture-metro.example.org/wp-content/uploads/2026/01/2026-32-1-809-Notice.pdf',
      },
    ]);
  });

  it('parses the 5-line C.R.S. 32-1-809 notice format with starred next-ballot seats and rejects blank form placeholders', async () => {
    const pdf = await buildSyntheticNoticePdf([
      'ANNUAL TRANSPARENCY NOTICE - C.R.S. 32-1-809',
      'Pinecrest Ridge Metropolitan District No. 2',
      'Date of Next Regular Election: May 4, 2027',
      'Names of District Board Members',
      'Avery Mercer, President, May 2027*',
      'Jordan Ellis, Vice President, May 2029',
      'Morgan Vance, Secretary/Treasurer, May 2027*',
      'Name, Position',
      'Vacant, Director, May 2029',
      '* This office will be on the next regular election ballot.',
    ]);

    const text = await extractCoManagementNoticePdfText(pdf);
    const parsed = parseCoManagementNoticeText(text, {
      sourceUrl: 'https://fixture-metro.example.org/wp-content/uploads/2026/01/notice-32-1-809.pdf',
      filedOn: '2026-01-10',
    });

    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.districtName).toBe('Pinecrest Ridge Metropolitan District No. 2');
    expect(parsed.nextElectionDate).toBe(CO_MANAGEMENT_REQUIRED_NEXT_ELECTION);
    expect(parsed.lines).toHaveLength(5);
    expect(parsed.members).toHaveLength(3);
    expect(parsed.emptySeats).toBe(2);

    // Blank form line "Name, Position" and "Vacant" must never become people!
    expect(parsed.members.map((m) => [m.name, m.role, m.termEnd, m.upOnNextBallot])).toEqual([
      ['Avery Mercer', 'President', '2027-05-04', true],
      ['Jordan Ellis', 'Vice President', '2029-05-08', false],
      ['Morgan Vance', 'Secretary/Treasurer', '2027-05-04', true],
    ]);

    const rows = coManagementNoticeToRows(parsed, '2026-12-29');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      directory: 'co-management-notices',
      bodySize: 5,
      asOf: '2026-01-10',
      termEnd: '2027-05-04',
      role: 'President',
    });
  });

  it('rejects notices printing a stale old election date such as May 6, 2025', () => {
    const stale = parseCoManagementNoticeText(
      [
        'Silver Creek Metropolitan District No. 1',
        'Date of Next Regular Election: May 6, 2025',
        'Names of District Board Members',
        'Quinn Harrow, President, May 2025*',
        'Rowan Pell, Secretary, May 2027',
        'Taylor Brooks, Treasurer, May 2025*',
        'Casey Lindqvist, Director, May 2027',
        'Harper Thorne, Director, May 2027',
      ].join('\n'),
      {
        sourceUrl: 'https://fixture-metro.example.org/2025-disclosure.pdf',
        filedOn: '2025-01-10',
      },
    );

    expect(stale.ok).toBe(false);
    if (!stale.ok) {
      expect(stale.reason).toBe('stale_election_date');
    }
  });

  it('strictly classifies form blank placeholder variants as empty seats', () => {
    for (const blank of [
      'Name, Position',
      'Name / Position',
      'Name, Position, May 2027*',
      'Insert Name',
      'Vacant',
      'Vacancy, May 2029',
      'Candidate no longer eligible',
      'TBD',
    ]) {
      expect(classifyCoManagementEmptyLine(blank), blank).not.toBeNull();
    }
    expect(classifyCoManagementEmptyLine('Drew Mercer, President, May 2027*')).toBeNull();
  });

  it('rejects boards whose section does not contain exactly 5 lines', () => {
    const short = parseCoManagementNoticeText(
      [
        'Red Mesa Metropolitan District No. 4',
        'Next Regular Election: 4 May 2027',
        'Board of Directors',
        'Avery Mercer, President, May 2027*',
        'Jordan Ellis, Secretary, May 2029',
      ].join('\n'),
      {
        sourceUrl: 'https://fixture-metro.example.org/short.pdf',
        filedOn: '2026-01-12',
      },
    );
    expect(short.ok).toBe(false);
    if (!short.ok) {
      expect(short.reason).toBe('invalid_seat_count');
    }
  });
});
