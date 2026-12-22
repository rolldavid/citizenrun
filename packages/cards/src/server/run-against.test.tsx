import { readFileSync } from 'node:fs';
import { BRAND, createI18n, formatDate } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  FEED_RUN_AGAINST_FIXTURES,
  FIXTURE_CTX,
  NO_PHOTO_OPTIONS,
  RUN_AGAINST_FIXTURES,
  runAgainstHolderParty,
  runAgainstPayUpTo,
  runAgainstPresident,
} from '../__fixtures__/office.fixtures.ts';
import type { FeedRunAgainstFixture } from '../__fixtures__/office.fixtures.ts';
import type { CanvasColors, CardTheme } from '../colors.ts';
import type { CanvasPage } from '../feed.ts';
import { setStrictGlyphs } from '../layout-text.ts';
import { runForApplies } from '../model/office-text.ts';
import type { BigNumberModel, FactModel } from '../model/region-models.ts';
import { altText, altTextSentences, buildRunAgainstModel } from '../model/run-against.ts';
import type { RunAgainstData, RunAgainstModel } from '../model/run-against.ts';
import { runAgainstFitProblems } from '../regions/fit.ts';
import { stickerPlacement } from '../regions/sticker.tsx';
import { CardCanvas } from '../templates/card-canvas.tsx';
import {
  CARD_COLORS,
  cardT,
  expectAltGolden,
  expectCardGolden,
  goldenText,
} from './testing/golden.ts';

// TEST-card-render and CARD-tests for the run-against canvas (D-277).

type FixtureName = keyof typeof RUN_AGAINST_FIXTURES;
type Field = 'pay' | 'votes' | 'days';

const FIXTURE_NAMES = Object.keys(RUN_AGAINST_FIXTURES) as FixtureName[];
const THEMES: readonly CardTheme[] = ['light', 'dark'];
const SIZE = { width: 540, height: 675 };
/** From this many days the date line under the count carries the year. */
const YEAR_FROM_DAYS = 330;

let tEn: TFunction;
let tPseudo: TFunction;

beforeAll(async () => {
  setStrictGlyphs(true);
  tEn = await cardT('en');
  tPseudo = await cardT('pseudo');
});

const ctx = FIXTURE_CTX;

function modelOf(data: RunAgainstData): RunAgainstModel {
  return buildRunAgainstModel(data, tEn, ctx, NO_PHOTO_OPTIONS);
}

function renderOf(data: RunAgainstData): (colors: CanvasColors) => ReactElement {
  const page: CanvasPage = {
    key: data.office.id,
    officeId: data.office.id,
    template: 'run_against',
    model: modelOf(data),
    alt: altText(data, tEn, ctx),
  };
  return function render(colors) {
    return <CardCanvas page={page} colors={colors} width={SIZE.width} />;
  };
}

function markupOf(data: RunAgainstData, theme: CardTheme): string {
  return renderToStaticMarkup(renderOf(data)(CARD_COLORS[theme]));
}

const TEXT_ELEMENT = /<text\b([^>]*)>([^<]*)<\/text>/g;

/** Each `<text>` element of the markup: its attributes as written and its decoded content. */
function textsOf(markup: string): { attributes: string; content: string }[] {
  return [...markup.matchAll(TEXT_ELEMENT)].map((match) => ({
    attributes: match[1] ?? '',
    content: (match[2] ?? '')
      .replaceAll('&quot;', '"')
      .replaceAll('&#x27;', "'")
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&amp;', '&'),
  }));
}

/** The Bold text elements that hold a digit: the numbers of a canvas. */
function boldNumbers(markup: string): string[] {
  return textsOf(markup)
    .filter((text) => text.attributes.includes('font-weight="800"') && /\d/.test(text.content))
    .map((text) => text.content);
}

/** The field a fact names by its label. */
function factField(fact: FactModel): Field {
  const byLabel: Readonly<Record<string, Field>> = {
    [tEn('cards:fact.pay')]: 'pay',
    [tEn('cards:fact.votesToWin')]: 'votes',
    [tEn('cards:fact.daysToFile_one')]: 'days',
    [tEn('cards:fact.daysToFile_other')]: 'days',
    [tEn('cards:fact.filing')]: 'days',
    [tEn('cards:fact.nextElection')]: 'days',
  };
  const field = byLabel[fact.label];
  if (field === undefined) {
    throw new Error(`the fact label "${fact.label}" names no field`);
  }
  return field;
}

