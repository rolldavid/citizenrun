import { describe, expect, it } from 'vitest';
import {
  SOURCE_IDS,
  STATE_PARTY_BATCH22_SOURCES,
  parseIaDemCountyChairsHtml,
  parseIaDemSccHtml,
  parseOhDemOfficersHtml,
} from './state-party-batch22.ts';

const DAY = '2026-12-23';

describe('state-party-batch22', () => {
  it('registers all state party source ids with unique URLs', () => {
    expect(STATE_PARTY_BATCH22_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    const urls = new Set(STATE_PARTY_BATCH22_SOURCES.map((s) => s.url));
    expect(urls.size).toBe(SOURCE_IDS.length);
  });

  it('parses Iowa Democratic State Central Committee HTML cards with zero contact PII', () => {
    const html = `<!doctype html><html><body>
      <div class="jet-listing-grid__item">
        <div class="jet-listing-dynamic-field__content">Jordan Vance</div>
        <div class="jet-listing-dynamic-field__content">IDP Chair</div>
      </div>
      <div class="jet-listing-grid__item">
        <div class="jet-listing-dynamic-field__content">Avery Mercer</div>
        <div class="jet-listing-dynamic-field__content">CD1 Representative</div>
      </div>
      <div class="jet-listing-grid__item">
        <div class="jet-listing-dynamic-field__content">Vacant</div>
        <div class="jet-listing-dynamic-field__content">CD2 Representative</div>
      </div>
    </body></html>`;
    const read = parseIaDemSccHtml(html, 'https://iowademocrats.org/state-central-committee/', DAY);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full])).toEqual([
      ['IDP Chair', 'IDP Chair', 'Jordan Vance'],
      ['State Central Committee Member', 'CD1 Representative', 'Avery Mercer'],
    ]);
  });

  it('parses Iowa Democratic County Chairs HTML, splits co-chairs, and drops mailto links', () => {
    const html = `<!doctype html><html><body>
      <div class="jet-listing-grid__item">
        <div class="jet-listing-dynamic-field__content">Cedar</div>
        <div class="jet-listing-dynamic-field__content">Morgan Ellis &amp; Taylor Finch</div>
        <a href="mailto:chair@example.invalid">Email</a>
      </div>
      <div class="jet-listing-grid__item">
        <div class="jet-listing-dynamic-field__content">Maple</div>
        <div class="jet-listing-dynamic-field__content">Casey Rowan</div>
      </div>
    </body></html>`;
    const read = parseIaDemCountyChairsHtml(html, 'https://iowademocrats.org/county-parties/', DAY);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.unit.county, r.role, r.holder?.full])).toEqual([
      ['Cedar County', 'Co-Chair', 'Morgan Ellis'],
      ['Cedar County', 'Co-Chair', 'Taylor Finch'],
      ['Maple County', 'Chair', 'Casey Rowan'],
    ]);
  });

  it('parses Ohio Democratic state party officers only and excludes public officeholders', () => {
    const html = `<!doctype html><html><body>
      <div><h4>Quinn<br />Calder</h4><h6>Chairwoman</h6></div>
      <div><h4>Riley<br />Hollis</h4><h6>Vice Chair</h6></div>
      <div><h4>Parker<br />Brooks</h4><h6>Secretary</h6></div>
      <div><h4>Sage<br />Holloway</h4><h6>Treasurer</h6></div>
      <div><h4>Drew<br />Kendall</h4><h6>Governor</h6></div>
      <div><h4>Robin<br />Sterling</h4><h6>Congress, OH-1</h6></div>
    </body></html>`;
    const read = parseOhDemOfficersHtml(html, 'https://ohiodems.org/party-leadership/', DAY);
    expect(read.kind).toBe('ok');
    if (read.kind !== 'ok') return;
    expect(read.counts.droppedContact).toBe(0);
    expect(read.rows.map((r) => [r.officeTitle, r.holder?.full])).toEqual([
      ['Chairwoman', 'Quinn Calder'],
      ['Secretary', 'Parker Brooks'],
      ['Treasurer', 'Sage Holloway'],
      ['Vice Chair', 'Riley Hollis'],
    ]);
  });
});
