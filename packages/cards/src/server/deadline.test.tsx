import { formatDate } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEADLINE_FIXTURES } from '../__fixtures__/deadline.fixtures.ts';
import { FIXTURE_CTX } from '../__fixtures__/office.fixtures.ts';
import type { CanvasColors, CardTheme } from '../colors.ts';
import { measureText, setStrictGlyphs } from '../layout-text.ts';
import { altText, buildDeadlineModel } from '../model/deadline.ts';
import type { DeadlineModel } from '../model/deadline.ts';
import { DeadlineCanvas, layoutDeadline } from '../templates/deadline.tsx';
import {
  CARD_COLORS,
  cardT,
  expectAltGolden,
  expectCardGolden,
  plainCanvasProblems,
  ruleProblems,
} from './testing/golden.ts';

// TEST-card-render and CARD-tests for the Deadline canvas.

type FixtureName = keyof typeof DEADLINE_FIXTURES;

const FIXTURE_NAMES = Object.keys(DEADLINE_FIXTURES) as FixtureName[];
const THEMES: readonly CardTheme[] = ['light', 'dark'];
const SIZE = { width: 540, height: 675 };
/** The lines beside the ring: their left edge and their width inside the panel. */
const SIDE = { x: 578, width: 396 } as const;
/** The panel's foot and the top of the fact tiles. */
const PANEL_FOOT = 710;
const TILES_TOP = 936;

let tEn: TFunction;
let tPseudo: TFunction;

beforeAll(async () => {
  setStrictGlyphs(true);
  tEn = await cardT('en');
  tPseudo = await cardT('pseudo');
});

const ctx = FIXTURE_CTX;

function modelOf(name: FixtureName): DeadlineModel {
  const model = buildDeadlineModel(DEADLINE_FIXTURES[name], tEn, ctx);
  if (model === null) {
    throw new Error(`${name} has no countable deadline`);
  }
  return model;
}

function renderOf(name: FixtureName): (colors: CanvasColors) => ReactElement {
  const model = modelOf(name);
  return function render(colors) {
    return <DeadlineCanvas model={model} colors={colors} width={SIZE.width} />;
  };
}

function markupOf(name: FixtureName, theme: CardTheme): string {
  return renderToStaticMarkup(renderOf(name)(CARD_COLORS[theme]));
}

const TEXT_ELEMENT = /<text\b([^>]*)>([^<]*)<\/text>/g;

/** Each `<text>` element of the markup: its attributes as written and its content. */
function textsOf(markup: string): { attributes: string; content: string }[] {
  return [...markup.matchAll(TEXT_ELEMENT)].map((match) => ({
    attributes: match[1] ?? '',
    content: match[2] ?? '',
  }));
}

function linesOf(name: FixtureName): string[] {
  return textsOf(markupOf(name, 'light')).map((text) => text.content);
}

/** How many times `part` is written in `markup`. */
function count(markup: string, part: string): number {
  return markup.split(part).length - 1;
}

describe('Deadline renders to PNG', () => {
  for (const name of FIXTURE_NAMES) {
    it(`${name} matches its golden files in both themes`, async () => {
      expect(buildDeadlineModel(DEADLINE_FIXTURES[name], tEn, ctx)).not.toBeNull();
      await expectCardGolden(`deadline.${name}`, renderOf(name), SIZE);
    });

    it(`${name} alt text matches its golden files`, () => {
      const data = DEADLINE_FIXTURES[name];
      expectAltGolden(`deadline.${name}`, 'en', altText(data, tEn, ctx));
      expectAltGolden(`deadline.${name}`, 'pseudo', altText(data, tPseudo, ctx));
    });
  }
});

