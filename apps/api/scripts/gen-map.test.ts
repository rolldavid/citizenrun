import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { LEVEL_GLYPHS, OFFICE_ART_IDS } from '@citizenrun/cards';
import { MAP_STYLE_PLACEHOLDERS, color, mapRamp } from '@citizenrun/shared';
import type { BaseStyle, ThemeName } from '@citizenrun/shared';
import {
  GENERATED_SHAPES,
  buildStyleFile,
  fillForValidation,
  keepAsPrevious,
  readSpriteInputs,
  spriteInputsHash,
  styleProblems,
} from './gen-map.ts';
import type { SpriteInput } from './gen-map.ts';

const ROOT = resolve(import.meta.dirname, '../../..');
const MAP_DIR = join(ROOT, 'apps/api/assets/map');
const PINS_DIR = join(ROOT, 'packages/cards/art/pins');
const THEMES: readonly ThemeName[] = ['light', 'dark'];
const COLOR_STRING = /^#[0-9A-Fa-f]{6}$|^rgba?\(|^hsl\(/;

type SpriteEntry = { sdf?: boolean; pixelRatio: number };

async function styleText(theme: ThemeName): Promise<string> {
  return readFile(join(MAP_DIR, `style-${theme}.json`), 'utf8');
}

async function styleFile(theme: ThemeName): Promise<BaseStyle> {
  return JSON.parse(await styleText(theme)) as BaseStyle;
}

async function spriteIndex(
  name: 'sprite.json' | 'sprite@2x.json',
): Promise<Record<string, SpriteEntry>> {
  return JSON.parse(await readFile(join(MAP_DIR, name), 'utf8')) as Record<string, SpriteEntry>;
}

function strings(value: unknown, found: string[] = []): string[] {
  if (typeof value === 'string') found.push(value);
  else if (Array.isArray(value)) for (const item of value as unknown[]) strings(item, found);
  else if (typeof value === 'object' && value !== null) {
    for (const child of Object.values(value)) strings(child, found);
  }
  return found;
}

function tokenColors(theme: ThemeName): Set<string> {
  const values = new Set<string>(Object.values(color[theme]));
  for (const pair of Object.values(mapRamp)) for (const value of pair[theme]) values.add(value);
  return values;
}

const bytes = (text: string): Uint8Array => new TextEncoder().encode(text);

