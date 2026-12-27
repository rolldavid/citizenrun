import { readFileSync } from 'node:fs';
import type { SharedThing, TFunction } from '@citizenrun/shared';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { SHARED_CARD_FIXTURES, SHARED_CTX } from './testing/shared-fixtures.ts';
import type { SharedFixtureName } from './testing/shared-fixtures.ts';
import { CANVAS } from '../canvas.ts';
import type { CanvasColors, CardTheme } from '../colors.ts';
import { setStrictGlyphs } from '../layout-text.ts';
import {
  APP_PICTURES,
  buildSharedCard,
  buildSharedRow,
  sharedCardAlt,
} from '../model/shared-card.ts';
import type { SharedCardModel } from '../model/shared-card.ts';
import { SharedCardCanvas } from '../templates/shared-card.tsx';
import { layoutSharedPoster } from '../templates/shared-poster.tsx';
import { layoutSharedPerson, layoutSharedStatement } from '../templates/shared-statement.tsx';
import { SharedThumbnailCanvas } from '../templates/shared-thumbnail.tsx';
import {
  CARD_COLORS,
  cardT,
  expectAltGolden,
  expectCardGolden,
  plainCanvasProblems,
  ruleProblems,
  scanTags,
} from './testing/golden.ts';

// TEST-card-render for CARD-shared: the card of a shared thing, its tile, its row and its words.

const NAMES = Object.keys(SHARED_CARD_FIXTURES) as SharedFixtureName[];
const THEMES: readonly CardTheme[] = ['light', 'dark'];
const CARD = { width: 360, height: 450 };
const TILE = { width: 270, height: 338 };
/** One of each family and each edge; the checks below read every fixture. */
const DRAWN: readonly SharedFixtureName[] = [
  'officeOpen',
  'officeSoon',
  'officeLong',
  'officePay',
  'officeGone',
  'resultDistrict',
  'resultChanged',
  'resultRetention',
  'personHolds',
  'personLong',
  'voteYes',
  'voteMotionLong',
  'voteUnderReview',
  'moneyRaised',
];
const TILES: readonly SharedFixtureName[] = [
  'officeOpen',
  'personLong',
  'voteYes',
  'moneyRaised',
  'resultChanged',
  'resultDistrict',
];
const PHOTO = `data:image/jpeg;base64,${readFileSync(
  new URL('../__fixtures__/photo.jpg', import.meta.url),
).toString('base64')}`;
const WITH_PHOTO = { photoHrefFor: () => PHOTO };

let tEn: TFunction;
let tPseudo: TFunction;

beforeAll(async () => {
  setStrictGlyphs(true);
  tEn = await cardT('en');
  tPseudo = await cardT('pseudo');
});

function sharedOf(name: SharedFixtureName): SharedThing {
  return SHARED_CARD_FIXTURES[name];
}

function modelOf(name: SharedFixtureName, t: TFunction = tEn): SharedCardModel {
  return buildSharedCard(sharedOf(name), t, SHARED_CTX, WITH_PHOTO);
}

function cardOf(model: SharedCardModel): (colors: CanvasColors) => ReactElement {
  return function render(colors) {
    return <SharedCardCanvas model={model} colors={colors} width={CARD.width} />;
  };
}

function tileOf(model: SharedCardModel): (colors: CanvasColors) => ReactElement {
  return function render(colors) {
    return <SharedThumbnailCanvas model={model} colors={colors} width={TILE.width} />;
  };
}

