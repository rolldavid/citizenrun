import { readFileSync } from 'node:fs';
import { assertNever, BRAND, createI18n, formatDate } from '@citizenrun/shared';
import type { TFunction } from '@citizenrun/shared';
import { createElement } from 'react';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { DEADLINE_FIXTURES } from '../__fixtures__/deadline.fixtures.ts';
import { HEADLINE_FIXTURES } from '../__fixtures__/headline.fixtures.ts';
import { FEED_RUN_AGAINST_FIXTURES, FIXTURE_CTX } from '../__fixtures__/office.fixtures.ts';
import { POSTER_FIXTURES } from '../__fixtures__/poster.fixtures.ts';
import { SHARE_FIXTURES } from '../__fixtures__/share.fixtures.ts';
import { KIND_THUMBNAIL_FIXTURES } from '../__fixtures__/thumbnail.fixtures.ts';
import type { CanvasColors, CardTheme } from '../colors.ts';
import type { CanvasPage } from '../feed.ts';
import { setStrictGlyphs } from '../layout-text.ts';
import { buildConfirmDistrictsModel } from '../model/confirm-districts.ts';
import { buildDeadlineModel } from '../model/deadline.ts';
import type { HeadlineModel } from '../model/headline-parts.ts';
import { buildSpotlightTitleModel } from '../model/issue-spotlight.ts';
import { buildStoryModel } from '../model/nationwide-story.ts';
import { buildNewFilingModel } from '../model/new-filing.ts';
import { runForApplies } from '../model/office-text.ts';
import { buildPaidTitleModel } from '../model/paid-offices.ts';
import type { BigNumberModel, FactModel } from '../model/region-models.ts';
import { buildResultsModel } from '../model/results.ts';
import { altText, buildRunAgainstModel } from '../model/run-against.ts';
import type { RunAgainstModel } from '../model/run-against.ts';
import { buildSetLocationModel } from '../model/set-location.ts';
import { buildShareModel } from '../model/share.ts';
import { buildSleeperModel } from '../model/sleeper-win.ts';
import type { ThumbModel } from '../model/thumbnail.ts';
import {
  buildDeadlineThumb,
  buildPosterThumb,
  buildStatementThumb,
  buildStoryThumb,
  buildTitleThumb,
} from '../model/thumbnail-kinds.ts';
import { runAgainstFitProblems } from '../regions/fit.ts';
import { CardCanvas } from '../templates/card-canvas.tsx';
import { DeadlineCanvas } from '../templates/deadline.tsx';
import { HeadlineCanvas } from '../templates/headline.tsx';
import { PosterCanvas } from '../templates/poster.tsx';
import { ShareCanvas } from '../templates/share.tsx';
import { KindThumbnailCanvas } from '../templates/thumbnail-kinds.tsx';
import { CARD_COLORS, cardT } from './testing/golden.ts';

// CARD-tests over the feed and share fixtures: the checks every canvas keeps, run over the feed's
// run-against canvases, the posters, the deadlines, the headline cards, the thumbnails of the other
// kinds and the share image, each built and drawn as its golden test draws it.

const ctx = FIXTURE_CTX;
const BOTH: readonly CardTheme[] = ['light', 'dark'];
const CARD_SIZE = { width: 540, height: 675 };
const SHARE_SIZE = { width: 1080, height: 1350 };
const PHOTO_DATA_URI =
  'data:image/jpeg;base64,' +
  readFileSync(new URL('../__fixtures__/photo.jpg', import.meta.url)).toString('base64');

type Fixture = {
  name: string;
  themes: readonly CardTheme[];
  /** The pseudo-locale fixture, drawn with the pseudo-locale's strings. */
  pseudo: boolean;
  /** The data the canvas was built from: what it may cut is one of its strings. */
  data: unknown;
  /** The model of a run-against canvas, with whether its kicker names the office. */
  runAgainst: { model: RunAgainstModel; kickerHoldsData: boolean } | null;
  render: (colors: CanvasColors) => ReactElement;
};

let tEn: TFunction;
let tPseudo: TFunction;
let fixtures: Fixture[];

function headlineOf(name: keyof typeof HEADLINE_FIXTURES, t: TFunction): HeadlineModel | null {
  const F = HEADLINE_FIXTURES;
  switch (name) {
    case 'spotlightTitle':
      return buildSpotlightTitleModel(F[name], t, ctx);
    case 'paidTitle':
      return buildPaidTitleModel(F[name], t, ctx);
    case 'newFiling':
    case 'newFilingLongOffice':
      return buildNewFilingModel(F[name], t, ctx);
    case 'story':
    case 'storyWithFacts':
      return buildStoryModel(F[name], t, ctx);
    case 'setLocation':
      return buildSetLocationModel(t);
    case 'confirmDistricts':
      return buildConfirmDistrictsModel(t);
    default:
      return assertNever(name);
  }
}

