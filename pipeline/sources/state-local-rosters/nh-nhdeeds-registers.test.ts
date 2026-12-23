import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  NH_NHDEEDS_BASE_URL,
  NH_NHDEEDS_COUNTY_PAGES,
  NH_NHDEEDS_REGISTERS,
  nhNhdeedsRegisterTitle,
  parseNhDeedsCountyHtml,
  readNhNhdeedsRegisters,
} from './nh-nhdeeds-registers.ts';

function mockContext(
  responses: Readonly<Record<string, { status: number; body: string }>>,
): RunContext {
  const bytesByKey = new Map<string, Uint8Array>();
  return {
    today: '2026-12-23',
    now: new Date('2026-12-23T12:00:00.000Z'),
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

describe('New Hampshire NHDeeds Registers of Deeds adapter', () => {
  it('maps county register titles to the canonical NH county template title', () => {
    expect(nhNhdeedsRegisterTitle('Carroll County', 'Register of Deeds')).toBe(
      'Carroll County Register of Deeds',
    );
    expect(nhNhdeedsRegisterTitle('Carroll County', 'Sheriff')).toBeNull();
  });

  it('extracts sitting Registers of Deeds and ignores deputy registers and contact info', () => {
    const html = `
      <body>
        <h1>Carroll County, NH</h1>
        <p>Jordan K. Mercer, Register | Taylor Brooks, Deputy Register</p>
        <p>100 Civic Road, Ossipee, NH 03864 Tel. 603-555-0100 example@example.invalid</p>
      </body>
    `;
    const parsed = parseNhDeedsCountyHtml(html, 'Carroll County', {
      sourceUrl: 'https://www.nhdeeds.org/carroll-home/',
      readOn: '2026-12-23',
    });
    expect(parsed.unread).toBeNull();
    expect(parsed.row?.unit.name).toBe('Carroll County');
    expect(parsed.row?.holder?.full).toBe('Jordan K. Mercer');
    expect(parsed.row?.quote).toBe('Carroll County | Jordan K. Mercer, Register of Deeds');
  });

  it('parses the Hillsborough County header layout without retaining email', () => {
    const html = `<body>Hillsborough County | Home Casey R. Vance office@example.invalid</body>`;
    const parsed = parseNhDeedsCountyHtml(html, 'Hillsborough County', {
      sourceUrl: 'https://www.nhdeeds.org/hillsborough-county-home/',
      readOn: '2026-12-23',
    });
    expect(parsed.row?.holder?.full).toBe('Casey R. Vance');
    expect(parsed.row?.quote).not.toContain('@');
  });

  it('fails closed when fewer than the minimum expected counties parse', async () => {
    const first = NH_NHDEEDS_COUNTY_PAGES[0];
    const ctx = mockContext({
      [first?.url ?? '']: {
        status: 200,
        body: '<body>Belknap County, NH Jordan K. Mercer, Register</body>',
      },
    });
    expect(await readNhNhdeedsRegisters(ctx)).toEqual({
      kind: 'format',
      directory: NH_NHDEEDS_REGISTERS.key,
      url: NH_NHDEEDS_BASE_URL,
    });
  });
});
