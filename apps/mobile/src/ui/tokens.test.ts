import { FONT_FILES, FONT_STACKS, motion, typeRoles } from '@citizenrun/shared';
import { TOKENS_REFERENCE } from '@citizenrun/shared/testing';
import { describe, expect, it } from 'vitest';

import * as tokens from './tokens';
import {
  blur,
  breakpoints,
  windowFrom,
  color,
  colorAliases,
  elevation,
  fixed,
  glow,
  gradient,
  gutter,
  issue,
  ISSUE_IDS,
  MAP_NEUTRAL_STOPS,
  MAP_RAMP_STOPS,
  mapRamp,
  OFFICE_FAMILY_TINT,
  OFFICE_ILLUSTRATION_FAMILY,
  opacity,
  radius,
  rule,
  shadow,
  size,
  space,
} from './tokens';
import type { ThemeName } from './tokens';

const THEMES: readonly ThemeName[] = ['light', 'dark'];

/** Reads a key of a token table by a name taken from the reference. */
function valueOf(table: object, key: string): unknown {
  return Object.hasOwn(table, key) ? (table as Record<string, unknown>)[key] : undefined;
}

/** Reads a dotted path, such as `size.ring.feature`, from a table of tables. */
function valueAt(root: object, path: string): unknown {
  let current: unknown = root;
  for (const key of path.split('.')) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = valueOf(current, key);
  }
  return current;
}

/** The token tables by the group names the reference uses. */
const CODE_TABLES = { size, motion, rule, radius, space } as const;

/**
 * Names the reference holds and the app's token tables do not (D-818), with the value each must have:
 * the two canvas strokes of the cards package, and two spacings components build from the space steps.
 */
const REFERENCE_ONLY = {
  'rule.canvasMain': 3,
  'rule.canvasDivider': 3,
  'space.sectionGap': space.x6,
  'space.dialogPadding': space.x6,
} as const;

/**
 * Retired names still defined because a component reads them, with what replaces their last reader
 * and removes the name. The reference lacks each.
 */
const TRANSITIONAL: Readonly<Record<string, { removedWith: string }>> = {};

/** The transitional names inside one table, as keys of that table, for the comparisons that leave them out. */
function transitionalKeys(prefix: string): Set<string> {
  return new Set(
    Object.keys(TRANSITIONAL)
      .filter(
        (name) => name.startsWith(`${prefix}.`) && !name.slice(prefix.length + 1).includes('.'),
      )
      .map((name) => name.slice(prefix.length + 1)),
  );
}

/** A table without its transitional keys. */
function withoutTransitional(table: object, prefix: string): Record<string, unknown> {
  const left = transitionalKeys(prefix);
  return Object.fromEntries(Object.entries(table).filter(([key]) => !left.has(key)));
}

/** The reference `space` keys compared by "space steps are the grid". */
const SPACE_COMPARED = ['step', 'gutter', 'gutterNarrow', 'narrowBelow', 'columnGap'];

/** The reference `space` keys compared with a token of the same name. */
const SPACE_NAMED = ['tagPadding', 'issueGridGap', 'cardPadding', 'rowPadding', 'feedGap'];

/** The reference arrays of sizes, as the named sizes they stand for. */
const SIZE_ARRAYS: Readonly<Record<string, readonly number[]>> = {
  avatar: [size.avatar.sm, size.avatar.lg, size.avatar.xl],
  officeTile: [size.officeTile.sm, size.officeTile.md, size.officeTile.lg],
  pin: [size.pin.large, size.pin.medium, size.pin.small],
};

/** The reference `size` keys compared by "sizes equal the reference". */
function sizeKeysCompared(): string[] {
  return Object.keys(TOKENS_REFERENCE.size).filter((key) => valueOf(size, key) !== undefined);
}

const FACE_BY_WEIGHT: Readonly<Record<number, string>> = {
  400: 'regular',
  600: 'semibold',
  700: 'bold',
  800: 'extrabold',
};

function faceFor(family: string, weight: number): string {
  const face = FACE_BY_WEIGHT[weight];
  if (family !== 'sans' || face === undefined) {
    throw new Error(`no face for ${family} ${String(weight)}`);
  }
  return face;
}