function kindThumbOf(name: keyof typeof KIND_THUMBNAIL_FIXTURES, t: TFunction): ThumbModel | null {
  const K = KIND_THUMBNAIL_FIXTURES;
  switch (name) {
    case 'poster':
      return buildPosterThumb(K.poster, t, ctx);
    case 'deadline':
      return buildDeadlineThumb(K.deadline, t, ctx);
    case 'titlePage':
      return buildTitleThumb(K.titlePage, t, ctx);
    case 'statement':
      return buildStatementThumb(K.statement, t, ctx);
    case 'storyStatement':
      return buildStoryThumb(K.storyStatement, t, ctx);
    default:
      return assertNever(name);
  }
}

function present<T>(value: T | null, name: string): T {
  if (value === null) {
    throw new Error(`${name} has no canvas`);
  }
  return value;
}

function entriesOf<K extends string, V>(record: Readonly<Record<K, V>>): [K, V][] {
  return Object.entries(record) as [K, V][]; // the keys of a fixture record are its own names
}

/** Every feed and share fixture, built and drawn as its golden test builds and draws it. */
function feedAndShareFixtures(): Fixture[] {
  const list: Fixture[] = [];
  for (const [name, fixture] of entriesOf(FEED_RUN_AGAINST_FIXTURES)) {
    const t = fixture.drawLocale === 'pseudo' ? tPseudo : tEn;
    const model = buildRunAgainstModel(fixture.data, t, ctx, {
      stickerAllowed: fixture.stickerAllowed,
      photoHrefFor: fixture.photo ? () => PHOTO_DATA_URI : () => null,
    });
    const page: CanvasPage = {
      key: fixture.data.office.id,
      officeId: fixture.data.office.id,
      template: 'run_against',
      model,
      alt: altText(fixture.data, t, ctx),
    };
    list.push({
      name: `run-against.${name}`,
      themes: BOTH,
      pseudo: fixture.drawLocale === 'pseudo',
      data: fixture.data,
      runAgainst: { model, kickerHoldsData: runForApplies(fixture.data) },
      render: (colors) => createElement(CardCanvas, { page, colors, width: CARD_SIZE.width }),
    });
  }
  for (const [name, fixture] of entriesOf(POSTER_FIXTURES)) {
    const model =
      fixture.kind === 'sleeper_win'
        ? buildSleeperModel(fixture.data, tEn, ctx)
        : buildResultsModel(fixture.data, tEn, ctx);
    list.push({
      name: `poster.${name}`,
      themes: BOTH,
      pseudo: false,
      data: fixture.data,
      runAgainst: null,
      render: (colors) => createElement(PosterCanvas, { model, colors, width: CARD_SIZE.width }),
    });
  }
  for (const [name, data] of entriesOf(DEADLINE_FIXTURES)) {
    const model = present(buildDeadlineModel(data, tEn, ctx), name);
    list.push({
      name: `deadline.${name}`,
      themes: BOTH,
      pseudo: false,
      data,
      runAgainst: null,
      render: (colors) => createElement(DeadlineCanvas, { model, colors, width: CARD_SIZE.width }),
    });
  }
  for (const [name, data] of entriesOf(HEADLINE_FIXTURES)) {
    const model = present(headlineOf(name, tEn), name);
    list.push({
      name: `headline.${name}`,
      themes: BOTH,
      pseudo: false,
      data,
      runAgainst: null,
      render: (colors) => createElement(HeadlineCanvas, { model, colors, width: CARD_SIZE.width }),
    });
  }
  for (const [name, data] of entriesOf(KIND_THUMBNAIL_FIXTURES)) {
    const model = present(kindThumbOf(name, tEn), name);
    list.push({
      name: `thumbnail.${name}`,
      themes: BOTH,
      pseudo: false,
      data,
      runAgainst: null,
      render: (colors) =>
        createElement(KindThumbnailCanvas, { model, colors, width: CARD_SIZE.width }),
    });
  }
  for (const [name, fixture] of entriesOf(SHARE_FIXTURES)) {
    const model = buildShareModel(fixture.data, tEn, ctx, {
      photoDataUri: null,
      link: fixture.link,
      brand: { displayName: BRAND.displayName, slug: BRAND.slug },
    });
    list.push({
      name: `share.${name}`,
      // The short-link fixture is drawn in the light theme only, as its golden is.
      themes: name === 'share' ? BOTH : ['light'],
      pseudo: false,
      data: fixture,
      runAgainst: null,
      render: (colors) => createElement(ShareCanvas, { model, colors, width: SHARE_SIZE.width }),
    });
  }
  return list;
}

