import { readFileSync } from 'node:fs';
import type { SharedThing, ShareStatement, TFunction } from '@citizenrun/shared';
import type { ReactElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { officeClosingOn, SHARED_CARD_FIXTURES, SHARED_CTX } from './testing/shared-fixtures.ts';
import type { SharedFixtureName } from './testing/shared-fixtures.ts';
import { CANVAS, CAP_HEIGHT } from '../canvas.ts';
import type { CanvasColors, CardTheme } from '../colors.ts';
import { measureText, setStrictGlyphs } from '../layout-text.ts';
import type { FontFace } from '../primitives/types.ts';
import {
  APP_PICTURES,
  buildSharedCard,
  buildSharedRow,
  sharedCardAlt,
  sharedSentence,
} from '../model/shared-card.ts';
import type { SharedCardModel } from '../model/shared-card.ts';
import { shareSentence } from '../model/shared-words.ts';
import { SharedCardCanvas } from '../templates/shared-card.tsx';
import { layoutSharedPoster } from '../templates/shared-poster.tsx';
import { layoutSharedPerson } from '../templates/shared-person.tsx';
import { layoutSharedStatement } from '../templates/shared-statement.tsx';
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
  'officeFar',
  'officeLong',
  'officePay',
  'officeGone',
  'resultWon',
  'resultChanged',
  'resultRetention',
  'resultSeat',
  'personHolds',
  'personLong',
  'voteYes',
  'voteIssue',
  'voteFormer',
  'voteCandidate',
  'voteNoBody',
  'voteMotionLong',
  'voteUnderReview',
  'personThin',
  'moneyRaised',
  'moneyOtherOffice',
  'moneyLong',
  'moneyZero',
];
const TILES: readonly SharedFixtureName[] = [
  'officeOpen',
  'personLong',
  'voteYes',
  'voteFormer',
  'moneyRaised',
  'moneyLong',
  'resultChanged',
  'resultWon',
  'resultSeat',
];
/** The tile of a grid of squares, which leaves out what the taller one has room for. */
const SQUARE = { width: 270, height: 270 };
const SQUARES: readonly SharedFixtureName[] = [
  'officeOpen',
  'personLong',
  'voteYes',
  'voteCandidate',
  'moneyLong',
  'resultChanged',
  'voteUnderReview',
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

function squareOf(model: SharedCardModel): (colors: CanvasColors) => ReactElement {
  return function render(colors) {
    return <SharedThumbnailCanvas model={model} colors={colors} width={SQUARE.width} square />;
  };
}

/** The words a card draws, line after line. */
function wordsOf(markup: string): string {
  return [...markup.matchAll(/<text\b[^>]*>([^<]*)<\/text>/g)].map((match) => match[1]).join(' ');
}

/** The lines that run into the drawing. */
function overArt(
  art: { x: number; y: number; size: number },
  lines: readonly { text: string; baseline: number; size: number; face: FontFace }[],
): string[] {
  const { x: left, y: top } = art;
  return lines
    .filter(
      ({ text, size, face, baseline }) =>
        baseline > top && CANVAS.margin + measureText(text, { face, size }) > left,
    )
    .map((line) => line.text);
}

function channels(color: string): number[] {
  return [1, 3, 5].map((at) => parseInt(color.slice(at, at + 2), 16));
}

function mixed(under: string, over: string, alpha: number): string {
  const top = channels(over);
  return `#${channels(under)
    .map((value, index) => Math.round(value * (1 - alpha) + (top[index] ?? 0) * alpha))
    .map((value) => value.toString(16).padStart(2, '0'))
    .join('')}`;
}

function luminance(color: string): number {
  const [r = 0, g = 0, b = 0] = channels(color).map((value) => {
    const share = value / 255;
    return share <= 0.04045 ? share / 12.92 : ((share + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [low = 0, high = 0] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (high + 0.05) / (low + 0.05);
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
  for (const name of SQUARES) {
    it(`${name} matches its golden square in both themes`, async () => {
      await expectCardGolden(`thing-square.${name}`, squareOf(modelOf(name)), SQUARE);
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

  it('counts the days to a deadline up to ninety, and past them leads with the day alone', () => {
    const linesOf = (date: string): string[] => {
      const model = buildSharedCard(officeClosingOn(date), tEn, SHARED_CTX, WITH_PHOTO);
      return 'lines' in model ? model.lines.map((line) => line.text) : [];
    };
    expect(linesOf('2027-04-15')).toEqual(['Filing closes in 90 days', 'Thu, Apr 15']);
    expect(linesOf('2027-04-16')).toEqual(['Filing closes Apr 16, 2027']);
    expect(linesOf('2028-01-14')).toEqual(['Filing closes Jan 14, 2028']);
    // The last day is said, not counted, and in its words what nobody knows of it.
    const last = buildSharedCard(officeClosingOn('2027-01-15'), tEn, SHARED_CTX, WITH_PHOTO);
    expect(last).toMatchObject({
      kicker: 'Filing closes today',
      lines: [{ text: 'Fri, Jan 15, hour not known' }],
      soon: true,
    });
    // In a row the year is said where it is another one.
    const row = (date: string) => buildSharedRow(officeClosingOn(date), tEn, SHARED_CTX).lines[1];
    expect(row('2027-12-17')).toBe('Filing closes Dec 17');
    expect(row('2028-01-14')).toBe('Filing closes Jan 14, 2028');
  });

  it('counts no days while filing is not known to be open', () => {
    const cardOf = (filing: Parameters<typeof officeClosingOn>[1]) => {
      const model = buildSharedCard(
        officeClosingOn('2027-01-20', filing),
        tEn,
        SHARED_CTX,
        WITH_PHOTO,
      );
      if (model.kind !== 'poster') throw new Error('An office is drawn as a poster.');
      return { soon: model.soon, lines: model.lines.map((line) => line.text) };
    };
    expect(cardOf({ filingStatus: 'open' }).soon).toBe(true);
    expect(cardOf({ filingStatus: 'not_open_yet', filingOpens: '2027-01-18' })).toEqual({
      soon: false,
      lines: ['Filing opens Jan 18, 2027', 'Filing closes Jan 20, 2027'],
    });
    expect(cardOf({ filingStatus: 'opens_not_known' })).toEqual({
      soon: false,
      lines: ['Filing closes Jan 20, 2027'],
    });
  });

  it('every row says what is shared, and who or where', () => {
    const rowOf = (name: SharedFixtureName) => buildSharedRow(sharedOf(name), tEn, SHARED_CTX);
    expect(rowOf('officeOpen')).toMatchObject({
      title: 'Treasurer',
      lines: ['Fixture County, ZZ', 'Filing closes Mar 5'],
      picture: { kind: 'office', officeTypeId: 'county-treasurer' },
    });
    expect(rowOf('voteYes')).toMatchObject({
      title: 'Voted yes on Fixture bridge repair fund',
      lines: ['Fixture Holder', 'State Senator, District 12', 'Feb 18, 2027'],
      picture: { kind: 'person', name: 'Fixture Holder' },
    });
    expect(rowOf('voteMotionLong').title).toBe('Voted yes on a motion');
    expect(rowOf('moneyRaised').title).toBe('$48,200 raised');
    expect(rowOf('resultWon').title).toBe('Won by 312 votes');
    // The motion is named with the day of the vote.
    expect(rowOf('voteMotionLong').lines[2]).toMatch(/ · [A-Z][a-z]+ \d{1,2}, 2\d{3}$/u);
    // Without a period: a screen reader is given one after each of a row's lines.
    expect(rowOf('voteUnderReview')).toEqual({
      title: 'This vote is not shown right now',
      lines: ['Fixture Holder'],
      picture: null,
    });
    expect(rowOf('voteGone')).toEqual({
      title: 'No longer available',
      lines: [],
      picture: null,
    });
  });

  it('a candidate and a former holder never read as the holder, on a card, in a cell, in a row and aloud', () => {
    for (const [name, card, cell] of [
      ['voteCandidate', 'Candidate for', 'Candidate'],
      ['moneyLong', 'Candidate for', 'Candidate'],
      ['voteFormer', 'Formerly State Senator, District 12, until 2025', 'Former holder'],
      ['moneyFormer', 'Formerly State Senator, District 12, until 2025', 'Former holder'],
    ] as const) {
      const light = CARD_COLORS.light;
      expect(wordsOf(renderToStaticMarkup(cardOf(modelOf(name))(light))), name).toContain(card);
      expect(wordsOf(renderToStaticMarkup(tileOf(modelOf(name))(light))), name).toContain(cell);
      expect(wordsOf(renderToStaticMarkup(squareOf(modelOf(name))(light))), name).toContain(cell);
      expect(buildSharedRow(sharedOf(name), tEn, SHARED_CTX).lines.join(' '), name).toContain(card);
      expect(sharedCardAlt(sharedOf(name), tEn, SHARED_CTX), name).toContain(card);
    }
  });

  it('an estimated deadline reads "about" wherever it is said, and a sure one never does', () => {
    const said = (name: SharedFixtureName): string[] => {
      const shared = sharedOf(name);
      if (shared.statement === null) throw new Error('the fixture says nothing');
      return [
        shareSentence(shared.statement, tEn, 'en'),
        sharedCardAlt(shared, tEn, SHARED_CTX),
        buildSharedRow(shared, tEn, SHARED_CTX).lines.join(' '),
        wordsOf(renderToStaticMarkup(cardOf(modelOf(name))(CARD_COLORS.light))),
      ];
    };
    // The card names the weekday too.
    const aboutDay = /about (?:Fri, )?Mar/iu;
    for (const text of said('officeLong')) expect(text).toMatch(aboutDay);
    for (const text of said('officeOpen')) {
      expect(text).toMatch(/Mar/u);
      expect(text).not.toMatch(aboutDay);
    }
  });

  it('names the body that voted where it is known, and leaves it out where it is not', () => {
    const plate = (name: SharedFixtureName): string => {
      const model = modelOf(name);
      if (model.kind !== 'statement') throw new Error('the fixture is no statement');
      return model.matter.lines.map((line) => line.text).join(' ');
    };
    expect(plate('voteYes')).toBe('SB 12 · Fixture State Senate Feb 18, 2027 · Passed');
    expect(plate('voteNoBody')).toBe('Feb 18, 2027 · Passed');
  });

  it('names the office money was raised for where it is another than the one under the name', () => {
    const words = (name: SharedFixtureName): string =>
      wordsOf(renderToStaticMarkup(cardOf(modelOf(name))(CARD_COLORS.light)));
    expect(words('moneyOtherOffice')).toContain('For U.S. Representative,');
    expect(words('moneyRaised')).not.toContain('For State Senator');
    const other = sharedOf('moneyOtherOffice');
    const campaign = 'The campaign is for U.S. Representative, District 3';
    expect(sharedCardAlt(other, tEn, SHARED_CTX)).toContain(campaign);
    // The text of a link's preview says it too, and says nothing of the kind for the same office.
    expect(sharedSentence(other, tEn, 'en')).toContain(campaign);
    expect(sharedSentence(sharedOf('moneyRaised'), tEn, 'en')).not.toContain('campaign');
    // The person's own office is not named beside it: the sum was not raised for that one.
    const row = buildSharedRow(other, tEn, SHARED_CTX).lines;
    expect(row[1]).toContain('For U.S. Representative, District 3');
    expect(row.join(' ')).not.toContain('State Senator');
    for (const draw of [tileOf, squareOf]) {
      const cell = wordsOf(
        renderToStaticMarkup(draw(modelOf('moneyOtherOffice'))(CARD_COLORS.light)),
      );
      expect(cell).toContain('For U.S. Representative');
    }
  });

  it('the sentence and the card name the same period, with the last day of the reports', () => {
    for (const [name, sentence, card] of [
      ['moneyRaised', 'for 2026', 'For 2026,'],
      ['moneyOtherOffice', '2025-26', 'In 2025-26,'],
    ] as const) {
      const shared = sharedOf(name);
      if (shared.statement === null) throw new Error('the fixture says nothing');
      expect(shareSentence(shared.statement, tEn, 'en'), name).toContain(sentence);
      const words = wordsOf(renderToStaticMarkup(cardOf(modelOf(name))(CARD_COLORS.light)));
      expect(words, name).toContain(card);
      expect(words, name).toContain('through Sep 30, 2026');
      for (const [draw, through] of [
        [tileOf, 'Through Sep 30, 2026'],
        [squareOf, 'By Sep 30, 2026'],
      ] as const) {
        const cell = wordsOf(renderToStaticMarkup(draw(modelOf(name))(CARD_COLORS.light)));
        expect(cell, name).toContain(through);
      }
    }
  });
});

describe('the small square of a vote and of a sum', () => {
  const squareWords = (shared: SharedThing): string =>
    wordsOf(
      renderToStaticMarkup(
        squareOf(buildSharedCard(shared, tEn, SHARED_CTX, WITH_PHOTO))(CARD_COLORS.light),
      ),
    );

  it('says whose it is, so it does not read as the owner of the profile', () => {
    for (const name of ['voteYes', 'voteMotionLong', 'moneyRaised', 'moneyZero'] as const) {
      const { subject } = sharedOf(name);
      const surname = (subject?.name ?? '?').replace(/ III$/u, '').split(' ').at(-1) ?? '?';
      expect(squareWords(sharedOf(name)), name).toContain(surname);
    }
  });

  it('sets a long name short, and keeps the end of a name out of the surname', () => {
    const vote = sharedOf('voteYes');
    if (vote.type !== 'vote' || vote.details === null) throw new Error('the fixture is not a vote');
    const { details } = vote;
    const named = (name: string): string =>
      squareWords({ ...vote, details: { ...details, person: { ...details.person, name } } });
    expect(named('Fixture Holder')).toContain('Fixture Holder');
    expect(named('Alexandrina Fixture Longfellow Jr.')).toContain('A. Longfellow');
    expect(named('Fixture')).toContain('Fixture');
  });

  it('never cuts away that a term has ended', () => {
    const person = NAMES.find((name) => {
      const shared = sharedOf(name);
      return shared.type === 'person' && shared.details?.person.standing === 'term_ended';
    });
    if (person === undefined) throw new Error('no fixture has a term that ended');
    expect(squareWords(sharedOf(person))).toContain('Term ended');
  });
});

describe('shared card checks', () => {
  it('draws on the plain canvas, with no ruled line, in both themes', () => {
    for (const name of NAMES) {
      for (const theme of THEMES) {
        const colors = CARD_COLORS[theme];
        for (const draw of [cardOf, tileOf, squareOf].map((each) => each(modelOf(name)))) {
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
      const square = renderToStaticMarkup(squareOf(modelOf(name))(CARD_COLORS.light));
      // Three squares in a row of a phone 360 wide, with their two gaps.
      const drawn = (360 - 2 * 3) / 3 / CANVAS.width;
      expect(smallest(square) * drawn, name).toBeGreaterThanOrEqual(11);
    }
  });

  it('keeps its words apart in English and in a language 40% longer', () => {
    const footOf = (foot: readonly { baseline: number }[]): number =>
      (foot[0]?.baseline ?? CANVAS.height) - CANVAS.type.small;
    for (const t of [tEn, tPseudo]) {
      for (const name of NAMES) {
        const model = modelOf(name, t);
        if (model.kind === 'statement') {
          const { head, said, plate, foot } = layoutSharedStatement(model);
          const first = said.lines[0]?.baseline ?? 0;
          expect(head.foot, name).toBeLessThan(first - said.size * CAP_HEIGHT);
          // The deepest letter of the last line reaches under its baseline.
          expect((said.lines.at(-1)?.baseline ?? 0) + said.size * 0.25, name).toBeLessThan(
            plate.box.y,
          );
          expect(plate.box.y + plate.box.height, name).toBeLessThan(footOf(foot));
          const rightmost = Math.max(
            ...plate.lines.map((line) => plate.x + measureText(line.text, line)),
            ...head.lines.map((line) => head.x + measureText(line.text, line)),
          );
          expect(rightmost, name).toBeLessThanOrEqual(CANVAS.width - CANVAS.margin);
        }
        if (model.kind === 'person') {
          const { lines, foot, art } = layoutSharedPerson(model);
          expect(lines.at(-1)?.baseline ?? 0, name).toBeLessThan(footOf(foot));
          if (art !== null) expect(overArt(art, lines), name).toEqual([]);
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

  it('every text on the wash keeps its contrast where the glow is strongest under it', () => {
    for (const theme of THEMES) {
      const colors = CARD_COLORS[theme];
      const { radius, peak } = CANVAS.washGlow;
      // The nearest a line under a title comes to the corner; a title itself is large text.
      const least = Math.hypot(CANVAS.margin, 400);
      const alpha = peak * Math.max(0, 1 - least / radius);
      for (const wash of [colors.tintBlue, colors.tintViolet]) {
        const ground = mixed(wash, colors.artEnd, alpha);
        expect(contrast(colors.textSecondary, ground), `${theme} secondary`).toBeGreaterThan(4.5);
        const corner = mixed(wash, colors.artEnd, peak);
        expect(contrast(colors.text, corner), `${theme} title`).toBeGreaterThan(4.5);
      }
    }
  });

  it('the office beside the picture keeps its contrast where it comes nearest to the glow', () => {
    const { behindHead, peak } = CANVAS.washGlow;
    for (const name of NAMES) {
      const model = modelOf(name);
      if (model.kind !== 'statement') continue;
      const { head } = layoutSharedStatement(model);
      const nearest = Math.min(
        ...head.lines
          .filter((line) => line.tone === 'quiet')
          .map((line) =>
            Math.hypot(
              CANVAS.width - head.x - measureText(line.text, line),
              line.baseline - line.size,
            ),
          ),
      );
      const alpha = peak * Math.max(0, 1 - nearest / behindHead);
      for (const theme of THEMES) {
        const colors = CARD_COLORS[theme];
        for (const wash of [colors.tintBlue, colors.tintViolet]) {
          const ground = mixed(wash, colors.artEnd, alpha);
          expect(contrast(colors.textSecondary, ground), `${name} ${theme}`).toBeGreaterThan(4.5);
        }
      }
    }
  });

  it('says in words that no money was reported, never a large zero', () => {
    const words = wordsOf(renderToStaticMarkup(cardOf(modelOf('moneyZero'))(CARD_COLORS.light)));
    expect(words).toContain('No money');
    expect(words).toContain('In 2025-26, by the reports through Jun 30, 2026');
    expect(words).not.toContain('$0');
    expect(buildSharedRow(sharedOf('moneyZero'), tEn, SHARED_CTX).title).toBe('No money reported');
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

  it('draws the office, or its seat in its state, never the bare shape of its district', () => {
    for (const draw of [cardOf, tileOf, squareOf]) {
      const markupOf = (name: SharedFixtureName): string =>
        renderToStaticMarkup(draw(modelOf(name))(CARD_COLORS.light));
      expect(markupOf('resultDistrict')).toBe(markupOf('resultWon'));
      const seat = markupOf('resultSeat');
      expect(seat).toContain(`fill="${CARD_COLORS.light.plateTint}"`);
      expect(seat.split('M150 90 L610 0').length - 1).toBe(1);
    }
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
    expect(modelOf('personHolds').credits).toContain(credit);
    expect(none.credits).not.toContain(credit);
    expect(renderToStaticMarkup(cardOf(none)(CARD_COLORS.light))).not.toContain('<image');
    const app = buildSharedCard(sharedOf('personHolds'), tEn, SHARED_CTX, APP_PICTURES);
    expect(renderToStaticMarkup(cardOf(app)(CARD_COLORS.light))).toContain(
      'https://example.test/people/fixture-holder/320.jpg',
    );
  });

  it('no card says where a fact was read or when, and a held share carries nothing of the fact', () => {
    for (const name of NAMES) {
      const model = modelOf(name);
      const words = `${wordsOf(renderToStaticMarkup(cardOf(model)(CARD_COLORS.light)))} ${sharedCardAlt(sharedOf(name), tEn, SHARED_CTX)}`;
      expect(words, name).not.toMatch(
        /source|checked|checking|public record|confirm|data we hold/iu,
      );
    }
    const held = wordsOf(
      renderToStaticMarkup(cardOf(modelOf('voteUnderReview'))(CARD_COLORS.light)),
    );
    expect(held).not.toContain('SB 12');
    expect(held).toContain('This vote is not shown right now.');
  });

  it('says that a race was uncontested only where the votes bear it out, on the card and in its text', () => {
    const shared = sharedOf('resultWon');
    if (shared.type !== 'result' || shared.statement?.template !== 'share.result_won') {
      throw new Error('The fixture is a result with a winner.');
    }
    const { count: _count, winner, ...values } = shared.statement.values;
    const said = (verdict: object, named = true): { title: string; sentence: string } => {
      const statement = {
        template: 'share.result_unopposed',
        values: { ...values, winner: named ? winner : null, ...verdict },
      } as ShareStatement;
      const thing: SharedThing = { ...shared, statement };
      return {
        title: buildSharedRow(thing, tEn, SHARED_CTX).title,
        sentence: shareSentence(statement, tEn, 'en'),
      };
    };
    const borneOut = said({ nobodyElseRan: true });
    expect(borneOut.title).toBe('The race was uncontested');
    expect(borneOut.sentence).toContain('The race was uncontested.');
    // The last is from before the verdict was sent.
    for (const verdict of [{ nobodyElseRan: false }, {}]) {
      const { title, sentence } = said(verdict);
      expect(title).toBe('No other candidate listed');
      expect(sentence).toContain('Fixture Holder won ');
      expect(sentence).toContain('No other candidate was listed.');
      expect(said(verdict, false).sentence).toMatch(
        /: no other candidate was listed in the race on /u,
      );
    }
  });

  it('says that a result is not final, on the card and in a cell', () => {
    for (const draw of [cardOf, tileOf, squareOf]) {
      const words = wordsOf(
        renderToStaticMarkup(draw(modelOf('resultChanged'))(CARD_COLORS.light)),
      );
      expect(words).toMatch(/unofficial result/iu);
    }
  });
});