/** The words a card draws, line after line. */
function wordsOf(markup: string): string {
  return [...markup.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map((match) => match[1]).join(' ');
}

describe('the card of a shared thing renders to PNG', () => {
  for (const name of DRAWN) {
    it(`${name} matches its golden files in both themes`, async () => {
      await expectCardGolden(`thing-card.${name}`, cardOf(modelOf(name)), CARD);
    });
  }
  for (const name of TILES) {
    it(`${name} matches its golden tile in both themes`, async () => {
      await expectCardGolden(`thing-tile.${name}`, tileOf(modelOf(name)), TILE);
    });
  }
});

describe('the words of a shared thing', () => {
  it('every description matches its golden file', () => {
    const said = (t: TFunction): string =>
      NAMES.map((name) => `${name}: ${sharedCardAlt(sharedOf(name), t, SHARED_CTX)}`).join('\n');
    expectAltGolden('thing-card.all', 'en', said(tEn));
    expectAltGolden('thing-card.all', 'pseudo', said(tPseudo));
  });

  it('every row says what is shared, and who or where', () => {
    const rowOf = (name: SharedFixtureName) => buildSharedRow(sharedOf(name), tEn, SHARED_CTX);
    expect(rowOf('officeOpen')).toMatchObject({
      title: 'Treasurer',
      line: 'Fixture County, ZZ · Filing closes Mar 5',
      picture: { kind: 'office', officeTypeId: 'county-treasurer' },
    });
    expect(rowOf('voteYes')).toMatchObject({
      title: 'Voted yes on SB 12',
      line: 'Fixture Holder · State Senator, District 12',
      picture: { kind: 'person', name: 'Fixture Holder' },
    });
    expect(rowOf('voteMotionLong').title).toBe('Voted yes on a motion');
    expect(rowOf('moneyRaised').title).toBe('$48,200 raised');
    expect(rowOf('resultWon').title).toBe('Won by 312 votes');
    expect(rowOf('voteUnderReview')).toEqual({
      title: 'Fixture Holder',
      line: 'This is being checked.',
      picture: null,
    });
    expect(rowOf('voteGone')).toEqual({
      title: 'No longer in the public record we hold.',
      line: null,
      picture: null,
    });
  });
});

describe('shared card checks', () => {
  it('draws on the plain canvas, with no ruled line, in both themes', () => {
    for (const name of NAMES) {
      for (const theme of THEMES) {
        const colors = CARD_COLORS[theme];
        for (const draw of [cardOf(modelOf(name)), tileOf(modelOf(name))]) {
          const markup = renderToStaticMarkup(draw(colors));
          expect(plainCanvasProblems(markup, colors, false), `${name} ${theme}`).toEqual([]);
          expect(ruleProblems(markup), `${name} ${theme}`).toEqual([]);
        }
      }
    }
  });

  it('nothing on a card is smaller than its least type, and nothing on a tile smaller than a cell shows', () => {
    const smallest = (markup: string): number =>
      Math.min(
        ...scanTags(markup)
          .filter((tag) => tag.name === 'text')
          .map((tag) => Number(tag.attributes.get('font-size'))),
      );
    for (const name of NAMES) {
      const card = renderToStaticMarkup(cardOf(modelOf(name))(CARD_COLORS.light));
      const tile = renderToStaticMarkup(tileOf(modelOf(name))(CARD_COLORS.light));
      expect(smallest(card), name).toBeGreaterThanOrEqual(CANVAS.type.small);
      expect(smallest(tile), name).toBeGreaterThanOrEqual(CANVAS.type.shared.thumbLine);
    }
  });

  it('keeps its words apart in English and in a language 40% longer', () => {
    for (const t of [tEn, tPseudo]) {
      for (const name of NAMES) {
        const model = modelOf(name, t);
        if (model.kind === 'statement') {
          const { title, lines, byline, foot, art } = layoutSharedStatement(model);
          const last = lines.at(-1)?.baseline ?? title.foot;
          expect(last, name).toBeLessThan(byline.top);
          expect(byline.lines.at(-1)?.baseline ?? 0, name).toBeLessThan(
            (foot[0]?.baseline ?? CANVAS.height) - CANVAS.type.small,
          );
          if (art !== null) expect(art.y, name).toBeGreaterThan(last);
        }
        if (model.kind === 'person') {
          const { lines, foot, art } = layoutSharedPerson(model);
          const last = lines.at(-1)?.baseline ?? 0;
          expect(last, name).toBeLessThan((foot[0]?.baseline ?? CANVAS.height) - CANVAS.type.small);
          if (art !== null) expect(art.y, name).toBeGreaterThan(last);
        }
        if (model.kind === 'poster') {
          const { title, second, words, picture } = layoutSharedPoster(model);
          const over = second.at(-1)?.baseline ?? title.lines.at(-1)?.baseline ?? 0;
          expect(picture.y, name).toBeGreaterThan(over);
          expect(
            (words[0]?.baseline ?? CANVAS.height) - (words[0]?.size ?? 0),
            name,
          ).toBeGreaterThan(over);
        }
      }
    }
  });

  it('a yes and a no are drawn alike', () => {
    const yes = sharedOf('voteYes');
    if (yes.type !== 'vote' || yes.statement === null || yes.details === null) {
      throw new Error('the fixture is not a vote');
    }
    const no: SharedThing = {
      ...yes,
      statement: { template: 'share.vote', values: { ...yes.statement.values, option: 'no' } },
      details: { ...yes.details, vote: { ...yes.details.vote, option: 'no' } },
    } as SharedThing;
    const paints = (shared: SharedThing): (string | undefined)[] =>
      scanTags(
        renderToStaticMarkup(
          cardOf(buildSharedCard(shared, tEn, SHARED_CTX, WITH_PHOTO))(CARD_COLORS.light),
        ),
      )
        .filter((tag) => tag.name === 'text')
        .map((tag) => tag.attributes.get('fill'));
    expect(paints(no)).toEqual(paints(yes));
  });

  it('a vote on a motion never reads as a vote on the measure', () => {
    const words = wordsOf(
      renderToStaticMarkup(cardOf(modelOf('voteMotionLong'))(CARD_COLORS.light)),
    );
    expect(words).toContain('a motion');
    expect(words).toContain('A yes vote stopped this measure.');
    expect(words).not.toMatch(/Voted yes on Ordinance/u);
  });

  it('credits a picture it draws, and names no credit beside initials', () => {
    const credit = 'Photo: Fixture State Photo Office';
    const none = buildSharedCard(sharedOf('personHolds'), tEn, SHARED_CTX, {
      photoHrefFor: () => null,
    });
    expect(modelOf('personHolds').sources).toContain(credit);
    expect(none.sources).not.toContain(credit);
    expect(renderToStaticMarkup(cardOf(none)(CARD_COLORS.light))).not.toContain('<image');
    const app = buildSharedCard(sharedOf('personHolds'), tEn, SHARED_CTX, APP_PICTURES);
    expect(renderToStaticMarkup(cardOf(app)(CARD_COLORS.light))).toContain(
      'https://example.test/people/fixture-holder/320.jpg',
    );
  });

  it('a filing deadline carries the caution line, and a held share carries nothing of the fact', () => {
    for (const name of ['officeOpen', 'officeLong', 'officeSoon'] as const) {
      expect(modelOf(name).sources, name).toContain(tEn('common:confirmBeforeFiling'));
    }
    const held = wordsOf(
      renderToStaticMarkup(cardOf(modelOf('voteUnderReview'))(CARD_COLORS.light)),
    );
    expect(held).not.toContain('SB 12');
    expect(held).toContain('This is being checked.');
  });

  it('says that a result is not final, on the card and in a cell', () => {
    for (const draw of [cardOf, tileOf]) {
      const words = wordsOf(
        renderToStaticMarkup(draw(modelOf('resultChanged'))(CARD_COLORS.light)),
      );
      expect(words).toMatch(/unofficial result/iu);
    }
  });
});
