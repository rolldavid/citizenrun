import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  AK_AML_MUNICIPAL_WEBSITES,
  AK_AML_MUNICIPAL_WEBSITES_URL,
  parseAkAmlMunicipalWebsitesHtml,
  readAkAmlMunicipalWebsites,
} from './ak-aml-municipal-websites.ts';

function mockContext(body: string): RunContext {
  const store = new Map<string, Uint8Array>();
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
    bucket: { getBytes: (k: string) => Promise.resolve(store.get(k) ?? null) },
    fetcher: {
      fetch: (req: { url: string }) => {
        const key = `mock:${req.url}`;
        store.set(key, new TextEncoder().encode(body));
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

describe('Alaska AML Municipal Websites adapter', () => {
  it('extracts official municipal and borough websites while dropping phone and email fields', async () => {
    const html = `
      <div class="akml-member-entry">
        <h2>Adak</h2>
        <dl class="akml-member-contact">
          <div data-contact="phone"><dt>Phone</dt><dd>907-555-0100</dd></div>
          <div data-contact="email"><dt>Email address</dt><dd>clerk@adak-ak.gov</dd></div>
          <div data-contact="website"><dt>Website address</dt><dd>www.adak-ak.gov</dd></div>
        </dl>
      </div>
      <div class="akml-member-entry">
        <h2>Aleutians East Borough</h2>
        <dl class="akml-member-contact">
          <div data-contact="website"><dt>Website address</dt><dd>www.aleutianseast.org</dd></div>
        </dl>
      </div>
      <div class="akml-member-entry">
        <h2>Akhiok</h2>
        <dl class="akml-member-contact">
          <div data-contact="website"><dt>Website address</dt><dd></dd></div>
        </dl>
      </div>
    `;
    const parsed = parseAkAmlMunicipalWebsitesHtml(html, {
      sourceUrl: AK_AML_MUNICIPAL_WEBSITES_URL,
      readOn: '2026-12-23',
    });
    expect(parsed?.rows.map((r) => [r.unit.name, r.unit.kind, r.unitSite])).toEqual([
      ['Adak', 'city', 'https://www.adak-ak.gov/'],
      ['Aleutians East Borough', 'borough', 'https://www.aleutianseast.org/'],
    ]);

    const read = await readAkAmlMunicipalWebsites(mockContext(html));
    expect(read.kind).toBe('ok');
    if (read.kind === 'ok') {
      expect(read.directory).toBe(AK_AML_MUNICIPAL_WEBSITES.key);
      expect(read.counts.rows).toBe(2);
      expect(read.counts.droppedContact).toBe(0);
    }
  });
});
