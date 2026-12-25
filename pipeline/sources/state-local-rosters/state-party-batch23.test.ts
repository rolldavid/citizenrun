import { describe, expect, it } from 'vitest';
import type { PdfItem } from './va.ts';
import {
  SOURCE_IDS,
  STATE_PARTY_BATCH23_SOURCES,
  findLaDsccPdfUrl,
  parseCoDemocraticCountyChairs,
  parseCoDemocraticOfficers,
  parseLaDsccPdfPages,
  parseNcDemocraticOfficers,
  parseNcRepublicanOfficers,
  parseNhDemocraticOfficers,
  parseNmDemocraticCountyOfficers,
  parseTxDemocraticSdec,
  statePartyBatch23Period,
} from './state-party-batch23.ts';

function row(y: number, cols: readonly [number, string][]): PdfItem[] {
  return cols.map(([x, str]) => ({ x, y, str, width: 10 }));
}

describe('state-party-batch23 (LA, TX, NC, CO, NM, NH state party rosters)', () => {
  it('declares all eight state party sources and validates period', () => {
    expect(STATE_PARTY_BATCH23_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
    expect(statePartyBatch23Period('2026-12-23')).toBe(true);
    expect(statePartyBatch23Period('2025-12-31')).toBe(false);
  });

  it('finds LA DSCC PDF link and strips EMAIL column by x-coordinate', () => {
    const html = '<a href="/wp-content/uploads/2026/12/DSCC-List-12-1-26.pdf">Download DSCC</a>';
    expect(findLaDsccPdfUrl(html)).toBe(
      'https://louisianadems.org/wp-content/uploads/2026/12/DSCC-List-12-1-26.pdf',
    );

    const page: PdfItem[] = [
      ...row(720, [
        [23, 'POS'],
        [135, 'Parish'],
        [272, 'CD'],
        [338, 'FIRST'],
        [405, 'Middle'],
        [483, 'LAST'],
        [635, 'EMAIL'],
      ]),
      ...row(700, [
        [20, '068B'],
        [52, 'East Baton Rouge'],
        [275, '6'],
        [308, 'Alice'],
        [452, 'Sample'],
        [610, 'alice@example.invalid'],
      ]),
      ...row(685, [
        [20, '003B'],
        [52, 'Caddo'],
        [275, '4'],
        [308, 'Bob'],
        [395, 'J.'],
        [452, 'Example'],
        [610, 'bob@example.invalid'],
      ]),
    ];
    const res = parseLaDsccPdfPages(
      [page],
      'https://louisianadems.org/wp-content/uploads/2026/12/DSCC-List-12-1-26.pdf',
      '2026-12-23',
    );
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows.map((r) => `${r.seat ?? ''}:${r.holder?.full ?? ''}`)).toEqual([
      '068B:Alice Sample',
      '003B:Bob J. Example',
    ]);
    expect(res.rows[0]?.unit.county).toBe('East Baton Rouge Parish');
    expect(res.rows[0]?.asOf).toBe('2026-12-01');
    expect(res.counts.droppedContact).toBe(0);
  });

  it('parses Texas Democratic SDEC and DNC members and stops before meeting materials', () => {
    const html = `
      <h6>Our SDEC and DNC Members from Texas</h6>
      <p>Alice Sample</p><p>Congressional District 1</p>
      <p>Bob Example</p><p>Texas Young Democrats</p>
      <p>Carol Tester</p><p>DNC Member</p>
      <h6>SDEC Meeting Materials & Public Records</h6>
      <p>Meeting Rolls</p><p>Approved SDEC Minutes</p>
    `;
    const res = parseTxDemocraticSdec(html, '2026-12-23');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.rows.map((r) => `${r.role ?? ''}:${r.seat ?? ''}:${r.holder?.full ?? ''}`)).toEqual([
      'SDEC Member:Congressional District 1:Alice Sample',
      'SDEC Member:Texas Young Democrats:Bob Example',
      'DNC Member:DNC Member:Carol Tester',
    ]);
    expect(res.counts.droppedContact).toBe(0);
  });

  it('parses NC Democratic officers + DNC members and NC GOP officers', () => {
    const ncOff = parseNcDemocraticOfficers(
      '<h2>State Officers</h2><h4>Chair Alice Sample</h4><h4>First Vice Chair Bob Example</h4>',
      '<h2>DNC Members</h2><h5>Carol Tester</h5>',
      '2026-12-23',
    );
    expect(ncOff.kind).toBe('ok');
    if (ncOff.kind === 'ok') {
      expect(ncOff.rows.map((r) => `${r.role ?? ''}:${r.holder?.full ?? ''}`)).toEqual([
        'Chair:Alice Sample',
        'First Vice Chair:Bob Example',
        'DNC Member:Carol Tester',
      ]);
    }

    const ncGop = parseNcRepublicanOfficers(
      '<div class="card"><div class="directory-card"><div>Chairman</div><h4 class="directory-card-name">david sample</h4></div></div>',
      '2026-12-23',
    );
    expect(ncGop.kind).toBe('ok');
    if (ncGop.kind === 'ok') {
      expect(ncGop.rows[0]?.holder?.full).toBe('David Sample');
      expect(ncGop.rows[0]?.party).toBe('republican');
    }
  });

  it('parses CO Democratic county chairs (splitting co-chairs) and officers (excluding staff)', () => {
    const coChairs = parseCoDemocraticCountyChairs(
      `<p class="sqsrte-large">Adams</p><p class="sqsrte-small">Chair: Alice Sample</p>
       <p class="sqsrte-large">Alamosa</p><p class="sqsrte-small">Co-Chairs: Robert and Regina Example</p>
       <p class="sqsrte-large">Baca</p><p class="sqsrte-small">Chair: -</p>`,
      '2026-12-23',
    );
    expect(coChairs.kind).toBe('ok');
    if (coChairs.kind === 'ok') {
      expect(coChairs.rows.map((r) => `${r.unit.county ?? ''}:${r.holder?.full ?? ''}`)).toEqual([
        'Adams County:Alice Sample',
        'Alamosa County:Robert Example',
        'Alamosa County:Regina Example',
      ]);
      expect(coChairs.counts.unread).toBe(1);
    }

    const coOff = parseCoDemocraticOfficers(
      `<p>State Officers</p><h2 class="list-item-content__title">Alice Sample</h2><p>CHAIR</p>
       <p>APPOINTED OFFICERS</p><h2 class="list-item-content__title">Bob Example</h2><p>RULES CHAIR</p>
       <p>CDP Staff</p><h2 class="list-item-content__title">Staff Person</h2><p>EXECUTIVE DIRECTOR</p>
       <p>DNC Members</p><h2 class="list-item-content__title">Alice Sample</h2><p>CHAIR</p>
       <h2 class="list-item-content__title">Carol Tester</h2>`,
      '2026-12-23',
    );
    expect(coOff.kind).toBe('ok');
    if (coOff.kind === 'ok') {
      expect(coOff.rows.map((r) => `${r.selection ?? ''}:${r.holder?.full ?? ''}`)).toEqual([
        'elected:Alice Sample',
        'appointed:Bob Example',
        'elected:Carol Tester',
      ]);
    }
  });

  it('parses NM county officers while stripping emails and phones, and NH officers excluding staff', () => {
    const nm = parseNmDemocraticCountyOfficers(
      `<h2>Bernalillo County</h2>
       <p>Alice Sample [email protected] (505) 555-0100</p>
       <p>Vice Chair</p>
       <p>Bob Example</p>`,
      '2026-12-23',
    );
    expect(nm.kind).toBe('ok');
    if (nm.kind === 'ok') {
      expect(nm.rows.map((r) => `${r.role ?? ''}:${r.holder?.full ?? ''}`)).toEqual([
        'Chair:Alice Sample',
        'Vice Chair:Bob Example',
      ]);
      expect(nm.counts.droppedContact).toBe(0);
    }

    const nh = parseNhDemocraticOfficers(
      `<h2>OUR OFFICERS</h2>
       <h3>Alice Sample</h3><h3>Chair</h3>
       <h3>Bob Example</h3><h3>DNC Committeeman</h3>
       <h2>Our NHDP STAFF</h2>
       <h3>Staff Person</h3><h3>Executive Director</h3>`,
      '2026-12-23',
    );
    expect(nh.kind).toBe('ok');
    if (nh.kind === 'ok') {
      expect(nh.rows.map((r) => `${r.role ?? ''}:${r.holder?.full ?? ''}`)).toEqual([
        'Chair:Alice Sample',
        'DNC Committeeman:Bob Example',
      ]);
    }
  });
});
