import { describe, expect, it } from 'vitest';
import {
  SOURCE_IDS,
  STATE_PARTY_BATCH19_SOURCES,
  parseArDemExecutiveCommitteeHtml,
  parseNdRepExecutiveCommitteeHtml,
  parseNeDemCountyChairsHtml,
  parseNyDemCountyChairsHtml,
  parseNyDemStateCommitteeHtml,
  parseOrDemCongressionalChairsHtml,
  parseOrDemOfficersHtml,
  parseVtDemStateCommitteeHtml,
  parseWiDemCongressionalChairsHtml,
  parseWiDemOfficersHtml,
  parseWiRepExecutiveCommitteeHtml,
} from './state-party-batch19.ts';

const TODAY = '2026-12-23';

describe('state-party-batch19', () => {
  it('declares eleven distinct sources matching SOURCE_IDS', () => {
    expect(STATE_PARTY_BATCH19_SOURCES.map((s) => s.key)).toEqual([...SOURCE_IDS]);
  });

  it('parses NY State Democratic Committee and NY County Chairs with co-chair splitting', () => {
    const scHtml = `
      <h2 class="district-group__title"><span>1</span>Assembly District 1</h2>
      <ul><li class="member">Alice Example</li><li class="member">Bob Sample</li></ul>
      <h2 class="district-group__title"><span>2</span>Assembly District 2</h2>
      <ul><li class="member">Carol Tester</li></ul>
    `;
    const sc = parseNyDemStateCommitteeHtml(scHtml, TODAY, 2);
    expect(sc.kind).toBe('ok');
    if (sc.kind === 'ok') {
      expect(sc.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
        ['Assembly District 1', 'Alice Example'],
        ['Assembly District 1', 'Bob Sample'],
        ['Assembly District 2', 'Carol Tester'],
      ]);
    }

    const coHtml = `
      <ul>
        <li class="crow"><button><span class="crow__name">Albany</span><span class="crow__chair"><span class="sr-only">Chair: </span>David Sample</span></button></li>
        <li class="crow"><button><span class="crow__name">Columbia</span><span class="crow__chair"><span class="sr-only">Chair: </span>Elena Example and Frank Tester</span></button></li>
      </ul>
    `;
    const co = parseNyDemCountyChairsHtml(coHtml, TODAY, 2);
    expect(co.kind).toBe('ok');
    if (co.kind === 'ok') {
      expect(co.rows.map((r) => [r.unit.name, r.role, r.holder?.full])).toEqual([
        ['Albany County', 'Chair', 'David Sample'],
        ['Columbia County', 'Co-Chair', 'Elena Example'],
        ['Columbia County', 'Co-Chair', 'Frank Tester'],
      ]);
    }
  });

  it('parses VT State Committee and NE County Chairs skipping vacancies and splitting merged entries', () => {
    const vtHtml = `
      <h2>Addison County</h2>
      <h3>Alice Example</h3><h4>CHAIR</h4>
      <h3>Bob Sample</h3><h4>DELEGATE</h4>
      <h2>Bennington County</h2>
      <h3>Carol Tester</h3><h4>FIRST ALTERNATE</h4>
    `;
    const vt = parseVtDemStateCommitteeHtml(vtHtml, TODAY, 2);
    expect(vt.kind).toBe('ok');
    if (vt.kind === 'ok') {
      expect(vt.rows.map((r) => [r.unit.name, r.role, r.holder?.full])).toEqual([
        ['Addison County', 'Chair', 'Alice Example'],
        ['Addison County', 'Delegate', 'Bob Sample'],
        ['Bennington County', 'First Alternate', 'Carol Tester'],
      ]);
    }

    const neHtml = `
      <div>
        <p><a href="/adams"><b>Adams</b></a><span>Alice Example</span></p>
        <p><b>Antelope</b><span>VACANT</span></p>
        <p><b>Boyd</b><span>Available Upon Request</span></p>
        <p><b>Wheeler</b><span>Bob Sample</span><br><b>York</b><span>Carol Tester</span></p>
      </div>
    `;
    const ne = parseNeDemCountyChairsHtml(neHtml, TODAY, 2);
    expect(ne.kind).toBe('ok');
    if (ne.kind === 'ok') {
      expect(ne.rows.map((r) => [r.unit.name, r.holder?.full])).toEqual([
        ['Adams County', 'Alice Example'],
        ['Wheeler County', 'Bob Sample'],
        ['York County', 'Carol Tester'],
      ]);
    }
  });

  it('parses AR, WI GOP, WI Dem, ND GOP, and OR Dem rosters while excluding staff and contact PII', () => {
    const arHtml = `
      <h2>Executive committee</h2>
      <h4>Col. Alice Example (Ret.)</h4><p>Chair</p>
      <h2>District 1</h2>
      <h4>Bob Sample</h4><p>District 1 Representative</p>
      <h2>Staff</h2>
      <h4>Staff Person</h4><p>Executive Director</p>
    `;
    const ar = parseArDemExecutiveCommitteeHtml(arHtml, TODAY, 2);
    expect(ar.kind).toBe('ok');
    if (ar.kind === 'ok') {
      expect(ar.rows.map((r) => [r.seat, r.role, r.holder?.full])).toEqual([
        ['At-Large', 'Chair', 'Alice Example'],
        ['Congressional District 1', 'District 1 Representative', 'Bob Sample'],
      ]);
    }

    const wiGopHtml = `
      <h2>RPW Executive Committee</h2>
      <h4>Chairman</h4><h4>Alice Example</h4>
      <h4>First Congressional District Chairman</h4><h4>Bob Sample</h4>
      <h5>chair@example.org</h5>
      <h2>RPW Executive Staff</h2>
      <h4>Executive Director</h4><h4>Hired Staff</h4>
    `;
    const wiGop = parseWiRepExecutiveCommitteeHtml(wiGopHtml, TODAY, 2);
    expect(wiGop.kind).toBe('ok');
    if (wiGop.kind === 'ok') {
      expect(wiGop.rows.map((r) => [r.seat, r.role, r.holder?.full])).toEqual([
        ['At-Large', 'Chairman', 'Alice Example'],
        ['First Congressional District', 'First Congressional District Chairman', 'Bob Sample'],
      ]);
    }

    const wiDemOffHtml = `
      <h4>Chair</h4><h3>Alice Example</h3>
      <h4>Chair</h4><h3>Alice Example</h3>
      <h4>Treasurer</h4><h3>Bob Sample</h3>
    `;
    const wiDemOff = parseWiDemOfficersHtml(wiDemOffHtml, TODAY, 2);
    expect(wiDemOff.kind).toBe('ok');
    if (wiDemOff.kind === 'ok') expect(wiDemOff.rows).toHaveLength(2);

    const wiDemCdHtml = `
      <h4>Chair: Alice Example</h4><h3>1st Congressional District</h3>
      <p>555-010-2000 alice@example.org</p>
      <h4>Chair: Bob Sample</h4><h3>2nd Congressional District</h3>
    `;
    const wiDemCd = parseWiDemCongressionalChairsHtml(wiDemCdHtml, TODAY, 2);
    expect(wiDemCd.kind).toBe('ok');
    if (wiDemCd.kind === 'ok') {
      expect(wiDemCd.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
        ['1st Congressional District', 'Alice Example'],
        ['2nd Congressional District', 'Bob Sample'],
      ]);
      expect(wiDemCd.counts.droppedContact).toBe(0);
    }

    const ndHtml = `
      <h3>RNC Members</h3>
      <div><div class="ndgop-exec-card"><div class="ndgop-exec-role">State Chairman</div><div class="ndgop-exec-name">Alice Example</div><div class="ndgop-exec-contact">555-010-9999</div></div></div>
      <h3>State Leadership</h3>
      <div><div class="ndgop-exec-card"><div class="ndgop-exec-role">Governor</div><div class="ndgop-exec-name">Excluded Governor</div></div></div>
      <h3>Regional Chairmen</h3>
      <div><div class="ndgop-exec-card"><div class="ndgop-exec-role">Region I · Northwest</div><div class="ndgop-exec-name">Bob Sample</div></div></div>
    `;
    const nd = parseNdRepExecutiveCommitteeHtml(ndHtml, TODAY, 2);
    expect(nd.kind).toBe('ok');
    if (nd.kind === 'ok') {
      expect(nd.rows.map((r) => [r.seat, r.role, r.holder?.full])).toEqual([
        ['At-Large', 'State Chairman', 'Alice Example'],
        ['Region I - Northwest', 'Regional Chairman', 'Bob Sample'],
      ]);
    }

    const orOffHtml = `
      <h4>Chair</h4><h3>Alice Example</h3>
      <h4>Vice Chair</h4><h3>Bob Sample</h3>
    `;
    const orOff = parseOrDemOfficersHtml(orOffHtml, TODAY, 2);
    expect(orOff.kind).toBe('ok');
    if (orOff.kind === 'ok') expect(orOff.rows).toHaveLength(2);

    const orCdHtml = `
      <h4>1st Congressional District Committee Chair</h4><h3>Alice Example</h3>
      <h4>2nd Congressional District Committee Chair</h4><h3>Bob Sample</h3>
    `;
    const orCd = parseOrDemCongressionalChairsHtml(orCdHtml, TODAY, 2);
    expect(orCd.kind).toBe('ok');
    if (orCd.kind === 'ok') {
      expect(orCd.rows.map((r) => [r.seat, r.holder?.full])).toEqual([
        ['1st Congressional District', 'Alice Example'],
        ['2nd Congressional District', 'Bob Sample'],
      ]);
    }
  });
});
