import { PAGE_HERO_CSS, PERSON_CONTROLS, tokensCss } from '@citizenrun/shared';
import type { PersonDetail } from '@citizenrun/shared';
import { personFactsOf } from '@citizenrun/shared/pages/person-facts';
import { describe, expect, it } from 'vitest';
import { EARLY_PRESS } from '../early-press.ts';
import { personDetailFixture } from './__fixtures__/details.ts';
import { pageTranslator } from './context.ts';
import type { PageContext } from './context.ts';
import { personView } from './person-view.ts';
import type { PersonViewInput } from './person-view.ts';

const APP = 'Fixture & <App>';
const CTX: PageContext = {
  t: pageTranslator(APP),
  appName: APP,
  origin: 'https://app.example.test',
  appStoreId: null,
};
const NOW = new Date('2026-06-01T12:00:00.000Z');
const OFFICE = {
  id: '01890000-0000-7000-8000-00000000c001',
  slug: 'fixture-treasurer',
  title: 'County Treasurer',
  state: 'OH',
  jurisdictionName: 'Fixture County',
  retiredAt: null,
};
const SEAT: PersonDetail['seats'][number] = {
  office: OFFICE,
  jurisdictionKind: 'county',
  seatLabel: null,
  since: '2019-01-07',
  until: null,
  termEnd: null,
  timezone: 'America/New_York',
  termEndedOn: null,
  governmentEndedOn: null,
  fieldMeta: {},
  nameProof: null,
  current: true,
  partyLabel: personDetailFixture.partyLabel,
  roles: [],
};
const PERSON: PersonDetail = {
  ...personDetailFixture,
  name: 'Ana <b>Reyes</b>',
  slug: 'ana-reyes',
  claimed: false,
  claimedBy: null,
  photo: null,
  photoCredit: null,
  retiredAt: null,
  website: 'https://ana.example.test/',
  seats: [SEAT],
  tools: { claims: true, links: false, help: false },
};
const seatOffice = {
  slug: OFFICE.slug,
  partisan: null,
  nextElection: { id: '01890000-0000-7000-8000-00000000c002', electionDate: '2027-11-02' },
  nextElectionDetail: null,
  nextVote: {
    electionDate: '2027-11-02',
    electionDateMeta: null,
    kind: 'general',
    isTheirs: true,
  },
} as const;

function draw(
  person: Partial<PersonDetail> = {},
  input: Partial<Omit<PersonViewInput, 'facts'>> = {},
): string {
  return personView(
    {
      viewer: 'visitor',
      facts: personFactsOf({ ...PERSON, ...person }, seatOffice, false),
      place: 'Fixture County',
      now: NOW,
      zone: 'America/New_York',
      ...input,
    },
    CTX,
  );
}
const controlsOf = (html: string): string[] =>
  [...html.matchAll(/data-os-control="([^"]+)"/g)].map((match) => match[1] ?? '');