/** The big-number captions of the catalog, each as a pattern that matches its interpolated text. */
function captionPatterns(): { key: string; pattern: RegExp }[] {
  const run = createI18n().getResourceBundle('en', 'cards') as { run: Record<string, string> };
  return Object.entries(run.run)
    .filter(([key]) => key.startsWith('caption'))
    .map(([key, value]) => {
      const parts = value.split(/\{\{[^}]*\}\}/);
      const escaped = parts.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
      return { key, pattern: new RegExp(`^${escaped.join('.+')}$`) };
    });
}

/** The field the big number names: pay when it is the unknown form, else the field of its caption. */
function bigField(big: BigNumberModel): Field {
  if (big.kind === 'unknown') {
    return 'pay';
  }
  const match = captionPatterns().find(({ pattern }) => pattern.test(big.caption));
  if (match === undefined) {
    throw new Error(`the caption "${big.caption}" is no catalog caption`);
  }
  if (match.key === 'captionVotes') {
    return 'votes';
  }
  return match.key.startsWith('captionDays') ? 'days' : 'pay';
}

/** True when the label is one of the two forms of the days-to-file label. */
function isDaysToFile(label: string): boolean {
  return label === tEn('cards:fact.daysToFile_one') || label === tEn('cards:fact.daysToFile_other');
}

describe('OfficeCard renders to PNG', () => {
  for (const name of FIXTURE_NAMES) {
    it(`${name} matches its golden files in both themes`, async () => {
      await expectCardGolden(`run-against.${name}`, renderOf(RUN_AGAINST_FIXTURES[name]), SIZE);
    });
  }
});