/** A reference gradient without its `on` field, which names the text token the code keeps in the components. */
function gradientsWithoutOn(table: object): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries(table).map(([name, value]) => {
      if (typeof value !== 'object' || value === null) return [name, value];
      const { on: _on, ...rest } = value as Record<string, unknown>;
      return [name, rest];
    }),
  );
}

describe('design tokens equal the reference', () => {
  it('colors equal the reference', () => {
    for (const theme of THEMES) {
      const reference: Readonly<Record<string, string>> = TOKENS_REFERENCE.themes[theme];
      expect(Object.keys(reference)).toHaveLength(91);
      expect(Object.keys(color[theme]).sort()).toEqual(Object.keys(reference).sort());
      for (const [key, value] of Object.entries(reference)) {
        expect(valueOf(color[theme], key), `${theme}.${key}`).toBe(value);
      }
    }
  });

  it('the art colors are defined for both themes', () => {
    for (const theme of THEMES) {
      for (const key of ['artStart', 'artEnd', 'artTint'] as const) {
        expect(color[theme][key], `${theme}.${key}`).toBe(TOKENS_REFERENCE.themes[theme][key]);
      }
    }
  });

  it('aliases resolve to their targets', () => {
    expect(colorAliases).toEqual(TOKENS_REFERENCE.aliases);
    for (const theme of THEMES) {
      for (const [alias, target] of Object.entries(colorAliases)) {
        expect(valueOf(color[theme], alias), `${theme}.${alias}`).toBe(
          valueOf(color[theme], target),
        );
      }
    }
  });

  it('the fixed values equal the reference', () => {
    for (const [key, value] of Object.entries(TOKENS_REFERENCE.fixed)) {
      expect(valueOf(fixed, key), `fixed.${key}`).toBe(value);
    }
    expect(tokens.INK).toBe(TOKENS_REFERENCE.fixed.ink);
    expect(tokens.CLOUD).toBe(TOKENS_REFERENCE.fixed.cloud);
    expect(tokens.WHITE).toBe(TOKENS_REFERENCE.fixed.white);
    expect(fixed.doubleTapHeartFill).toBe(tokens.WHITE);
    expect(fixed.cropFrame).toBe(tokens.WHITE);
    expect(fixed.appIconField).toEqual(TOKENS_REFERENCE.gradient.light.hero.stops.map(([c]) => c));
    expect(fixed.deviceCalendar).toBe(color.light.brand);
  });

  it('gradients, glows, shadows, elevation and blur equal the reference', () => {
    for (const theme of THEMES) {
      expect(gradient[theme], theme).toEqual(gradientsWithoutOn(TOKENS_REFERENCE.gradient[theme]));
      expect(shadow[theme], theme).toEqual(TOKENS_REFERENCE.shadow[theme]);
    }
    expect(Object.keys(gradient.light)).toEqual(
      expect.arrayContaining(['art', 'mark', 'meter', 'wash', 'ring', 'hero', 'featured']),
    );
    expect(glow).toEqual(TOKENS_REFERENCE.glow);
    expect(elevation).toEqual(TOKENS_REFERENCE.elevation);
    expect(blur).toEqual(TOKENS_REFERENCE.blur);
  });

  it('the mark takes the avatar gradient in the light theme and the drawing gradient in the dark one', () => {
    expect(gradient.light.mark).toEqual(gradient.light.avatar);
    expect(gradient.dark.mark).toEqual(gradient.dark.art);
  });

  it('opacity and radius equal the reference', () => {
    expect(opacity).toEqual(TOKENS_REFERENCE.opacity);
    expect(radius).toEqual(TOKENS_REFERENCE.radius);
  });

  it('rule equals the reference', () => {
    const compared = Object.entries(TOKENS_REFERENCE.rule).filter(
      ([key]) => valueOf(rule, key) !== undefined,
    );
    expect(compared.length).toBeGreaterThan(0);
    for (const [key, value] of compared) {
      expect(valueOf(rule, key), `rule.${key}`).toBe(value);
    }
  });

  it('every reference name is mapped', () => {
    const mapped = new Set<string>([
      ...Object.keys(TOKENS_REFERENCE.rule)
        .filter((key) => valueOf(rule, key) !== undefined)
        .map((key) => `rule.${key}`),
      ...SPACE_COMPARED.map((key) => `space.${key}`),
      ...SPACE_NAMED.map((key) => `space.${key}`),
      ...sizeKeysCompared().map((key) => `size.${key}`),
      ...Object.keys(REFERENCE_ONLY),
    ]);
    const referenceNames = [
      ...Object.keys(TOKENS_REFERENCE.rule).map((key) => `rule.${key}`),
      ...Object.keys(TOKENS_REFERENCE.space).map((key) => `space.${key}`),
      ...Object.keys(TOKENS_REFERENCE.size).map((key) => `size.${key}`),
    ];
    expect(referenceNames.filter((name) => !mapped.has(name))).toEqual([]);
    // A name in the table is one the app does not define, so it is never compared twice.
    for (const name of Object.keys(REFERENCE_ONLY)) {
      expect(valueAt(CODE_TABLES, name), name).toBeUndefined();
      expect(valueAt(TOKENS_REFERENCE, name), name).toEqual(
        REFERENCE_ONLY[name as keyof typeof REFERENCE_ONLY],
      );
    }
  });

  it('space steps are the grid', () => {
    const steps = [
      space.pip,
      space.x1,
      space.x2,
      space.x3,
      space.x4,
      space.x6,
      space.x8,
      space.x12,
    ];
    expect(steps).toEqual([2, 4, 8, 12, 16, 24, 32, 48]);
    expect(steps).toEqual(TOKENS_REFERENCE.space.step);
    // The one step that leaves the grid: between the dots of a confidence mark.
    expect(space.dotGap).toBe(3);
    expect(gutter.regular).toBe(TOKENS_REFERENCE.space.gutter);
    expect(gutter.narrow).toBe(TOKENS_REFERENCE.space.gutterNarrow);
    expect(gutter.narrowBelow).toBe(TOKENS_REFERENCE.space.narrowBelow);
    expect(size.columnGap).toBe(TOKENS_REFERENCE.space.columnGap);
    for (const key of SPACE_NAMED) {
      expect(valueOf(space, key), `space.${key}`).toEqual(valueOf(TOKENS_REFERENCE.space, key));
    }
  });

  it('sizes equal the reference', () => {
    const compared = sizeKeysCompared();
    expect(compared).toEqual(Object.keys(TOKENS_REFERENCE.size));
    for (const key of compared) {
      const reference = valueOf(TOKENS_REFERENCE.size, key);
      const named = SIZE_ARRAYS[key];
      const value = valueOf(size, key);
      if (named !== undefined) {
        expect(named, `size.${key}`).toEqual(reference);
      } else if (typeof value === 'object' && value !== null) {
        expect(withoutTransitional(value, `size.${key}`), `size.${key}`).toEqual(reference);
      } else {
        expect(value, `size.${key}`).toEqual(reference);
      }
    }
    expect(size.meter).toEqual({ feed: 8, page: 10 });
    expect(size.confidenceDot).toBe(6);
  });

  it('touch targets', () => {
    expect(size.target).toBe(44);
  });

  it('breakpoints', () => {
    expect(breakpoints).toEqual({ medium: 600, expanded: 1024 });
    expect(breakpoints).toEqual(TOKENS_REFERENCE.breakpoints);
    expect(windowFrom).toEqual({ three: 1584, four: 1800 });
    expect(Object.keys(size)).not.toContain('contentMax');
    expect(size.pageBlock).toBe(size.officeContent + size.columnGap + size.actionCard);
  });

  it('issue colors and tints equal the reference', () => {
    expect(TOKENS_REFERENCE.issues).toHaveLength(19);
    expect([...ISSUE_IDS]).toEqual(TOKENS_REFERENCE.issues.map(({ id }) => id));
    for (const reference of TOKENS_REFERENCE.issues) {
      const token = valueOf(issue, reference.id);
      expect(withoutTransitional(token ?? {}, 'issue.*'), reference.id).toEqual({
        light: reference.light,
        dark: reference.dark,
        tintLight: reference.tintLight,
        tintDark: reference.tintDark,
        pigment: reference.pigment,
        tone: reference.tone,
      });
    }
  });

  it('map ramps equal the reference', () => {
    for (const reference of TOKENS_REFERENCE.issues) {
      const ramp = valueOf(mapRamp, reference.id);
      expect(ramp, reference.id).toEqual({ light: reference.rampLight, dark: reference.rampDark });
    }
    expect(mapRamp.neutral).toEqual(TOKENS_REFERENCE.neutralRamp);
    expect(MAP_RAMP_STOPS).toEqual(TOKENS_REFERENCE.mapRampStops);
    expect(MAP_NEUTRAL_STOPS).toEqual(TOKENS_REFERENCE.mapNeutralStops);
  });

  it('motion equals the reference', () => {
    const reference = TOKENS_REFERENCE.motion;
    expect(motion.spring).toEqual(reference.springs);
    expect(motion.easeOut).toEqual(reference.easeOut);
    expect(motion.easing).toEqual(reference.easing);
    expect(motion.scale).toEqual(reference.scale);
    expect(motion.count).toEqual(reference.count);
    expect(motion.loops).toEqual(reference.loops);
    expect(motion.reduced).toEqual(reference.reduced);
    // The reference still lists the press's move, at 0; the app's table no longer has the name.
    const { press: retiredMove, ...distances } = reference.distance;
    expect(retiredMove).toBe(0);
    expect(withoutTransitional(motion.distance, 'motion.distance')).toEqual(distances);
    for (const [key, value] of Object.entries(reference.duration)) {
      expect(valueOf(motion.duration, key), `duration.${key}`).toBe(value);
    }
  });

  it('type roles equal the reference', () => {
    const roles = Object.entries(TOKENS_REFERENCE.type.roles);
    expect(roles.length).toBeGreaterThan(0);
    expect(Object.keys(typeRoles).sort()).toEqual(roles.map(([role]) => role).sort());
    for (const [role, spec] of roles) {
      const [fontSize, lineHeight, weight, tracking, letterCase, family, capped] = spec as [
        number,
        number,
        number,
        number,
        string,
        string,
        boolean,
      ];
      expect(valueOf(typeRoles, role), role).toEqual({
        face: faceFor(family, weight),
        size: fontSize,
        lineHeight,
        tracking,
        uppercase: letterCase === 'capitals',
        capped,
      });
    }
  });

  it('the font files and the stack equal the reference', () => {
    const files: Readonly<Record<string, string>> = TOKENS_REFERENCE.type.files;
    for (const [weight, file] of Object.entries(files)) {
      expect(valueOf(FONT_FILES, faceFor('sans', Number(weight))), weight).toBe(file);
    }
    expect(FONT_STACKS).toEqual(TOKENS_REFERENCE.type.stacks);
  });

  it('the notification tint equals the reference', () => {
    expect(fixed.notificationTint).toBe(TOKENS_REFERENCE.notificationTint);
  });
});

