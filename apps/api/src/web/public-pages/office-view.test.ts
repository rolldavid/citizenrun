import { OFFICE_CONTROLS, OFFICE_HERO_CSS, tokensCss } from '@citizenrun/shared';
import type { OfficeDetail } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { EARLY_PRESS } from '../early-press.ts';
import {
  candidateFixture,
  fixtureProof,
  holderFixture,
  officeDetailFixture,
  personSummaryFixture,
} from './__fixtures__/details.ts';
import { pageTranslator } from './context.ts';
import type { PageContext } from './context.ts';
import type { FrameViewer } from './frame-view.ts';
import { officeView } from './office-view.ts';

const APP = 'Fixture & <App>';
const CTX: PageContext = {
  t: pageTranslator(APP),
  appName: APP,
  origin: 'https://app.example.test',
  appStoreId: null,
};
const NOW = new Date('2027-01-20T12:00:00.000Z');
const OFFICE: OfficeDetail = {
  ...officeDetailFixture,
  declaredRunnersCount: 0,
  title: 'County <b>Clerk</b>',
  headlineIssueId: 'schools',
};

/** People who hold the office, one per number. */
function holders(count: number): OfficeDetail['officeholders'] {
  return Array.from({ length: count }, (_, index) => {
    const number = String(index + 1);
    return holderFixture({
      ...personSummaryFixture,
      id: `01890000-0000-7000-8000-0000000${number.padStart(5, '0')}`,
      slug: `holder-${number}`,
      name: `Holder ${number}`,
    });
  });
}
const board = (count: number): Partial<OfficeDetail> => ({
  seats: count,
  bodySize: count,
  officeholders: holders(count),
});

function draw(office: Partial<OfficeDetail> = {}, viewer: FrameViewer = 'visitor'): string {
  return officeView({ viewer, office: { ...OFFICE, ...office }, now: NOW }, CTX);
}
/** People who filed for the office, one per number. */
const candidates = (count: number, total = count): Partial<OfficeDetail> => ({
  candidates: holders(count).map(({ person }) => ({
    ...candidateFixture(person, 'filed'),
    id: person.id,
  })),
  candidatesCount: total,
});
/** The last ballot of so many people, whose result is not known. */
const ballot = (count: number): Partial<OfficeDetail> => ({
  lastBallot: {
    electionDate: '2027-01-12',
    electionDateMeta: fixtureProof('medium'),
    otherDateMetas: [],
    peopleCount: count,
    people: holders(count).map(({ person }) => ({
      candidacyId: person.id,
      person,
      party: null,
      partyLabel: candidateFixture(person, 'filed').partyLabel,
      electionParty: null,
      status: 'on_ballot',
      sourceUrl: null,
      checkedAt: null,
    })),
  },
});
/** The headings of the parts a page has, in their order. */
const headingsOf = (html: string): string[] =>
  [...html.matchAll(/<h2>([^<]+)<\/h2>/g)].map((match) => match[1] ?? '');
