import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  MI_PAAM_DIRECTORY_URL,
  MI_PAAM_PROSECUTORS,
  miPaamProsecutorTitle,
  parseMiPaamProsecutorsHtml,
  readMiPaamProsecutors,
} from './mi-paam-prosecutors.ts';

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

describe('Michigan PAAM prosecuting attorneys adapter', () => {
  it('maps county prosecutor titles to the canonical Michigan county template title', () => {
    expect(miPaamProsecutorTitle('Alcona County', 'Prosecuting Attorney')).toBe(
      'Alcona County Prosecuting Attorney',
    );
    expect(miPaamProsecutorTitle('St. Clair County', 'Prosecuting Attorney')).toBe(
      'St. Clair County Prosecuting Attorney',
    );
    expect(miPaamProsecutorTitle('Alcona County', 'Sheriff')).toBeNull();
    expect(miPaamProsecutorTitle('Detroit', 'Prosecuting Attorney')).toBeNull();
  });

  it('parses county prosecutor columns, skips federal/state entries, and drops contact data', () => {
    const html = `
      <div class="wp-block-column">
        <h2 class="wp-block-heading">Attorney General</h2>
        <p><strong>Morgan Quinn</strong><br>P.O. Box 30212<br>(517) 555-0100</p>
      </div>
      <div class="wp-block-column">
        <h2 class="wp-block-heading">Alcona</h2>
        <p><strong>Jordan K. Mercer&nbsp;</strong>(9/25)<br>106 5th St.<br>P.O. Box 189<br>(989) 555-0101</p>
      </div>
      <div class="wp-block-column">
        <h2 class="wp-block-heading">Grand Traverse</h2>
        <p><strong>Casey R. Vance</strong> (1/21)<br>324 Court St.<br>(231) 555-0102</p>
      </div>
      <div class="wp-block-column">
        <h2 class="wp-block-heading">Alger</h2>
        <p><strong>Vacant</strong><br>101 E. Varnum St.</p>
      </div>
      <div class="wp-block-column">
        <h2 class="wp-block-heading">U.S. Attorney – Western District</h2>
        <p><strong>Taylor Brooks</strong></p>
      </div>
    `;
    const parsed = parseMiPaamProsecutorsHtml(
      html,
      { sourceUrl: MI_PAAM_DIRECTORY_URL, readOn: '2026-12-22' },
      3,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.selection]),
    ).toEqual([
      ['Alcona County', 'Prosecuting Attorney', 'Jordan K. Mercer', 'elected'],
      ['Grand Traverse County', 'Prosecuting Attorney', 'Casey R. Vance', 'elected'],
    ]);
    expect(parsed?.unread).toEqual(['Alger County | Vacant']);
    for (const row of parsed?.rows ?? []) {
      expect(row.quote).not.toContain('555-');
      expect(row.quote).not.toContain('P.O. Box');
      expect(row.quote).not.toContain('5th St');
    }
  });

  it('fails closed when fewer than 83 counties are present', async () => {
    const html = `
      <div class="wp-block-column">
        <h2 class="wp-block-heading">Alcona</h2>
        <p><strong>Jordan K. Mercer</strong></p>
      </div>
    `;
    const ctx = mockContext({ [MI_PAAM_DIRECTORY_URL]: { status: 200, body: html } });
    expect(await readMiPaamProsecutors(ctx)).toEqual({
      kind: 'format',
      directory: MI_PAAM_PROSECUTORS.key,
      url: MI_PAAM_DIRECTORY_URL,
    });
  });
});