describe('retired tokens', () => {
  it('the transitional table is empty: no retired name is left in place', () => {
    expect(Object.keys(TRANSITIONAL)).toEqual([]);
    // The last of them was an issue's glyph color: a tile is the tint with the glyph in the issue's color.
    for (const id of ISSUE_IDS) {
      expect(Object.keys(issue[id]).sort(), id).toEqual(
        ['dark', 'light', 'pigment', 'tintDark', 'tintLight', 'tone'].sort(),
      );
    }
    expect(TOKENS_REFERENCE.issues.some((entry) => 'on' in entry)).toBe(false);
  });

  it('the dial of a ring and the counted scale of a meter are gone', () => {
    // Each name is built from two parts, so a search of the source for a retired name finds none.
    for (const name of [
      ['tic', 'ks'].join(''),
      ['inner', 'Share'].join(''),
      ['outer', 'Share'].join(''),
      ['tic', 'kShare'].join(''),
    ]) {
      expect(valueOf(size.ring, name), name).toBeUndefined();
    }
    expect(Object.keys(size.ring).sort()).toEqual(Object.keys(TOKENS_REFERENCE.size.ring).sort());
    for (const name of [
      ['meter', 'PipFeed'].join(''),
      ['meter', 'PipPage'].join(''),
      ['meter', 'Pips'].join(''),
    ]) {
      expect(valueOf(size, name), name).toBeUndefined();
    }
    for (const name of [['ring', 'Stagger'].join(''), ['pip', 'Stagger'].join('')]) {
      expect(valueOf(motion.duration, name), name).toBeUndefined();
    }
    expect(size.meter).toEqual(TOKENS_REFERENCE.size.meter);
  });

  it('the press is a scale alone: its move and its turn are gone', () => {
    // Each name is built from two parts, so a search of the source for a retired name finds none.
    const retired = (first: string, second: string): string => `${first}${second}`;
    expect(valueOf(motion.distance, retired('pre', 'ss'))).toBeUndefined();
    expect(valueOf(motion, retired('rot', 'ate'))).toBeUndefined();
    // The reference carries both at 0, which is what no move and no turn come to.
    expect(valueOf(TOKENS_REFERENCE.motion.distance, retired('pre', 'ss'))).toBe(0);
    expect(TOKENS_REFERENCE.motion.rotate).toEqual({ run: 0 });
    // What the press reads instead.
    expect(motion.scale.press).toBe(TOKENS_REFERENCE.motion.scale.press);
    expect(motion.scale.pressIcon).toBe(TOKENS_REFERENCE.motion.scale.pressIcon);
    expect(motion.duration.press).toBe(TOKENS_REFERENCE.motion.duration.press);
  });

  it('the names this pass retires are gone', () => {
    // Each name is built from two parts, so a search of the source for a retired name finds none.
    const retired = (first: string, second: string): string => `${first}${second}`;
    expect(valueOf(tokens, retired('BO', 'NE'))).toBeUndefined();
    expect(valueOf(fixed, retired('bo', 'ne'))).toBeUndefined();
    expect(valueOf(radius, retired('ta', 'g'))).toBeUndefined();
    expect(valueOf(rule, retired('dotted', 'Square'))).toBeUndefined();
    expect(valueOf(rule, retired('dotted', 'Pitch'))).toBeUndefined();
    expect(valueOf(FONT_FILES, retired('mo', 'no'))).toBeUndefined();
    expect(valueOf(FONT_STACKS, retired('mo', 'no'))).toBeUndefined();
    expect(valueOf(typeRoles, retired('mo', 'no'))).toBeUndefined();
    expect(valueOf(typeRoles, retired('monoLa', 'bel'))).toBeUndefined();
    expect(valueOf(color.light, retired('art', 'Neutral'))).toBeUndefined();
  });
});

