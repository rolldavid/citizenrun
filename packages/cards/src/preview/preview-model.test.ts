import { BRAND } from '@citizenrun/shared';
import { beforeAll, describe, expect, it } from 'vitest';
import { FIXTURE_CTX, RUN_AGAINST_FIXTURES } from '../__fixtures__/office.fixtures.ts';
import { PREVIEW_FIXTURE_NAMES, previewFixtures } from '../__fixtures__/preview.fixtures.ts';
import { CANVAS, CAP_HEIGHT, round1 } from '../canvas.ts';
import { measureText, setStrictGlyphs } from '../layout-text.ts';
import { altText, altTextSentences, buildRunAgainstModel } from '../model/run-against.ts';
import type { RunAgainstData } from '../model/run-against.ts';
import { dataOf, deadlineOn, officeWith, t } from '../regions/testing/support.ts';
import { displayLink } from '../text/display-link.ts';
import { buildPreviewFrameModel, PREVIEW_LAYOUT, previewDealSentences } from './preview-model.ts';
import type { PreviewFrameModel } from './preview-model.ts';
import type { PreviewFrameInput } from './types.ts';

// CARD-preview-frame: what each kind of link preview says and where each line stands.

beforeAll(() => {
  setStrictGlyphs(true);
});

const brand = { displayName: BRAND.displayName, slug: BRAND.slug };
const ctx = FIXTURE_CTX;
const { known } = RUN_AGAINST_FIXTURES;
/** A stand-in for a post's image: the model only passes it on. */
const POST_IMAGE = 'data:image/jpeg;base64,AAAA';
const FIXTURES = previewFixtures(POST_IMAGE);

type Office = Extract<PreviewFrameInput, { type: 'office' }>;
type Person = Extract<PreviewFrameInput, { type: 'person' }>;
type User = Extract<PreviewFrameInput, { type: 'user' }>;
type Post = Extract<PreviewFrameInput, { type: 'post' }>;

/** The second line as it reads, its lines joined. */
function secondOf(model: PreviewFrameModel): string {
  return (model.second?.lines ?? []).map((line) => line.text).join(' ');
}

function build(input: PreviewFrameInput): PreviewFrameModel {
  return buildPreviewFrameModel(input, t, ctx, brand);
}

function officeInput(data: RunAgainstData, overrides: Partial<Office> = {}): Office {
  return {
    type: 'office',
    format: 'preview',
    theme: 'light',
    data,
    photoDataUri: null,
    link: { host: 'app.example.test', path: `/office/${data.office.slug}` },
    ...overrides,
  };
}

function personInput(overrides: Partial<Person> = {}): Person {
  return {
    type: 'person',
    format: 'preview',
    name: 'Fixture Candidate Lee',
    status: 'filed',
    officeTitle: known.office.title,
    officeCard: known,
    photoDataUri: null,
    link: { host: 'app.example.test', path: '/c/fixture-candidate-lee' },
    ...overrides,
  };
}

function userInput(overrides: Partial<User> = {}): User {
  return {
    type: 'user',
    format: 'preview',
    handle: 'test_wren',
    name: 'Wren Fixture',
    link: { host: 'app.example.test', path: '/u/test_wren' },
    ...overrides,
  };
}

function postInput(overrides: Partial<Post> = {}): Post {
  return {
    type: 'post',
    format: 'preview',
    handle: 'test_wren',
    name: 'Wren Fixture',
    imageDataUri: POST_IMAGE,
    caption: 'Fixture caption: three of us stayed to speak about the water rates.',
    link: { host: 'app.example.test', path: '/p/0195d2c4-0000-7000-8000-000000000001' },
    ...overrides,
  };
}

function titleOf(model: PreviewFrameModel): string {
  return model.title.lines.map((line) => line.text).join(' ');
}

function thirdOf(model: PreviewFrameModel): string {
  return model.third.map((line) => line.text).join(' ');
}

