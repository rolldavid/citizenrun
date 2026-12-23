import { describe, expect, it } from 'vitest';
import {
  MT_DEMOCRATIC_COUNTY_OFFICERS,
  SOURCE_IDS,
  mtPartyPeriod,
  parseMtDemocraticCountyOfficers,
} from './mt-party-batch1.ts';

function buildMtFixture(): string {
  const counties = Array.from({ length: 10 }, (_, i) => {
    const ch = String.fromCharCode(65 + i);
    return `
      <li class="accordion-item">
        <span class="accordion-item__title">County${ch} County</span>
        <div class="accordion-item__description">
          <p>Alice${ch} Example, Chair | <a href="mailto:a@example.org">a@example.org</a></p>
          <p>Bob${ch} Sample, Vice Chair</p>
          <p>Meeting times: 1st Tuesday</p>
        </div>
      </li>`;
  }).join('\n');
  return `<!doctype html><html><head><title>County Parties — Montana Democratic Party</title></head><body><ul>${counties}</ul></body></html>`;
}

describe('mt-party-batch1', () => {
  it('parses sitting Montana county chairs and vice chairs and drops email segments', () => {
    expect(SOURCE_IDS).toEqual(['mt-democratic-county-officers']);
    expect(mtPartyPeriod('2026-12-23')).toBe(true);
    const res = parseMtDemocraticCountyOfficers(buildMtFixture(), '2026-12-23');
    expect(res.kind).toBe('ok');
    if (res.kind !== 'ok') return;
    expect(res.directory).toBe(MT_DEMOCRATIC_COUNTY_OFFICERS.key);
    expect(res.rows).toHaveLength(20);
    expect(res.counts.droppedContact).toBe(0);
    expect(res.rows.every((r) => !r.quote.includes('@'))).toBe(true);
  });
});
