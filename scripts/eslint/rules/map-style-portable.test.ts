import { MAP_PORTABILITY_RULES } from '@citizenrun/shared';
import type { MapPortabilityRule } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { mapStylePortable } from './map-style-portable.ts';
import { ruleTester, testable } from '../rule-tester.ts';

const FILE = 'apps/mobile/src/features/explore/map/layers.ts';
const BASE_STYLE = 'packages/shared/src/map/base-style.ts';

/** One failing source per id of MAP_PORTABILITY_RULES. */
const INVALID: Readonly<Record<MapPortabilityRule, string>> = {
  'global-state': "export const a = ['global-state', 'x'];",
  'interpolate-hcl': "export const a = ['interpolate-hcl', ['linear'], ['zoom'], 3, 'a', 9, 'b'];",
  'interpolate-lab': "export const a = ['interpolate-lab', ['linear'], ['zoom'], 3, 'a', 9, 'b'];",
  'fill-layer-opacity': "export const a = { 'fill-layer-opacity': 1 };",
  'line-layer-opacity': "export const a = { 'line-layer-opacity': 1 };",
  '*-layer-blend': "export const a = { 'fill-layer-blend': 'multiply' };",
  'icon-overlap': "export const a = { 'icon-overlap': 'always' };",
  'text-overlap': "export const a = { 'text-overlap': 'always' };",
  promoteId: "export const a = { promoteId: 'id' };",
  projection: "export const a = { projection: { type: 'globe' } };",
  'text-font:stack': "export const a = { 'text-font': ['Noto Sans Regular', 'Noto Sans Bold'] };",
  '{bbox}': "export const a = 'https://x.test/{bbox}.pbf';",
  'line-dasharray:expression': "export const a = { 'line-dasharray': ['literal', [2, 1]] };",
  'line-cap:expression': "export const a = { 'line-cap': ['get', 'cap'] };",
};

describe('map-style-portable cases', () => {
  it('has one failing case for every rule id', () => {
    expect(Object.keys(INVALID).sort()).toEqual([...MAP_PORTABILITY_RULES].sort());
  });
});

ruleTester().run('map-style-portable', testable(mapStylePortable), {
  valid: [
    { filename: FILE, code: "export const a = { 'text-font': [MAP_FONTS.bold] };" },
    { filename: FILE, code: "export const a = { 'text-font': ['Noto Sans Italic'] };" },
    { filename: FILE, code: "export const a = { 'line-dasharray': [2.5, 1.5] };" },
    { filename: FILE, code: "export const a = { 'line-cap': 'butt' };" },
    {
      filename: FILE,
      code: "export const a = ['interpolate', ['linear'], ['zoom'], 8, 1, 14, 3];",
    },
    {
      filename: 'apps/mobile/src/features/explore/map/selection.ts',
      code: "export const a = ['global-state', 'x'];",
    },
    {
      filename: BASE_STYLE,
      code: "export const MAP_PORTABILITY_RULES = ['global-state'] as const;",
    },
    {
      filename: BASE_STYLE,
      code: "export function portabilityProblems(value: unknown): string[] {\n  return String(value).includes('{bbox}') ? ['{bbox}', 'projection'] : [];\n}",
    },
    {
      filename: FILE,
      code: 'const { promoteId } = { id: 1 } as unknown as { promoteId: string };\nexport { promoteId };',
    },
  ],
  invalid: [
    ...Object.entries(INVALID).map(([feature, code]) => ({
      filename: FILE,
      code,
      errors: [{ messageId: 'unportable' as const, data: { feature } }],
    })),
    {
      filename: 'apps/mobile/src/features/explore/map/expressions.ts',
      code: 'declare const host: string;\nexport const a = `${host}/{bbox}.pbf`;',
      errors: [{ messageId: 'unportable', data: { feature: '{bbox}' } }],
    },
    {
      filename: BASE_STYLE,
      code: "export const OTHER = ['global-state'];\nexport const a = { 'text-font': FONTS };",
      errors: [
        { messageId: 'unportable', data: { feature: 'global-state' } },
        { messageId: 'unportable', data: { feature: 'text-font:stack' } },
      ],
    },
  ],
});