describe('deadline checks', () => {
  it('plain canvas, with no ruled line', () => {
    for (const name of FIXTURE_NAMES) {
      for (const theme of THEMES) {
        const markup = markupOf(name, theme);
        expect(plainCanvasProblems(markup, CARD_COLORS[theme], false), `${name} ${theme}`).toEqual(
          [],
        );
        expect(ruleProblems(markup), `${name} ${theme}`).toEqual([]);
        // The arc is a path: nothing is dashed, and nothing is drawn at partial opacity.
        expect(markup, `${name} ${theme}`).not.toContain('stroke-dasharray');
        expect(markup, `${name} ${theme}`).not.toContain('opacity');
      }
    }
  });

  it('the kicker is the label alone', () => {
    const [first] = textsOf(markupOf('twelveDays', 'light'));
    expect(first?.content).toBe('FILING DEADLINE');
    expect(first?.attributes).toContain('x="66" y="108"');
    expect(first?.attributes).toContain(`fill="${CARD_COLORS.light.brandText}"`);
    expect(linesOf('hundredDays')[0]).toBe('FILING IS OPEN');
    // No tile: the canvas uses no issue color.
    for (const name of FIXTURE_NAMES) {
      expect(markupOf(name, 'light'), name).not.toContain('<g ');
    }
  });

  it('the ring is a track and one arc for the days left out of thirty', () => {
    for (const theme of THEMES) {
      const colors = CARD_COLORS[theme];
      const markup = markupOf('twelveDays', theme);
      // The panel, the white disc that lets the track show on it, then the track.
      expect(markup).toContain('<rect x="66" y="150" width="948" height="560" fill="url(#');
      expect(markup).toContain(
        `<circle cx="328" cy="430" r="210" fill="${colors.surface}"></circle>`,
      );
      expect(markup).toContain(
        `<circle cx="328" cy="430" r="169" fill="none" stroke="${colors.track}" stroke-width="34"></circle>`,
      );
      // Twelve thirtieths of the ring, clockwise from twelve o'clock, with round ends.
      const arc =
        /<path d="([^"]+)" fill="none" stroke="url\(#([^)]+)\)" stroke-width="34" stroke-linecap="round"><\/path>/.exec(
          markup,
        );
      expect(arc?.[1]).toBe('M328 261A169 169 0 0 1 427.3 566.7');
      // The arc's gradient runs from the ring's start to its end.
      expect(markup).toContain(
        `id="${arc?.[2] ?? ''}" gradientUnits="userSpaceOnUse" x1="142" y1="244" x2="514" y2="616"><stop offset="0" stop-color="${colors.ringStart}"></stop><stop offset="1" stop-color="${colors.ringEnd}"></stop>`,
      );
      expect(count(markup, '<path')).toBe(1);
      expect(count(markup, '<circle')).toBe(2);
    }
    expect(layoutDeadline(modelOf('twelveDays')).share).toBe(12 / 30);
    // Past half the ring the arc takes the long way round.
    expect(layoutDeadline({ ...modelOf('twelveDays'), days: 20 }).arc).toBe(
      'M328 261A169 169 0 1 1 181.6 514.5',
    );
  });

  it('thirty days or more fill the ring, and none leave the track alone', () => {
    const full = layoutDeadline(modelOf('hundredDays'));
    expect(full.share).toBe(1);
    expect(full.arc).toBeNull();
    const markup = markupOf('hundredDays', 'light');
    expect(count(markup, '<path')).toBe(0);
    // The track, and over it the whole circle in the ring's gradient.
    expect(markup).toMatch(
      /<circle cx="328" cy="430" r="169" fill="none" stroke="url\(#[^)]+\)" stroke-width="34"><\/circle>/,
    );
    expect(count(markup, '<circle')).toBe(3);
    expect(layoutDeadline({ ...modelOf('twelveDays'), days: 30 }).share).toBe(1);
    expect(layoutDeadline({ ...modelOf('twelveDays'), days: 29 }).arc).not.toBeNull();

    const none = layoutDeadline({ ...modelOf('twelveDays'), days: 0, today: 'Today' });
    // The word fits the ring whole.
    expect(none.count).toMatchObject({ text: 'Today', size: 76 });
    expect(none.share).toBe(0);
    expect(none.arc).toBeNull();
  });

  it('the count is the one heavy figure, centred in the ring and fitted inside it', () => {
    expect(layoutDeadline(modelOf('twelveDays')).count).toMatchObject({ text: '12', size: 170 });
    expect(layoutDeadline(modelOf('fiveDaysFeeUnknown')).count).toMatchObject({
      text: '5',
      size: 170,
    });
    // Three digits take the smallest step, so the figure stays inside the ring.
    const hundred = layoutDeadline(modelOf('hundredDays')).count;
    expect(hundred).toMatchObject({ text: '100', size: 104 });
    for (const name of FIXTURE_NAMES) {
      const { count: figure } = layoutDeadline(modelOf(name));
      // The ring's inner edge is 152 from its centre; the figure keeps 30 units from it at each side.
      expect(
        measureText(figure.text, { face: 'bold', size: figure.size }),
        name,
      ).toBeLessThanOrEqual(244);
      const bold = textsOf(markupOf(name, 'light')).filter((text) =>
        text.attributes.includes('font-weight="800"'),
      );
      // The count and the two facts' figures: at most three numbers.
      expect(bold.length, name).toBeLessThanOrEqual(3);
      expect(bold[0]?.content, name).toBe(figure.text);
      expect(bold[0]?.attributes, name).toContain('x="328"');
      expect(bold[0]?.attributes, name).toContain('text-anchor="middle"');
    }
  });

  it('at seven days or fewer the caption sits on the one coral pill', () => {
    const colors = CARD_COLORS.light;
    const flagged = layoutDeadline(modelOf('fiveDaysFeeUnknown'));
    expect(flagged.caption).toEqual({
      text: 'days left to file',
      size: 48,
      x: 590,
      baseline: 369,
      flag: {
        x: 566,
        y: 321,
        width: measureText('days left to file', { face: 'medium', size: 48 }) + 48,
        height: 68,
      },
    });
    // The pill keeps inside the panel.
    expect((flagged.caption.flag?.x ?? 0) + (flagged.caption.flag?.width ?? 0)).toBeLessThanOrEqual(
      1014 - 40 + 12,
    );
    const markup = markupOf('fiveDaysFeeUnknown', 'light');
    expect(count(markup, `fill="${colors.highlight}"`)).toBe(1);
    expect(markup).toContain(`height="68" fill="${colors.highlight}" rx="34"></rect>`);
    const caption = textsOf(markup).find((text) => text.content === 'days left to file');
    expect(caption?.attributes).toContain(`fill="${colors.onHighlight}"`);
    // Neither fact of a Deadline canvas carries a flag.
    for (const name of FIXTURE_NAMES) {
      for (const fact of modelOf(name).facts) {
        expect(fact.kind === 'figure' && fact.flag, name).toBe(false);
      }
    }
    // Nor is a closing day five days off, where filing is not known to be open.
    expect(layoutDeadline(modelOf('fiveDaysOpeningUnknown')).caption).toMatchObject({
      text: 'days to go',
      flag: null,
    });
    expect(markupOf('fiveDaysOpeningUnknown', 'light')).not.toContain(`fill="${colors.highlight}"`);
    // At eight days and over the caption is plain text, and nothing on the canvas is coral.
    expect(layoutDeadline({ ...modelOf('twelveDays'), days: 7 }).caption.flag).not.toBeNull();
    expect(layoutDeadline({ ...modelOf('twelveDays'), days: 8 }).caption.flag).toBeNull();
    const plain = layoutDeadline(modelOf('twelveDays')).caption;
    expect(plain).toEqual({
      text: 'days left to file',
      size: 52,
      x: 578,
      baseline: 367,
      flag: null,
    });
    expect(markupOf('twelveDays', 'light')).not.toContain(`fill="${colors.highlight}"`);
  });

  it('a day count has its date: the closing line is always printed, whole', () => {
    for (const name of FIXTURE_NAMES) {
      const data = DEADLINE_FIXTURES[name];
      const model = modelOf(name);
      const layout = layoutDeadline(model);
      const deadline = data.election.filingDeadline;
      if (deadline === null) {
        throw new Error(`${name} has no deadline`);
      }
      expect(layout.closes.cut, name).toBe(false);
      const printed = layout.closes.lines.map((line) => line.text).join(' ');
      expect(printed, name).toBe(model.closes);
      expect(printed, name).toContain(formatDate(deadline.date, 'en', 'weekdayShort'));
      for (const line of layout.closes.lines) {
        expect(linesOf(name), name).toContain(line.text);
        expect(
          measureText(line.text, { face: 'title', size: layout.closes.size }),
          name,
        ).toBeLessThanOrEqual(SIDE.width);
      }
      // The block beside the ring is centred on the ring's centre line, inside the panel.
      const first = layout.caption.flag?.y ?? layout.caption.baseline - layout.caption.size;
      expect(first, name).toBeGreaterThan(150);
      expect(layout.closes.lines.at(-1)?.baseline ?? 0, name).toBeLessThan(PANEL_FOOT);
    }
    expect(layoutDeadline(modelOf('twelveDays')).closes).toEqual({
      size: 56,
      lines: [
        { text: 'Filing closes', baseline: 457 },
        { text: 'Fri, Nov 27', baseline: 519 },
      ],
      cut: false,
    });
  });

  it('a sourced closing hour is printed in its own zone and never cut', () => {
    const model = modelOf('closingTime');
    expect(model.closes).toBe('Filing closes Fri, Nov 27 at 5:00 pm Central');
    const layout = layoutDeadline(model);
    expect(layout.closes.cut).toBe(false);
    expect(layout.closes.lines.map((line) => line.text)).toEqual([
      'Filing closes Fri,',
      'Nov 27 at 5:00',
      'pm Central',
    ]);
    expect(layout.closes.size).toBe(50);
    // The longest closing line the catalog and the zone names make takes a fourth line, uncut.
    const longest = layoutDeadline({
      ...model,
      closes: 'Filing closes Wed, Nov 25 at 12:00 noon Hawaii-Aleutian',
    });
    expect(longest.closes.cut).toBe(false);
    expect(longest.closes.size).toBe(44);
    expect(longest.closes.lines.map((line) => line.text)).toEqual([
      'Filing closes Wed,',
      'Nov 25 at 12:00',
      'noon',
      'Hawaii-Aleutian',
    ]);
    expect(longest.closes.lines.at(-1)?.baseline ?? 0).toBeLessThan(PANEL_FOOT);
  });

  it('the office and its place stand under the panel, over the fact tiles', () => {
    const one = layoutDeadline(modelOf('twelveDays'));
    expect(one.office).toEqual([{ text: 'County Treasurer', baseline: 786 }]);
    expect(one.place).toEqual({
      text: 'Fixture Wren County, ZZ · election Apr 6, 2027',
      baseline: 844,
    });
    const two = layoutDeadline(modelOf('twoLineOffice'));
    expect(two.office).toEqual([
      { text: 'Fixture Regional Water and Sanitation', baseline: 786 },
      { text: 'District Board Member', baseline: 844 },
    ]);
    expect(two.place?.baseline).toBe(902);
    expect(two.place?.baseline ?? 0).toBeLessThan(TILES_TOP);
  });

  it('the canvas prints its source, its confidence and the caution line', () => {
    expect(linesOf('twelveDays')).toEqual([
      'FILING DEADLINE',
      '12',
      'days left to file',
      'Filing closes',
      'Fri, Nov 27',
      'County Treasurer',
      'Fixture Wren County, ZZ · election Apr 6, 2027',
      'Signatures needed',
      '25',
      'Filing fee',
      '$50',
      'fixture.test, Nov 9. High confidence.',
      'Confirm with your election office.',
    ]);
    expect(linesOf('fiveDaysFeeUnknown')).toEqual(
      expect.arrayContaining(['5', 'Filing fee', 'not known yet']),
    );
  });
});
