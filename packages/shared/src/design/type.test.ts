import { describe, expect, it } from 'vitest';

import { RESOURCES, createI18n } from '../i18n/index.ts';
import { TOKENS_REFERENCE } from '../testing/tokens-reference.ts';
import {
  FONT_CSS,
  FONT_FALLBACK_METRICS,
  FONT_FILES,
  FONT_STACKS,
  FONT_URL_BASE,
  FONT_VERSION,
  fontCovers,
  typeRoles,
} from './type.ts';
import type { FontFace } from './type.ts';

const FACES: readonly FontFace[] = ['regular', 'semibold', 'bold', 'extrabold'];

/** Every string at any depth of a catalog, with its dotted key. */
function strings(value: unknown, path: string): [string, string][] {
  if (typeof value === 'string') {
    return [[path, value]];
  }
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([key, inner]) =>
      strings(inner, path === '' ? key : `${path}.${key}`),
    );
  }
  return [];
}

/** The text a face draws: the value without its {{...}} placeholders. */
function drawn(value: string): string {
  return value.replace(/\{\{[^}]*\}\}/g, '');
}

describe('the faces', () => {
  it('FONT_FILES, FONT_CSS, FONT_STACKS and FONT_FALLBACK_METRICS equal the reference', () => {
    const reference = TOKENS_REFERENCE.type;
    const files: Readonly<Record<string, string>> = reference.files;
    const fallback: Readonly<Record<string, readonly number[]>> = reference.fallback;
    expect(Object.keys(FONT_FILES)).toEqual(FACES);
    for (const face of FACES) {
      const weight = String(FONT_CSS[face].weight);
      expect(FONT_FILES[face], face).toBe(files[weight]);
      expect(FONT_CSS[face].family, face).toBe(reference.families.sans);
      const { sizeAdjust, ascentOverride, descentOverride } = FONT_FALLBACK_METRICS[face];
      expect([sizeAdjust, ascentOverride, descentOverride], face).toEqual(fallback[weight]);
    }
    expect(Object.keys(files)).toEqual(['400', '600', '700', '800']);
    expect(Object.keys(FONT_FALLBACK_METRICS)).toEqual(FACES);
    expect(FONT_STACKS).toEqual(reference.stacks);
  });

  it('the font version is 3 and names the web font folder', () => {
    expect(FONT_VERSION).toBe('3');
    expect(FONT_URL_BASE).toBe('/fonts/3');
  });

  it('no role is named for the retired monospace', () => {
    const roles: readonly string[] = Object.keys(typeRoles);
    // Built from two parts, so a search of the source for the retired names finds none.
    expect(roles).not.toContain(['mo', 'no'].join(''));
    expect(roles).not.toContain(['monoLa', 'bel'].join(''));
    expect(roles).toContain('eyebrow');
    expect(roles).toContain('meta');
    expect(Object.keys(FONT_STACKS)).toEqual(['sans']);
  });

  it('weight 800 is only the numeral roles', () => {
    const heavy = Object.entries(typeRoles)
      .filter(([, spec]) => spec.face === 'extrabold')
      .map(([role]) => role);
    expect(heavy).toEqual(['numeralHero', 'numeralDisplay', 'numeralTitle', 'numeralHeading']);
  });
});

