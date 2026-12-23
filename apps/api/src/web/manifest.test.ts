import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { brandVariant } from '@citizenrun/shared';
import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import type { Deps } from '../deps.ts';
import type { ApiEnv } from '../router.ts';
import { MANIFEST_PATH, manifestHandler } from './manifest.ts';

const PUBLIC_DIR = resolve(import.meta.dirname, '../../../mobile/public');

type Manifest = {
  name: string;
  short_name: string;
  start_url: string;
  display: string;
  icons: { src: string; sizes: string; type: string; purpose: string }[];
};

/** The answer of one environment's server; the handler reads nothing else of its dependencies. */
async function manifestOf(variant: Deps['env']['variant']): Promise<Response> {
  const app = new Hono<ApiEnv>();
  app.get(MANIFEST_PATH, manifestHandler({ env: { variant } } as Deps));
  return app.request(MANIFEST_PATH);
}

/** The width and height a PNG file states in its header. */
function pngSize(bytes: Buffer): string {
  expect(bytes.subarray(1, 4).toString('latin1')).toBe('PNG');
  return `${String(bytes.readUInt32BE(16))}x${String(bytes.readUInt32BE(20))}`;
}

describe('the web manifest', () => {
  it("names the environment's app and opens it in the browser", async () => {
    for (const variant of ['development', 'staging', 'production'] as const) {
      const response = await manifestOf(variant);
      expect(response.status, variant).toBe(200);
      expect(response.headers.get('content-type')).toBe('application/manifest+json; charset=utf-8');
      expect(response.headers.get('cache-control')).toBe('public, max-age=3600');
      const { displayName } = brandVariant(variant);
      expect((await response.json()) as Manifest, variant).toMatchObject({
        name: displayName,
        short_name: displayName,
        start_url: '/',
        display: 'browser',
      });
    }
  });

  it('every icon is a file of the web export at the size it states, one of them maskable', async () => {
    const { icons } = (await (await manifestOf('production')).json()) as Manifest;
    expect(icons.map((icon) => icon.purpose)).toEqual(['any', 'any', 'maskable']);
    for (const icon of icons) {
      expect(icon.type, icon.src).toBe('image/png');
      expect(pngSize(readFileSync(resolve(PUBLIC_DIR, `.${icon.src}`))), icon.src).toBe(icon.sizes);
    }
  });

  it('the page names it, beside the home screen icon', () => {
    const html = readFileSync(resolve(PUBLIC_DIR, 'index.html'), 'utf8');
    expect(html).toContain(`<link rel="manifest" href="${MANIFEST_PATH}" />`);
    expect(html).toContain('<link rel="apple-touch-icon" href="/apple-touch-icon.png" />');
  });
});
