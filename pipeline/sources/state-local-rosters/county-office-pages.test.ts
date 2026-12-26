import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { cleanRows, rowCarriesContact } from './types.ts';
import {
  VERIFIED_COUNTY_PAGE_TARGETS,
  parseVerifiedCountyPageHtml,
  readVerifiedCountyPage,
} from './county-office-pages.ts';

function targetById(id: string) {
  const found = VERIFIED_COUNTY_PAGE_TARGETS.find((t) => t.id === id);
  if (!found) throw new Error(`missing target ${id}`);
  return found;
}

describe('Verified official county officeholder page reader', () => {
  it('parses staff directories only when both title and department match, rejecting mounted patrol and advisory treasurers', () => {
    const target = targetById('il-jackson-treasurer');
    const html = `<!doctype html>
      <html><body>
        <h1>Jackson County Government Directory</h1>
        <table>
          <thead><tr><th>Department</th><th>Title</th><th>Name</th><th>Phone</th></tr></thead>
          <tbody>
            <tr><td>County Treasurer's Office</td><td>County Treasurer</td><td>Michelle Tweedy</td><td>(618) 555-0101</td></tr>
            <tr><td>Mounted Patrol</td><td>Treasurer</td><td>Pat Patrol</td><td>(618) 555-0102</td></tr>
            <tr><td>Advisory Board</td><td>Treasurer</td><td>Chris Advisor</td><td>(618) 555-0103</td></tr>
            <tr><td>County Treasurer's Office</td><td>Deputy Treasurer</td><td>Sam Deputy</td><td>(618) 555-0104</td></tr>
          </tbody>
        </table>
      </body></html>`;

    const parsed = parseVerifiedCountyPageHtml(html, target, {
      sourceUrl: target.url,
      readOn: '2026-12-25',
    });

    expect(parsed.countyVerified).toBe(true);
    expect(parsed.skippedStaff).toBe(3);
    expect(parsed.rows).toHaveLength(1);
    expect(parsed.rows[0]).toMatchObject({
      unit: { state: 'IL', name: 'Jackson County', kind: 'county' },
      officeTitle: 'Jackson County Treasurer',
      holder: { full: 'Michelle Tweedy' },
    });
    expect(JSON.stringify(parsed.rows)).not.toContain('555-0101');
    expect(cleanRows(parsed.rows).droppedContact).toBe(0);
    expect(parsed.rows.every((r) => !rowCarriesContact(r))).toBe(true);
  });

  it('parses board tables with party, district, and term end, skips Vacant seats, and preserves Acting qualifier', () => {
    const boardTarget = targetById('il-mcdonough-board');
    const boardHtml = `<!doctype html>
      <html><body>
        <h1>McDonough County Board Members</h1>
        <table>
          <thead><tr><th>District</th><th>Member</th><th>Party</th><th>Term Ends</th></tr></thead>
          <tbody>
            <tr><td>1</td><td>Scott Schwerer</td><td>R</td><td>2028</td></tr>
            <tr><td>2</td><td>Elena Morales</td><td>D</td><td>2026</td></tr>
            <tr><td>3</td><td>Vacant</td><td></td><td>2028</td></tr>
          </tbody>
        </table>
      </body></html>`;

    const boardParsed = parseVerifiedCountyPageHtml(boardHtml, boardTarget, {
      sourceUrl: boardTarget.url,
      readOn: '2026-12-25',
    });
    expect(boardParsed.vacant).toBe(1);
    expect(
      boardParsed.rows.map((r) => [r.officeTitle, r.seat, r.holder?.full, r.party, r.termEnd]),
    ).toEqual([
      ['McDonough County Board', 'District 1', 'Scott Schwerer', 'Republican', '2028'],
      ['McDonough County Board', 'District 2', 'Elena Morales', 'Democratic', '2026'],
    ]);

    const coronerTarget = targetById('pa-susquehanna-coroner');
    const actingHtml = `<!doctype html>
      <html><body>
        <h1>Susquehanna County Coroner</h1>
        <div class="official-card">
          <h3>Acting Coroner</h3>
          <h2>Anthony Conarton</h2>
        </div>
      </body></html>`;
    const actingParsed = parseVerifiedCountyPageHtml(actingHtml, coronerTarget, {
      sourceUrl: coronerTarget.url,
      readOn: '2026-12-25',
    });
    expect(actingParsed.rows).toHaveLength(1);
    expect(actingParsed.rows[0]).toMatchObject({
      officeTitle: 'Susquehanna County Coroner',
      holder: { full: 'Anthony Conarton' },
      role: 'Acting Coroner',
      selection: 'appointed',
    });
  });

  it('accepts 5-seat Kansas county commissions without capping at 3, rejects invalid sizes, and refuses wrong-county pages', () => {
    const ksTarget = targetById('ks-douglas-commission');
    const fiveSeatHtml = `<!doctype html>
      <html><body>
        <h1>Douglas County Board of County Commissioners</h1>
        <div class="official-card"><h3>Commissioner, District 1</h3><h2>Patrick Kelly</h2><span class="seat">District 1</span></div>
        <div class="official-card"><h3>Commissioner, District 2</h3><h2>Shannon Reid</h2><span class="seat">District 2</span></div>
        <div class="official-card"><h3>Commissioner, District 3</h3><h2>Karen Willey</h2><span class="seat">District 3</span></div>
        <div class="official-card"><h3>Commissioner, District 4</h3><h2>Gene Dorsey</h2><span class="seat">District 4</span></div>
        <div class="official-card"><h3>Commissioner, District 5</h3><h2>Erica Anderson</h2><span class="seat">District 5</span></div>
      </body></html>`;

    const fiveParsed = parseVerifiedCountyPageHtml(fiveSeatHtml, ksTarget, {
      sourceUrl: ksTarget.url,
      readOn: '2026-12-25',
    });
    expect(fiveParsed.alarm).toBeNull();
    expect(fiveParsed.rows).toHaveLength(5);

    // Unexpected 4-seat Kansas commission is rejected rather than partially published
    const fourSeatHtml = fiveSeatHtml.replace(
      '<div class="official-card"><h3>Commissioner, District 5</h3><h2>Erica Anderson</h2><span class="seat">District 5</span></div>',
      '',
    );
    const fourParsed = parseVerifiedCountyPageHtml(fourSeatHtml, ksTarget, {
      sourceUrl: ksTarget.url,
      readOn: '2026-12-25',
    });
    expect(fourParsed.rows).toEqual([]);
    expect(fourParsed.alarm).toBe('ks_commission_unexpected_size:4');

    // Swapped county domain (e.g. Jefferson County page served for Douglas County target) must fail
    const wrongCountyHtml = fiveSeatHtml.replaceAll('Douglas County', 'Jefferson County');
    const wrongCounty = parseVerifiedCountyPageHtml(wrongCountyHtml, ksTarget, {
      sourceUrl: ksTarget.url,
      readOn: '2026-12-25',
    });
    expect(wrongCounty.countyVerified).toBe(false);
    expect(wrongCounty.rows).toEqual([]);
    expect(wrongCounty.alarm).toContain('county_name_mismatch');
  });

  it('tracks ETag/Last-Modified/SHA-256 changes and retains last-good rows when a county page fails', async () => {
    const target = targetById('pa-montgomery-sheriff');
    const html = `<!doctype html>
      <html><body>
        <h1>Montgomery County Sheriff's Office</h1>
        <p>Sheriff: Sean Kilkenny</p>
        <p>Phone: (610) 555-0199</p>
      </body></html>`;

    const bucket = createMemoryBucket();
    const okCtx = fixtureContext({
      bucket,
      now: new Date('2026-12-25T12:00:00Z'),
      fetcher: fakeFetcher(bucket, {
        [target.url]: {
          body: html,
          contentType: 'text/html; charset=utf-8',
        },
      }),
    });

    const first = await readVerifiedCountyPage(okCtx, target);
    expect(first.read.kind).toBe('ok');
    expect(first.changed).toBe(true);
    expect(first.contentHash).toMatch(/^[a-f0-9]{64}$/u);
    if (first.read.kind !== 'ok') throw new Error('expected ok');
    expect(first.read.rows[0]).toMatchObject({
      unit: { state: 'PA', name: 'Montgomery County' },
      officeTitle: 'Montgomery County Sheriff',
      holder: { full: 'Sean Kilkenny' },
    });

    const failedCtx = fixtureContext({
      bucket,
      now: new Date('2026-12-26T12:00:00Z'),
      fetcher: fakeFetcher(bucket, {
        [target.url]: { kind: 'challenge', status: 403 },
      }),
    });
    const retained = await readVerifiedCountyPage(failedCtx, target, {
      previousRows: first.read.rows,
    });
    expect(retained.retainedPrevious).toBe(true);
    expect(retained.alarm).toContain('retained_last_good');
    expect(retained.read.kind === 'ok' && retained.read.rows).toHaveLength(1);
  });
});
