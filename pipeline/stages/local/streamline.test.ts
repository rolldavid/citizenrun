import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { extractHtmlText } from '../../crawlers/text-html.ts';
import { isQuoteGrounded, textKeys } from '../../extract/grounding.ts';
import type { GoverningBodyRow } from '../../crawl/registry-schema.ts';
import { bodyFacts, metropolitanDistrict } from './bodies.ts';
import type { BodyOffice, StoredBodyPage } from './bodies.ts';

const DISTRICT = 'Fixture Metropolitan District';
const UNIT = 'census:990107';
const SITE = 'https://fixture.example.gov/';
const URL = SITE + 'board-members';
const CHECKED = '2026-12-17T00:00:00.000Z';
const REF = {
  slug: 'zz-fixture-board',
  template_key: 'metropolitan-district-board',
  office_type_id: 'special-district-other',
  jurisdiction_kind: 'special_district',
  jurisdiction_key: UNIT,
  seats: 5,
} as const;
const ROW = {
  source_key: REF.slug,
  jurisdiction_key: UNIT,
  office_type_id: REF.office_type_id,
  placeholder: false,
  seats: 5,
  title: DISTRICT + ' Board of Directors',
};
const OFFICE: BodyOffice = {
  slug: REF.slug,
  jurisdictionKey: UNIT,
  officeTypeId: REF.office_type_id,
  seats: 5,
  label: null,
  districtBoard: DISTRICT,
};
const BODY: GoverningBodyRow = {
  unit_key: UNIT,
  office_type_ids: [REF.office_type_id],
  name: 'Board Members',
  site: SITE,
  platform: 'civicplus',
  pages: [{ url: URL, role: 'members', page_kind: 'roster' }],
  found_via: 'unit_website',
  read_on: '2026-12-01',
  terms: { url: null, read_on: '2026-12-01', decision: 'no_terms_found' },
};

const card = (name: string, position = 'Director', term = 'Expires May 2027') =>
  `<article><a class="inner" href="/profile"><header><h3><span>${name}</span></h3></header><p class="teaser"><strong>Position:</strong> ${position}<br><strong>Term:</strong> ${term}<br><strong>Email:</strong> omit@example.org<br><span></span></p></a></article>`;
const INTRO = '<header><h1>' + DISTRICT + '</h1></header><main><h2>Board Members</h2>';
const FIRST = card('Rin Ash', 'President', 'Term Expires: May, 2029');
const SECOND = card('Quill Rivers', 'Director', '2023–2027');
const PAGE = INTRO + FIRST + SECOND + '</main>';

function read(
  html = PAGE,
  checked: Partial<StoredBodyPage> = {},
  offices: BodyOffice[] = [OFFICE],
  body = BODY,
) {
  const page: StoredBodyPage = {
    url: URL,
    html,
    checkedAt: CHECKED,
    checkedUnit: UNIT,
    ...checked,
  };
  return bodyFacts({ bodies: [body], offices, pages: new Map([[URL, page]]), today: '2026-12-20' })
    .members;
}

