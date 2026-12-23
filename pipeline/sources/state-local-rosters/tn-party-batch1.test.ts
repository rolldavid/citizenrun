import { describe, expect, it } from 'vitest';
import {
  SOURCE_IDS,
  TN_DEMOCRATIC_COUNTY_CHAIRS,
  TN_DEMOCRATIC_EXECUTIVE_COMMITTEE,
  TN_REPUBLICAN_COUNTY_CHAIRS,
  TN_REPUBLICAN_STATE_EXECUTIVE_COMMITTEE,
  parseTnDemocraticCountyChairs,
  parseTnDemocraticExecutiveCommittee,
  parseTnGopCountyChairs,
  parseTnGopStateExecutiveCommittee,
  tnPartyPeriod,
} from './tn-party-batch1.ts';

function buildTnGopChairsFixture(): string {
  const cards = Array.from({ length: 22 }, (_, i) => {
    const ch = String.fromCharCode(65 + i);
    return `<div><h3 class="kv-ee-title">County${ch} County</h3><p>Alice${ch} Example<br>615-555-0100<br>test@example.org<br><a href="https://example.org">Website</a></p></div>`;
  }).join('\n');
  return `<!doctype html><html><head><title>Find Your County GOP</title></head><body>${cards}</body></html>`;
}

function buildTnGopSecFixture(): string {
  const cards = Array.from({ length: 22 }, (_, i) => {
    const ch = String.fromCharCode(65 + i);
    const dist = Math.floor(i / 2) + 1;
    return `<div><h3 class="kv-ee-title">Bob${ch} Sample<span style="display:none;">hidden</span></h3><p>District ${String(dist)}<br>sec${String(i)}@example.org</p></div>`;
  }).join('\n');
  return `<!doctype html><html><head><title>State Executive Committee</title></head><body><h1>State Executive Committee</h1>${cards}</body></html>`;
}

function buildTnDpChairsFixture(): string {
  const cards = Array.from({ length: 22 }, (_, i) => {
    const ch = String.fromCharCode(65 + i);
    return `<div><div><h2 class="team-member-title">County${ch} County</h2></div><p>Chair Carol${ch} Tester 615-555-0100 <a href="mailto:c@example.org">c@example.org</a> Web URL</p></div>`;
  }).join('\n');
  return `<!doctype html><html><head><title>County Parties - Tennessee Democrats</title></head><body>${cards}</body></html>`;
}

function buildTnDpExecFixture(): string {
  const officers = `
    <div><div><h2 class="team-member-title">Alice Example</h2></div><p>Party Chair <a href="mailto:a@example.org">a@example.org</a></p></div>
    <div><div><h2 class="team-member-title">Bob Sample</h2></div><p>Secretary</p></div>
  `;
  const dists = Array.from({ length: 10 }, (_, i) => {
    const ch = String.fromCharCode(65 + i);
    return `
      <div class="e-con">
        <div class="elementor-widget-heading"><h2 class="elementor-heading-title">District ${String(i + 1)}</h2></div>
        <div class="elementor-widget-text-editor"><p>Carol${ch} Tester</p><p>David${ch} Mock, PhD</p></div>
      </div>`;
  }).join('\n');
  return `<!doctype html><html><head><title>Executive Committee - Tennessee Democrats</title></head><body>${officers}${dists}</body></html>`;
}

describe('tn-party-batch1', () => {
  it('declares all four Tennessee source IDs', () => {
    expect(SOURCE_IDS).toEqual([
      'tn-republican-county-chairs',
      'tn-republican-state-executive-committee',
      'tn-democratic-county-chairs',
      'tn-democratic-executive-committee',
    ]);
    expect(tnPartyPeriod('2026-12-23')).toBe(true);
  });

  it('parses TN GOP county chairs and strips phone/email breaks', () => {
    const res = parseTnGopCountyChairs(buildTnGopChairsFixture(), '2026-12-23');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.directory).toBe(TN_REPUBLICAN_COUNTY_CHAIRS.key);
    expect(res.rows).toHaveLength(22);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows.every((r) => !/555-|@/u.test(r.quote))).toBe(true);
  });

  it('parses TN GOP State Executive Committee members across Senate districts', () => {
    const res = parseTnGopStateExecutiveCommittee(buildTnGopSecFixture(), '2026-12-23');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.directory).toBe(TN_REPUBLICAN_STATE_EXECUTIVE_COMMITTEE.key);
    expect(res.rows).toHaveLength(22);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows[0]?.seat).toBe('Senate District 1');
  });

  it('parses TN Democratic county chairs cleanly without phone or email', () => {
    const res = parseTnDemocraticCountyChairs(buildTnDpChairsFixture(), '2026-12-23');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.directory).toBe(TN_DEMOCRATIC_COUNTY_CHAIRS.key);
    expect(res.rows).toHaveLength(22);
    expect(res.counts.droppedContact).toBe(0);
  });

  it('parses TN Democratic Executive Committee officers and Senate district members', () => {
    const res = parseTnDemocraticExecutiveCommittee(buildTnDpExecFixture(), '2026-12-23');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.directory).toBe(TN_DEMOCRATIC_EXECUTIVE_COMMITTEE.key);
    expect(res.rows).toHaveLength(22);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows.find((r) => r.officeTitle === 'Party Chair')?.holder?.full).toBe(
      'Alice Example',
    );
    expect(res.rows.find((r) => r.holder?.full === 'DavidA Mock')?.seat).toBe('Senate District 1');
  });
});