describe('gen:map', () => {
  it('style files validate', async () => {
    for (const theme of THEMES) {
      expect(styleProblems(await styleFile(theme))).toEqual([]);
    }
  });

  it('a broken style is reported', async () => {
    const style = await styleFile('light');
    const broken = {
      ...style,
      glyphs: 'https://glyphs.example/{fontstack}/{range}.pbf',
      sources: { ...style.sources, 'cr-mask': { type: 'vector', url: 'https://x.test/t.json' } },
    } as unknown as BaseStyle;
    const problems = styleProblems(broken);
    expect(problems).toContain('placeholder count is 2');
    expect(problems).toContain('cr source cr-mask');
  });

  it('style files are generated', async () => {
    for (const theme of THEMES) {
      const text = await styleText(theme);
      expect(text).toBe(buildStyleFile(theme));
      expect(text.endsWith('}\n')).toBe(true);
      expect(text.endsWith('\n\n')).toBe(false);
      expect((JSON.parse(text) as BaseStyle).metadata['generated-by']).toBe('pnpm gen:map');
    }
  });

  it('light and dark differ only in paint colors', async () => {
    const light = await styleFile('light');
    const dark = await styleFile('dark');
    const lightColors = tokenColors('light');
    const darkColors = tokenColors('dark');
    const differences: string[] = [];

    const walk = (a: unknown, b: unknown, path: readonly string[]): void => {
      if (typeof a === 'object' && a !== null && typeof b === 'object' && b !== null) {
        expect(Array.isArray(a)).toBe(Array.isArray(b));
        expect(Object.keys(a)).toEqual(Object.keys(b));
        for (const key of Object.keys(a)) {
          walk(
            (a as Record<string, unknown>)[key], // both sides are parsed JSON objects or arrays
            (b as Record<string, unknown>)[key],
            [...path, key],
          );
        }
        return;
      }
      if (a === b) return;
      differences.push(path.join('.'));
      expect(path.at(-2)).toBe('paint');
      expect((path.at(-1) ?? '').endsWith('-color')).toBe(true);
      expect(lightColors.has(String(a))).toBe(true);
      expect(darkColors.has(String(b))).toBe(true);
    };

    walk({ ...light, name: 'base' }, { ...dark, name: 'base' }, []);
    expect(differences.length).toBeGreaterThan(0);
  });

  it('only token colors', async () => {
    for (const theme of THEMES) {
      const allowed = tokenColors(theme);
      const found = strings(await styleFile(theme)).filter((s) => COLOR_STRING.test(s));
      expect(found.length).toBeGreaterThan(0);
      for (const value of found) expect(allowed.has(value)).toBe(true);
    }
  });

  it('sprite index names', async () => {
    const plain = Object.keys(await spriteIndex('sprite.json')).sort();
    const retina = Object.keys(await spriteIndex('sprite@2x.json')).sort();
    expect(retina).toEqual(plain);
    // OFFICE_ART_IDS is the exported list of PIN_GLYPHS' keys: the generated map satisfies a record over it.
    const levels = Object.keys(LEVEL_GLYPHS).map((id) => `level-${id}`);
    const expected = [...OFFICE_ART_IDS, ...levels, 'map-dot', 'map-box'].sort();
    expect(expected).toHaveLength(48);
    expect(plain).toEqual(expected);
  });

  it('sprite is all SDF', async () => {
    for (const [name, ratio] of [
      ['sprite.json', 1],
      ['sprite@2x.json', 2],
    ] as const) {
      const entries = Object.values(await spriteIndex(name));
      expect(entries.length).toBeGreaterThan(0);
      for (const entry of entries) {
        expect(entry.sdf).toBe(true);
        expect(entry.pixelRatio).toBe(ratio);
      }
    }
  });

  it('the committed hash is current', async () => {
    const committed = (await readFile(join(MAP_DIR, 'sprite.inputs.sha256'), 'utf8')).trim();
    expect(spriteInputsHash(await readSpriteInputs(PINS_DIR), '0.14.0')).toBe(committed);
  });

  it('the hash covers names, bytes, shapes and flags', () => {
    const glyph: SpriteInput = { name: 'a-glyph', bytes: bytes('<svg>a</svg>') };
    const box: SpriteInput = { name: 'map-box', bytes: bytes(GENERATED_SHAPES['map-box']) };
    const base = spriteInputsHash([glyph, box], '0.14.0');
    expect(base).toMatch(/^[0-9a-f]{64}$/);

    const changedByte = { ...glyph, bytes: bytes('<svg>b</svg>') };
    expect(spriteInputsHash([changedByte, box], '0.14.0')).not.toBe(base);
    expect(spriteInputsHash([{ ...glyph, name: 'b-glyph' }, box], '0.14.0')).not.toBe(base);
    expect(spriteInputsHash([glyph], '0.14.0')).not.toBe(base);
    expect(spriteInputsHash([glyph, box], '0.14.1')).not.toBe(base);
    expect(spriteInputsHash([box, glyph], '0.14.0')).toBe(base);
  });

  it('generated shapes are 24-unit boxes', () => {
    for (const svg of Object.values(GENERATED_SHAPES)) {
      expect(svg).toMatch(/^<svg [^>]*viewBox="0 0 24 24"[^>]*>.*<\/svg>\n$/);
      expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    }
    for (const [id, glyph] of Object.entries(LEVEL_GLYPHS)) {
      const shape = GENERATED_SHAPES[`level-${id as keyof typeof LEVEL_GLYPHS}`];
      expect(shape).toContain(`d="${glyph.d}"`);
      expect(shape).toContain(`fill-rule="${glyph.rule}"`);
    }
    expect(GENERATED_SHAPES['map-dot']).toContain('<circle cx="12" cy="12" r="12"/>');
    expect(GENERATED_SHAPES['map-box']).toContain('<rect width="24" height="24"/>');
  });

  it('no pin file shadows a shape', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gen-map-test-'));
    try {
      await writeFile(join(dir, 'congress.svg'), '<svg/>\n');
      await writeFile(join(dir, 'map-dot.svg'), GENERATED_SHAPES['map-dot']);
      await expect(readSpriteInputs(dir)).rejects.toThrow(/map-dot/);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('a new sprite keeps the one before it, whole', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'gen-map-previous-'));
    try {
      const files = ['sprite.inputs.sha256', 'sprite.json', 'sprite.png', 'sprite@2x.json'];
      await mkdir(join(dir, 'previous'));
      await writeFile(join(dir, 'previous/sprite.json'), 'older');
      for (const file of [...files, 'sprite@2x.png'])
        await writeFile(join(dir, file), `now ${file}`);
      await keepAsPrevious(dir);
      for (const file of [...files, 'sprite@2x.png']) {
        expect(await readFile(join(dir, 'previous', file), 'utf8'), file).toBe(`now ${file}`);
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('sprite inputs are the pin files and the generated shapes, in name order', async () => {
    const inputs = await readSpriteInputs(PINS_DIR);
    const names = inputs.map((input) => input.name);
    expect(names).toEqual([...names].sort());
    expect(names).toContain('map-dot');
    expect(names).toContain('map-box');
    expect(names).toContain('level-special');
    expect(names).toHaveLength(48);
  });

  it('fillForValidation leaves the original', async () => {
    const style = await styleFile('light');
    const filled = fillForValidation(style);
    expect(filled.glyphs).toBe('https://glyphs.invalid/{fontstack}/{range}.pbf');
    expect(filled.sprite).toBe('https://sprite.invalid/sprite');
    expect(filled.sources.openmaptiles.url).toBe('https://tiles.invalid/tiles.json');
    expect(style.glyphs).toBe(MAP_STYLE_PLACEHOLDERS.glyphsUrl);
    expect(style.sprite).toBe(MAP_STYLE_PLACEHOLDERS.spriteUrl);
    expect(style.sources.openmaptiles.url).toBe(MAP_STYLE_PLACEHOLDERS.tilesUrl);
  });
});
