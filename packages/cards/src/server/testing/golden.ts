import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { env } from 'node:process';
import { color, createI18n, issue } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import sharp from 'sharp';
import { expect } from 'vitest';
import { provideStatePaths } from '../../art/state-path-store.ts';
import { STATE_PATHS } from '../../art/state-paths.ts';
import { canvasColorsFrom } from '../../colors.ts';
import type { CanvasColors, CardTheme } from '../../colors.ts';
import { renderCardPng } from '../render-png.ts';

// The golden-file helpers of the card tests (CARD-tests): the committed fonts, the golden folder,
// the image tolerance, the plain-canvas markup scan, the two card themes and the two locales.

export const FONT_DIR = join(import.meta.dirname, '../../../assets/fonts');
const GOLDEN_DIR = join(import.meta.dirname, '../../__golden__');

/** Golden files are rewritten only when the run sets UPDATE_GOLDEN=1; the difference is read before it is committed. */
export const updateGolden = env.UPDATE_GOLDEN === '1';

function missingGolden(name: string): Error {
  return new Error(
    `Golden file ${name} is missing; run the test once with UPDATE_GOLDEN=1 and read the result before committing`,
  );
}

/** The golden text `name`: written from `actual` under UPDATE_GOLDEN=1, read otherwise. */
export function goldenText(name: string, actual: string): string {
  // A position nobody could work out is drawn at the canvas's edge, and a renewed file would keep it.
  expect(actual, name).not.toMatch(/NaN|undefined/u);
  const path = join(GOLDEN_DIR, name);
  if (updateGolden) {
    mkdirSync(GOLDEN_DIR, { recursive: true });
    writeFileSync(path, actual);
    return actual;
  }
  if (!existsSync(path)) {
    throw missingGolden(name);
  }
  return readFileSync(path, 'utf8');
}

/** The golden bytes `name`: written from `actual` under UPDATE_GOLDEN=1, read otherwise. */
export function goldenBytes(name: string, actual: Uint8Array): Uint8Array {
  const path = join(GOLDEN_DIR, name);
  if (updateGolden) {
    mkdirSync(GOLDEN_DIR, { recursive: true });
    writeFileSync(path, actual);
    return actual;
  }
  if (!existsSync(path)) {
    throw missingGolden(name);
  }
  return new Uint8Array(readFileSync(path));
}

/** The share of pixels where any of the four RGBA channels differs by more than 8 of 255 (D-100). */
export async function pixelDiffRatio(a: Uint8Array, b: Uint8Array): Promise<number> {
  const [left, right] = await Promise.all(
    [a, b].map((bytes) => sharp(bytes).ensureAlpha().raw().toBuffer({ resolveWithObject: true })),
  );
  if (left === undefined || right === undefined) {
    throw new Error('an image did not decode');
  }
  if (left.info.width !== right.info.width || left.info.height !== right.info.height) {
    throw new Error(
      `the images differ in size: ${String(left.info.width)}x${String(left.info.height)} and ${String(right.info.width)}x${String(right.info.height)}`,
    );
  }
  const pixels = left.info.width * left.info.height;
  let differing = 0;
  for (let pixel = 0; pixel < pixels; pixel += 1) {
    for (let channel = 0; channel < 4; channel += 1) {
      const index = pixel * 4 + channel;
      if (Math.abs((left.data[index] ?? 0) - (right.data[index] ?? 0)) > 8) {
        differing += 1;
        break;
      }
    }
  }
  return differing / pixels;
}

// React escapes `<`, `>` and `"` inside attribute values and text, so in its markup every `<` opens a
// tag and every attribute value is double-quoted.
const OPENING_TAG = /<([a-zA-Z]+)\b([^>]*)>/g;
const ATTRIBUTE = /([^\s=/]+)(?:="([^"]*)")?/g;

export type ScannedTag = { name: string; attributes: Map<string, string> };

/** Every opening tag of `markup`, with its attributes. */
export function scanTags(markup: string): ScannedTag[] {
  return [...markup.matchAll(OPENING_TAG)].map((tag) => {
    const attributes = new Map<string, string>();
    for (const attribute of (tag[2] ?? '').matchAll(ATTRIBUTE)) {
      const name = attribute[1];
      if (name !== undefined) {
        attributes.set(name, attribute[2] ?? '');
      }
    }
    return { name: tag[1] ?? '', attributes };
  });
}