beforeAll(async () => {
  setStrictGlyphs(true);
  tEn = await cardT('en');
  tPseudo = await cardT('pseudo');
  fixtures = feedAndShareFixtures();
});

const TEXT_ELEMENT = /<text\b([^>]*)>([^<]*)<\/text>/g;

type DrawnText = { weight: string; content: string };

/** Each `<text>` element of the markup: its weight and its decoded content. */
function textsOf(markup: string): DrawnText[] {
  return [...markup.matchAll(TEXT_ELEMENT)].map((match) => ({
    weight: /font-weight="(\d+)"/.exec(match[1] ?? '')?.[1] ?? '',
    content: (match[2] ?? '')
      .replaceAll('&quot;', '"')
      .replaceAll('&#x27;', "'")
      .replaceAll('&lt;', '<')
      .replaceAll('&gt;', '>')
      .replaceAll('&amp;', '&'),
  }));
}

function markupOf(fixture: Fixture, theme: CardTheme): string {
  return renderToStaticMarkup(fixture.render(CARD_COLORS[theme]));
}

/** Every string of a fixture's data, and each place as a canvas writes it: `<name>, <state>`. */
function dataStrings(data: unknown): string[] {
  const found: string[] = [];
  const visit = (node: unknown): void => {
    if (typeof node === 'string') {
      found.push(node);
      return;
    }
    if (Array.isArray(node)) {
      node.forEach(visit);
      return;
    }
    if (typeof node === 'object' && node !== null) {
      const record = node as Record<string, unknown>; // a plain object of fixture data
      const { name, state } = record;
      if (typeof name === 'string' && typeof state === 'string') {
        found.push(`${name}, ${state}`);
      }
      Object.values(record).forEach(visit);
    }
  };
  visit(data);
  return found;
}

/** The calendar dates of a fixture's data, as `YYYY-MM-DD`. */
function dataDates(data: unknown): string[] {
  return dataStrings(data).filter((value) => /^\d{4}-\d{2}-\d{2}$/.test(value));
}

const DAY_COUNT = /\bdays? (?:left )?to file\b/i;

/** The texts that show a count of days: a heavy figure beside a days label or caption. */
function dayCounts(texts: readonly DrawnText[]): string[] {
  const counts: string[] = [];
  texts.forEach((text, index) => {
    if (text.weight !== '800' || !/\d/.test(text.content)) {
      return;
    }
    const before = texts[index - 1]?.content ?? '';
    const after = texts[index + 1]?.content ?? '';
    if (DAY_COUNT.test(before) || DAY_COUNT.test(after)) {
      counts.push(text.content);
    }
  });
  return counts;
}

type Field = string;

/** The field a run-against fact names by its label. */
function factField(fact: FactModel): Field {
  const byLabel: Readonly<Record<string, Field>> = {
    [tEn('cards:fact.pay')]: 'pay',
    [tEn('cards:fact.votesToWin')]: 'votes',
    [tEn('cards:fact.daysToFile_one')]: 'days',
    [tEn('cards:fact.daysToFile_other')]: 'days',
    [tEn('cards:fact.filing')]: 'days',
    [tEn('cards:fact.nextElection')]: 'days',
  };
  return byLabel[fact.label] ?? fact.label;
}

/** The field the big number names: pay when it is the unknown form, else the field of its caption. */
function bigField(big: BigNumberModel): Field {
  if (big.kind === 'unknown') {
    return 'pay';
  }
  const run = createI18n().getResourceBundle('en', 'cards') as { run: Record<string, string> };
  const captions = Object.entries(run.run).filter(([key]) => key.startsWith('caption'));
  for (const [key, value] of captions) {
    const parts = value
      .split(/\{\{[^}]*\}\}/)
      .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    if (new RegExp(`^${parts.join('.+')}$`).test(big.caption)) {
      if (key === 'captionVotes') {
        return 'votes';
      }
      return key.startsWith('captionDays') ? 'days' : 'pay';
    }
  }
  return big.caption;
}

