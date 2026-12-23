import { describe, expect, it } from 'vitest';
import {
  TX_TARRANT_OFFICIALS,
  parseTarrantOfficials,
  txTarrantOfficeTitle,
} from './tx-tarrant-officials.ts';

const SAMPLE_HTML = `<!doctype html>
<html><body>
  <div class="wpsm-mainNavMainPane-Col">
    <p><a href="/en/county-judge.html">County Judge - Alex O'Connor</a></p>
    <p><a href="/en/commissioner-1.html">Commissioner Precinct 1 - Jordan Vance Jr</a></p>
    <p><a href="/en/commissioner-2.html">Commissioner Precinct 2 - Morgan Sterling</a></p>
    <p><a href="/en/county-clerk.html">County Clerk - Taylor Louise Hollis</a></p>
    <p><a href="/en/sheriff.html">Sheriff - Casey E. Albright</a></p>
    <p><a href="/en/tax.html">Tax Assessor-Collector - Vacant</a></p>
  </div>
  <div class="wpsm-mainNavMainPane-Col">
    <p><a href="/en/county-judge.html">County Judge - Alex O'Connor</a></p>
  </div>
</body></html>`;

describe('tx-tarrant-officials', () => {
  it('parses Commissioners Court and countywide officials, deduplicates repeated nav links, and skips vacancies', () => {
    const read = parseTarrantOfficials(SAMPLE_HTML, '2026-12-22');
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;

    expect(read.directory).toBe(TX_TARRANT_OFFICIALS.key);
    expect(read.counts.droppedContact).toBe(0);
    expect(read.unreadLines).toEqual(['Tax Assessor-Collector | Vacant']);
    expect(read.rows.map((r) => [r.officeTitle, r.bodyName, r.seat, r.holder?.full])).toEqual([
      ['County Clerk', null, null, 'Taylor Louise Hollis'],
      ['County Commissioner', 'Commissioners Court', 'Precinct 1', 'Jordan Vance Jr'],
      ['County Commissioner', 'Commissioners Court', 'Precinct 2', 'Morgan Sterling'],
      ['County Judge', 'Commissioners Court', null, "Alex O'Connor"],
      ['Sheriff', null, null, 'Casey E. Albright'],
    ]);
  });

  it('maps canonical TX county office titles accurately', () => {
    expect(txTarrantOfficeTitle('Tarrant County', 'County Judge', null)).toBe(
      'Tarrant County Judge',
    );
    expect(txTarrantOfficeTitle('Tarrant County', 'County Clerk', null)).toBe(
      'Tarrant County Clerk',
    );
    expect(txTarrantOfficeTitle('Tarrant County', 'County Commissioner', 'Precinct 3')).toBe(
      'Tarrant County Commissioner, Precinct 3',
    );
    expect(txTarrantOfficeTitle('Tarrant County', 'Criminal District Attorney', null)).toBe(
      'Tarrant County Criminal District Attorney',
    );
    expect(txTarrantOfficeTitle('Dallas County', 'Sheriff', null)).toBeNull();
  });

  it('fails format check when the same office lists two different names', () => {
    const conflict = `<html><body>
      <a href="/a">County Judge - Alex Mercer</a>
      <a href="/b">County Judge - Jordan Vance</a>
    </body></html>`;
    expect(parseTarrantOfficials(conflict, '2026-12-22').kind).toBe('format');
  });
});
