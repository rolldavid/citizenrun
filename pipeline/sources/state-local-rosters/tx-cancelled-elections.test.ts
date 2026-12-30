import { PDFDocument, StandardFonts } from '@cantoo/pdf-lib';
import { describe, expect, it } from 'vitest';
import {
  TX_CANCELLED_ELECTION_PAPERS,
  assertSingleTxOrderPaperUrl,
  classifyTxElectionPaper,
  extractTxOrderPdfText,
  matchTxOrderBodyToUnit,
  parseTxCancelledOrderText,
  txCancelledOrderToRows,
} from './tx-cancelled-elections.ts';

async function buildSyntheticOrderPdf(lines: readonly string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([612, 792]);
  let y = 740;
  for (const line of lines) {
    page.drawText(line, { x: 40, y, size: 10, font });
    y -= 15;
  }
  return new Uint8Array(await doc.save());
}

describe('tx-cancelled-elections', () => {
  it('enforces single-file PDF URLs and strictly refuses folder-listing URLs', () => {
    for (const entry of TX_CANCELLED_ELECTION_PAPERS) {
      expect(() => assertSingleTxOrderPaperUrl(entry.url)).not.toThrow();
    }
    expect(() =>
      assertSingleTxOrderPaperUrl(
        'https://www.egovlink.com/public_documents300/hayscounty/published_documents/departments/elections/2026/0502%20Uniform/Notices/',
      ),
    ).toThrow(/folder-listing/iu);
    expect(() =>
      assertSingleTxOrderPaperUrl('https://votetravis.gov/resources/required-notices/'),
    ).toThrow(/folder-listing/iu);
    expect(() =>
      assertSingleTxOrderPaperUrl('https://www.guadalupetx.gov/upload/page/0349/docs/notices'),
    ).toThrow(/directory index/iu);
  });

  it('distinguishes executed cancellation orders from certificates-only and plain notices of election', () => {
    expect(
      classifyTxElectionPaper(
        'CERTIFICATION OF UNOPPOSED STATUS\nI, the authority responsible for having the official ballot prepared, hereby certify...',
      ),
    ).toBe('certificate_only');
    expect(
      classifyTxElectionPaper(
        'ORDER CALLING CONFIRMATION ELECTION\nNotice of Election for Liberty Trails MUD.',
      ),
    ).toBe('notice_or_call_only');
    expect(
      classifyTxElectionPaper(
        'ORDER CANCELLING ELECTION AND DECLARING UNOPPOSED CANDIDATES ELECTED\nEast Hays County MUD 1',
      ),
    ).toBe('order_cancelling');
  });

  it('skips pre-2025 papers and rejects certificate-only filings', () => {
    const oldOrder = parseTxCancelledOrderText(
      [
        'ORDER CANCELLING ELECTION',
        'Fort Bend County MUD 232',
        'Passed, approved, and adopted this 20th day of March, 2024.',
        'The following unopposed candidates are hereby declared elected:',
        'Avery Mercer - Director',
      ].join('\n'),
    );
    expect(oldOrder.ok).toBe(false);
    if (!oldOrder.ok) expect(oldOrder.reason).toBe('pre_2025_paper');

    const certOnly = parseTxCancelledOrderText(
      [
        'CERTIFICATION OF UNOPPOSED CANDIDATES',
        'East Hays County MUD 1',
        'Dated: 2026-03-10',
        'Avery Mercer - Director',
      ].join('\n'),
    );
    expect(certOnly.ok).toBe(false);
    if (!certOnly.ok) expect(certOnly.reason).toBe('not_cancellation_order');
  });

  it('parses 2026+ board roll blocks with Vacant seats as empty, never infers board size, and matches body by name independent of county host', async () => {
    const pdf = await buildSyntheticOrderPdf([
      'ORDER CANCELLING ELECTION AND DECLARING UNOPPOSED CANDIDATES ELECTED',
      'Brazoria-Fort Bend Counties Municipal Utility District No. 3',
      'The Board composed as follows:',
      'Avery Mercer - President',
      'Jordan Ellis - Vice President',
      'Morgan Vance - Secretary',
      'Vacant - Assistant Secretary',
      'Whereupon a quorum was present.',
      'The following unopposed candidates are hereby declared elected:',
      'Avery Mercer - Place 1 - Term expires May 2030',
      'Quinn Harrow - Place 2 - Term expires May 2030',
      'Passed, approved, and adopted this 18th day of March, 2026.',
    ]);

    const text = await extractTxOrderPdfText(pdf);
    const parsed = parseTxCancelledOrderText(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;

    expect(parsed.daySigned).toBe('2026-03-18');
    expect(parsed.rollUsed).toBe(true);
    // "Vacant" is counted as an empty seat, never created as a person!
    expect(parsed.rollVacancies).toBe(1);
    // Partial 4-line roll must NEVER infer boardSize!
    expect(parsed.inferredBoardSize).toBeNull();
    expect(parsed.members.map((m) => m.name)).toEqual([
      'Avery Mercer',
      'Quinn Harrow',
      'Jordan Ellis',
      'Morgan Vance',
    ]);
    expect(parsed.members.some((m) => /vacant/iu.test(m.name))).toBe(false);

    // Body matching matches by district name/number even when posted on a different county host.
    const matched = matchTxOrderBodyToUnit(parsed.bodyName, [
      { key: 'census:900101', name: 'Brazoria-Fort Bend Counties MUD 3' },
      { key: 'census:900102', name: 'Fort Bend County MUD 34' },
    ]);
    expect(matched?.key).toBe('census:900101');

    const rows = txCancelledOrderToRows(parsed, {
      sourceUrl:
        'https://www.egovlink.com/public_documents300/hayscounty/published_documents/departments/elections/2026/0502%20Uniform/Notices/Sample-Order.pdf',
      readOn: '2026-12-29',
    });
    expect(rows).toHaveLength(4);
    expect(rows.every((r) => r.bodySize === null)).toBe(true);
  });

  it('ignores board rolls on 2025 papers and seats only candidates explicitly declared elected', () => {
    const parsed2025 = parseTxCancelledOrderText(
      [
        'ORDER CANCELLING ELECTION',
        'Springhollow MUD',
        'The roll was called:',
        'Rowan Pell - President',
        'Taylor Brooks - Vice President',
        'Whereupon a quorum was present.',
        'The following unopposed candidates are hereby declared elected:',
        'Casey Lindqvist - Director',
        'Adopted this 12th day of March, 2025.',
      ].join('\n'),
    );
    expect(parsed2025.ok).toBe(true);
    if (!parsed2025.ok) return;

    expect(parsed2025.rollUsed).toBe(false);
    expect(parsed2025.rollMembers).toEqual([]);
    expect(parsed2025.members.map((m) => m.name)).toEqual(['Casey Lindqvist']);
  });
});