describe('the feed and share fixtures', () => {
  it('cover every fixture of the feed canvases, the posters, the deadlines, the headlines, the thumbnails and the share image', () => {
    const count = (prefix: string): number =>
      fixtures.filter((fixture) => fixture.name.startsWith(prefix)).length;
    expect(count('run-against.')).toBe(14);
    expect(count('poster.')).toBe(7);
    expect(count('deadline.')).toBe(5);
    expect(count('headline.')).toBe(8);
    expect(count('thumbnail.')).toBe(5);
    expect(count('share.')).toBe(2);
  });

  it('at most three numbers', () => {
    for (const fixture of fixtures) {
      for (const theme of fixture.themes) {
        const numbers = textsOf(markupOf(fixture, theme)).filter(
          (text) => text.weight === '800' && /\d/.test(text.content),
        );
        expect(numbers.length, `${fixture.name} ${theme}`).toBeLessThanOrEqual(3);
      }
    }
  });

  it('unknown is said once', () => {
    const unknown = tEn('common:notKnownYet').toLowerCase();
    let checked = 0;
    for (const fixture of fixtures) {
      // The pseudo-locale's lengthened strings are judged by eye.
      if (fixture.pseudo) {
        continue;
      }
      if (fixture.runAgainst !== null) {
        const { model } = fixture.runAgainst;
        const [first, second] = model.facts.map(factField);
        expect(first, fixture.name).not.toBe(second);
        expect([first, second], fixture.name).not.toContain(bigField(model.big));
      }
      for (const theme of fixture.themes) {
        const texts = textsOf(markupOf(fixture, theme));
        // The field of each unknown phrase is the label drawn just before it.
        const fields = texts.flatMap((text, index) =>
          text.content.toLowerCase() === unknown
            ? [(texts[index - 1]?.content ?? '').toLowerCase()]
            : [],
        );
        expect(new Set(fields).size, `${fixture.name} ${theme}: ${fields.join(', ')}`).toBe(
          fields.length,
        );
        checked += fields.length;
      }
    }
    expect(checked).toBeGreaterThan(0);
  });

  it('a day count has its date', () => {
    let counted = 0;
    for (const fixture of fixtures) {
      const dates = dataDates(fixture.data).flatMap((date) => [
        formatDate(date, 'en', 'weekdayShort'),
        formatDate(date, 'en', 'medium'),
      ]);
      for (const theme of fixture.themes) {
        const texts = textsOf(markupOf(fixture, theme));
        if (dayCounts(texts).length === 0) {
          continue;
        }
        const drawn = texts.map((text) => text.content).join('\n');
        expect(
          dates.some((date) => drawn.includes(date)),
          `${fixture.name} ${theme} counts days without the closing date`,
        ).toBe(true);
        counted += 1;
      }
    }
    expect(counted).toBeGreaterThan(0);
  });

  it('the name is never in capitals', () => {
    const product = BRAND.displayName.toLowerCase();
    for (const fixture of fixtures) {
      for (const theme of fixture.themes) {
        expect(
          markupOf(fixture, theme).toLowerCase().includes(product),
          `${fixture.name} ${theme}`,
        ).toBe(false);
      }
    }
  });

  it('no line leaves its slot', () => {
    for (const fixture of fixtures) {
      // The pseudo-locale's lengthened strings exceed the budgets by design and are judged by eye.
      if (fixture.pseudo) {
        continue;
      }
      if (fixture.runAgainst !== null) {
        expect(
          runAgainstFitProblems(fixture.runAgainst.model, {
            kickerHoldsData: fixture.runAgainst.kickerHoldsData,
          }),
          fixture.name,
        ).toEqual([]);
        continue;
      }
      const strings = dataStrings(fixture.data).map((value) => value.toLowerCase());
      for (const theme of fixture.themes) {
        for (const text of textsOf(markupOf(fixture, theme))) {
          if (!text.content.endsWith('…')) {
            continue;
          }
          // A cut line is part of a data string: a title, a place, a district or a name.
          const kept = text.content.slice(0, -1).trim().toLowerCase();
          expect(
            kept !== '' && strings.some((value) => value.includes(kept)),
            `${fixture.name} ${theme} cuts "${text.content}", which is no data string`,
          ).toBe(true);
        }
      }
    }
  });

  it('the cut check refuses a cut catalog string', () => {
    const strings = dataStrings(DEADLINE_FIXTURES.twelveDays).map((value) => value.toLowerCase());
    const catalogCut = tEn('cards:caution.shared').slice(0, 12).toLowerCase();
    expect(strings.some((value) => value.includes(catalogCut))).toBe(false);
    const titleCut = DEADLINE_FIXTURES.twelveDays.office.title.slice(0, 8).toLowerCase();
    expect(strings.some((value) => value.includes(titleCut))).toBe(true);
  });
});
