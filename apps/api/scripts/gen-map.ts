// pnpm gen:map: the two base map style files and the all-SDF sprite (MAP-style, MAP-sprite; D-054,
// D-201, D-206). Run from the repository root through `pnpm gen:map`.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import {
  chmod,
  copyFile,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { LEVEL_GLYPHS } from '@citizenrun/cards';
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec';
import type { StyleSpecification } from '@maplibre/maplibre-gl-style-spec';
import {
  MAP_STYLE_PLACEHOLDERS,
  buildBaseStyle,
  mapThemeTokens,
  portabilityProblems,
} from '@citizenrun/shared';
import type { BaseStyle, LevelId, ThemeName } from '@citizenrun/shared';
import { z } from 'zod';
import { stableJson } from '../src/services/map/stable-json.ts';

export const SPREET_FLAGS = ['--sdf', '--unique', '--minify-index-file'] as const;

function levelSvg(id: LevelId): string {
  const { d, rule } = LEVEL_GLYPHS[id];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path d="${d}" fill-rule="${rule}"/></svg>\n`;
}

/**
 * MAP-sprite: the images written beside the pin glyphs; not files of art/pins. Two shapes, and each
 * level's own glyph (D-1142), for a pin whose largest office is of another level.
 */
export const GENERATED_SHAPES: Readonly<
  Record<'map-dot' | 'map-box' | `level-${LevelId}`, string>
> = Object.freeze({
  'level-federal': levelSvg('federal'),
  'level-state': levelSvg('state'),
  'level-county': levelSvg('county'),
  'level-local': levelSvg('local'),
  'level-special': levelSvg('special'),
  'map-dot':
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><circle cx="12" cy="12" r="12"/></svg>\n',
  'map-box':
    '<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><rect width="24" height="24"/></svg>\n',
});

export type SpriteInput = { name: string; bytes: Uint8Array };

const SPREET_VERSION = '0.14.0';
const THEMES: readonly ThemeName[] = ['light', 'dark'];
const OUT_DIR = 'apps/api/assets/map';
const PINS_DIR = 'packages/cards/art/pins';
const SPRITE_FILES = ['sprite.json', 'sprite.png', 'sprite@2x.json', 'sprite@2x.png'] as const;
const HASH_NAME = 'sprite.inputs.sha256';
const PREVIOUS_DIR = 'previous';

function byName(a: SpriteInput, b: SpriteInput): number {
  if (a.name < b.name) return -1;
  return a.name > b.name ? 1 : 0;
}

/** Every `*.svg` of the pin folder plus the generated shapes, sorted by name in code-unit order. */
export async function readSpriteInputs(pinsDir: string): Promise<SpriteInput[]> {
  const encoder = new TextEncoder();
  const inputs: SpriteInput[] = [];
  for (const file of await readdir(pinsDir)) {
    if (!file.endsWith('.svg')) continue;
    const name = file.slice(0, -'.svg'.length);
    if (Object.hasOwn(GENERATED_SHAPES, name)) {
      throw new Error(`gen:map: ${file} in the pin folder shadows a generated shape`);
    }
    // Raw bytes: no line-ending conversion, so the hash is the same on every platform.
    inputs.push({ name, bytes: new Uint8Array(await readFile(join(pinsDir, file))) });
  }
  for (const [name, svg] of Object.entries(GENERATED_SHAPES)) {
    inputs.push({ name, bytes: encoder.encode(svg) });
  }
  return inputs.sort(byName);
}

/** MAP-sprite's hash: each input's name then bytes in name order, then the spreet version and flags. */
export function spriteInputsHash(inputs: readonly SpriteInput[], spreetVersion: string): string {
  const hash = createHash('sha256');
  for (const input of [...inputs].sort(byName)) {
    hash.update(input.name, 'utf8');
    hash.update(input.bytes);
  }
  hash.update(`spreet ${spreetVersion} ${SPREET_FLAGS.join(' ')}`, 'utf8');
  return hash.digest('hex');
}

/**
 * Keeps the sprite in `outDir` as the previous one, which the server goes on serving: styles of the
 * last release name it. Two new sprites within one release would keep one that was never served, so the
 * second takes the `previous` folder of the main branch back.
 */
export async function keepAsPrevious(outDir: string): Promise<void> {
  const previous = join(outDir, PREVIOUS_DIR);
  await mkdir(previous, { recursive: true });
  for (const file of [HASH_NAME, ...SPRITE_FILES]) {
    await copyFile(join(outDir, file), join(previous, file));
  }
}

/** The committed text of one theme's style file. */
export function buildStyleFile(theme: ThemeName): string {
  return stableJson(buildBaseStyle(mapThemeTokens(theme)));
}

/** A copy with stand-in URLs in place of the three placeholders, which the validator can read. */
export function fillForValidation(style: BaseStyle): BaseStyle {
  return {
    ...style,
    glyphs: 'https://glyphs.invalid/{fontstack}/{range}.pbf',
    sprite: 'https://sprite.invalid/sprite',
    sources: {
      ...style.sources,
      openmaptiles: { ...style.sources.openmaptiles, url: 'https://tiles.invalid/tiles.json' },
    },
  };
}

function occurrences(text: string, token: string): number {
  return text.split(token).length - 1;
}

/** Everything that makes a style file unfit to commit; empty when it is clean. */
export function styleProblems(style: BaseStyle): string[] {
  const problems = [...portabilityProblems(style)];
  // The style is plain JSON of the specification's shape; the validator reads it as data.
  const filled: unknown = JSON.parse(JSON.stringify(fillForValidation(style)));
  for (const error of validateStyleMin(filled as StyleSpecification)) {
    problems.push(error.message);
  }
  const text = stableJson(style);
  const counts = Object.values(MAP_STYLE_PLACEHOLDERS).map((token) => occurrences(text, token));
  if (counts.some((count) => count !== 1)) {
    problems.push(`placeholder count is ${String(counts.reduce((sum, count) => sum + count, 0))}`);
  }
  for (const id of Object.keys(style.sources)) {
    if (id.startsWith('cr-')) problems.push(`cr source ${id}`);
  }
  return problems;
}

const SpreetAssetSchema = z.object({
  url: z.url(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  archive: z.enum(['tar.gz', 'zip', 'none']),
  binary: z.string().min(1),
});
const SpreetPinSchema = z.object({
  version: z.string(),
  assets: z.record(z.string(), SpreetAssetSchema),
});
type SpreetAsset = z.infer<typeof SpreetAssetSchema>;

function out(line: string): void {
  process.stdout.write(`${line}\n`);
}

function err(line: string): void {
  process.stderr.write(`${line}\n`);
}

/** Runs a command with an argument array, never a shell; resolves with its exit code and stderr. */
function runCommand(
  command: string,
  args: readonly string[],
  cwd: string,
): Promise<{ code: number; stderr: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { cwd, shell: false, stdio: ['ignore', 'ignore', 'pipe'] });
    const stderr: Buffer[] = [];
    child.stderr.on('data', (chunk: Buffer) => stderr.push(chunk));
    child.on('error', reject);
    child.on('close', (code) => {
      resolvePromise({ code: code ?? 1, stderr: Buffer.concat(stderr).toString('utf8') });
    });
  });
}

/** The pinned spreet binary, downloaded and checked by SHA-256 on first use; null after a failure. */
async function spreetBinary(root: string, key: string, asset: SpreetAsset): Promise<string | null> {
  const dir = join(root, 'node_modules/.cache/spreet', SPREET_VERSION, key);
  const binary = join(dir, asset.binary);
  if (existsSync(binary)) return binary;
  await mkdir(dir, { recursive: true });
  const response = await fetch(asset.url);
  if (!response.ok) {
    err(`gen:map: spreet download answered ${String(response.status)}`);
    return null;
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  const digest = createHash('sha256').update(bytes).digest('hex');
  if (digest !== asset.sha256) {
    await rm(dir, { recursive: true, force: true });
    err(`gen:map: spreet SHA-256 mismatch: expected ${asset.sha256}, got ${digest}`);
    return null;
  }
  if (asset.archive === 'none') {
    await writeFile(binary, bytes);
  } else {
    const archive = join(dir, `spreet.${asset.archive}`);
    await writeFile(archive, bytes);
    const extracted =
      asset.archive === 'tar.gz'
        ? await runCommand('tar', ['-xzf', archive, '-C', dir], root)
        : await runCommand('unzip', ['-o', archive, '-d', dir], root);
    await rm(archive, { force: true });
    if (extracted.code !== 0) {
      err(extracted.stderr.trim());
      return null;
    }
  }
  await chmod(binary, 0o755);
  return binary;
}

/** Writes the style files and, when its inputs changed, the sprite. Returns the exit code. */
export async function main(argv: readonly string[]): Promise<number> {
  if (argv.length > 0) {
    err('usage: pnpm gen:map');
    return 2;
  }
  const root = resolve(import.meta.dirname, '../../..');
  const outDir = join(root, OUT_DIR);
  await mkdir(outDir, { recursive: true });

  for (const theme of THEMES) {
    const problems = styleProblems(buildBaseStyle(mapThemeTokens(theme)));
    if (problems.length > 0) {
      for (const problem of problems) err(`gen:map style-${theme}.json: ${problem}`);
      return 1;
    }
    await writeFile(join(outDir, `style-${theme}.json`), buildStyleFile(theme), 'utf8');
    out(`gen:map wrote ${OUT_DIR}/style-${theme}.json`);
  }

  const inputs = await readSpriteInputs(join(root, PINS_DIR));
  const hash = spriteInputsHash(inputs, SPREET_VERSION);
  const hashFile = join(outDir, HASH_NAME);
  const recorded = existsSync(hashFile) ? (await readFile(hashFile, 'utf8')).trim() : null;
  if (recorded === hash && SPRITE_FILES.every((file) => existsSync(join(outDir, file)))) {
    out('gen:map sprite unchanged');
    return 0;
  }

  const key = `${process.platform}-${process.arch}`;
  const pin = SpreetPinSchema.parse(
    JSON.parse(await readFile(join(root, 'scripts/spreet.json'), 'utf8')),
  );
  const asset = pin.assets[key];
  if (asset === undefined) {
    err(`gen:map: spreet ${SPREET_VERSION} has no binary for ${key}`);
    return 1;
  }
  const spreet = await spreetBinary(root, key, asset);
  if (spreet === null) return 1;

  const tmp = await mkdtemp(join(tmpdir(), 'gen-map-sprite-'));
  const built = await mkdtemp(join(tmpdir(), 'gen-map-built-'));
  try {
    for (const input of inputs) {
      await writeFile(join(tmp, `${input.name}.svg`), input.bytes);
    }
    for (const [target, extra] of [
      ['sprite', []],
      ['sprite@2x', ['--retina']],
    ] as const) {
      const run = await runCommand(
        spreet,
        [...SPREET_FLAGS, ...extra, tmp, join(built, target)],
        root,
      );
      if (run.code !== 0) {
        err(run.stderr.trim());
        return 1;
      }
    }
    // Only once the new one is whole, and only when it is another one.
    if (recorded !== null && recorded !== hash) await keepAsPrevious(outDir);
    for (const file of SPRITE_FILES) await copyFile(join(built, file), join(outDir, file));
  } finally {
    await rm(tmp, { recursive: true, force: true });
    await rm(built, { recursive: true, force: true });
  }
  await writeFile(hashFile, `${hash}\n`, 'utf8');
  out(`gen:map sprite built ${String(inputs.length)} images`);
  return 0;
}

const entry = process.argv[1];
if (entry !== undefined && resolve(entry) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
