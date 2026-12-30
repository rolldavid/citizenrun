import { OFFICE_CONTROLS, OFFICE_HERO_CSS, tokensCss } from '@citizenrun/shared';
import type { OfficeDetail } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { EARLY_PRESS } from '../early-press.ts';
import {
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
const controlsOf = (html: string): string[] =>
  [...html.matchAll(/data-os-control="([^"]+)"/g)].map((match) => match[1] ?? '');
const rowsOf = (html: string): string[] =>
  [...html.matchAll(/href="\/c\/(holder-\d+)"/g)].map((match) => match[1] ?? '');

describe("an office's page as the server writes it", () => {
  it('says the office, its place and its topic, with their words escaped', () => {
    const html = draw();
    expect(html).toContain('<h1>County &lt;b&gt;Clerk&lt;/b&gt;</h1><p>Fixture County');
    expect(html).toMatch(/<div class="os-page__topic"><p><svg[\s\S]*?<span>Schools<\/span>/);
    expect(html).toMatch(/<div class="os-page__plate" aria-hidden="true"><svg/);
    expect(html).not.toMatch(/<form| style=|\son\w+=/);
    expect(html.endsWith(`${EARLY_PRESS}</div>`)).toBe(true);
  });

  it('has the controls the app then has, each carried out by it', () => {
    const html = draw(board(3));
    expect(controlsOf(html)).toEqual([
      OFFICE_CONTROLS.bookmark,
      OFFICE_CONTROLS.share,
      OFFICE_CONTROLS.heldBy,
      OFFICE_CONTROLS.run,
      OFFICE_CONTROLS.follow,
      OFFICE_CONTROLS.discuss,
    ]);
    expect(html.match(/ data-os-group="act"/g)).toHaveLength(6);
  });

  it('says nothing to a person with an account that is theirs alone', () => {
    const controls = controlsOf(draw({}, 'account'));
    expect(controls).toEqual([OFFICE_CONTROLS.share, OFFICE_CONTROLS.discuss]);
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

  it('never names anybody who says that they run', () => {
    const html = draw();
    for (const { user } of OFFICE.declaredRunners) {
      expect(user.handle).toBeTruthy();
      expect(html).not.toContain(user.handle);
    }
  });

  it('of an office that has ended offers neither to save nor to follow it, and says why', () => {
    const html = draw({ retiredAt: '2026-01-01T00:00:00.000Z', endedOn: '2026-01-01' });
    expect(controlsOf(html)).toEqual([OFFICE_CONTROLS.share, OFFICE_CONTROLS.discuss]);
    expect(html).toMatch(/os-page__bar3--not"><div class="os-page__run"><p>[^<]+<\/p>/);
  });

  it('has a rule for each of its classes, and declares each color it names', () => {
    const all =
      draw(board(1)) +
      draw(board(7)) +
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