describe('card checks', () => {
  it('alt text is whole sentences', () => {
    for (const name of FIXTURE_NAMES) {
      const data = RUN_AGAINST_FIXTURES[name];
      const english = altText(data, tEn, ctx);
      const pseudo = altText(data, tPseudo, ctx);
      expectAltGolden(`run-against.${name}`, 'en', english);
      expectAltGolden(`run-against.${name}`, 'pseudo', pseudo);

      const sentences = altTextSentences(data, tEn, ctx);
      expect(sentences.length, name).toBeGreaterThan(0);
      for (const sentence of sentences) {
        expect(sentence.endsWith('.'), `${name}: ${sentence}`).toBe(true);
      }
      expect(english, name).toBe(sentences.join(' '));
      // The pseudo-locale wraps every catalog value, so with its marks removed it reads as English.
      expect(pseudo.startsWith('['), name).toBe(true);
      expect(pseudo.replace(/[[\]~]/g, ''), name).toBe(english);
    }
  });

  it('at most three numbers', () => {
    for (const name of FIXTURE_NAMES) {
      for (const theme of THEMES) {
        const markup = markupOf(RUN_AGAINST_FIXTURES[name], theme);
        expect(boldNumbers(markup).length, `${name} ${theme}`).toBeLessThanOrEqual(3);
        if (name === 'allUnknown') {
          // A canvas with no figure has no ExtraBold at all.
          expect(markup, `${name} ${theme}`).not.toContain('font-weight="800"');
        }
      }
    }
    expect(boldNumbers(markupOf(RUN_AGAINST_FIXTURES.known, 'light'))).toEqual([
      '$52,900',
      '2,100',
      '12',
    ]);
  });

  it('unknown is said once', () => {
    for (const name of FIXTURE_NAMES) {
      const model = modelOf(RUN_AGAINST_FIXTURES[name]);
      const [first, second] = model.facts.map(factField);
      const big = bigField(model.big);
      expect(first, name).not.toBe(second);
      expect([first, second], name).not.toContain(big);
    }
    expect(bigField(modelOf(RUN_AGAINST_FIXTURES.allUnknown).big)).toBe('pay');
  });

  it('a day count has its date', () => {
    let counted = 0;
    for (const name of FIXTURE_NAMES) {
      const data = RUN_AGAINST_FIXTURES[name];
      const model = modelOf(data);
      const contents = textsOf(markupOf(data, 'light')).map((text) => text.content);
      const deadline = data.office.filingDeadline;
      for (const fact of model.facts) {
        if (fact.kind !== 'figure' || !isDaysToFile(fact.label)) {
          continue;
        }
        if (deadline === null) {
          throw new Error(`${name} counts days to a deadline it does not have`);
        }
        const days = Number(fact.value.replace(/\D/g, ''));
        const date = formatDate(
          deadline.date,
          'en',
          days >= YEAR_FROM_DAYS ? 'medium' : 'weekdayShort',
        );
        expect(fact.dateLine, name).not.toBeNull();
        expect(fact.dateLine ?? '', name).toContain(date);
        expect(contents, name).toContain(fact.dateLine);
        counted += 1;
      }
      if (model.big.kind === 'figure' && bigField(model.big) === 'days') {
        if (deadline === null) {
          throw new Error(`${name} counts days to a deadline it does not have`);
        }
        expect(model.big.caption, name).toContain(formatDate(deadline.date, 'en', 'weekdayShort'));
        counted += 1;
      }
    }
    expect(counted).toBeGreaterThan(0);
  });

  it('no line leaves its slot', () => {
    for (const name of FIXTURE_NAMES) {
      const data = RUN_AGAINST_FIXTURES[name];
      // A kicker that names the office holds data, which the region cuts when it is drawn.
      expect(
        runAgainstFitProblems(modelOf(data), { kickerHoldsData: runForApplies(data) }),
        name,
      ).toEqual([]);
    }
  });

  it('the run for kicker is one capital label in the kicker row', () => {
    const kickerOf = (name: FixtureName, theme: CardTheme): { x: string; content: string } => {
      const [first] = textsOf(markupOf(RUN_AGAINST_FIXTURES[name], theme));
      if (first === undefined) {
        throw new Error(`${name} draws no text`);
      }
      expect(first.attributes, name).toContain('y="108"');
      expect(first.attributes, name).toContain('font-weight="700"');
      return { x: /\bx="([^"]*)"/.exec(first.attributes)?.[1] ?? '', content: first.content };
    };
    for (const theme of THEMES) {
      expect(kickerOf('runForNoHolder', theme)).toEqual({
        x: '148',
        content: 'RUN FOR COUNTY TREASURER',
      });
      expect(kickerOf('allUnknown', theme)).toEqual({
        x: '66',
        content: 'RUN FOR COUNTY TREASURER',
      });
      expect(kickerOf('runForNoIssue', theme)).toEqual({
        x: '66',
        content: 'RUN FOR COUNTY TREASURER',
      });
      expect(kickerOf('runForTitleNotDrawable', theme).content).toBe('RUN FOR COUNTY TREASURER');
      const long = kickerOf('runForLongTitle', theme);
      expect(long.x).toBe('148');
      expect(long.content.startsWith('RUN FOR FIXTURE REGIONAL WATER')).toBe(true);
      expect(long.content.endsWith('…')).toBe(true);
      // An ampersand is drawn as it is written: escaped once by the markup, and no more.
      expect(
        kickerOf('runForAmpersand', theme).content.startsWith('RUN FOR FIXTURE SOIL & WATER'),
      ).toBe(true);
      expect(markupOf(RUN_AGAINST_FIXTURES.runForAmpersand, theme)).not.toContain('&amp;amp;');
      expect(kickerOf('openSeatKeepsIssueKicker', theme)).toEqual({
        x: '148',
        content: 'PROPERTY TAXES',
      });
      expect(kickerOf('known', theme)).toEqual({ x: '148', content: 'PROPERTY TAXES' });
    }
  });

  it('the photo slot is off', () => {
    for (const name of FIXTURE_NAMES) {
      const data = RUN_AGAINST_FIXTURES[name];
      expect(modelOf(data).top.photoHref, name).toBeNull();
      for (const theme of THEMES) {
        expect(markupOf(data, theme), `${name} ${theme}`).not.toContain('<image');
      }
    }
  });

  it('the name is never in capitals', () => {
    const product = BRAND.displayName.toLowerCase();
    for (const name of FIXTURE_NAMES) {
      for (const theme of THEMES) {
        const markup = markupOf(RUN_AGAINST_FIXTURES[name], theme);
        expect(markup.toLowerCase().includes(product), `${name} ${theme}`).toBe(false);
      }
    }
  });
});

/** The portrait of the photo fixture, as the server hands a photo to a canvas. */
const PHOTO_DATA_URI =
  'data:image/jpeg;base64,' +
  readFileSync(new URL('../__fixtures__/photo.jpg', import.meta.url)).toString('base64');

type FeedFixtureName = keyof typeof FEED_RUN_AGAINST_FIXTURES;

const FEED_FIXTURE_NAMES = Object.keys(FEED_RUN_AGAINST_FIXTURES) as FeedFixtureName[];

/** The model of a feed fixture, built with the t it is drawn with and its own options. */
function feedModelOf(fixture: FeedRunAgainstFixture): RunAgainstModel {
  const t = fixture.drawLocale === 'pseudo' ? tPseudo : tEn;
  return buildRunAgainstModel(fixture.data, t, ctx, {
    stickerAllowed: fixture.stickerAllowed,
    photoHrefFor: fixture.photo ? () => PHOTO_DATA_URI : () => null,
  });
}