describe('Streamline board profiles', () => {
  it('binds only the expanded metropolitan board to its jurisdiction and office', () => {
    expect(metropolitanDistrict('CO', REF, ROW)).toBe(DISTRICT);
    expect(metropolitanDistrict('CO', REF, undefined)).toBeUndefined();
    expect(metropolitanDistrict('ZZ', REF, ROW)).toBeUndefined();
    expect(
      metropolitanDistrict('CO', { ...REF, template_key: 'water-board' }, ROW),
    ).toBeUndefined();
    for (const extra of [
      { seats: 1 },
      { placeholder: true },
      { jurisdiction_key: 'census:991000' },
      { source_key: 'zz-other' },
      { office_type_id: 'mayor' },
      { title: 'Fixture Metropolitan District Nos. 1-3 Board of Directors' },
    ]) {
      expect(metropolitanDistrict('CO', REF, { ...ROW, ...extra })).toBeUndefined();
    }
  });
  it('grounds visible current positions with original precision and no contacts or profile link', () => {
    const members = read();
    expect(members).toHaveLength(2);
    expect(members.find(({ name }) => name === 'Rin Ash')).toMatchObject({
      family: 'streamline',
      name: 'Rin Ash',
      title: 'President',
      since: null,
      term_end: '2029-05',
      source_url: URL,
      checked_at: CHECKED,
      office_key: REF.slug,
      member_page: null,
    });
    expect(members.find(({ name }) => name === 'Quill Rivers')).toMatchObject({
      name: 'Quill Rivers',
      since: '2023',
      term_end: '2027',
    });
    const keys = textKeys(extractHtmlText(PAGE));
    for (const member of members) {
      expect(member.term_quote).toEqual(member.quote);
      expect(isQuoteGrounded(member.quote, keys)).toBe(true);
      expect(JSON.stringify(member)).not.toMatch(/omit|email|profile/i);
    }
  });
  it('rejects stale, future, unbound and misplaced cache entries', () => {
    for (const bad of [
      { checkedAt: '2026-11-19T00:00:00.000Z' },
      { checkedAt: '2026-12-21T00:00:00.000Z' },
      { checkedUnit: 'census:991000' },
      { url: SITE },
    ])
      expect(read(PAGE, bad)).toEqual([]);
    for (const extra of [
      { districtBoard: 'Other Metropolitan District' },
      { seats: 1 },
      { label: 'District 1' },
    ])
      expect(read(PAGE, {}, [{ ...OFFICE, ...extra }])).toEqual([]);
    expect(read(PAGE, {}, [OFFICE, { ...OFFICE, slug: 'zz-another' }])).toEqual([]);
    expect(
      read(PAGE, {}, [OFFICE], {
        ...BODY,
        pages: [{ url: URL, role: 'meetings', page_kind: 'site' }],
      }),
    ).toEqual([]);
  });
  it('declines group boards, inconsistent or repeated identities and excess cards', () => {
    for (const html of [
      PAGE.replace(DISTRICT, DISTRICT + ' Nos. 1-3'),
      PAGE.replace('Board Members', 'Former Board Members'),
      PAGE.replace('Board Members', 'Staff'),
      PAGE.replace('Quill Rivers', 'Rin J. Ash'),
      PAGE.replace(FIRST, FIRST.repeat(5)),
      PAGE.replace(FIRST, FIRST + '<h2>Staff</h2>'),
      PAGE.replace(FIRST, FIRST + '<h3>Former members</h3>'),
      PAGE.replace(SECOND, '<aside>' + SECOND + '</aside>'),
      PAGE.replace(SECOND, SECOND.replace('<header>', '<header aria-hidden="true">')),
    ])
      expect(read(html)).toEqual([]);
  });
  it('requires an explicit current term, board role and plain name on the same card', () => {
    for (const term of [
      '2027',
      'May 2029',
      'Expires 2026',
      'Ends May 2025',
      '2027-2029',
      'Expires May 2041',
      'Expires May 2028',
      '2019-2027',
      '2023-2027 resigned',
      '',
    ]) {
      expect(
        read(PAGE.replace(SECOND, card('Quill Rivers', 'Director', term))).map((r) => r.name),
      ).toEqual(['Rin Ash']);
    }
    for (const other of [
      card('Seat Vacant'),
      card('Quill Rivers, Former'),
      card('Quill Rivers', 'Executive Director'),
      card('Quill Rivers', 'Director District 4'),
      card('Quill Rivers', 'Secretary'),
    ]) {
      expect(read(PAGE.replace(SECOND, other)).map((r) => r.name)).toEqual(['Rin Ash']);
    }
  });
  it('observes fresh listed directors without turning an ambiguous term label into an end date', () => {
    const page =
      INTRO +
      card('Rin Ash', 'President', 'May 2027') +
      card('Quill Rivers', 'Director', '2029') +
      card('Kit Cedar', 'Board Member', 'May 2029') +
      '</main>';
    const members = read(page);
    expect(members).toHaveLength(3);
    for (const member of members) {
      expect(member).toMatchObject({
        term_end: null,
        since: null,
        term_quote: null,
        checked_at: CHECKED,
      });
      expect(member.quote).toMatch(/Term: (?:May )?202[79]$/);
    }
    expect(read(page, { checkedAt: '2026-12-12T12:00:00.000Z' })).toEqual([]);
    for (const bad of ['May 2025', '2026', 'May 2028', 'May 2029', '2031', 'Starts 2027', ''])
      expect(read(page.replace('May 2027', bad))).toEqual([]);
  });
  it('leaves navigation, hidden content, unlabelled cards and unrelated article headers out of extracted text', () => {
    const unrelated = '<article><header><h3>Unrelated</h3></header><p>Article.</p></article>';
    expect(extractHtmlText(unrelated)).toEqual('Article.');
    const html =
      INTRO +
      unrelated +
      '<nav>' +
      FIRST +
      '</nav>' +
      FIRST.replace('Term:', 'Position:') +
      SECOND.replace('<header>', '<header hidden>') +
      '</main>';
    expect(extractHtmlText(html)).not.toMatch(
      /Unrelated|Rin Ash|Quill Rivers|Fixture Metropolitan District/,
    );
    expect(extractHtmlText(PAGE.replace('Board Members', 'Office Staff'))).not.toMatch(
      /Rin Ash|Quill Rivers/,
    );
  });

  it('blocks expired special-district Streamline members and lists unparsed numeric term fields without seating', () => {
    const fixtureDir = join(import.meta.dirname, '../../crawlers/parsers/bodies/__fixtures__');
    const runSpecial = (file: string, url: string, today = '2026-12-27') => {
      const html = readFileSync(join(fixtureDir, file), 'utf8');
      const site = new globalThis.URL(url).origin + '/';
      const office: BodyOffice = {
        slug: 'zz-special-district-board',
        jurisdictionKey: UNIT,
        officeTypeId: 'special-district-other',
        seats: 5,
        label: null,
      };
      const body: GoverningBodyRow = {
        ...BODY,
        site,
        pages: [{ url, role: 'members', page_kind: 'roster' }],
      };
      const stored: StoredBodyPage = {
        url,
        html,
        checkedAt: `${today}T00:00:00.000Z`,
        checkedUnit: UNIT,
      };
      return bodyFacts({
        bodies: [body],
        offices: [office],
        pages: new Map([[url, stored]]),
        today,
      });
    };

    // Alpine Springs: 4 expired members (2026-11-30) blocked, only Bert Clement (2028-11-30) seated.
    const alpine = runSpecial(
      'streamline-alpine-springs.html',
      'https://www.alpinesprings.org/board-members',
    );
    expect(alpine.members.map((m) => [m.name, m.term_end])).toEqual([
      ['Bert Clement', '2028-11-30'],
    ]);
    expect(alpine.counts['members_not_current']).toBe(4);
    expect(alpine.listed).toEqual([]);

    // Apple Valley Foothill: Next election date fields hold digits with no parsed term end -> listed, not seated.
    const avfcwd = runSpecial(
      'streamline-avfcwd.html',
      'https://avfcwd.specialdistrict.org/board-members',
    );
    expect(avfcwd.members).toEqual([]);
    expect(avfcwd.counts['members_unparsed_term']).toBe(5);
    expect(avfcwd.listed.map((r) => [r.name, r.reason])).toEqual([
      ['Justin Miller', 'unparsed_term'],
      ['Duane Penfold', 'unparsed_term'],
      ['Janet Fonseca', 'unparsed_term'],
      ['Harold Nobles', 'unparsed_term'],
      ['Suzi Smith', 'unparsed_term'],
    ]);

    // Seeley (5/5) and Chester (5/5): all current members seated cleanly.
    const seeley = runSpecial(
      'streamline-seeley-water.html',
      'https://seeleywater.specialdistrict.org/board-members',
    );
    expect(seeley.members).toHaveLength(5);
    expect(seeley.listed).toEqual([]);

    const chester = runSpecial(
      'streamline-chester-pud.html',
      'https://www.chesterpud.org/board-members',
    );
    expect(chester.members).toHaveLength(5);
    expect(chester.members.every((m) => m.term_end === '2027-12-03')).toBe(true);
    expect(chester.listed).toEqual([]);
  });
});
