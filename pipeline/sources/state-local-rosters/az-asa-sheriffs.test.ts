import { describe, expect, it } from 'vitest';
import type { RunContext } from '../../lib/runner.ts';
import {
  AZ_ASA_SHERIFFS,
  AZ_ASA_SHERIFFS_URL,
  azAsaSheriffTitle,
  parseAzAsaSheriffsHtml,
  readAzAsaSheriffs,
} from './az-asa-sheriffs.ts';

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

describe('Arizona ASA county sheriffs adapter', () => {
  it('maps county sheriff titles to canonical Arizona county template titles', () => {
    expect(azAsaSheriffTitle('Maricopa County', 'Sheriff')).toBe('Maricopa County Sheriff');
    expect(azAsaSheriffTitle('La Paz County', 'Sheriff')).toBe('La Paz County Sheriff');
    expect(azAsaSheriffTitle('Maricopa County', 'Assessor')).toBeNull();
    expect(azAsaSheriffTitle('Phoenix', 'Sheriff')).toBeNull();
  });

  it('parses sheriff cards and skips vacant entries', () => {
    const html = `
      <div class="sheriff-card">
        <div class="sheriff-name">Jordan K. Mercer</div>
        <div class="sheriff-county">Apache County</div>
      </div>
      <div class="sheriff-card">
        <div class="sheriff-name">Casey R. Vance</div>
        <div class="sheriff-county">La Paz County</div>
      </div>
      <div class="sheriff-card">
        <div class="sheriff-name">Vacant</div>
        <div class="sheriff-county">Gila County</div>
      </div>
    `;
    const parsed = parseAzAsaSheriffsHtml(
      html,
      { sourceUrl: AZ_ASA_SHERIFFS_URL, readOn: '2026-12-22' },
      2,
    );
    expect(parsed).not.toBeNull();
    expect(
      parsed?.rows.map((r) => [r.unit.name, r.officeTitle, r.holder?.full, r.selection]),
    ).toEqual([
      ['Apache County', 'Sheriff', 'Jordan K. Mercer', 'elected'],
      ['La Paz County', 'Sheriff', 'Casey R. Vance', 'elected'],
    ]);
    expect(parsed?.unread).toEqual(['Gila County | Vacant']);
  });

  it('fails closed when fewer than the minimum expected counties are present', async () => {
    const html = `
      <div class="sheriff-card">
        <div class="sheriff-name">Jordan K. Mercer</div>
        <div class="sheriff-county">Apache County</div>
      </div>
    `;
    const ctx = mockContext({ [AZ_ASA_SHERIFFS_URL]: { status: 200, body: html } });
    expect(await readAzAsaSheriffs(ctx)).toEqual({
      kind: 'format',
      directory: AZ_ASA_SHERIFFS.key,
      url: AZ_ASA_SHERIFFS_URL,
    });
  });
});
