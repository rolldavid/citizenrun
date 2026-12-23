import { describe, expect, it } from 'vitest';
import {
  SOURCE_IDS,
  kitsapPcoPdfUrl,
  parseKitsapPcoPages,
  waBatch4District,
  waBatch4Title,
  waBatch4Unit,
} from './wa-party-batch4.ts';
import type { PdfItem } from './va.ts';
import type { DirectoryHolder } from '../../stages/local/state.ts';

describe('wa-party-batch4', () => {
  it('discovers the Kitsap PCO PDF link and refuses unexpected terms links', () => {
    expect(SOURCE_IDS).toEqual(['wa-kitsap-democratic-pcos']);
    const html = `<html><head><title>PCOs | Kitsap County Democrats</title></head><body>
      <a href="https://kitsapdemocrats.org/meeptees/2026/04/2026-Kitsap-County-Democrats-PCO-List-Sheet1.pdf">List of Current PCOs</a>
    </body></html>`;
    expect(kitsapPcoPdfUrl(html)).toEqual({
      kind: 'ok',
      pdfUrl:
        'https://kitsapdemocrats.org/meeptees/2026/04/2026-Kitsap-County-Democrats-PCO-List-Sheet1.pdf',
    });

    const withTerms = html.replace('</body>', '<a href="/terms">Terms of Service</a></body>');
    expect(kitsapPcoPdfUrl(withTerms)).toEqual({ kind: 'refused' });
  });

  it('parses Kitsap PDF items, skips vacant rows, and resolves VTD district and party unit', () => {
    const items: PdfItem[] = [
      { str: 'Precinct', x: 99, y: 4038, width: 40 },
      { str: 'First', x: 250, y: 4038, width: 30 },
      { str: 'Last Name', x: 327, y: 4038, width: 50 },
      { str: 'Legislative District', x: 421, y: 4038, width: 80 },
      { str: '001 Bremerton', x: 99, y: 4020, width: 60 },
      { str: 'Alice', x: 248, y: 4018, width: 30 },
      { str: 'Synthetic', x: 332, y: 4018, width: 45 },
      { str: '26', x: 452, y: 4020, width: 14 },
      { str: '002 Bremerton', x: 99, y: 4004, width: 60 },
      { str: '26', x: 452, y: 4004, width: 14 },
      { str: '460 Suquamish', x: 99, y: 3988, width: 60 },
      { str: 'Robert', x: 248, y: 3986, width: 35 },
      { str: 'Placeholder', x: 332, y: 3986, width: 50 },
      { str: '23', x: 452, y: 3988, width: 14 },
    ];
    // Add 100 vacant precinct rows so the minimum precinct count threshold is satisfied
    const codes = [
      '003',
      '005',
      '006',
      '007',
      '012',
      '013',
      '015',
      '016',
      '022',
      '029',
      '030',
      '031',
      '032',
      '037',
      '040',
      '041',
      '046',
      '051',
      '052',
      '053',
      '054',
      '055',
      '056',
      '058',
      '065',
      '066',
      '067',
      '073',
      '082',
      '083',
      '084',
      '085',
      '086',
      '087',
      '088',
      '090',
      '095',
      '099',
      '101',
      '102',
      '103',
      '105',
      '106',
      '107',
      '109',
      '110',
      '111',
      '112',
      '113',
      '114',
      '120',
      '121',
      '122',
      '125',
      '126',
      '127',
      '128',
      '129',
      '130',
      '131',
      '135',
      '137',
      '139',
      '140',
      '141',
      '142',
      '143',
      '144',
      '146',
      '147',
      '148',
      '149',
      '150',
      '151',
      '152',
      '153',
      '155',
      '157',
      '158',
      '159',
      '160',
      '161',
      '162',
      '163',
      '164',
      '165',
      '170',
      '173',
      '175',
      '200',
      '201',
      '202',
      '203',
      '204',
      '205',
      '206',
      '207',
      '208',
      '209',
      '210',
    ];
    codes.forEach((code, idx) => {
      const y = 3970 - idx * 15;
      items.push({ str: `${code} Sample`, x: 99, y, width: 50 });
      items.push({ str: '23', x: 452, y, width: 14 });
    });

    const pdfUrl =
      'https://kitsapdemocrats.org/meeptees/2026/04/2026-Kitsap-County-Democrats-PCO-List-Sheet1.pdf';
    const read = parseKitsapPcoPages([items], pdfUrl, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.holders).toBe(2);
    expect(read.counts.droppedContact).toBe(0);

    const first = read.rows[0];
    expect(first).toBeDefined();
    if (!first || !first.officeTitle || !first.holder) return;
    expect(first.seat).toBe('BREMERTON 001');
    expect(first.holder.full).toBe('Alice Synthetic');
    expect(waBatch4Title(first.unit.name, first.officeTitle, first.seat)).toBe(
      'Kitsap County Democratic Party Precinct Committee Officer, Precinct BREMERTON 001',
    );

    const holder: DirectoryHolder = {
      directory: first.directory,
      unit_name: first.unit.name,
      unit_kind: null,
      office_title: first.officeTitle,
      body_name: null,
      seat: first.seat,
      name: first.holder.full,
      first: first.holder.first,
      middle: first.holder.middle,
      last: first.holder.last,
      suffix: first.holder.suffix,
      role: null,
      roster_party: 'democratic',
      term_start: null,
      term_end: null,
      term_years: null,
      body_size: null,
      meeting_schedule: null,
      unit_site: null,
      body_page: first.bodyPage,
      source_url: first.sourceUrl,
      quote: first.quote,
      read_on: first.readOn,
    };
    expect(waBatch4District(holder)).toBe('tiger:vtd:53035000001');
    expect(
      waBatch4Unit(
        holder,
        [
          {
            source_key: 'party:WA:53035:democratic',
            state: 'WA',
            kind: 'party',
            name: 'Kitsap County Democratic Party',
          },
        ],
        '2026-12-22',
      ),
    ).toBe('party:WA:53035:democratic');
  });
});
