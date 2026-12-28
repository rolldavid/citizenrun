import { Readable } from 'node:stream';
import { looksPersonal } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  TX_JP,
  TX_JP_2028_SEATS,
  TX_JP_URL,
  parseTxJpHtml,
  readTexasJusticesOfThePeace,
  txJpPre2027TermEnd,
  txJpQuote,
  txJpSeatLabel,
} from './tx-jp.ts';
import { cleanRows } from './types.ts';

const HEADER = 'Court Type|Court|County|Name|Title|Address|Phone|AJR';

function renderTable(...rows: string[]): string {
  return (
    '<table id="tblSearchResults">' +
    [HEADER, ...rows]
      .map((r) => '<tr><td>' + r.replaceAll('|', '</td><td>') + '</td></tr>')
      .join('') +
    '</table>'
  );
}

describe('Texas Justices of the Peace OCA reader', () => {
  it('builds canonical seat labels for single precincts, places, joint precincts, and countywide courts', () => {
    expect(txJpSeatLabel('Precinct 1, Place 2')).toBe('Precinct 1, Place 2');
    expect(txJpSeatLabel('Justice Court, Pct. 4, Pl. 1')).toBe('Precinct 4, Place 1');
    expect(txJpSeatLabel('Justice of the Peace, Precinct 3')).toBe('Precinct 3');
    expect(txJpSeatLabel('Precincts 1 & 2')).toBe('Precincts 1 & 2');
    expect(txJpSeatLabel('Pct. 1 and 2, Pl. 1')).toBe('Precincts 1 & 2, Place 1');
    expect(txJpSeatLabel('Precincts 1, 2 & 3')).toBe('Precincts 1, 2 & 3');
    expect(txJpSeatLabel('Countywide')).toBe('Countywide');
    expect(txJpSeatLabel('Justice of the Peace')).toBe('Countywide');
    expect(txJpSeatLabel('Municipal Court')).toBeNull();
  });

  it('keeps Justice of the Peace Judges, skips Municipal Judges and non-judges, and never retains contact columns', () => {
    const html = renderTable(
      'Justice of the Peace|Precinct 1, Place 1|Harris|Jordan Mercer|Judge|100 Main St|555-0100|1',
      'Justice of the Peace|Precinct 1, Place 2|Harris|Avery Vance|Judge|100 Main St|555-0101|1',
      'Justice of the Peace|Precincts 1 & 2|Brewster|Casey Quinn|Judge|200 Oak Ave|555-0102|2',
      'Justice of the Peace|Countywide|Loving|Morgan Reyes|Judge|PO Box 1|555-0103|3',
      'Municipal|Austin Municipal Court|Travis|Taylor Brooks|Judge|300 Elm St|555-0104|4',
      'Justice of the Peace|Precinct 2|Travis|Riley Ellis|Associate Judge|400 Pine St|555-0105|5',
      'Justice of the Peace|Precinct 3|Travis|Vacant|Judge|400 Pine St|555-0106|6',
      'District|11th District Court|Harris|Devon Patel|Judge|500 Cedar St|555-0107|7',
    );

    const parsed = parseTxJpHtml(html, { sourceUrl: TX_JP_URL, readOn: '2026-12-24' });
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.seat, r.holder?.full, r.selection]),
    ).toEqual([
      ['Brewster County', 'Justice of the Peace', 'Precincts 1 & 2', 'Casey Quinn', 'elected'],
      ['Harris County', 'Justice of the Peace', 'Precinct 1, Place 1', 'Jordan Mercer', 'elected'],
      ['Harris County', 'Justice of the Peace', 'Precinct 1, Place 2', 'Avery Vance', 'elected'],
      ['Loving County', 'Justice of the Peace', 'Countywide', 'Morgan Reyes', 'elected'],
    ]);
    // Zero municipal judges, zero associate judges, zero contact info.
    expect(JSON.stringify(parsed?.rows)).not.toMatch(
      /Municipal|Taylor Brooks|Riley Ellis|555-|Main St/,
    );
  });

  it('fails closed on conflicting names for the same county and seat', () => {
    const html = renderTable(
      'Justice of the Peace|Precinct 1|Travis|Jordan Mercer|Judge|a|b|1',
      'Justice of the Peace|Precinct 1|Travis|Avery Vance|Judge|a|b|1',
      'Justice of the Peace|Precinct 2|Travis|Casey Quinn|Judge|a|b|1',
    );
    const parsed = parseTxJpHtml(html, { sourceUrl: TX_JP_URL, readOn: '2026-12-24' });
    expect(parsed?.rows.map((r) => r.seat)).toEqual(['Precinct 2']);
  });

  it('streams ajrdata.aspx through fetcher and enforces minimum row threshold', async () => {
    const html = renderTable(
      'Justice of the Peace|Precinct 1, Place 1|Harris|Jordan Mercer|Judge|a|b|1',
      'Justice of the Peace|Precinct 2|Travis|Casey Quinn|Judge|a|b|1',
    );
    const ctx = {
      today: '2026-12-24',
      fetcher: {
        async stream(req: { url: string }, consume: (body: Readable) => Promise<void>) {
          await consume(Readable.from([Buffer.from(html)]));
          return { kind: 'streamed', status: 200, finalUrl: req.url, aborted: false };
        },
      },
    } as unknown as RunContext;

    const ok = await readTexasJusticesOfThePeace(ctx, 2);
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.directory).toBe(TX_JP.key);
      expect(ok.rows).toHaveLength(2);
    }

    const tooFew = await readTexasJusticesOfThePeace(ctx, 600);
    expect(tooFew).toEqual({ kind: 'format', directory: TX_JP.key, url: TX_JP_URL });
  });

  it('formats proof text as "Precinct 1, Place 1" so the address filter never drops JP rows', () => {
    // Raw OCA court strings omit the comma ("Precinct 1 Place 1"), which would otherwise trip the
    // street-address pattern ("1 Place").
    const quote = txJpQuote('Precinct 1 Place 1', 'Harris', 'Jordan Mercer');
    expect(quote).toBe(
      'Justice of the Peace … Precinct 1, Place 1 … Harris … Jordan Mercer … Judge',
    );
    expect(looksPersonal(quote)).toBe(false);

    const html = renderTable(
      'Justice of the Peace|Precinct 1 Place 1|Harris|Jordan Mercer|Judge|100 Main St|555-0100|1',
      'Justice of the Peace|Precinct 1 Place 2|Harris|Avery Vance|Judge|100 Main St|555-0101|1',
      'Justice of the Peace|Precincts 1 & 2 Place 1|Bell|Casey Quinn|Judge|200 Oak Ave|555-0102|2',
    );
    const parsed = parseTxJpHtml(html, { sourceUrl: TX_JP_URL, readOn: '2026-12-24' });
    expect(parsed).not.toBeNull();
    expect(parsed?.rows).toHaveLength(3);
    const clean = cleanRows(parsed?.rows ?? []);
    expect(clean.droppedContact).toBe(0);
    expect(clean.rows).toHaveLength(3);
    expect(clean.rows[1]?.quote).toContain('Precinct 1, Place 1');
    expect(clean.rows[2]?.quote).toContain('Precinct 1, Place 2');
  });

  it('assigns termEnd 2026-12-31 for pre-2027 reads unless the seat votes in 2028', () => {
    expect(TX_JP_2028_SEATS.size).toBe(46);
    expect(txJpPre2027TermEnd('Harris County', 'Precinct 1, Place 1', '2026-12-24')).toBeNull();
    expect(txJpPre2027TermEnd('Harris County', 'Precinct 1, Place 2', '2026-12-24')).toBe(
      '2026-12-31',
    );
    expect(txJpPre2027TermEnd('Bexar County', 'Precinct 2', '2026-12-24')).toBeNull();
    expect(txJpPre2027TermEnd('Bexar County', 'Precinct 1', '2026-12-24')).toBe('2026-12-31');
    // Single-place 2028 precincts listed with "Place 1" in OCA keep their 2028 term,
    // while Place 2 still receives the 2026-12-31 end.
    for (const [county, seat] of [
      ['Bexar County', 'Precinct 2, Place 1'],
      ['Fort Bend County', 'Precinct 4, Place 1'],
      ['Hockley County', 'Precinct 1, Place 1'],
      ['Hudspeth County', 'Precinct 3, Place 1'],
      ['Rockwall County', 'Precinct 3, Place 1'],
      ['Rockwall County', 'Precinct 4, Place 1'],
    ] as const) {
      expect(txJpPre2027TermEnd(county, seat, '2026-12-28')).toBeNull();
    }
    expect(txJpPre2027TermEnd('Bexar County', 'Precinct 2, Place 2', '2026-12-28')).toBe(
      '2026-12-31',
    );
    // Ambiguous seats seen on both cycles fail closed and keep the 2026-12-31 end on pre-2027 reads.
    expect(txJpPre2027TermEnd('Brown County', 'Precinct 1', '2026-12-24')).toBe('2026-12-31');
    // Reads on or after 2027-01-01 never force the 2026-12-31 end.
    expect(txJpPre2027TermEnd('Harris County', 'Precinct 1, Place 2', '2027-01-12')).toBeNull();

    const html = renderTable(
      'Justice of the Peace|Precinct 1 Place 1|Harris|Jordan Mercer|Judge|a|b|1',
      'Justice of the Peace|Precinct 1 Place 2|Harris|Avery Vance|Judge|a|b|1',
      'Justice of the Peace|Precinct 2|Bexar|Casey Quinn|Judge|a|b|2',
      'Justice of the Peace|Precinct 1|Anderson|Morgan Reyes|Judge|a|b|3',
    );
    const dec = parseTxJpHtml(html, { sourceUrl: TX_JP_URL, readOn: '2026-12-24' });
    expect(dec?.rows.map((r) => [r.unit.name, r.seat, r.termEnd])).toEqual([
      ['Anderson County', 'Precinct 1', '2026-12-31'],
      ['Bexar County', 'Precinct 2', null],
      ['Harris County', 'Precinct 1, Place 1', null],
      ['Harris County', 'Precinct 1, Place 2', '2026-12-31'],
    ]);

    const jan = parseTxJpHtml(html, { sourceUrl: TX_JP_URL, readOn: '2027-01-12' });
    expect(jan?.rows.every((r) => r.termEnd === null)).toBe(true);
  });
});