/** What is read on the page, without its drawings. */
const textOf = (html: string): string =>
  html
    .replaceAll(/<(svg|script)[\s\S]*?<\/\1>/g, ' ')
    .replaceAll(/<[^>]*?(aria-label="[^"]*")?[^>]*>/g, ' $1 ');
const controlsOf = (html: string): string[] =>
  [...html.matchAll(/data-os-control="([^"]+)"/g)].map((match) => match[1] ?? '');
const rowsOf = (html: string): string[] =>
  [...html.matchAll(/href="\/c\/(holder-\d+)"/g)].map((match) => match[1] ?? '');

describe("an office's page as the server writes it", () => {
  it('says the office, its place and its topic, with their words escaped', () => {
    const html = draw();
    expect(html).toContain(
      '<h1 class="os-page__heading">County &lt;b&gt;Clerk&lt;/b&gt;</h1><p class="os-page__byline">Fixture County',
    );
    expect(html).toMatch(/<div class="os-page__topic"><p><svg[\s\S]*?<span>Schools<\/span>/);
    expect(html).toMatch(/<div class="os-page__plate" aria-hidden="true"><svg/);
    expect(html).not.toMatch(/<form| style=|\son\w+=/);
    expect(html.endsWith(`${EARLY_PRESS}</div>`)).toBe(true);
  });

  it('gives the texts that can be its largest paint a class, by which a trace can name them', () => {
    // The app takes this page off, so only the trace still names what was painted (BUD-public-lcp).
    const html = draw({
      termYears: 4,
      payAnnualCents: 5_000_000,
      openSeat: 'vacant',
      filingStatus: 'closed',
    });
    expect(html).toMatch(/<h1 class="os-page__heading">/);
    const bare = [...html.slice(html.indexOf('<h1')).matchAll(/<(?:h1|p)>[^<]+/g)].map(
      ([text]) => text,
    );
    expect(bare).toEqual([]);
  });

  it('has the controls the app then has, each carried out by it', () => {
    const html = draw(board(3));
    expect(controlsOf(html)).toEqual([
      OFFICE_CONTROLS.bookmark,
      OFFICE_CONTROLS.share,
      OFFICE_CONTROLS.heldBy,
      `${OFFICE_CONTROLS.part}-where`,
      OFFICE_CONTROLS.run,
      OFFICE_CONTROLS.follow,
      OFFICE_CONTROLS.discuss,
    ]);
    expect(html.match(/ data-os-group="act"/g)).toHaveLength(6);
  });

  it('says nothing to a person with an account that is theirs alone', () => {
    const controls = controlsOf(draw({}, 'account'));
    expect(controls).toEqual([
      OFFICE_CONTROLS.share,
      `${OFFICE_CONTROLS.part}-where`,
      OFFICE_CONTROLS.discuss,
    ]);
    expect(draw({}, 'account')).toMatch(/<i class="os-page__follow" data-twin="[^"]+"><\/i>/);
  });

  it('names the one person who holds it over the hero, and a board in a list', () => {
    const one = draw(board(1));
    expect(rowsOf(one)).toEqual(['holder-1']);
    expect(one.indexOf('holder-1')).toBeLessThan(one.indexOf('os-page__act'));
    expect(controlsOf(one)).not.toContain(OFFICE_CONTROLS.heldBy);
    expect(one).not.toContain('os-page__rows');
    expect(rowsOf(draw(board(3)))).toEqual(['holder-1', 'holder-2', 'holder-3']);
  });

  it('folds a long board where the app folds it', () => {
    expect(rowsOf(draw(board(6)))).toHaveLength(6);
    expect(rowsOf(draw(board(7)))).toHaveLength(4);
  });

  it('says under a board what the app says there: the rest, who was elected and who is not listed', () => {
    const html = draw({
      ...board(7),
      holdersNotKnown: 2,
      incomingWinners: {
        names: ['Elected <i>Person</i>'],
        electionDate: '2027-01-05',
        takesOfficeOn: null,
        earlier: [],
      } as never,
    });
    expect(controlsOf(html)).toContain(OFFICE_CONTROLS.allHolders);
    expect(html).toContain('>Show all 7</button>');
    expect(html).toContain('Elected &lt;i&gt;Person&lt;/i&gt;');
    expect(html).toMatch(/class="os-page__short-of">[^<]*2/);
    expect(controlsOf(draw(board(6)))).not.toContain(OFFICE_CONTROLS.allHolders);
  });

  it('leads to nobody who has no page', () => {
    const [holder] = holders(1);
    if (holder === undefined) throw new Error('no holder');
    const html = draw({
      ...board(1),
      officeholders: [{ ...holder, person: { ...holder.person, rosterOnly: true } }],
    });
    expect(html).toContain('Holder 1');
    expect(rowsOf(html)).toEqual([]);
  });

  it('says who is running where people are on file, and keeps no place where nobody is', () => {
    const html = draw(candidates(2, 9));
    expect(headingsOf(html)).toEqual(['Who is running', 'More about this office']);
    expect(html).toContain('<h2>Who is running</h2><span>9</span>');
    expect(rowsOf(html)).toEqual(['holder-1', 'holder-2']);
    expect(controlsOf(html)).toContain(OFFICE_CONTROLS.allRunning);
    expect(html).not.toContain('os-page__wait');
    expect(headingsOf(draw())).toEqual(['More about this office']);
  });

  it('says that nobody is listed yet where people can be expected', () => {
    const html = draw({ filingStatus: 'open' });
    expect(headingsOf(html)).toEqual(['Who is running', 'More about this office']);
    expect(html).toContain('Candidates not listed yet');
  });

  it('keeps a place for each who says that they run, and never says how many', () => {
    const waits = (html: string): number => html.split('<i class="os-page__wait">').length - 1;
    for (const viewer of ['visitor', 'account'] as const) {
      const html = draw({ ...candidates(2), declaredRunnersCount: 17 }, viewer);
      expect(waits(html)).toBe(17);
      // Neither alone nor with those on file.
      expect(textOf(html)).not.toMatch(/\b1[79]\b/);
      expect(html).toMatch(/Says they&#39;re running<\/p>/);
      expect(headingsOf(html)).toEqual(['Who is running', 'More about this office']);
    }
    expect(waits(draw({ declaredRunnersCount: 45 }))).toBe(20);
    expect(draw({ filingStatus: 'open', declaredRunnersCount: 1 })).not.toContain('not listed yet');
  });

  it('names the people of the last ballot while its result is not known', () => {
    const html = draw(ballot(7));
    expect(headingsOf(html)).toEqual(['On the ballot', 'More about this office']);
    expect(rowsOf(html)).toHaveLength(5);
    expect(controlsOf(html)).toContain(OFFICE_CONTROLS.allOfBallot);
  });

  it('says beside a known closing day that only the filing steps are missing', () => {
    const reasonOf = (office: Partial<OfficeDetail>): string | undefined =>
      /<div class="os-page__run"><p class="os-page__text">([^<]+)<\/p>/.exec(
        draw({ placeholder: true, ...office }),
      )?.[1];
    const filingDeadline = { date: '2027-01-29', time: '17:00', timezone: 'America/New_York' };
    expect(reasonOf({ filingStatus: 'open', filingDeadline })).toBe('No filing steps yet');
    expect(reasonOf({ filingStatus: 'dates_not_known', filingDeadline: null })).toBe(
      'No filing details yet',
    );
    // The closing hour has passed since the answer was made.
    const passed = { ...filingDeadline, date: '2027-01-19' };
    expect(reasonOf({ filingStatus: 'open', filingDeadline: passed })).toBe('Filing closed');
  });

  it('has the closed parts of the app, each a button that says its line', () => {
    const html = draw({
      powers: [{ powerId: 'p', name: 'Roads', description: '', relevance: 3 } as never],
      votesToWin: 1147,
      bodyPageUrl: 'https://clerk.example.test/',
    });
    expect(controlsOf(html).filter((id) => id.startsWith(OFFICE_CONTROLS.part))).toEqual(
      ['win', 'controls', 'where', 'contact'].map((id) => `${OFFICE_CONTROLS.part}-${id}`),
    );
    expect(html).toContain('aria-label="What it takes to win. 1,147 votes to win"');
    // The words shown are the words of the name, with a space where the name has its full stop.
    expect(html).toContain('<b>What it takes to win</b> <span>1,147 votes to win</span>');
    expect(html).toContain('<h3 class="os-page__part--where">');
  });

  it('never names anybody who says that they run', () => {
    const html = draw({ declaredRunnersCount: OFFICE.declaredRunners.length });
    expect(html).toContain('os-page__wait');
    for (const { user } of OFFICE.declaredRunners) {
      expect(user.handle).toBeTruthy();
      expect(html).not.toContain(user.handle);
      expect(html).not.toContain(user.id);
    }
  });

  it('of an office that has ended offers neither to save nor to follow it, and says why', () => {
    const html = draw({ retiredAt: '2026-01-01T00:00:00.000Z', endedOn: '2026-01-01' });
    expect(controlsOf(html)).toEqual([
      OFFICE_CONTROLS.share,
      `${OFFICE_CONTROLS.part}-where`,
      OFFICE_CONTROLS.discuss,
    ]);
    expect(html).toMatch(
      /os-page__bar3--not"><div class="os-page__run"><p class="os-page__text">[^<]+<\/p>/,
    );
  });

  it('marks a bar whose reason may stand over Follow, for an account too', () => {
    const bar = (html: string): string => /class="(os-page__bar3[^"]*)"/.exec(html)?.[1] ?? '';
    expect(bar(draw({ placeholder: true }))).toBe(
      'os-page__bar3 os-page__bar3--not os-page__bar3--line',
    );
    expect(bar(draw({ placeholder: true }, 'account'))).toBe('os-page__bar3 os-page__bar3--line');
    expect(bar(draw({ filingStatus: 'open' }))).toBe('os-page__bar3');
  });

  it('fits its title only in the windows large text makes of a phone, and no word breaks there', () => {
    const title = (name: string): string =>
      /<div class="(os-page__title[^"]*)"/.exec(draw({ title: name }))?.[1] ?? '';
    expect(title('Clerk')).toBe('os-page__title');
    const board = title('Durham County Board of Commissioners');
    expect(board).toContain('os-page__title--up-276');
    expect(board).toContain('os-page__title--up-300');
    expect(board).toContain('os-page__title--less-240');
    expect(board).not.toMatch(/--less-276|--small|-3[2-9]0/);
  });

  it('has a rule for each of its classes, and declares each color it names', () => {
    const all =
      draw(board(1)) +
      draw({ ...board(7), holdersNotKnown: 2 }) +
      draw({ ...candidates(2, 9), ...ballot(7) }) +
      draw({ ...candidates(2), declaredRunnersCount: 1 }) +
      draw({ filingStatus: 'open' }) +
      draw({ termYears: 4, payAnnualCents: 5_000_000 }) +
      draw({ retiredAt: '2026-01-01T00:00:00.000Z', endedOn: '2026-01-01' });
    for (const [, name] of all.matchAll(/(os-page__[\w-]+)/g)) {
      expect(OFFICE_HERO_CSS, name).toContain(`.${name ?? ''}`);
    }
    const rules = OFFICE_HERO_CSS.slice(tokensCss().length + 1);
    for (const [, name] of rules.matchAll(/var\((--[\w-]+)\)/g)) {
      expect(OFFICE_HERO_CSS, name).toContain(`${name ?? ''}:`);
    }
  });

  it('leaves the summary to browsers without scripts, and only to them', () => {
    expect(OFFICE_HERO_CSS).toContain('.os-page~*{display:none}');
    expect(OFFICE_HERO_CSS).toContain(
      '@media (scripting:none){#os-hero .os-page{display:none}.os-page~*{display:revert}',
    );
  });
});
