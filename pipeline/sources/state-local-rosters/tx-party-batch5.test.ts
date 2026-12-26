import { describe, expect, it } from 'vitest';
import {
  SOURCE_IDS,
  TX_DALLAS_DEM_CFG,
  TX_FORT_BEND_GOP_CFG,
  dallasSheetCsvUrl,
  parseDallasDemocraticChairsCsv,
  parseFortBendRepublicanChairs,
  txBatch5Title,
  txBatch5Unit,
} from './tx-party-batch5.ts';
import type { DirectoryHolder } from '../../stages/local/state.ts';

describe('tx-party-batch5', () => {
  it('declares both Texas county party source ids', () => {
    expect(SOURCE_IDS).toEqual([
      'tx-dallas-democratic-precinct-chairs',
      'tx-fort-bend-republican-precinct-chairs',
    ]);
  });

  it('extracts Dallas County Democratic Party CSV URL and refuses unexpected terms links', () => {
    const html = `<html><head><title>${TX_DALLAS_DEM_CFG.quotePrefix}</title></head><body>
      <a href="https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit?usp=sharing">
        Click here to view the list of 2026 Precinct Chairs.
      </a>
    </body></html>`;
    const found = dallasSheetCsvUrl(html);
    expect(found).toEqual({
      kind: 'ok',
      sheetUrl:
        'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit?usp=sharing',
      csvUrl:
        'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/export?format=csv',
    });

    const withTerms = html.replace('</body>', '<a href="/terms">Terms of Use</a></body>');
    expect(dallasSheetCsvUrl(withTerms)).toEqual({ kind: 'refused' });
  });

  it('parses Dallas CSV keeping only PC rows and dropping all contact columns', () => {
    const header =
      'Precinct Number,PC/Foster,First Name,Last Name,Street Address,City,Zip Code,Publish Contact Information On DCDP Website,Phone,Email';
    const lines = [header];
    for (let i = 0; i < 60; i++) {
      const code = String(1000 + i);
      lines.push(
        `${code},PC,Alice,Example${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))},123 Synthetic Ave,Dallas,75201,Phone and Email Only,214-555-0100,alice@example.test`,
      );
    }
    // Add Foster, vacant, and duplicate rows
    for (let i = 60; i < 110; i++) {
      const code = String(1000 + i);
      if (i === 60) {
        lines.push(
          `${code},Foster,Bob,FosterName,456 Synthetic St,Dallas,75202,,214-555-0199,bob@example.test`,
        );
      } else {
        lines.push(`${code},,,,,,,,,`);
      }
    }
    const read = parseDallasDemocraticChairsCsv(
      lines.join('\n'),
      'https://docs.google.com/spreadsheets/d/1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789/edit',
      '2026-12-22',
    );
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.holders).toBe(60);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows[0]?.holder?.full).toBe('Alice ExampleAa');
    expect(read.rows[0]?.quote).not.toContain('example.test');
    expect(read.rows[0]?.quote).not.toContain('214-555-0100');

    const row = read.rows[0];
    expect(row).toBeDefined();
    if (!row || !row.officeTitle || !row.holder) return;
    expect(txBatch5Title(row.unit.name, row.officeTitle, row.seat)).toBe(
      'Dallas County Democratic Party Precinct Chair, Precinct 1000',
    );
    const holder: DirectoryHolder = {
      directory: row.directory,
      unit_name: row.unit.name,
      unit_kind: null,
      office_title: row.officeTitle,
      body_name: null,
      seat: row.seat,
      name: row.holder.full,
      first: row.holder.first,
      middle: row.holder.middle,
      last: row.holder.last,
      suffix: row.holder.suffix,
      role: null,
      roster_party: 'democratic',
      term_start: null,
      term_end: null,
      term_years: null,
      body_size: null,
      meeting_schedule: null,
      unit_site: null,
      body_page: row.bodyPage,
      source_url: row.sourceUrl,
      quote: row.quote,
      read_on: row.readOn,
    };
    const dallasUnits = [
      {
        source_key: 'party:TX:48113:democratic',
        state: 'TX',
        kind: 'party' as const,
        name: 'Dallas County Democratic Party',
      },
    ];
    expect(txBatch5Unit(holder, dallasUnits, '2026-12-22')).toBe('party:TX:48113:democratic');
    expect(txBatch5Unit(holder, dallasUnits, '2026-12-29')).toBe('party:TX:48113:democratic');
    expect(txBatch5Unit(holder, dallasUnits, '2026-12-30')).toBeNull();
    expect(txBatch5Unit(holder, dallasUnits, '2026-12-30', true)).toBe('party:TX:48113:democratic');
    expect(txBatch5Unit(holder, dallasUnits, '2027-02-20', true)).toBe('party:TX:48113:democratic');
    expect(txBatch5Unit(holder, dallasUnits, '2027-02-21', true)).toBeNull();
  });

  it('parses Fort Bend GOP four-column table, skips vacant ellipses, and drops email hrefs', () => {
    const anchors: string[] = [];
    for (let i = 0; i < 25; i++) {
      const code = String(2000 + i);
      const last = `Sample${String.fromCharCode(65 + (i % 26))}${String.fromCharCode(97 + Math.floor(i / 26))}`;
      anchors.push(`<a href="mailto:chair${String(i)}@example.test">${code}<br>Clara ${last}</a>`);
    }
    anchors.push('<a href="#">2099<br>...</a>');
    const html = `<html><head><title>${TX_FORT_BEND_GOP_CFG.quotePrefix}</title></head><body>
      <table>
        <thead><tr><th>Precinct 1</th><th>Precinct 2</th><th>Precinct 3</th><th>Precinct 4</th></tr></thead>
        <tbody><tr>
          <td>${anchors.slice(0, 10).join('<br>')}</td>
          <td>${anchors.slice(10, 20).join('<br>')}</td>
          <td>${anchors.slice(20).join('<br>')}</td>
          <td></td>
        </tr></tbody>
      </table>
    </body></html>`;

    const read = parseFortBendRepublicanChairs(html, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.holders).toBe(25);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows[0]?.seat).toBe('2000');
    expect(read.rows[0]?.holder?.full).toBe('Clara SampleAa');
    expect(read.rows[0]?.party).toBe('republican');
    expect(read.rows[0]?.quote).not.toContain('@');
  });
});