describe("a person's page as the server writes it", () => {
  it('says the name, the office as a link and the next election, with their words escaped', () => {
    const html = draw();
    expect(html).toContain('<h1 class="os-page__heading">Ana &lt;b&gt;Reyes&lt;/b&gt;</h1>');
    expect(html).toContain('In office since 2019');
    expect(html).toContain('href="/office/fixture-treasurer"');
    expect(html).toContain('<b>County Treasurer</b><span>Fixture County</span>');
    expect(html).toContain('<p class="os-page__day">Tue, Nov 2, 2027</p>');
    expect(html).not.toMatch(/<form| style=|\son\w+=/);
    expect(html.endsWith(`${EARLY_PRESS}</div>`)).toBe(true);
  });

  it('gives the texts that can be its largest paint a class, by which a trace can name them', () => {
    // The app takes this page off, so only the trace still names what was painted (BUD-public-lcp).
    const html = draw();
    expect(html).toMatch(/<h1 class="os-page__heading">/);
    const bare = [...html.slice(html.indexOf('<h1')).matchAll(/<(?:h1|p)>[^<]+/g)].map(
      ([text]) => text,
    );
    expect(bare).toEqual([]);
  });

  it('has the controls the app then has, and one of Share, Follow and Discuss is carried out', () => {
    const html = draw();
    expect(controlsOf(html)).toEqual([
      PERSON_CONTROLS.share,
      `${PERSON_CONTROLS.part}-where`,
      PERSON_CONTROLS.claim,
      PERSON_CONTROLS.follow,
      PERSON_CONTROLS.discuss,
      PERSON_CONTROLS.claim,
    ]);
    expect(html.match(/ data-os-group="act"/g)).toHaveLength(5);
    expect(html).toContain('aria-label="Follow Ana &lt;b&gt;Reyes&lt;/b&gt;"');
  });

  it('says nothing to a person with an account that is theirs alone', () => {
    const html = draw({}, { viewer: 'account' });
    expect(controlsOf(html)).not.toContain(PERSON_CONTROLS.follow);
    expect(html).toContain('<i class="os-page__follow"></i>');
    expect(html).not.toContain('os-frame__bar');
    expect(html.match(/class="os-frame__place/g)?.length).toBeGreaterThanOrEqual(5);
  });

  it('stops under the date of a claimed page, whose owner it never names', () => {
    const html = draw({ claimed: true, claimedBy: personDetailFixture.claimedBy });
    expect(html).toContain('Tue, Nov 2, 2027');
    expect(html).not.toContain('os-page__more');
    expect(html).not.toContain('os-page__quiet');
    expect(html).not.toContain('test_marker_handle');
    expect(html).toContain('<div class="os-page__plate" aria-hidden="true"></div>');
  });

  it('offers nothing to press on a page that is no longer listed but Share', () => {
    expect(controlsOf(draw({ retiredAt: '2026-01-01T00:00:00.000Z' }))).toEqual([
      PERSON_CONTROLS.share,
    ]);
  });

  it('draws the photo, with its credit, and links a website only where its address is safe', () => {
    const photo = {
      kind: 'image' as const,
      key: 'aa/photo.webp',
      url: 'https://media.example.test/aa/photo.webp',
      width: 600,
      height: 600,
      blurhash: null,
      thumb: null,
      poster: null,
      durationMs: null,
    };
    const html = draw({ photo, photoCredit: 'Office of the Clerk' });
    expect(html).toContain('<img src="/m/aa/photo.webp" alt="" decoding="async">');
    expect(html).toContain('Photo: Office of the Clerk.');
    expect(html).toContain('href="https://ana.example.test/" target="_blank"');
    expect(draw({ website: 'javascript:alert(1)' })).not.toContain('javascript:');
  });

  it('fits a long name as the app does: the plate gives way before a word breaks', () => {
    const title = (name: string): string =>
      /<div class="(os-page__title[^"]*)"/.exec(draw({ name }))?.[1] ?? '';
    expect(title('Ana Reyes')).toBe('os-page__title os-page__title--small-240');
    expect(title('Marisol Vandermeersch')).toMatch(/os-page__title--(small|up)-360/);
    expect(title('Bartholomew Wolfeschlegelsteinhausen')).toMatch(/--less.*--up-360/);
    expect(title('Bartholomew Wolfeschlegelsteinhausen')).not.toContain('-1024');
  });

  it('fits it too in the windows large text makes of a phone', () => {
    const title = /<div class="(os-page__title[^"]*)"/.exec(draw({ name: 'Marilyn Strickland' }));
    // 360 points at 150, 130 and 125 percent. From 300 on the name stands beside the whole plate.
    expect(title?.[1]).toMatch(/--up-240 .*--small-276 .*--small-288$/);
  });

  it('has no line between the two of a folded part', () => {
    // The page keeps its spaces, and one between two blocks would be drawn as a line.
    expect(PAGE_HERO_CSS).toContain('.os-page__part .os-page__said{white-space:normal}');
  });

  it('has a rule for each of its classes, and declares each color it names', () => {
    const all =
      draw() + draw({ name: 'Bartholomew Wolfeschlegelsteinhausen' }) + draw({ seats: [] });
    for (const [, name] of all.matchAll(/(os-page__[\w-]+)/g)) {
      expect(PAGE_HERO_CSS, name).toContain(`.${name ?? ''}`);
    }
    const rules = PAGE_HERO_CSS.slice(tokensCss().length + 1);
    for (const [, name] of rules.matchAll(/var\((--[\w-]+)\)/g)) {
      expect(PAGE_HERO_CSS, name).toContain(`${name ?? ''}:`);
    }
  });

  it('leaves the summary to browsers without scripts, and only to them', () => {
    expect(PAGE_HERO_CSS).toContain('.os-page~*{display:none}');
    expect(PAGE_HERO_CSS).toContain(
      '@media (scripting:none){#os-hero .os-page{display:none}.os-page~*{display:revert}',
    );
  });
});
