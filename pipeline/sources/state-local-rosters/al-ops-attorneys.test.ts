import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  AL_OPS_ATTORNEYS,
  AL_OPS_DIRECTORY_URL,
  alOpsAttorneyTitle,
  ordinal,
  parseAlOpsAttorneysHtml,
  readAlOpsAttorneys,
} from './al-ops-attorneys.ts';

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

describe('Alabama OPS District Attorneys adapter', () => {
  it('formats ordinals and validates canonical Judicial Circuit titles', () => {
    expect(ordinal(1)).toBe('1st');
    expect(ordinal(2)).toBe('2nd');
    expect(ordinal(3)).toBe('3rd');
    expect(ordinal(11)).toBe('11th');
    expect(ordinal(22)).toBe('22nd');
    expect(
      alOpsAttorneyTitle('19th Judicial Circuit', 'District Attorney, 19th Judicial Circuit'),
    ).toBe('District Attorney, 19th Judicial Circuit');
    expect(alOpsAttorneyTitle('Autauga County', 'Sheriff')).toBeNull();
  });

  it('deduplicates multi-county circuits, parses names with suffixes, and drops contact data', () => {
    const html = `
      <div class="sow-accordion-panel">
        <div class="sow-accordion-title">Autauga County</div>
        <div class="sow-accordion-panel-border">
          <h2><img src="photo.jpg" /></h2>
          <h2>Alex Mercer</h2>
          <p>District Attorney, Circuit 19<br/>P.O. Box 700<br/>Phone: (555) 555-0100</p>
          <a href="https://circuit19.example.gov/">19th Judicial Circuit DA</a>
        </div>
      </div>
      <div class="sow-accordion-panel">
        <div class="sow-accordion-title">Elmore County</div>
        <div class="sow-accordion-panel-border">
          <h2>Alex Mercer</h2>
          <p>District Attorney, Circuit 19</p>
        </div>
      </div>
      <div class="sow-accordion-panel">
        <div class="sow-accordion-title">Covington County</div>
        <div class="sow-accordion-panel-border">
          <h2>Jordan Vance, III (Jay)</h2>
          <p>District Attorney, Circuit 22</p>
        </div>
      </div>
    `;
    const parsed = parseAlOpsAttorneysHtml(
      html,
      { sourceUrl: AL_OPS_DIRECTORY_URL, readOn: '2026-12-22' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.officePage]),
    ).toEqual([
      [
        '19th Judicial Circuit',
        'District Attorney, 19th Judicial Circuit',
        'Alex Mercer',
        'https://circuit19.example.gov/',
      ],
      [
        '22nd Judicial Circuit',
        'District Attorney, 22nd Judicial Circuit',
        'Jordan Vance, III',
        null,
      ],
    ]);
  });

  it('reads via fetcher and handles 403', async () => {
    const refused = await readAlOpsAttorneys(
      mockContext({ [AL_OPS_DIRECTORY_URL]: { status: 403, body: '' } }),
    );
    expect(refused).toEqual({
      kind: 'refused',
      directory: AL_OPS_ATTORNEYS.key,
      url: AL_OPS_DIRECTORY_URL,
      status: 403,
    });

    const panels = Array.from({ length: 40 }, (_, i) => {
      const n = String(i + 1);
      return `<div class="sow-accordion-panel"><div class="sow-accordion-title">County${n} County</div><div class="sow-accordion-panel-border"><h2>Morgan Reyes</h2><p>District Attorney, Circuit ${n}</p></div></div>`;
    }).join('');
    const ok = await readAlOpsAttorneys(
      mockContext({ [AL_OPS_DIRECTORY_URL]: { status: 200, body: panels } }),
    );
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.counts.holders).toBe(40);
      expect(ok.counts.droppedContact).toBe(0);
    }
  });
});