describe('office tile tints', () => {
  it('every illustration id has a family, and every family a tint', () => {
    const families = new Set(Object.values(OFFICE_ILLUSTRATION_FAMILY));
    expect(Object.keys(OFFICE_ILLUSTRATION_FAMILY)).toHaveLength(39);
    expect([...families].sort()).toEqual(Object.keys(OFFICE_FAMILY_TINT).sort());
    expect(Object.keys(OFFICE_FAMILY_TINT)).toHaveLength(11);
  });

  it('the six drawn offices take the tints of their families', () => {
    const tintOf = (id: string): string | undefined => {
      const family = OFFICE_ILLUSTRATION_FAMILY[id];
      return family === undefined ? undefined : OFFICE_FAMILY_TINT[family];
    };
    expect(tintOf('county-treasurer')).toBe('tintViolet');
    expect(tintOf('water-district-board')).toBe('tintViolet');
    expect(tintOf('utility-commission')).toBe('tintViolet');
    // Never coral: red says Run (D-909).
    expect(tintOf('school-board')).toBe('tintBlue');
    expect(Object.values(OFFICE_FAMILY_TINT)).not.toContain('tintCoral');
    expect(tintOf('city-council')).toBe('tintBlue');
    expect(tintOf('sheriff')).toBe('tintBlue');
    for (const family of ['bench', 'desk', 'records', 'service', 'party'] as const) {
      expect(OFFICE_FAMILY_TINT[family], family).toBe('tintBlue');
    }
  });
});