function feedRenderOf(fixture: FeedRunAgainstFixture): (colors: CanvasColors) => ReactElement {
  const { data } = fixture;
  const page: CanvasPage = {
    key: data.office.id,
    officeId: data.office.id,
    template: 'run_against',
    model: feedModelOf(fixture),
    alt: altText(data, fixture.drawLocale === 'pseudo' ? tPseudo : tEn, ctx),
  };
  return function render(colors) {
    return <CardCanvas page={page} colors={colors} width={SIZE.width} />;
  };
}

function feedMarkupOf(name: FeedFixtureName, theme: CardTheme): string {
  return renderToStaticMarkup(feedRenderOf(FEED_RUN_AGAINST_FIXTURES[name])(CARD_COLORS[theme]));
}

/** The lines of text a feed fixture's canvas draws, in the light theme. */
function feedLinesOf(name: FeedFixtureName): string[] {
  return textsOf(feedMarkupOf(name, 'light')).map((text) => text.content);
}

describe('feed item renders to PNG', () => {
  for (const name of FEED_FIXTURE_NAMES) {
    it(`${name} matches its golden files in both themes`, async () => {
      await expectCardGolden(
        `run-against.${name}`,
        feedRenderOf(FEED_RUN_AGAINST_FIXTURES[name]),
        SIZE,
      );
    });

    it(`${name} alt text matches its golden files`, () => {
      const { data } = FEED_RUN_AGAINST_FIXTURES[name];
      expectAltGolden(`run-against.${name}`, 'en', altText(data, tEn, ctx));
      expectAltGolden(`run-against.${name}`, 'pseudo', altText(data, tPseudo, ctx));
    });
  }
});

describe('feed item checks', () => {
  /** The sticker each fixture draws, in capitals; a fixture left out draws none. */
  const STICKERS: Partial<Record<FeedFixtureName, string>> = {
    stickerInHolderSlot: 'NOBODY RAN IN 2023',
    longestKickerAndSticker: 'WON BY 9,999 VOTES',
  };

  it('a sticker stands in the holder slot of the fixtures that have one, and of no other', () => {
    for (const name of FEED_FIXTURE_NAMES) {
      const model = feedModelOf(FEED_RUN_AGAINST_FIXTURES[name]);
      const placement = stickerPlacement(model);
      const expected = STICKERS[name];
      expect(placement?.text, name).toBe(expected);
      for (const theme of THEMES) {
        const markup = feedMarkupOf(name, theme);
        // One coral block a canvas at most: the sticker's pill, or the flag's, or none.
        const coral = markup.split(`fill="${CARD_COLORS[theme].highlight}"`).length - 1;
        const flagged = model.facts.some((fact) => fact.kind === 'figure' && fact.flag);
        expect(coral, `${name} ${theme}`).toBe(expected !== undefined || flagged ? 1 : 0);
        // Level: no element of a canvas is rotated.
        expect(markup, `${name} ${theme}`).not.toContain('rotate(');
      }
      const lines = feedLinesOf(name);
      if (expected === undefined) {
        expect(
          lines.filter((line) => line === model.top.sticker?.toLocaleUpperCase('en-US')),
        ).toEqual([]);
      } else {
        expect(lines, name).toContain(expected);
        // The sticker stands in place of the name.
        expect(lines, name).not.toContain(model.top.holder?.line1);
      }
    }
  });

  it('the flag wins the one coral block', () => {
    const model = feedModelOf(FEED_RUN_AGAINST_FIXTURES.unpaidFlagWins);
    // The card has a status and may draw it, and its deadline is five days out.
    expect(model.top.sticker).toBe('Open seat');
    expect(model.facts[1]).toMatchObject({ value: '5', flag: true });
    const lines = feedLinesOf('unpaidFlagWins');
    expect(lines).not.toContain('OPEN SEAT');
    // The status stays where it always is, as the plain holder line.
    expect(lines).toContain('Open seat');
    expect(lines).toContain('holder not running');
    expect(lines).toContain('$0');
  });

  it('a photo fills the slot in place of the drawing, with no sticker', () => {
    const model = feedModelOf(FEED_RUN_AGAINST_FIXTURES.photo);
    expect(model.top.photoHref).toBe(PHOTO_DATA_URI);
    // The card has a status its item may draw, and the photo keeps it off the canvas.
    expect(model.top.sticker).toBe('Nobody ran in 2023');
    for (const theme of THEMES) {
      const markup = feedMarkupOf('photo', theme);
      expect(markup.split('<image').length - 1, theme).toBe(1);
      expect(markup, theme).toContain('preserveAspectRatio="xMidYMid slice"');
      // The drawing's body is the one gradient a photo card does not declare.
      expect(markup.split('<linearGradient').length - 1, theme).toBe(1);
    }
    const lines = feedLinesOf('photo');
    expect(lines).toContain('Carol Wynn');
    expect(lines).not.toContain('NOBODY RAN IN 2023');
    // No other feed fixture draws a photo.
    for (const name of FEED_FIXTURE_NAMES) {
      if (name !== 'photo') {
        expect(feedMarkupOf(name, 'light'), name).not.toContain('<image');
      }
    }
  });

  it('each state reads as its fixture says', () => {
    expect(feedLinesOf('payUnknownFourLineTitle')).toEqual(
      expect.arrayContaining(['about', '2,100', 'votes to win', 'Pay', 'not known yet']),
    );
    expect(feedLinesOf('payUnknownFourLineTitle')).not.toContain('Carol Wynn');
    expect(feedLinesOf('perMeeting')).toEqual(
      expect.arrayContaining(['$100', 'per meeting · about 8 hours a week']),
    );
    expect(feedLinesOf('compactFigure')).toEqual(expect.arrayContaining(['about', '$2.5M']));
    expect(feedLinesOf('daysBig')).toEqual(
      expect.arrayContaining(['12', 'days to file · closes Fri, Nov 27']),
    );
    expect(feedLinesOf('filingClosed')).toEqual(
      expect.arrayContaining(['Filing has closed', 'closed', 'Filing']),
    );
    expect(feedLinesOf('noElection')).toEqual(
      expect.arrayContaining(['No election scheduled', 'none set', 'Next election']),
    );
    expect(feedLinesOf('noIssue')[0]).toBe('COUNTY OFFICE');
    expect(feedLinesOf('longestKickerAndSticker')[0]).toBe('CORPORATE SUBSIDIES');
    // The second holder line gives way to the figure tile; the name stays.
    expect(feedLinesOf('holderGivesWay')).toContain('Dana Okafor');
    expect(feedLinesOf('holderGivesWay')).not.toContain('holder since 2021');
  });

  it('at most three numbers', () => {
    for (const name of FEED_FIXTURE_NAMES) {
      for (const theme of THEMES) {
        expect(
          boldNumbers(feedMarkupOf(name, theme)).length,
          `${name} ${theme}`,
        ).toBeLessThanOrEqual(3);
      }
    }
  });

  it('no line leaves its slot', () => {
    for (const name of FEED_FIXTURE_NAMES) {
      // The pseudo-locale lengthens every catalog string past its budget by design.
      if (name === 'pseudoLocale') {
        continue;
      }
      const fixture = FEED_RUN_AGAINST_FIXTURES[name];
      expect(
        runAgainstFitProblems(feedModelOf(fixture), {
          kickerHoldsData: runForApplies(fixture.data),
        }),
        name,
      ).toEqual([]);
    }
  });
});