/** The baseline of line `index` of a title set at `size`. */
function titleBaseline(size: number, index: number): number {
  return round1(176 + CAP_HEIGHT * size + index * (size + 4));
}

/** The fixture office with pay not known: every pay column null. */
const PAY_UNKNOWN = {
  payAnnualCents: null,
  payKind: null,
  payAmountCents: null,
  payPeriod: null,
} as const;
const VOTES_UNKNOWN = { votesToWin: null, votesLow: null, votesHigh: null, votesEstimated: null };

describe('preview frame model', () => {
  it("office kind takes the canvas's title and place", () => {
    const model = build(FIXTURES.office);
    const canvas = buildRunAgainstModel(known, t, ctx, {
      stickerAllowed: true,
      photoHrefFor: () => null,
    });
    expect(model.kind).toBe('office');
    expect(model.left).toEqual({ kind: 'canvas', canvas });
    // The canvas keeps its source lines: a preview is the office's own card.
    expect(canvas.sources.length).toBeGreaterThan(0);
    expect(titleOf(model)).toBe(canvas.top.title);
    expect(titleOf(model)).toBe('County Treasurer');
    expect(model.second).toEqual({
      face: 'regular',
      size: 34,
      lines: [{ text: canvas.top.place, baseline: round1(titleBaseline(64, 0) + 58) }],
    });
    expect(secondOf(model)).toBe('Fixture Wren County, ZZ');
    expect([1, 2]).toContain(model.caution.length);
    expect(model.caution[0]).toEqual({
      text: 'Check filing details with your election office.',
      baseline: 580,
    });
    expect(model.alt).toBe(altText(known, t, ctx));
  });

  it('title lines are placed from cap top 176', () => {
    expect(CAP_HEIGHT).toBe(0.745);
    const one = build(FIXTURES.office);
    expect(one.title).toEqual({
      size: 64,
      lines: [{ text: 'County Treasurer', baseline: 223.7 }],
    });
    // A second line at 64 stands one size and 4 under the first.
    const two = build(FIXTURES.candidate);
    expect(two.title).toEqual({
      size: 64,
      lines: [
        { text: 'Fixture Candidate', baseline: 223.7 },
        { text: 'Lee', baseline: 291.7 },
      ],
    });
    expect(two.second?.lines[0]?.baseline).toBe(349.7);
  });

  it('a title too long for 64 steps down to 52, and is cut after three lines', () => {
    const long = build(officeInput(RUN_AGAINST_FIXTURES.longTitle));
    expect(long.title.size).toBe(52);
    expect(long.title.lines).toHaveLength(3);
    expect(long.title.lines.map((line) => line.baseline)).toEqual([
      titleBaseline(52, 0),
      titleBaseline(52, 1),
      titleBaseline(52, 2),
    ]);
    for (const line of long.title.lines) {
      expect(measureText(line.text, { face: 'title', size: 52 })).toBeLessThanOrEqual(584);
    }
  });

  it('a title too long for 52 steps down until no word is cut, and leaves the deal its line', () => {
    const titled = (title: string): PreviewFrameModel =>
      build(officeInput({ ...known, office: { ...known.office, title } }));
    const seat = titled('Fixture Northern Unified School District Board of Education, District 4');
    expect(seat.title.size).toBe(46);
    expect(seat.title.lines.map((line) => line.text)).toEqual([
      'Fixture Northern Unified',
      'School District Board of',
      'Education, District 4',
    ]);
    const longest = titled(
      'Fixture Northern County Democratic Party Precinct Committeeman and Committeewoman, District 4',
    );
    expect(longest.title.size).toBe(38);
    expect(longest.title.lines).toHaveLength(4);
    expect(longest.title.lines.some((line) => line.text.endsWith('…'))).toBe(false);
    // Four lines at the smallest size still leave the first line of the deal its room.
    expect(longest.third).toHaveLength(1);
  });

  it('the deal joins the known sentences', () => {
    const deal = previewDealSentences(known, t, ctx);
    expect(deal).toEqual({
      pay: 'Pays $52,900 a year.',
      votes: 'About 2,100 votes to win.',
      closes: 'Filing closes Nov 27.',
    });
    const model = build(FIXTURES.office);
    expect(thirdOf(model)).toBe([deal.pay, deal.votes, deal.closes].join(' '));
    expect(model.third.map((line) => line.baseline)).toEqual([353.7, 401.7, 449.7]);
  });

  it('unknown parts are left out of the deal', () => {
    const votes = 'About 2,100 votes to win.';
    const closes = 'Filing closes Nov 27.';
    const noPay = dataOf(officeWith(PAY_UNKNOWN));
    expect(previewDealSentences(noPay, t, ctx).pay).toBeNull();
    expect(thirdOf(build(officeInput(noPay)))).toBe([votes, closes].join(' '));

    const noVotes = dataOf(officeWith(VOTES_UNKNOWN));
    expect(previewDealSentences(noVotes, t, ctx).votes).toBeNull();
    expect(thirdOf(build(officeInput(noVotes)))).toBe(['Pays $52,900 a year.', closes].join(' '));

    // Nothing in a deal says that a value is not known: the canvas beside it does.
    for (const data of [noPay, noVotes]) {
      expect(thirdOf(build(officeInput(data)))).not.toContain('not known');
    }

    const nothing = RUN_AGAINST_FIXTURES.allUnknown;
    expect(previewDealSentences(nothing, t, ctx)).toEqual({ pay: null, votes: null, closes: null });
    expect(build(officeInput(nothing)).third).toEqual([]);
    // The caution line stays: the frame is still an office's.
    expect(build(officeInput(nothing)).caution).toHaveLength(1);
  });

  it('says why no filing closes: a party fills the seat, or the office is no longer listed', () => {
    const none = { filingDeadline: null, nextElection: null, filingStatus: 'no_election' } as const;
    for (const [seat, said] of [
      [{ partySelection: 'caucus' }, 'Filled at a party caucus, not by filing.'],
      [{ partySelection: 'party_meeting' }, 'Filled at a party meeting, not by filing.'],
      [{ retiredAt: '2026-10-01T00:00:00.000Z' }, 'This office is no longer listed.'],
    ] as const) {
      const model = build(officeInput(dataOf(officeWith({ ...none, ...seat }))));
      expect(thirdOf(model)).toContain(said);
      expect(model.alt).toContain(said);
    }
  });

  it('an unpaid office says so', () => {
    const unpaid = dataOf(officeWith({ ...PAY_UNKNOWN, payKind: 'none' }));
    expect(previewDealSentences(unpaid, t, ctx).pay).toBe('Unpaid.');
  });

  it('an office whose government has ended says so in place of the deal', () => {
    const model = build(officeInput(dataOf(officeWith({ endedOn: '2026-06-30' }))));
    expect(thirdOf(model)).toBe('Ended Jun 30, 2026. No one can run for this office.');
    expect(model.alt).toContain('This government ended on June 30, 2026.');
    // Nobody files for it, so there is no word about confirming before you file.
    expect(model.caution).toEqual([]);
  });

  it('a past deadline has no closing sentence', () => {
    // The day before the fixtures' instant in the county's zone.
    const past = dataOf(officeWith({ filingDeadline: deadlineOn('2026-11-14') }));
    expect(previewDealSentences(past, t, ctx).closes).toBeNull();
    expect(thirdOf(build(officeInput(past)))).not.toContain('Filing closes');
  });

  it('a deadline today keeps its closing sentence', () => {
    const today = dataOf(officeWith({ filingDeadline: deadlineOn('2026-11-15') }));
    expect(previewDealSentences(today, t, ctx).closes).toBe('Filing closes Nov 15.');
  });

  it('says the day filing opens before it does', () => {
    const near = { filingDeadline: deadlineOn('2026-11-19') };
    const closesOf = (over: Partial<RunAgainstData['office']>): string | null =>
      previewDealSentences(dataOf(officeWith({ ...near, ...over })), t, ctx).closes;
    expect(closesOf({ filingStatus: 'not_open_yet', filingOpens: '2026-11-17' })).toBe(
      'Filing opens Nov 17 and closes Nov 19.',
    );
    expect(closesOf({ filingStatus: 'opens_not_known' })).toBe('Filing closes Nov 19.');
  });

  it('a filing that has closed has no closing sentence, whatever its date', () => {
    const closed = dataOf(officeWith({ filingStatus: 'closed' }));
    expect(closed.office.filingDeadline?.date).toBe('2026-11-27');
    expect(previewDealSentences(closed, t, ctx).closes).toBeNull();
  });

  it("the deal sentences match the card's alt text", () => {
    for (const data of [known, RUN_AGAINST_FIXTURES.lowConfidence]) {
      const { pay, votes } = previewDealSentences(data, t, ctx);
      const sentences = altTextSentences(data, t, ctx);
      expect(pay).not.toBeNull();
      expect(votes).not.toBeNull();
      expect(sentences).toContain(pay);
      expect(sentences).toContain(votes);
    }
    expect(previewDealSentences(RUN_AGAINST_FIXTURES.lowConfidence, t, ctx).pay).toBe(
      'Pays about $52,900 a year.',
    );
  });

  it('the third block stops at y 464, and keeps the sentences that fit whole', () => {
    const data = dataOf(officeWith({ title: 'Fixture County Treasurer' }));
    const model = build(officeInput(data));
    expect(model.title.size).toBe(64);
    expect(model.title.lines.map((line) => line.baseline)).toEqual([223.7, 291.7]);
    // The first line of the deal stands at 421.7; a second would stand at 469.7, under 464. The
    // pay is the one sentence with room, and the others are left out, not cut.
    expect(model.third).toEqual([{ text: 'Pays $52,900 a year.', baseline: 421.7 }]);
  });

  it('a third block that starts below 464 is left off', () => {
    const data = dataOf(officeWith({ title: 'Fixture County Board of Supervisors Seat' }));
    const model = build(officeInput(data));
    expect(model.title.size).toBe(64);
    expect(model.title.lines.map((line) => line.baseline)).toEqual([223.7, 291.7, 359.7]);
    expect(model.second?.lines[0]?.baseline).toBe(417.7);
    // The first line of the deal would stand at 489.7.
    expect(model.third).toEqual([]);
    expect(model.caution).toHaveLength(1);
  });

  it('candidate second line by status', () => {
    const lineOf = (status: Person['status']): string => secondOf(build(personInput({ status })));
    // The longest of the lines is wider than the measure with this office: it takes two lines.
    const committee = 'Registered a committee for County Treasurer';
    expect(measureText(committee, { face: 'regular', size: 34 })).toBeGreaterThan(584);
    expect(lineOf('committee')).toBe(committee);
    expect(build(personInput({ status: 'committee', name: 'Fixture Lee' })).second?.lines).toEqual([
      { text: 'Registered a committee for County', baseline: 281.7 },
      { text: 'Treasurer', baseline: 323.7 },
    ]);
    const mayor = personInput({ status: 'committee', officeCard: null, officeTitle: 'Mayor' });
    expect(build(mayor).second?.lines).toHaveLength(1);
    expect(secondOf(build(mayor))).toBe('Registered a committee for Mayor');
    expect(lineOf('filed')).toBe('Filed for County Treasurer');
    expect(lineOf('won')).toBe('Won County Treasurer');
    expect(lineOf('holds')).toBe('Holds County Treasurer');
    expect(lineOf('term_ended')).toBe('Term ended');
    expect(lineOf('none')).toBe('From public records');
    // Past the last day of a term nothing is said of who holds the office.
    expect(lineOf('term_ran')).toBe('From public records');
    const model = build(personInput());
    expect(model.kind).toBe('candidate');
    expect(model.second).toMatchObject({ face: 'regular', size: 34 });
    expect(model.left.kind).toBe('canvas');
    // The deal is the office's, and the caution line stands with it.
    const deal = previewDealSentences(known, t, ctx);
    expect(thirdOf(build(personInput({ name: 'Fixture Lee' })))).toBe(
      [deal.pay, deal.votes, deal.closes].join(' '),
    );
    expect(model.caution).toHaveLength(1);
    expect(model.alt).toBe('Fixture Candidate Lee. Filed for County Treasurer');
  });

  it('a holder whose term ended has the mark whole under a name of any length, then the office held', () => {
    const mark = 'Term ended, successor not confirmed';
    for (const name of [
      'Fixture Lee',
      'Fixture Candidate Lee',
      'Carolina Wynn-Abernathy Featherstonehaugh de las Montgomerie',
    ]) {
      const long = build(personInput({ name, status: 'term_ended' }));
      expect(secondOf(long), name).toBe('Term ended');
      expect(long.third[0]?.text, name).toMatch(/^Successor not confirmed\./);
    }
    const ended = build(personInput({ name: 'Fixture Lee', status: 'term_ended' }));
    expect(thirdOf(ended).startsWith('Successor not confirmed. Held County Treasurer.')).toBe(true);
    expect(ended.alt).toBe(`Fixture Lee. Held County Treasurer. ${mark}`);
    const alone = build(
      personInput({ name: 'Fixture Lee', status: 'term_ended', officeCard: null }),
    );
    expect(secondOf(alone)).toBe('Term ended');
    expect(thirdOf(alone)).toBe('Successor not confirmed. Held County Treasurer.');
  });

  it('a candidate with no office card stands on the empty chair', () => {
    const titled = build(personInput({ officeCard: null }));
    expect(titled.left).toEqual({ kind: 'chair' });
    expect(secondOf(titled)).toBe('Filed for County Treasurer');
    expect(titled.third).toEqual([]);
    expect(titled.caution).toEqual([]);
    // With no office to name, the line is the one that claims nothing.
    const untitled = build(personInput({ officeCard: null, officeTitle: null, status: 'won' }));
    expect(secondOf(untitled)).toBe('From public records');
    expect(untitled.alt).toBe('Fixture Candidate Lee. From public records');
    expect(build(FIXTURES.candidateNoOffice)).toMatchObject({
      kind: 'candidate',
      left: { kind: 'chair' },
      third: [],
      caution: [],
      alt: 'Fixture Person Ortiz. From public records',
    });
  });

  it('candidate name is folded, alt text is not', () => {
    // The face has every Vietnamese letter; a letter outside it loses its mark.
    expect(titleOf(build(personInput({ name: 'Fixture Nguyễn' })))).toBe('Fixture Nguyễn');
    const model = build(personInput({ name: 'Fixture Mǎ' }));
    expect(titleOf(model)).toBe('Fixture Ma');
    expect(model.alt.startsWith('Fixture Mǎ. ')).toBe(true);
  });

  it('an undrawable office title uses the short name on the canvas only', () => {
    const title = 'Fixture Treasurer of 李';
    const card = dataOf(officeWith({ title }));
    const model = build(personInput({ officeTitle: title, officeCard: card }));
    const shortName = t('cards:officeType.countyTreasurer');
    expect(shortName).not.toBe('');
    expect(secondOf(model)).toBe(`Filed for ${shortName}`);
    expect(secondOf(model)).not.toContain('李');
    expect(model.alt).toBe(`Fixture Candidate Lee. Filed for ${title}`);
    // With no card to take a short name from, the line claims nothing; the alt text keeps the title.
    const bare = build(personInput({ officeTitle: title, officeCard: null }));
    expect(secondOf(bare)).toBe('From public records');
    expect(bare.alt).toBe(`Fixture Candidate Lee. Filed for ${title}`);
  });

  it('a name that folds to nothing leaves the title off', () => {
    const model = build(personInput({ name: '李明' }));
    expect(model.title.lines).toEqual([]);
    expect(model.second?.lines[0]?.baseline).toBe(281.7);
    expect(model.second?.lines[0]?.baseline).toBe(round1(round1(176 + CAP_HEIGHT * 64) + 58));
    expect(model.alt.startsWith('李明. ')).toBe(true);
  });

  it('a second line too long for two lines ends in an ellipsis', () => {
    const model = build(
      personInput({
        status: 'committee',
        officeCard: null,
        officeTitle:
          'Fixture Regional Water and Sanitation District Board Members of the Northern Division',
      }),
    );
    expect(model.second?.lines).toHaveLength(2);
    expect(secondOf(model).endsWith('…')).toBe(true);
    for (const line of model.second?.lines ?? []) {
      expect(measureText(line.text, { face: 'regular', size: 34 })).toBeLessThanOrEqual(584);
    }
  });

  it('user title is the name when it can be drawn', () => {
    const model = build(FIXTURES.user);
    expect(model.kind).toBe('user');
    expect(titleOf(model)).toBe('Wren Fixture');
    expect(model.second).toEqual({
      face: 'medium',
      size: 30,
      lines: [{ text: '@test_wren', baseline: 281.7 }],
    });
    expect(model.third).toEqual([]);
    expect(model.caution).toEqual([]);
    expect(model.left).toEqual({ kind: 'chair' });
    expect(model.alt).toBe(`Wren Fixture on ${brand.displayName}.`);
  });

  it('user title is the handle when the name cannot be drawn', () => {
    const model = build(FIXTURES.userNameNotDrawable);
    expect(titleOf(model)).toBe('@test_li');
    // The second line shows the handle too.
    expect(secondOf(model)).toBe('@test_li');
    expect(model.alt).toBe(`李 Fixture on ${brand.displayName}.`);
  });

  it('user with no name', () => {
    const model = build(userInput({ name: null }));
    expect(titleOf(model)).toBe('@test_wren');
    expect(model.alt).toBe(`@test_wren on ${brand.displayName}.`);
    expect(titleOf(build(userInput({ name: '  ' })))).toBe('@test_wren');
  });

  it('post caption is folded and cut above the pill', () => {
    const model = build(FIXTURES.post);
    expect(model.kind).toBe('post');
    expect(model.left).toEqual({ kind: 'image', href: POST_IMAGE });
    expect(titleOf(model)).toBe('Wren Fixture');
    expect(model.second).toMatchObject({ face: 'medium', size: 30 });
    expect(secondOf(model)).toBe('@test_wren');
    expect(model.third.length).toBeGreaterThan(0);
    expect(model.third.length).toBeLessThanOrEqual(3);
    for (const line of model.third) {
      expect(line.baseline).toBeLessThanOrEqual(464);
    }
    expect(model.third[0]?.text.startsWith('Fixture caption:')).toBe(true);
    // The fixture's caption needs more than three lines: the last one ends in an ellipsis.
    expect(model.third.at(-1)?.text.endsWith('…')).toBe(true);
    expect(model.caution).toEqual([]);
    expect(model.alt).toBe(`A post by Wren Fixture on ${brand.displayName}.`);
    // A character no face has is left out of the caption, and the rest is drawn.
    const folded = build(postInput({ caption: 'Fixture 李 caption' }));
    expect(thirdOf(folded)).toBe('Fixture caption');
    expect(build(postInput({ caption: '李' })).third).toEqual([]);
  });

  it('post without an image draws the chair', () => {
    expect(build(postInput({ imageDataUri: null })).left).toEqual({ kind: 'chair' });
  });

  it('post without a caption has no third block', () => {
    expect(build(postInput({ caption: null })).third).toEqual([]);
    const model = build(postInput({ name: null }));
    expect(titleOf(model)).toBe('@test_wren');
    expect(model.alt).toBe(`A post by @test_wren on ${brand.displayName}.`);
  });

  it('default preview', () => {
    const model = build(FIXTURES.default);
    expect(model.kind).toBe('default');
    expect(titleOf(model)).toBe('See the offices you could run for.');
    expect(model.second).toBeNull();
    expect(model.third).toEqual([]);
    expect(model.caution).toEqual([]);
    // The brand's own ground, not the chair of an empty state.
    expect(model.left).toEqual({ kind: 'hero' });
    expect(model.alt).toBe('See the offices you could run for.');
    expect(model.link.text).toBe(`${brand.displayName}.test/`);
  });

  it("the link is whole in its pill, or the site's own address alone", () => {
    const style = { face: 'medium', size: CANVAS.type.preview.link } as const;
    let short = 0;
    for (const name of PREVIEW_FIXTURE_NAMES) {
      const input = FIXTURES[name];
      const { link } = build(input);
      const whole = displayLink(input.link.host, input.link.path, brand);
      const fits = measureText(whole, style) <= 584 - 2 * 28;
      expect(link.baseline, name).toBe(516);
      expect(link.text, name).toBe(fits ? whole : `${brand.displayName}.test/`);
      // The pill holds the link and its padding, inside the column.
      expect(link.pillWidth, name).toBe(round1(measureText(link.text, style) + 56));
      expect(link.pillWidth, name).toBeLessThanOrEqual(584);
      short += fits ? 0 : 1;
    }
    // Some fixture links fit whole and some do not: both paths are drawn.
    expect(short).toBeGreaterThan(0);
    expect(short).toBeLessThan(PREVIEW_FIXTURE_NAMES.length);
  });

  it('an office preview ignores the dark theme', () => {
    const office = FIXTURES.office;
    if (office.type !== 'office') {
      throw new Error('the office fixture is not an office');
    }
    expect(build({ ...office, theme: 'dark' })).toEqual(build(office));
  });

  it("the photo given is the canvas's, for an office and for a candidate's office", () => {
    const photo = 'data:image/jpeg;base64,BBBB';
    const office = build(officeInput(known, { photoDataUri: photo }));
    expect(office.left.kind === 'canvas' ? office.left.canvas.top.photoHref : null).toBe(photo);
    const person = build(personInput({ photoDataUri: photo }));
    expect(person.left.kind === 'canvas' ? person.left.canvas.top.photoHref : null).toBe(photo);
    // With no card there is no slot, and the photo goes nowhere.
    expect(build(personInput({ officeCard: null, photoDataUri: photo })).left).toEqual({
      kind: 'chair',
    });
  });

  it('the layout keeps the third block clear of the pill and the foot inside the frame', () => {
    const { card, pill, thirdLastBaseline, linkBaseline, cautionBaseline, cautionStep } =
      PREVIEW_LAYOUT;
    expect(thirdLastBaseline).toBeLessThan(pill.y);
    expect(linkBaseline).toBeGreaterThan(pill.y);
    expect(linkBaseline).toBeLessThan(pill.y + pill.height);
    expect(pill.y + pill.height).toBeLessThan(
      cautionBaseline - CAP_HEIGHT * CANVAS.type.preview.caution,
    );
    expect(cautionBaseline + cautionStep).toBeLessThan(CANVAS.preview.height);
    expect(PREVIEW_LAYOUT.x + PREVIEW_LAYOUT.measure).toBeLessThan(CANVAS.preview.width);
    // The card is a canvas at 558 high, to the whole unit, as far from the frame's top and foot as from its left edge.
    expect(card.width).toBe(Math.round((CANVAS.width * card.height) / CANVAS.height));
    expect(card.y * 2 + card.height).toBe(CANVAS.preview.height);
    expect(card.x).toBe(card.y);
    expect(PREVIEW_LAYOUT.x).toBeGreaterThan(card.x + card.width);
    // The chair stands in its middle.
    const { chairX, chairY } = PREVIEW_LAYOUT;
    expect(2 * (chairX - card.x) + CANVAS.art.chairPreview).toBeCloseTo(card.width, 9);
    expect(2 * (chairY - card.y) + CANVAS.art.chairPreview).toBeCloseTo(card.height, 9);
  });
});
