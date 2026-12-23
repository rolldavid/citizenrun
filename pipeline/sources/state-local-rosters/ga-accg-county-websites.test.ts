import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  GA_ACCG_COUNTIES_URL,
  GA_ACCG_COUNTY_WEBSITES,
  officialGaCountyUrl,
  parseGaAccgCountyWebsitesHtml,
  readGaAccgCountyWebsites,
} from './ga-accg-county-websites.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-22',
    now: new Date('2026-12-22T12:00:00.000Z'),
    bucket: {
      getBytes: (key: string) => Promise.resolve(bytesByKey.get(key) ?? null),
    },
    fetcher: {
      fetch: (req: { url: string }) => {
        const match = responses[req.url];
        if (match === undefined) return Promise.resolve({ kind: 'error', status: 404 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'text/html',
        });
      },
    },
  } as unknown as RunContext;
}

describe('Georgia ACCG county websites adapter', () => {
  it('validates official county URLs and rejects social media and chamber domains', () => {
    expect(officialGaCountyUrl('http://applingcounty.example.gov/index.html')).toBe(
      'https://applingcounty.example.gov/',
    );
    expect(officialGaCountyUrl('https://www.accg.org/test')).toBeNull();
    expect(officialGaCountyUrl('https://www.facebook.com/example')).toBeNull();
    expect(officialGaCountyUrl('https://www.examplechamber.org/')).toBeNull();
  });

  it('parses county cards into root origin website rows and ignores addresses', () => {
    const html = `
      <div class="media-box">
        <div class="media-box-image">
          <div class="thumbnail-overlay">
            <a href="http://applingcounty.example.gov/county\n"><i class="fa fa-link"></i></a>
          </div>
        </div>
        <div class="media-box-content">
          <div class="media-box-title">Appling County</div>
          <div class="media-box-text">69 Main Street, Suite 201<br>Baxley, GA 31513<br>(912) 555-0100</div>
        </div>
      </div>
      <div class="media-box">
        <div class="media-box-image">
          <div class="thumbnail-overlay">
            <a href="https://www.atkinsoncounty.example.org/"><i class="fa fa-link"></i></a>
          </div>
        </div>
        <div class="media-box-content">
          <div class="media-box-title">Atkinson County</div>
          <div class="media-box-text">100 Courthouse Sq</div>
        </div>
      </div>
      <div class="media-box">
        <div class="media-box-image">
          <div class="thumbnail-overlay">
            <a href="https://www.facebook.com/baconcounty"><i class="fa fa-link"></i></a>
          </div>
        </div>
        <div class="media-box-content">
          <div class="media-box-title">Bacon County</div>
        </div>
      </div>
    `;
    const parsed = parseGaAccgCountyWebsitesHtml(
      html,
      { sourceUrl: GA_ACCG_COUNTIES_URL, readOn: '2026-12-22' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.unit.name, r.unitSite])).toEqual([
      ['Appling County', 'https://applingcounty.example.gov/'],
      ['Atkinson County', 'https://www.atkinsoncounty.example.org/'],
    ]);
    expect(parsed?.unread).toEqual(['invalid_site:Bacon County']);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('Main Street');
    }
  });

  it('fails closed when fewer than the minimum expected counties are present', async () => {
    const html = `
      <div class="media-box">
        <a href="https://applingcounty.example.gov/"></a>
        <div class="media-box-title">Appling County</div>
      </div>
    `;
    const ctx = mockContext({ [GA_ACCG_COUNTIES_URL]: { status: 200, body: html } });
    expect(await readGaAccgCountyWebsites(ctx)).toEqual({
      kind: 'format',
      directory: GA_ACCG_COUNTY_WEBSITES.key,
      url: GA_ACCG_COUNTIES_URL,
    });
  });
});
