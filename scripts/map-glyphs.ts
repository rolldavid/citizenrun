// The nightly glyph check: every MAP_FONTS stack answers range 0-255 at the glyph host (D-201, D-549).
//   pnpm exec tsx scripts/map-glyphs.ts [--url <template with {fontstack} and {range}>]
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRAND, MAP_FONTS } from '@citizenrun/shared';
import { DEFAULT_MAP_GLYPHS_URL } from '../apps/api/src/services/map/hosts.ts';

export const GLYPH_RANGE = '0-255';
const TIMEOUT_MS = 10_000;
const USAGE = 'usage: tsx scripts/map-glyphs.ts [--url <template with {fontstack} and {range}>]';

/** One URL per MAP_FONTS stack, the stack URL-encoded into {fontstack} and 0-255 into {range}. */
export function glyphUrls(template: string, fonts: readonly string[]): string[] {
  return fonts.map((font) =>
    template.replaceAll('{fontstack}', encodeURIComponent(font)).replaceAll('{range}', GLYPH_RANGE),
  );
}

function out(line: string): void {
  process.stdout.write(`${line}\n`);
}

function parseTemplate(argv: readonly string[]): string | null {
  if (argv.length === 0) {
    return DEFAULT_MAP_GLYPHS_URL;
  }
  if (argv.length === 2 && argv[0] === '--url' && argv[1] !== undefined) {
    return argv[1];
  }
  return null;
}

/** Requests 0-255 for each stack; 0 when every stack answers 200 with a body, 1 otherwise, 2 on usage. */
export async function main(
  argv: readonly string[],
  fetchImpl: typeof fetch = fetch,
): Promise<number> {
  const template = parseTemplate(argv);
  if (template === null || !template.includes('{fontstack}') || !template.includes('{range}')) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  const fonts: readonly string[] = Object.values(MAP_FONTS);
  const urls = glyphUrls(template, fonts);
  const userAgent = `${BRAND.slug}-nightly/map-glyphs`;
  let failed = 0;
  for (const [index, font] of fonts.entries()) {
    const url = urls[index] ?? '';
    try {
      const response = await fetchImpl(url, {
        headers: { 'User-Agent': userAgent },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      const bytes = (await response.arrayBuffer()).byteLength;
      out(`map-glyphs ${font} ${String(response.status)} ${String(bytes)}`);
      if (response.status !== 200 || bytes === 0) {
        failed += 1;
      }
    } catch (error) {
      out(`map-glyphs ${font} error ${error instanceof Error ? error.name : typeof error}`);
      failed += 1;
    }
  }
  return failed === 0 ? 0 : 1;
}

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