describe('font coverage', () => {
  it('fontCovers passes over line breaks and tabs, which no font draws', () => {
    expect(fontCovers('regular', 'Vote\non Tuesday\r\n\tat noon')).toBe(true);
    expect(fontCovers('regular', 'Vote\nKaʻū')).toBe(false);
  });

  it('fontCovers knows the okina is missing and Vietnamese is covered', () => {
    expect(fontCovers('semibold', 'Kaʻū')).toBe(false);
    expect(fontCovers('semibold', 'Nguyễn')).toBe(true);
    expect(fontCovers('semibold', 'Niño')).toBe(true);
    expect(fontCovers('regular', 'Phạm Thị')).toBe(true);
    expect(fontCovers('bold', '≤ 3 ‰')).toBe(true);
    expect(fontCovers('extrabold', '← →')).toBe(true);
    // The check mark is always the icon, never a character.
    expect(fontCovers('regular', '✓')).toBe(false);
  });

  it('fontCovers range edges', () => {
    expect(fontCovers('semibold', ' ')).toBe(true);
    expect(fontCovers('semibold', '~')).toBe(true);
    expect(fontCovers('semibold', '\u00AD')).toBe(false);
    expect(fontCovers('semibold', '¬')).toBe(true);
    expect(fontCovers('semibold', '®')).toBe(true);
    expect(fontCovers('semibold', 'ŉ')).toBe(false);
    for (const face of FACES) {
      expect(fontCovers(face, '\u{1F600}'), face).toBe(false);
      expect(fontCovers(face, ''), face).toBe(true);
    }
    expect(() => fontCovers('semibold', '\u{1F600}a')).not.toThrow();
    expect(fontCovers('semibold', '\u{1F600}a')).toBe(false);
  });

  it('every English catalog value is drawable in the regular, semibold and bold faces', () => {
    const values = Object.entries(RESOURCES.en).flatMap(([namespace, catalog]) =>
      strings(catalog, namespace),
    );
    expect(values.length).toBeGreaterThan(0);
    for (const face of ['regular', 'semibold', 'bold'] as const) {
      const undrawable = values
        .filter(([, value]) => !fontCovers(face, drawn(value)))
        .map(([key]) => key);
      expect(undrawable, face).toEqual([]);
    }
  });

  it('every common ui string is drawable in all four faces', () => {
    // Every value under common.ui, which holds the strings the design system owns.
    const catalog: Readonly<Record<string, unknown>> = RESOURCES.en.common;
    const values = strings(catalog.ui, 'common.ui');
    expect(values.length).toBeGreaterThan(0);
    for (const face of FACES) {
      const undrawable = values
        .filter(([, value]) => !fontCovers(face, drawn(value)))
        .map(([key]) => key);
      expect(undrawable, face).toEqual([]);
    }
  });
});

/**
 * Every value that writes the product's name in any form, the right one included, once the
 * identifier forms are left out: a catalog names the product only as {{appName}} (D-016).
 */
function findNameMisspellings(values: readonly string[]): string[] {
  const identifiers = ['@citizenrun/', '.citizenrun', 'citizenrun.', 'citizenrun/'];
  return values.filter((value) => {
    let checked = value;
    for (const identifier of identifiers) {
      checked = checked.split(identifier).join(' ');
    }
    return /citizen\s*run|open\s*seats/iu.test(checked);
  });
}

describe('the product name in the catalogs', () => {
  it('no catalog value spells the name', () => {
    const instance = createI18n();
    const { ns } = instance.options;
    const namespaces = ns === undefined ? [] : typeof ns === 'string' ? [ns] : ns;
    expect(namespaces.length).toBeGreaterThan(0);
    const values = namespaces.flatMap((namespace) =>
      strings(instance.getResourceBundle('en', namespace), namespace).map(([, value]) => value),
    );
    expect(values.length).toBeGreaterThan(0);
    expect(findNameMisspellings(values)).toEqual([]);
  });

  it('the checker finds every misspelling', () => {
    // Each form is built from two parts, so this file spells none of them.
    const named = [
      `Welcome to ${'Open' + 'Seats'} today.`,
      `Welcome to ${'Open' + ' Seats'} today.`,
      `Welcome to ${'Citizen' + ' Run'} today.`,
      `Welcome to ${'CITIZEN' + 'RUN'} today.`,
      `Welcome to ${'Citizen' + 'run'} today.`,
      `Welcome to ${'citizen' + 'run'} today.`,
      `Welcome to ${'Citizen' + 'Run'} today.`,
    ];
    const clean = [
      '{{appName}} is running.',
      '@citizenrun/shared',
      'https://example.test/citizenrun/x',
    ];
    expect(findNameMisspellings([...named, ...clean])).toEqual(named);
  });
});
