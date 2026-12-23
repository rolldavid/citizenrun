import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NC_NCARD_PAGES_API_1,
  NC_NCARD_PAGES_API_2,
  NC_NCARD_REGISTERS,
  ncNcardRegisterTitle,
  normalizeNcCountyName,
  parseNcNcardPages,
  readNcNcardRegisters,
} from './nc-ncard-registers.ts';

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
          contentType: 'application/json',
        });
      },
    },
  } as unknown as RunContext;
}

describe('North Carolina NCARD registers adapter', () => {
  it('normalizes county titles and maps canonical Register of Deeds titles', () => {
    expect(normalizeNcCountyName('Alamance County')).toBe('Alamance County');
    expect(normalizeNcCountyName('McDowell')).toBe('McDowell County');
    expect(ncNcardRegisterTitle('Alamance County', 'Register of Deeds')).toBe(
      'Alamance County Register of Deeds',
    );
    expect(ncNcardRegisterTitle('Alamance County', 'Sheriff')).toBeNull();
  });

  it('parses Register of Deeds, validated office URLs, and County Commissioners', () => {
    const pages = [
      {
        slug: 'alamance-county',
        link: 'https://www.ncard.us/find-your-register-of-deeds/alamance-county/',
        title: { rendered: 'Alamance County' },
        content: {
          rendered: `
            <h2>Honorable Alex Mercer</h2>
            <div class="county-info">
              <strong>Address:</strong> 100 Main St.<br />
              <strong>Phone:</strong> 555.555.0100<br />
              <strong>Website:</strong> <a href="http://www.alamance.example.gov/rod/">www.alamance.example.gov/rod/</a><br />
            </div>
            <aside class="info-right">
              <strong>County Commissioners</strong><br />
              <span class="name">Chair</span> Jordan Vance<br />
              <span class="name">Commissioner</span> Casey Brooks, District 3<br />
              <span class="name">Commissioner</span> Vacant<br />
              <strong>Sheriff</strong><br />
              <span class="name">Taylor Quinn</span>
            </aside>
          `,
        },
      },
    ];

    const parsed = parseNcNcardPages(pages, '2026-12-22', 1);
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [
        r.unit.name,
        r.officeTitle,
        r.holder?.full,
        r.role,
        r.seat,
        r.officePage,
      ]),
    ).toEqual([
      ['Alamance County', 'Board of Commissioners', 'Casey Brooks', null, 'District 3', null],
      ['Alamance County', 'Board of Commissioners', 'Jordan Vance', 'Chair', null, null],
      [
        'Alamance County',
        'Register of Deeds',
        'Alex Mercer',
        null,
        null,
        'https://www.alamance.example.gov/rod/',
      ],
    ]);
  });

  it('reads both WordPress REST pages via fetcher and reports refused on 403', async () => {
    const refused = await readNcNcardRegisters(
      mockContext({ [NC_NCARD_PAGES_API_1]: { status: 403, body: '' } }),
    );
    expect(refused).toEqual({
      kind: 'refused',
      directory: NC_NCARD_REGISTERS.key,
      url: NC_NCARD_PAGES_API_1,
      status: 403,
    });

    const makePages = (offset: number, count: number) =>
      Array.from({ length: count }, (_, i) => {
        const idx = offset + i;
        const a = String.fromCharCode(65 + Math.floor(idx / 26));
        const b = String.fromCharCode(65 + (idx % 26));
        return {
          slug: `county${a.toLowerCase()}${b.toLowerCase()}-county`,
          link: `https://www.ncard.us/find-your-register-of-deeds/county${a.toLowerCase()}${b.toLowerCase()}-county/`,
          title: { rendered: `County${a}${b} County` },
          content: { rendered: '<h2>Morgan Reyes</h2>' },
        };
      });

    const ok = await readNcNcardRegisters(
      mockContext({
        [NC_NCARD_PAGES_API_1]: { status: 200, body: JSON.stringify(makePages(0, 50)) },
        [NC_NCARD_PAGES_API_2]: { status: 200, body: JSON.stringify(makePages(50, 40)) },
      }),
    );
    expect(ok.kind).toBe('ok');
    if (ok.kind === 'ok') {
      expect(ok.counts.documents).toBe(2);
      expect(ok.counts.holders).toBe(90);
      expect(ok.counts.droppedContact).toBe(0);
    }
  });
});
