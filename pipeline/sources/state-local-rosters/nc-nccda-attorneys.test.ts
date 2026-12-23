import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NC_NCCDA_ATTORNEYS,
  NC_NCCDA_DIRECTORY_URL,
  ncNccdaAttorneyTitle,
  parseNcNccdaAttorneysHtml,
  readNcNccdaAttorneys,
} from './nc-nccda-attorneys.ts';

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
        if (match.status === 403) return Promise.resolve({ kind: 'error', status: 403 });
        const key = `mock:${req.url}`;
        bytesByKey.set(key, new TextEncoder().encode(match.body));
        return Promise.resolve({
          kind: 'ok',
          finalUrl: req.url,
          cacheKey: key,
          contentType: 'text/html; charset=utf-8',
        });
      },
    },
  } as unknown as RunContext;
}

describe('North Carolina NCCDA District Attorneys adapter', () => {
  it('validates canonical Prosecutorial District titles', () => {
    expect(
      ncNccdaAttorneyTitle(
        'Prosecutorial District 16',
        'District Attorney, Prosecutorial District 16',
      ),
    ).toBe('District Attorney, Prosecutorial District 16');
    expect(ncNccdaAttorneyTitle('Durham County', 'Sheriff')).toBeNull();
  });

  it('parses prosecutorial district map cards and skips vacant districts', () => {
    const html = `
      <div class="map-card" data-district="16">
        <h2 class="map-card__title">District 16</h2>
        <div class="map-card__counties"><span>Counties: </span>Durham</div>
        <div class="map-card__name"><span>District Attorney: </span> Alex Mercer</div>
      </div>
      <div class="map-card" data-district="8">
        <h2 class="map-card__title">District 8</h2>
        <div class="map-card__counties"><span>Counties: </span>Edgecombe, Nash, Wilson</div>
        <div class="map-card__name"><span>District Attorney: </span> Jordan Vance</div>
      </div>
      <div class="map-card" data-district="9">
        <h2 class="map-card__title">District 9</h2>
        <div class="map-card__counties"><span>Counties: </span>Pitt</div>
        <div class="map-card__name"><span>District Attorney: </span> Vacant</div>
      </div>
    `;
    const parsed = parseNcNccdaAttorneysHtml(
      html,
      { sourceUrl: NC_NCCDA_DIRECTORY_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full])).toEqual([
      ['Prosecutorial District 8', 'District Attorney, Prosecutorial District 8', 'Jordan Vance'],
      ['Prosecutorial District 16', 'District Attorney, Prosecutorial District 16', 'Alex Mercer'],
    ]);
  });

  it('reads via fetcher and reports refused on 403', async () => {
    const refused = await readNcNccdaAttorneys(
      mockContext({ [NC_NCCDA_DIRECTORY_URL]: { status: 403, body: '' } }),
    );
    expect(refused).toEqual({
      kind: 'refused',
      directory: NC_NCCDA_ATTORNEYS.key,
      url: NC_NCCDA_DIRECTORY_URL,
      status: 403,
    });

    const cards = Array.from({ length: 42 }, (_, i) => {
      const n = String(i + 1);
      return `<div class="map-card" data-district="${n}"><h2 class="map-card__title">District ${n}</h2><div class="map-card__counties">Counties: County${n}</div><div class="map-card__name">District Attorney: Taylor Quinn</div></div>`;
    }).join('');
    const ok = await readNcNccdaAttorneys(
      mockContext({ [NC_NCCDA_DIRECTORY_URL]: { status: 200, body: cards } }),
    );
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.counts.holders).toBe(42);
      expect(ok.counts.droppedContact).toBe(0);
    }
  });
});