const PLAIN_ELEMENTS = [
  'svg',
  'g',
  'rect',
  'circle',
  'path',
  'text',
  'image',
  'defs',
  'linearGradient',
  'radialGradient',
  'stop',
];
const SPIKE_ELEMENTS = ['clipPath'];
const GRADIENT_ELEMENTS = ['linearGradient', 'radialGradient'];
const FORBIDDEN_ATTRIBUTES = [
  'style',
  'class',
  'opacity',
  'fill-opacity',
  'stroke-opacity',
  'stroke-dasharray',
  'filter',
  'mask',
];
const PAINT_ATTRIBUTES = ['fill', 'stroke', 'stop-color'];
const REFERENCE = /^url\(#([^)]+)\)$/;

function canvasColorValues(colors: CanvasColors): Set<string> {
  const { theme: _theme, issue: issues, level: levels, posterStops, ...core } = colors;
  const values = new Set<string>(Object.values(core));
  for (const [stop] of posterStops) {
    values.add(stop);
  }
  for (const value of Object.values(issues)) {
    values.add(value.color);
    values.add(value.tint);
    values.add(value.colorLight);
    values.add(value.tintLight);
  }
  for (const value of Object.values(levels)) {
    values.add(value.color);
    values.add(value.tint);
  }
  return values;
}

/** The ids a canvas's own gradients declare, and what is wrong with how it declares them. */
function gradientsOf(tags: readonly ScannedTag[]): { ids: Set<string>; problems: string[] } {
  const ids = new Set<string>();
  const problems: string[] = [];
  let radials = 0;
  let inRadial = false;
  for (const tag of tags) {
    if (tag.name === 'stop') {
      if (tag.attributes.has('stop-opacity') && !inRadial) {
        problems.push('attribute: <stop> stop-opacity outside a glow');
      }
      continue;
    }
    if (!GRADIENT_ELEMENTS.includes(tag.name)) {
      continue;
    }
    inRadial = tag.name === 'radialGradient';
    radials += inRadial ? 1 : 0;
    const id = tag.attributes.get('id') ?? '';
    if (id === '' || ids.has(id)) {
      problems.push(`gradient: <${tag.name}> id "${id}" is missing or declared twice`);
    }
    ids.add(id);
    if (tag.attributes.get('gradientUnits') !== 'userSpaceOnUse') {
      problems.push(`gradient: <${tag.name}> ${id} is not in user space`);
    }
  }
  if (radials > 1) {
    problems.push(`gradient: ${String(radials)} radial gradients; a canvas has one at most`);
  }
  return { ids, problems };
}

/**
 * Every way `markup` breaks the plain-canvas rules, one line each, prefixed by the rule it breaks:
 * `element:` (an element that is not plain, or no element at all), `attribute:` (a forbidden
 * attribute, a line end that is not round, an alpha outside a glow), `gradient:` (a gradient with
 * no id of its own, or not in user space, or a second glow) and `paint:` (a color that is not a
 * value of `colors` or a gradient of the same canvas, or no paint at all). The spike card
 * (`spike`) is admitted its clip path.
 */
export function plainCanvasProblems(
  markup: string,
  colors: CanvasColors,
  spike: boolean,
): string[] {
  const tags = scanTags(markup);
  const problems: string[] = [];

  const elements = new Set([...PLAIN_ELEMENTS, ...(spike ? SPIKE_ELEMENTS : [])]);
  if (tags.length === 0) {
    problems.push('element: the markup has no element');
  }
  for (const tag of tags) {
    if (!elements.has(tag.name)) {
      problems.push(`element: <${tag.name}>`);
    }
  }

  const forbidden = new Set([...FORBIDDEN_ATTRIBUTES, ...(spike ? [] : ['clip-path'])]);
  for (const tag of tags) {
    for (const [name, value] of tag.attributes) {
      if (forbidden.has(name)) {
        problems.push(`attribute: <${tag.name}> ${name}`);
      }
      if (name === 'stroke-linecap' && value !== 'round') {
        problems.push(`attribute: <${tag.name}> stroke-linecap=${value}`);
      }
    }
  }

  const gradients = gradientsOf(tags);
  problems.push(...gradients.problems);

  const paints = new Set(['none', ...canvasColorValues(colors)]);
  let painted = 0;
  for (const tag of tags) {
    for (const name of PAINT_ATTRIBUTES) {
      const value = tag.attributes.get(name);
      if (value === undefined) {
        continue;
      }
      painted += 1;
      const referenced = REFERENCE.exec(value)?.[1];
      const known =
        referenced === undefined
          ? paints.has(value)
          : name !== 'stop-color' && gradients.ids.has(referenced);
      if (!known) {
        problems.push(`paint: <${tag.name}> ${name}=${value}`);
      }
    }
  }
  if (painted === 0) {
    problems.push('paint: the markup paints nothing');
  }
  return problems;
}

/** The ids of the gradients a canvas's markup declares, in the order it declares them, by kind. */
export function gradientIds(markup: string): { linear: string[]; radial: string[] } {
  const idsOf = (name: string): string[] =>
    scanTags(markup)
      .filter((tag) => tag.name === name)
      .map((tag) => tag.attributes.get('id') ?? '');
  return { linear: idsOf('linearGradient'), radial: idsOf('radialGradient') };
}

/** The least a filled rectangle's shorter side may be: anything thinner is a ruled line. */
const RULE_THICKNESS = 16;

/**
 * Every ruled line in `markup`, one line each: a line element, a dash pattern, or a filled
 * rectangle thin enough to be a rule or a divider. A canvas is built from tiles and draws none.
 */
export function ruleProblems(markup: string): string[] {
  return scanTags(markup).flatMap((tag): string[] => {
    if (tag.name === 'line' || tag.name === 'polyline') {
      return [`<${tag.name}>`];
    }
    if (tag.name !== 'rect' || tag.attributes.get('fill') === 'none') {
      return [];
    }
    const width = Number(tag.attributes.get('width'));
    const height = Number(tag.attributes.get('height'));
    return Math.min(width, height) < RULE_THICKNESS
      ? [`<rect> ${String(width)} by ${String(height)}`]
      : [];
  });
}

// The markup a golden holds is written apart from its picture, so the shapes of the states are handed over here.
provideStatePaths(STATE_PATHS);

/** The canvas colors of each theme. */
export const CARD_COLORS: Readonly<Record<CardTheme, CanvasColors>> = {
  light: canvasColorsFrom('light', color.light, issue, color.light),
  dark: canvasColorsFrom('dark', color.dark, issue, color.light),
};

const THEMES: readonly CardTheme[] = ['light', 'dark'];

/** TEST-i18n's pseudo-locale: every catalog value lengthened by 40% and bracketed. */
function pseudo(value: string): string {
  return '[' + value + '~'.repeat(Math.ceil(value.length * 0.4)) + ']';
}

/** An i18next post-processor module, which an instance's `use` takes. */
type PostProcessor = { type: 'postProcessor'; name: string; process: (value: string) => string };

const PSEUDO: PostProcessor = {
  type: 'postProcessor',
  name: 'pseudo',
  process: (value: string) => pseudo(value),
};

/** createI18n() in English, or with the pseudo-locale post-processor of TEST-i18n. Each call is a new instance. */
export async function cardT(locale: 'en' | 'pseudo'): Promise<TFunction> {
  const instance = await Promise.resolve(createI18n());
  if (locale === 'pseudo') {
    instance.use(PSEUDO);
    instance.options.postProcess = ['pseudo'];
  }
  // The typed t accepts catalog keys only; the builders pass each key as a plain string.
  return instance.getFixedT('en') as unknown as TFunction;
}

/**
 * Renders `render(colors)` in both themes; compares the markup exactly with `<name>.<theme>.svg`
 * and the PNG of `size` with `<name>.<theme>.png` within the tolerance (at most 1% of pixels differ
 * by more than 8 of 255 in any channel, D-100); returns the markup per theme.
 */
export async function expectCardGolden(
  name: string,
  render: (colors: CanvasColors) => ReactElement,
  size: { width: number; height: number },
): Promise<Readonly<Record<CardTheme, string>>> {
  const markup: Partial<Record<CardTheme, string>> = {};
  for (const theme of THEMES) {
    const colors = CARD_COLORS[theme];
    const svg = renderToStaticMarkup(render(colors));
    expect(svg, `${name}.${theme}.svg`).toBe(goldenText(`${name}.${theme}.svg`, svg));
    const png = await renderCardPng(render(colors), { ...size, fontDir: FONT_DIR });
    const golden = goldenBytes(`${name}.${theme}.png`, png);
    expect(await pixelDiffRatio(png, golden), `${name}.${theme}.png`).toBeLessThanOrEqual(0.01);
    markup[theme] = svg;
  }
  const { light, dark } = markup;
  if (light === undefined || dark === undefined) {
    throw new Error(`${name} was not rendered in both themes`);
  }
  return { light, dark };
}

/** Compares an alt text with `<name>.alt.en.txt` or `<name>.alt.pseudo.txt` (the text plus one line feed). */
export function expectAltGolden(name: string, locale: 'en' | 'pseudo', text: string): void {
  const file = `${name}.alt.${locale}.txt`;
  const actual = `${text}\n`;
  expect(actual, file).toBe(goldenText(file, actual));
}
