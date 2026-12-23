import { describe, expect, it } from 'vitest';
import {
  AL_DEMOCRATIC_COUNTY_CHAIRS,
  SOURCE_IDS,
  alPartyPeriod,
  parseAlDemocraticCountyChairs,
} from './al-party-batch1.ts';

function buildAlFixture(): string {
  const cards = Array.from({ length: 22 }, (_, i) => {
    const ch = String.fromCharCode(65 + i);
    return `
      <div class="card">
        <h2 class="padbottom">County${ch} County</h2>
        <h3>County Chair</h3>
        <strong>Alice${ch} Example</strong>
        <div class="contact"><a href="mailto:test@example.org">Email</a><a href="tel:3345550100">Phone</a></div>
      </div>`;
  }).join('\n');
  return `<!doctype html><html><head><title>County Chairs | Alabama Democrats</title></head><body>${cards}</body></html>`;
}

describe('al-party-batch1', () => {
  it('parses sitting Alabama Democratic county chairs and drops contact links', () => {
    expect(SOURCE_IDS).toEqual(['al-democratic-county-chairs']);
    expect(alPartyPeriod('2026-12-23')).toBe(true);
    const res = parseAlDemocraticCountyChairs(buildAlFixture(), '2026-12-23');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.directory).toBe(AL_DEMOCRATIC_COUNTY_CHAIRS.key);
    expect(res.rows).toHaveLength(22);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows[0]?.unit.name).toBe('CountyA County Democratic Party');
  });
});