describe('the depth cases of the canvas', () => {
  const DEPTH_CASES: readonly {
    name: string;
    data: RunAgainstData;
    themes: readonly CardTheme[];
  }[] = [
    { name: 'holderParty', data: runAgainstHolderParty, themes: ['light', 'dark'] },
    { name: 'payUpTo', data: runAgainstPayUpTo, themes: ['light'] },
    { name: 'president', data: runAgainstPresident, themes: ['light'] },
  ];

  for (const { name, data, themes } of DEPTH_CASES) {
    it(`${name} matches its golden markup`, () => {
      for (const theme of themes) {
        const file = `run-against.${name}.${theme}.svg`;
        const svg = markupOf(data, theme);
        expect(svg, file).toBe(goldenText(file, svg));
      }
    });
  }

  it('up to stands before the maximum, where the estimate word stands', () => {
    const texts = textsOf(markupOf(runAgainstPayUpTo, 'light')).map((text) => text.content);
    expect(texts).toContain('up to');
    expect(texts.indexOf('up to') + 1).toBe(texts.indexOf('$12,000'));
    expect(boldNumbers(markupOf(runAgainstPayUpTo, 'light'))).toContain('$12,000');
    expect(texts).not.toContain('about $12,000');
  });

  it('no depth case draws a line cut', () => {
    for (const { name, data } of DEPTH_CASES) {
      expect(
        runAgainstFitProblems(modelOf(data), { kickerHoldsData: runForApplies(data) }),
        name,
      ).toEqual([]);
      for (const text of textsOf(markupOf(data, 'light'))) {
        expect(text.content.endsWith('…'), `${name}: ${text.content}`).toBe(false);
      }
    }
  });
});
