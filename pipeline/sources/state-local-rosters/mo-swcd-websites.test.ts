import { describe, expect, it } from 'vitest';
import { fakeFetcher, fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import {
  MO_DNR_SWCD_WEBSITES,
  MO_SWCD_WEBSITES_URL,
  parseMoSwcdWebsites,
  readMoSwcdWebsites,
} from './mo-swcd-websites.ts';

const DAY = '2026-12-22';

function portalHtml(entries: ReadonlyArray<{ value: string; label: string }>): string {
  const opts = entries.map((e) => `<option value="${e.value}">${e.label}</option>`).join('');
  return `<!doctype html><html><body><select name="jump">${opts}</select></body></html>`;
}

describe('Missouri DNR SWCD websites adapter', () => {
  it('parses statewide SWCD dropdown entries into official district URLs', () => {
    const html = portalHtml([
      { value: '', label: 'Select a District' },
      { value: 'be874161b86692530c595fa7a6bd981d::/Adair', label: 'Adair' },
      { value: 'd5e54b040a05c27b0d3c37db7b32397c::/Cape%20Girardeau', label: 'Cape Girardeau' },
      {
        value: '2ef5ace4d87477c4a6395265c94348f6::/St.%20Louis%20%28county%29',
        label: 'St. Louis (county)',
      },
    ]);
    const result = parseMoSwcdWebsites(html, DAY);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.counts.droppedContact).toBe(0);
    expect(result.rows).toHaveLength(3);
    expect(
      result.rows.map((r) => ({
        name: r.unit.name,
        county: r.unit.county,
        unitSite: r.unitSite,
      })),
    ).toEqual([
      {
        name: 'Adair County Soil and Water Conservation District',
        county: 'Adair',
        unitSite: 'https://mosoilandwater.land/Adair',
      },
      {
        name: 'Cape Girardeau County Soil and Water Conservation District',
        county: 'Cape Girardeau',
        unitSite: 'https://mosoilandwater.land/Cape%20Girardeau',
      },
      {
        name: 'St. Louis County Soil and Water Conservation District',
        county: 'St. Louis',
        unitSite: 'https://mosoilandwater.land/St.%20Louis%20%28county%29',
      },
    ]);
  });

  it('rejects empty HTML or malformed dates', () => {
    expect(parseMoSwcdWebsites('<html><body>empty</body></html>', DAY).kind).toBe('format');
    expect(
      parseMoSwcdWebsites(portalHtml([{ value: 'abcd1234::/Adair', label: 'Adair' }]), '2026-99-99')
        .kind,
    ).toBe('ok');
    expect(
      parseMoSwcdWebsites(portalHtml([{ value: 'abcd1234::/Adair', label: 'Adair' }]), 'invalid')
        .kind,
    ).toBe('format');
  });

  it('reads via fetcher', async () => {
    const bucket = createMemoryBucket();
    const fetcher = fakeFetcher(bucket, {
      [MO_SWCD_WEBSITES_URL]: {
        body: portalHtml([{ value: 'abcd1234::/Adair', label: 'Adair' }]),
        contentType: 'text/html; charset=utf-8',
      },
    });
    const ctx = fixtureContext({ bucket, fetcher, now: new Date(DAY) });
    const result = await readMoSwcdWebsites(ctx);
    expect(result.kind).toBe('ok');
    if (result.kind !== 'ok') return;
    expect(result.directory).toBe(MO_DNR_SWCD_WEBSITES.key);
    expect(result.rows).toHaveLength(1);
  });
});
