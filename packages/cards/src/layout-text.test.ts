import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { CANVAS, round1 } from './canvas.ts';
import {
  baselineFromCapTop,
  clipText,
  clipWords,
  fitNumber,
  fitOneLine,
  fitTitle,
  fitWrapped,
  layoutText,
  measureText,
  setStrictGlyphs,
  UndrawableTextError,
} from './layout-text.ts';
import { HERO_INNER_WIDTH } from './model/figures.ts';

beforeAll(() => {
  setStrictGlyphs(true);
});

afterEach(() => {
  setStrictGlyphs(true);
});

const BIG = CANVAS.type.hero;
/** The width a figure has inside its tile's padding. */
const SLOT = HERO_INNER_WIDTH;
const LONE_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u;

/** True when the string holds no lone surrogate. */
function wellFormed(text: string): boolean {
  return !LONE_SURROGATE.test(text.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/gu, ''));
}

describe('layout text', () => {
  it('fits the worked numbers', () => {
    expect(SLOT).toBe(860);
    expect(fitNumber('$52,900', SLOT, BIG)).toBe(184);
    expect(round1(measureText('$52,900', { face: 'bold', size: 184 }))).toBe(781.4);
    expect(fitNumber('$131,000', SLOT, BIG)).toBe(184);
    // The largest size at which the figure is no wider than its slot.
    expect(fitNumber('$1,250,000', SLOT, BIG)).toBe(147);
    expect(measureText('$1,250,000', { face: 'bold', size: 147 })).toBeLessThanOrEqual(SLOT);
    expect(measureText('$1,250,000', { face: 'bold', size: 148 })).toBeGreaterThan(SLOT);
    expect(fitNumber('$0', SLOT, BIG)).toBe(184);
    expect(fitNumber('$100', SLOT, BIG)).toBe(184);
  });

  it('never fits a figure under its minimum', () => {
    expect(fitNumber('$1,250,000,000,000', SLOT, BIG)).toBe(BIG.min);
  });

  it('wraps the long title', () => {
    expect(
      fitWrapped(
        'Soil and Water Conservation District Supervisor',
        'title',
        CANVAS.type.title,
        484,
      ),
    ).toEqual({
      size: 64,
      lines: ['Soil and Water', 'Conservation', 'District', 'Supervisor'],
      cut: false,
    });
  });

  it('takes a smaller size before it cuts a word of a common title', () => {
    const fit = (title: string): ReturnType<typeof fitWrapped> =>
      fitWrapped(title, 'title', CANVAS.type.title, 484);
    // "Representative," and "Commissioners," are wider than the column at 64.
    expect(fit('State Representative, District 22')).toEqual({
      size: 60,
      lines: ['State', 'Representative,', 'District 22'],
      cut: false,
    });
    expect(fit('U.S. Representative, Congressional District 1')).toEqual({
      size: 60,
      lines: ['U.S.', 'Representative,', 'Congressional', 'District 1'],
      cut: false,
    });
    expect(fit('Board of County Commissioners, District 2')).toMatchObject({
      size: 60,
      cut: false,
    });
    // Words still wider than that, and titles that need a fifth line.
    for (const title of [
      "Fixture County Commonwealth's Attorney",
      'Fixture County Tax Assessor-Collector',
      'Fixture County Republican Party Precinct Committeeperson',
      'Fixture Regional Water and Sanitation District Board Members',
      'Fixture Wren County School District Board of Education, District 4',
    ]) {
      expect(fit(title), title).toMatchObject({ size: 50, cut: false });
    }
  });

  it('ends a title too long for its steps after a whole word, and keeps its seat', () => {
    const steps = [
      [64, 2],
      [50, 3],
    ] as const;
    expect(fitTitle('County Treasurer', steps, 484)).toEqual({
      size: 64,
      lines: ['County', 'Treasurer'],
      cut: false,
    });
    expect(
      fitTitle('Fixture County School District Board of Education, District 4', steps, 484),
    ).toEqual({ size: 50, lines: ['Fixture County', 'School District…', 'District 4'], cut: true });
    // A seat with no comma before it is one too.
    expect(
      fitTitle('Fixture County School District Board of Education Seat 4B', steps, 484).lines.at(
        -1,
      ),
    ).toBe('Seat 4B');
    // No comma or dash stands before the ellipsis.
    expect(
      fitTitle('Fixture County School District, Board of Education of the Whole County', steps, 484)
        .lines,
    ).toEqual(['Fixture County', 'School District,', 'Board of…']);
  });

  it('breaks a title at a hyphen only where a word is wider than the line', () => {
    const steps = [[50, 3]] as const;
    expect(fitTitle('Fixture-Riverbend-Northern Schools', steps, 484)).toEqual({
      size: 50,
      lines: ['Fixture-Riverbend-', 'Northern Schools'],
      cut: false,
    });
    expect(fitTitle('Clerk-Treasurer', steps, 484).lines).toEqual(['Clerk-Treasurer']);
    // A single word with no place to break is still cut, and its line fits.
    const { lines, cut } = fitTitle('W'.repeat(40), steps, 484);
    expect(cut).toBe(true);
    expect(lines).toHaveLength(1);
    expect(measureText(lines[0] ?? '', { face: 'title', size: 50 })).toBeLessThanOrEqual(484);
    expect(fitTitle('', steps, 484)).toEqual({ size: 50, lines: [], cut: false });
  });

  it('takes the first step that fits', () => {
    const fitted = fitWrapped('County Treasurer', 'medium', CANVAS.type.title, CANVAS.measure);
    expect(fitted).toEqual({ size: 92, lines: ['County Treasurer'], cut: false });
  });

  it('measures the regular face', () => {
    expect(round1(measureText('x'.repeat(39), { face: 'regular', size: 40 }))).toBe(759.7);
  });

  it('adds tracking between code points only', () => {
    const plain = measureText('ABC', { face: 'label', size: 40 });
    expect(measureText('ABC', { face: 'label', size: 40, tracking: 0.04 })).toBeCloseTo(
      plain + 2 * 0.04 * 40,
      9,
    );
    expect(measureText('ABC', { face: 'label', size: 40, tracking: -0.03 })).toBeCloseTo(
      plain - 2 * 0.03 * 40,
      9,
    );
    expect(measureText('', { face: 'label', size: 40, tracking: 0.04 })).toBe(0);
  });

  it('cuts a word wider than the measure', () => {
    const result = layoutText(
      'Supercalifragilisticexpialidocious',
      { face: 'medium', size: 92 },
      300,
      2,
    );
    expect(result.cut).toBe(true);
    expect(result.lines).toHaveLength(1);
    const [line = ''] = result.lines;
    expect(line.endsWith('…')).toBe(true);
    expect(measureText(line, { face: 'medium', size: 92 })).toBeLessThanOrEqual(300);
  });

  it('keeps the last line for the rest', () => {
    const style = { face: 'medium', size: 92 } as const;
    const text = 'Board of Supervisors of the Fixture Wren County Water District';
    expect(layoutText(text, style, 600, 9).lines.length).toBeGreaterThanOrEqual(4);
    const result = layoutText(text, style, 600, 2);
    expect(result.cut).toBe(true);
    expect(result.lines).toHaveLength(2);
    const [first = '', second = ''] = result.lines;
    expect(first).toBe(layoutText(text, style, 600, 9).lines[0]);
    expect(second.endsWith('…')).toBe(true);
    expect(measureText(second, style)).toBeLessThanOrEqual(600);
  });

  it('never splits a surrogate pair', () => {
    setStrictGlyphs(false);
    const text = 'AB\u{1D400}\u{1D400}\u{1D400}\u{1D400}CD';
    for (let width = 60; width <= 400; width += 1) {
      const result = clipText(text, { face: 'medium', size: 92 }, width);
      expect(wellFormed(result), `${String(width)}: ${result}`).toBe(true);
      expect(result === text || result.endsWith('…'), String(width)).toBe(true);
    }
  });

  it('a line cut after a word ends in no part of one, at every width', () => {
    const style = { face: 'medium', size: 40 } as const;
    const text = 'Howards Grove, Sheboygan County, WI';
    const whole = measureText(text, style);
    const starts = [
      text,
      'Howards Grove, Sheboygan County…',
      'Howards Grove, Sheboygan…',
      'Howards Grove…',
      'Howards…',
    ];
    const seen = new Set<string>();
    for (let width = Math.ceil(whole); width >= measureText('Howards…', style); width -= 1) {
      const line = clipWords(text, style, width);
      expect(measureText(line, style)).toBeLessThanOrEqual(width);
      seen.add(line);
    }
    expect([...seen]).toEqual(starts);
    // One word that is too long is cut as any line is.
    expect(clipWords('Chargoggagogg', style, 100)).toBe(clipText('Chargoggagogg', style, 100));
    expect(clipWords('', style, 100)).toBe('');
  });

  it('a fit is the same with tracking -0.03 and 0', () => {
    const samples = [
      'County Treasurer',
      'Soil and Water Conservation District Supervisor',
      'Fixture Wren County Board of Education, District 4',
      '$52,900',
      'Register of Deeds',
    ];
    const tracking = CANVAS.track.number;
    for (const text of samples) {
      expect(fitWrapped(text, 'medium', CANVAS.type.title, 484, tracking), text).toEqual(
        fitWrapped(text, 'medium', CANVAS.type.title, 484, 0),
      );
      expect(fitOneLine(text, 'medium', CANVAS.type.heroUnknown, 600, tracking), text).toBe(
        fitOneLine(text, 'medium', CANVAS.type.heroUnknown, 600, 0),
      );
      expect(layoutText(text, { face: 'bold', size: 100, tracking }, 484, 3), text).toEqual(
        layoutText(text, { face: 'bold', size: 100, tracking: 0 }, 484, 3),
      );
    }
  });

  it('counts positive tracking in a fit', () => {
    const text = 'x'.repeat(39);
    const width = measureText(text, { face: 'label', size: 40 });
    expect(fitOneLine(text, 'label', [40, 36], width)).toBe(40);
    expect(fitOneLine(text, 'label', [40, 36], width, CANVAS.track.caps)).toBe(36);
  });

  it('normalizes white space', () => {
    expect(layoutText('  County\n\tTreasurer ', { face: 'medium', size: 40 }, 948, 2)).toEqual({
      lines: ['County Treasurer'],
      cut: false,
    });
    expect(clipText(' County  Treasurer ', { face: 'medium', size: 40 }, 948)).toBe(
      'County Treasurer',
    );
  });

  it('gives empty results for an empty string', () => {
    expect(layoutText('   ', { face: 'medium', size: 40 }, 948, 2)).toEqual({
      lines: [],
      cut: false,
    });
    expect(clipText('', { face: 'medium', size: 40 }, 948)).toBe('');
    expect(measureText('', { face: 'bold', size: 40 })).toBe(0);
  });

  it('undrawable text throws in tests', () => {
    expect(() => measureText('Kaʻū', { face: 'medium', size: 40 })).toThrow(UndrawableTextError);
    expect(() => measureText('Kaʻū', { face: 'medium', size: 40 })).toThrow('U+02BB');
    // Vietnamese is in the faces.
    expect(() => measureText('Nguyễn', { face: 'medium', size: 40 })).not.toThrow();
    setStrictGlyphs(false);
    expect(measureText('Kaʻū', { face: 'medium', size: 40 })).toBe(
      measureText('Kanū', { face: 'medium', size: 40 }),
    );
  });

  it('places the first baseline from the cap top', () => {
    expect(baselineFromCapTop(100, 92)).toBe(168.5);
  });
});
