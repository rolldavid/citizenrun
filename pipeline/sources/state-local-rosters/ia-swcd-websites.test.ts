import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  IA_IDALS_SWCD_WEBSITES,
  IA_SWCD_WEBSITES_URL,
  normalizeIaSwcdName,
  parseIaSwcdWebsites,
  readIaSwcdWebsites,
} from './ia-swcd-websites.ts';

const DAY = '2026-12-22';

function districtsHtml(entries: ReadonlyArray<{ value: string; label: string }>): string {
  const opts = entries.map((e) => `<option value="${e.value}">${e.label}</option>`).join('');
  return `<!doctype html><html><body><select name="district">${opts}</select><select name="city"><option value="cedar-swcd">Tipton</option></select></body></html>`;
}

describe('Iowa IDALS SWCD websites adapter', () => {
  it('normalizes standard, apostrophe, and directional SWCD labels', () => {
    expect(normalizeIaSwcdName('ADAIR SWCD')).toEqual({
      districtName: 'Adair Soil and Water Conservation District',
      county: 'Adair',
    });
    expect(normalizeIaSwcdName("O'BRIEN SWCD")).toEqual({
      districtName: "O'Brien Soil and Water Conservation District",
      county: "O'Brien",
    });
    expect(normalizeIaSwcdName('EAST POTTAWATTAMIE SWCD')).toEqual({
      districtName: 'East Pottawattamie Soil and Water Conservation District',
      county: 'Pottawattamie',
    });
  });

  it('parses SWCD dropdown options and ignores city dropdown duplicates', () => {
    const html = districtsHtml([
      { value: '', label: 'Select a district' },
      { value: 'cedar-swcd', label: 'CEDAR SWCD' },
      { value: 'black-hawk-swcd', label: 'BLACK HAWK SWCD' },
      { value: 'west-pottawattamie-swcd', label: 'WEST POTTAWATTAMIE SWCD' },
    ]);
    const result = parseIaSwcdWebsites(html, DAY);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.counts.droppedContact).toBe(0);
    expect(result.rows).toHaveLength(3);
    expect(
      result.rows.map((r) => ({
        name: r.unit.name,
        county: r.unit.county,
        officePage: r.officePage,
      })),
    ).toEqual([
      {
        name: 'Cedar Soil and Water Conservation District',
        county: 'Cedar',
        officePage: 'https://costshare.iowaagriculture.gov/districts/cedar-swcd',
      },
      {
        name: 'Black Hawk Soil and Water Conservation District',
        county: 'Black Hawk',
        officePage: 'https://costshare.iowaagriculture.gov/districts/black-hawk-swcd',
      },
      {
        name: 'West Pottawattamie Soil and Water Conservation District',
        county: 'Pottawattamie',
        officePage: 'https://costshare.iowaagriculture.gov/districts/west-pottawattamie-swcd',
      },
    ]);
  });

  it('rejects empty HTML or invalid dates', () => {
    expect(parseIaSwcdWebsites('<html><body>none</body></html>', DAY).kind).toBe('format');
    expect(
      parseIaSwcdWebsites(districtsHtml([{ value: 'cedar-swcd', label: 'CEDAR SWCD' }]), 'bad')
        .kind,
    ).toBe('format');
  });

  it('reads via fetcher', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [IA_SWCD_WEBSITES_URL]: {
        body: districtsHtml([{ value: 'cedar-swcd', label: 'CEDAR SWCD' }]),
        contentType: 'text/html; charset=utf-8',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(DAY) });
    const result = await readIaSwcdWebsites(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(IA_IDALS_SWCD_WEBSITES.key);
    expect(result.rows).toHaveLength(1);
  });
});
