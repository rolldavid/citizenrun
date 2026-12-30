import { describe, expect, expectTypeOf, it } from 'vitest';
import type { TFunction } from '../i18n/format/t-function.ts';
import { createI18n } from '../i18n/index.ts';
import type { CandidacyStatus, OfficeDetail, PersonDetail } from '../schemas/civic.ts';
import type { PostView } from '../schemas/posts.ts';
import type { UserProfile } from '../schemas/user-profile.ts';
import { PublicPageMetaSchema } from '../schemas/web.ts';
import {
  committeePageMeta,
  cutAtSentenceEnd,
  cutAtWord,
  explorePageMeta,
  landingPageMeta,
  measurePageMeta,
  methodPageMeta,
  notFoundPageMeta,
  officePageMeta,
  personFundingLine,
  personPageMeta,
  personRecordLine,
  postPageMeta,
  recordPageMeta,
  topicRecordLine,
  userPageMeta,
} from './page-meta.ts';
import type {
  MetaOfficeRef,
  OfficeMetaInput,
  PageMetaContext,
  PersonMetaInput,
  PostMetaInput,
  UserMetaInput,
} from './page-meta.ts';
import { personStanding } from './person-standing.ts';

const ORIGIN = 'https://example.org';
const t = createI18n({ lng: 'en', appName: 'Fixture App' }).getFixedT('en') as unknown as TFunction;

describe('the record page heads', () => {
  it('recordPageMeta: the person name, the plain description, indexed, no image', () => {
    const meta = recordPageMeta(
      { name: 'Fixture Person', path: '/c/fixture-person/funding' },
      t,
      ORIGIN,
    );
    expect(meta).toEqual({
      title: 'Fixture Person: Record | Fixture App',
      description: 'Record',
      canonicalUrl: 'https://example.org/c/fixture-person/funding',
      robots: 'index',
      ogType: 'website',
      image: null,
      twitterCard: 'summary',
      appleItunesApp: null,
      locale: 'en_US',
    });
    expect(PublicPageMetaSchema.parse(meta)).toEqual(meta);
  });

  it('committeePageMeta: the committee name and the plain description', () => {
    const meta = committeePageMeta(
      { name: 'Fixture PAC', path: '/committees/C99999901' },
      t,
      ORIGIN,
    );
    expect(meta.title).toBe('Fixture PAC: Committee | Fixture App');
    expect(meta.description).toBe('Committee');
    expect(meta.canonicalUrl).toBe('https://example.org/committees/C99999901');
    expect(meta.robots).toBe('index');
    expect(meta.image).toBeNull();
    expect(meta.twitterCard).toBe('summary');
    expect(meta.appleItunesApp).toBeNull();
  });

  it('committeePageMeta: the receipts of its newest period when they are known', () => {
    const meta = committeePageMeta(
      {
        name: 'Fixture PAC',
        path: '/committees/C99999901',
        receipts: { cents: 123_456_700, cycle: 2026 },
      },
      t,
      ORIGIN,
    );
    expect(meta.description).toBe('Fixture PAC reported $1,234,567 in receipts for 2025-26.');
    expect(
      committeePageMeta(
        { name: 'Fixture PAC', path: '/committees/C99999901', receipts: null },
        t,
        ORIGIN,
      ).description,
    ).toBe('Committee');
  });

  it('personFundingLine: a period raised, and a state window as it was filed', () => {
    expect(personFundingLine({ cents: 400_000_000, cycle: 2026 }, t)).toBe(
      'Raised $4,000,000 in 2025-26.',
    );
    expect(personFundingLine({ cents: 5_000_050, from: '2025-01-01', to: '2026-06-30' }, t)).toBe(
      'Reported $50,000.50 in itemized contributions from January 1, 2025 to June 30, 2026.',
    );
  });

  it('methodPageMeta: how we count and corrections', () => {
    const count = methodPageMeta({ page: 'how_we_count', path: '/how-we-count' }, t, ORIGIN);
    expect(count.title).toBe('How we count | Fixture App');
    expect(count.description).toBe(
      'How votes and committee money are shown, and what is not shown.',
    );
    expect(count.canonicalUrl).toBe('https://example.org/how-we-count');
    const corrections = methodPageMeta({ page: 'corrections', path: '/corrections' }, t, ORIGIN);
    expect(corrections.title).toBe('Corrections | Fixture App');
    expect(corrections.description).toBe('Label changes and corrections in force.');
    expect(corrections.canonicalUrl).toBe('https://example.org/corrections');
    for (const meta of [count, corrections]) {
      expect(meta.robots).toBe('index');
      expect(meta.image).toBeNull();
      expect(meta.twitterCard).toBe('summary');
    }
  });

  it('a name is taken as text, never as markup or a key', () => {
    const meta = recordPageMeta({ name: '<b>{{appName}}</b>', path: '/c/x/funding' }, t, ORIGIN);
    expect(meta.title).toBe('<b>{{appName}}</b>: Record | Fixture App');
  });

  it('recordPageMeta on a record page: the record line as the description', () => {
    const one = recordPageMeta(
      {
        name: 'Fixture Person',
        path: '/c/fixture-person/record',
        line: personRecordLine({ count: 1 }, t),
      },
      t,
      ORIGIN,
    );
    expect(one.title).toBe('Fixture Person: Record | Fixture App');
    expect(one.description).toBe('1 recorded vote, listed by topic.');
    expect(one.canonicalUrl).toBe('https://example.org/c/fixture-person/record');
    expect(personRecordLine({ count: 1200 }, t)).toBe('1,200 recorded votes, listed by topic.');
    const topic = recordPageMeta(
      {
        name: 'Fixture Person',
        path: '/c/fixture-person/record/housing',
        line: topicRecordLine({ count: 7, topic: 'Fixture housing topic' }, t),
      },
      t,
      ORIGIN,
    );
    expect(topic.description).toBe('7 recorded votes on Fixture housing topic.');
    expect(topicRecordLine({ count: 1, topic: 'Fixture topic' }, t)).toBe(
      '1 recorded vote on Fixture topic.',
    );
    const plain = recordPageMeta(
      { name: 'Fixture Person', path: '/c/fixture-person/record', line: null },
      t,
      ORIGIN,
    );
    expect(plain.description).toBe('Record');
    for (const meta of [one, topic, plain]) {
      expect(meta.robots).toBe('index');
      expect(meta.image).toBeNull();
      expect(PublicPageMetaSchema.parse(meta)).toEqual(meta);
    }
  });

  it('measurePageMeta: the identifier, the measure line or the plain word, indexed, no image', () => {
    const meta = measurePageMeta(
      {
        identifier: 'H.R. 6500',
        path: '/measures/hr-6500-119',
        title: 'Fixture Housing Act',
        votedOn: '2025-03-10',
      },
      t,
      ORIGIN,
    );
    expect(meta).toEqual({
      title: 'H.R. 6500: Measure | Fixture App',
      description: 'H.R. 6500: Fixture Housing Act. Voted March 10, 2025.',
      canonicalUrl: 'https://example.org/measures/hr-6500-119',
      robots: 'index',
      ogType: 'website',
      image: null,
      twitterCard: 'summary',
      appleItunesApp: null,
      locale: 'en_US',
    });
    expect(PublicPageMetaSchema.parse(meta)).toEqual(meta);
    // No vote date or no title: the plain word.
    const plain = measurePageMeta(
      { identifier: 'H.R. 6500', path: '/measures/hr-6500-119', title: 'Fixture', votedOn: null },
      t,
      ORIGIN,
    );
    expect(plain.description).toBe('Measure');
    expect(
      measurePageMeta({ identifier: 'S. 1', path: '/measures/s-1' }, t, ORIGIN).description,
    ).toBe('Measure');
    expect(plain.robots).not.toBe('noindex');
    expect(plain.image).toBeNull();
  });

  it('an identifier and a title are taken as text', () => {
    const meta = measurePageMeta(
      {
        identifier: '<i>{{appName}}</i>',
        path: '/measures/x',
        title: '{{name}}',
        votedOn: '2025-01-02',
      },
      t,
      ORIGIN,
    );
    expect(meta.title).toBe('<i>{{appName}}</i>: Measure | Fixture App');
    expect(meta.description).toBe('<i>{{appName}}</i>: {{name}}. Voted January 2, 2025.');
  });
});

const APP_ORIGIN = 'https://app.example.test';
const OFFICE_ID = '0190a5b2-0000-7000-8000-000000000001';
const PERSON_ID = '0190a5b2-0000-7000-8000-000000000002';
const USER_ID = '0190a5b2-0000-7000-8000-000000000003';
const POST_ID = '0190a5b2-0000-7000-8000-000000000004';
const HASH = '0123456789abcdef';
const OFFICE: OfficeMetaInput = {
  id: OFFICE_ID,
  slug: 'fixture-clerk',
  title: 'County Clerk',
  jurisdiction: { name: 'Fixture County', state: 'ZZ' },
  retiredAt: null,
  endedOn: null,
};
const SENTENCES = [
  'County Clerk, Fixture County.',
  'Pays $52,900 a year.',
  'About 2,100 votes to win.',
];

function ctx(overrides: Partial<PageMetaContext> = {}): PageMetaContext {
  return { t, origin: APP_ORIGIN, appStoreId: null, image: { hash: HASH, alt: 'A' }, ...overrides };
}

/** A sentence of exactly `length` characters, ending with a full stop. */
function sentence(length: number, word = 'word'): string {
  let text = '';
  while (text.length < length - 1) {
    text += text === '' ? word : ` ${word}`;
  }
  return `${text.slice(0, length - 1)}.`;
}

describe('the public page heads', () => {
  it('the entity reads satisfy the builder inputs', () => {
    expectTypeOf<OfficeDetail>().toExtend<OfficeMetaInput>();
    expectTypeOf<PersonDetail>().toExtend<PersonMetaInput>();
    expectTypeOf<UserProfile>().toExtend<UserMetaInput>();
    expectTypeOf<PostView>().toExtend<PostMetaInput>();
  });

  it('office meta follows the template', () => {
    const meta = officePageMeta(OFFICE, SENTENCES, ctx());
    expect(meta).toEqual({
      title: 'County Clerk, Fixture County, ZZ | Fixture App',
      description: 'Pays $52,900 a year. About 2,100 votes to win.',
      canonicalUrl: 'https://app.example.test/office/fixture-clerk',
      robots: 'index',
      ogType: 'website',
      image: {
        url: `https://app.example.test/og/office/${OFFICE_ID}.png?v=0123456789abcdef`,
        width: 1200,
        height: 630,
        alt: 'A',
      },
      twitterCard: 'summary_large_image',
      appleItunesApp: null,
      locale: 'en_US',
    });
    expect(PublicPageMetaSchema.parse(meta)).toEqual(meta);
  });

  it('the first sentence alone when there is no other', () => {
    const meta = officePageMeta(OFFICE, SENTENCES.slice(0, 1), ctx());
    expect(meta.description).toBe('County Clerk, Fixture County.');
  });

  it('a retired office is noindex', () => {
    const meta = officePageMeta(
      { ...OFFICE, retiredAt: '2026-01-01T00:00:00.000Z' },
      SENTENCES,
      ctx(),
    );
    expect(meta.robots).toBe('noindex');
  });

  it('an office whose government has ended is noindex', () => {
    const meta = officePageMeta({ ...OFFICE, endedOn: '2026-06-30' }, SENTENCES, ctx());
    expect(meta.robots).toBe('noindex');
  });

  it('the description is cut at a sentence end', () => {
    const rest = [sentence(70, 'pay'), sentence(79, 'vote'), sentence(79, 'date')];
    expect(rest.join(' ')).toHaveLength(230);
    const meta = officePageMeta(OFFICE, [SENTENCES[0] ?? '', ...rest], ctx());
    expect(meta.description).toBe(`${rest[0] ?? ''} ${rest[1] ?? ''}`);
    expect(meta.description).toHaveLength(150);
  });

  it('one long sentence is cut at a word', () => {
    const long = sentence(260, 'clerk');
    const meta = officePageMeta(OFFICE, [SENTENCES[0] ?? '', long], ctx());
    expect(meta.description.length).toBeLessThanOrEqual(200);
    expect(meta.description.endsWith('\u2026')).toBe(true);
    const head = meta.description.slice(0, -1);
    expect(long.startsWith(head)).toBe(true);
    expect(long.charAt(head.length)).toBe(' ');
  });

  it('the win line follows the civic sentences, whole or in its longest form that fits', () => {
    const long = 'Won by 120 votes in 2026 \u00b7 Fixture Holder raised $4,000,000';
    const short = 'Fixture Holder raised $4,000,000';
    const civic = 'Pays $52,900 a year. About 2,100 votes to win.';
    expect(officePageMeta(OFFICE, SENTENCES, ctx(), [long, short]).description).toBe(
      `${civic} ${long}`,
    );
    const filler = sentence(100, 'pay');
    const tight = officePageMeta(OFFICE, ['A.', civic, filler], ctx(), [long, short]);
    expect(tight.description).toBe(`${civic} ${filler} ${short}`);
    expect(tight.description.length).toBeLessThanOrEqual(200);
    // With no room for any form, the last civic sentences give way to the shortest.
    const full = [civic, sentence(70, 'pay'), sentence(70, 'date')];
    const cut = officePageMeta(OFFICE, ['A.', ...full], ctx(), [long, short]);
    expect(cut.description).toBe(`${full[0] ?? ''} ${full[1] ?? ''} ${short}`);
    expect(cut.description.length).toBeLessThanOrEqual(200);
    // One sentence that leaves no room stands alone.
    const alone = officePageMeta(OFFICE, ['A.', sentence(195, 'clerk')], ctx(), [short]);
    expect(alone.description).toBe(sentence(195, 'clerk'));
    expect(officePageMeta(OFFICE, SENTENCES, ctx(), []).description).toBe(civic);
  });

  it('no image gives a summary card', () => {
    const meta = officePageMeta(OFFICE, SENTENCES, ctx({ image: null }));
    expect(meta.image).toBeNull();
    expect(meta.twitterCard).toBe('summary');
  });

  it('the banner carries the store id and the canonical url', () => {
    const meta = officePageMeta(OFFICE, SENTENCES, ctx({ appStoreId: '1234567890' }));
    expect(meta.appleItunesApp).toBe(
      'app-id=1234567890, app-argument=https://app.example.test/office/fixture-clerk',
    );
  });

  const HOLDER_OFFICE: MetaOfficeRef = {
    title: 'County Treasurer',
    jurisdictionName: 'Fixture County',
    state: 'ZZ',
  };
  const RACE_OFFICE: MetaOfficeRef = {
    title: 'Mayor',
    jurisdictionName: 'Fixture City',
    state: 'ZZ',
  };

  const NOW = new Date('2026-06-01T12:00:00.000Z');

  type Known = PersonMetaInput & Parameters<typeof personStanding<MetaOfficeRef, Race>>[0];
  type Race = { status: CandidacyStatus; electionDate: string; office: MetaOfficeRef };

  function person(status: CandidacyStatus | null, seats: Known['seats'] = []): Known {
    return {
      id: PERSON_ID,
      slug: 'fixture-person',
      name: 'Fixture Person',
      retiredAt: null,
      candidacies:
        status === null ? [] : [{ status, electionDate: '2026-11-03', office: RACE_OFFICE }],
      seats,
    };
  }

  /** The head of the person's page, as the server builds it. */
  function headOf(input: Known, lines: readonly (string | null)[] = [], now = NOW) {
    return personPageMeta(input, ctx(), { standing: personStanding(input, now), lines });
  }

  const PERSON_CASES: ReadonlyArray<readonly [Known, string]> = [
    [
      person('committee_registered'),
      'Fixture Person registered a campaign committee for Mayor, Fixture City, ZZ.',
    ],
    [person('filed'), 'Fixture Person filed for Mayor, Fixture City, ZZ.'],
    [person('qualified'), 'Fixture Person filed for Mayor, Fixture City, ZZ.'],
    [person('on_ballot'), 'Fixture Person filed for Mayor, Fixture City, ZZ.'],
    [person('advanced'), 'Fixture Person filed for Mayor, Fixture City, ZZ.'],
    [person('won'), 'Fixture Person won the election for Mayor, Fixture City, ZZ.'],
    [
      person('lost', [
        { current: false, termEndedOn: null, office: RACE_OFFICE },
        { current: true, termEndedOn: null, office: HOLDER_OFFICE },
      ]),
      'Fixture Person holds the office of County Treasurer, Fixture County, ZZ.',
    ],
    // D-1111: a term that ended with no successor on file is never said to be held.
    [
      person(null, [{ current: true, termEndedOn: '2027-01-04', office: HOLDER_OFFICE }]),
      'Fixture Person held the office of County Treasurer, Fixture County, ZZ. The term has ended.',
    ],
    [
      person(null, [{ current: false, termEndedOn: '2027-01-04', office: HOLDER_OFFICE }]),
      'Fixture Person on Fixture App.',
    ],
    [person('withdrawn'), 'Fixture Person on Fixture App.'],
    [person(null), 'Fixture Person on Fixture App.'],
  ];

  it('a seat with no word on the end of its term is held', () => {
    const seat = { current: true, termEndedOn: null, office: HOLDER_OFFICE };
    const older = structuredClone(seat);
    Reflect.deleteProperty(older, 'termEndedOn');
    expect(headOf(person(null, [older]))).toEqual(headOf(person(null, [seat])));
  });

  it('person descriptions follow the newest candidacy', () => {
    for (const [input, expected] of PERSON_CASES) {
      const meta = headOf(input);
      expect(meta.description).toBe(expected);
      expect(meta.title).toBe('Fixture Person | Fixture App');
      expect(meta.canonicalUrl).toBe('https://app.example.test/c/fixture-person');
      expect(meta.image?.url).toBe(`https://app.example.test/og/person/${PERSON_ID}.png?v=${HASH}`);
      expect(meta.ogType).toBe('profile');
      expect(meta.robots).toBe('index');
    }
    // Only the newest candidacy counts.
    const older = { status: 'won' as const, electionDate: '2022-11-08', office: HOLDER_OFFICE };
    const newest = {
      status: 'withdrawn' as const,
      electionDate: '2026-11-03',
      office: RACE_OFFICE,
    };
    expect(headOf({ ...person(null), candidacies: [newest, older] }).description).toBe(
      'Fixture Person on Fixture App.',
    );
    const retired = headOf({ ...person('filed'), retiredAt: '2026-01-01T00:00:00.000Z' });
    expect(retired.robots).toBe('noindex');
  });

  it('a race whose election was held gives way to the seat held', () => {
    const later = new Date('2026-12-01T12:00:00.000Z');
    const holder = person('filed', [{ current: true, termEndedOn: null, office: HOLDER_OFFICE }]);
    expect(headOf(holder).description).toBe('Fixture Person filed for Mayor, Fixture City, ZZ.');
    expect(headOf(holder, [], later).description).toBe(
      'Fixture Person holds the office of County Treasurer, Fixture County, ZZ.',
    );
    expect(headOf(person('filed'), [], later).description).toBe(
      'Fixture Person filed for Mayor, Fixture City, ZZ.',
    );
  });

  it('nobody is said to hold an office past the last day of their term', () => {
    const later = new Date('2026-12-01T12:00:00.000Z');
    const seat = {
      current: true,
      since: '2023-01-02',
      termEnd: '2026-10-31',
      termEndedOn: null,
      office: HOLDER_OFFICE,
    };
    expect(headOf(person(null, [seat]), [], later).description).toBe(
      'Fixture Person, County Treasurer, Fixture County, ZZ. Term ran to Oct 31, 2026.',
    );
    const termEnd = {
      sourceUrl: null,
      quote: null,
      confidence: 'low' as const,
      checkedAt: '2026-10-01T00:00:00.000Z',
      ruleCitation: null,
      asOf: '2026-10-01',
      stale: false,
      secondSourceUrl: null,
      conflict: null,
    };
    const unstated = { ...seat, fieldMeta: { termEnd } };
    expect(headOf(person(null, [unstated]), [], later).description).toBe(
      'Fixture Person is the last known holder of the office of County Treasurer, Fixture County, ZZ.',
    );
  });

  it("a person's money and record lines follow the sentence, each whole or not at all", () => {
    const said = 'Fixture Person won the election for Mayor, Fixture City, ZZ.';
    const money = 'Raised $4,000,000 in 2025-26.';
    const record = '45 recorded votes, listed by topic.';
    expect(headOf(person('won'), [money, record]).description).toBe(`${said} ${money} ${record}`);
    expect(headOf(person('won'), [null, record]).description).toBe(`${said} ${record}`);
    const long = sentence(180, 'money');
    expect(headOf(person('won'), [long, record]).description).toBe(`${said} ${record}`);
  });

  it('no person description uses advocacy words', () => {
    for (const [input] of PERSON_CASES) {
      const description = headOf(input).description.toLowerCase();
      for (const words of ['vote for', 'elect ', 'defeat', 'vote against']) {
        expect(description).not.toContain(words);
      }
    }
  });

  it('user meta never uses the bio', () => {
    const user = { id: USER_ID, handle: 'test_user', name: null, bio: 'A bio that is never used.' };
    const meta = userPageMeta(user, ctx());
    expect(meta.title).toBe('test_user (@test_user) | Fixture App');
    expect(meta.description).toBe('See the profile of @test_user on Fixture App.');
    expect(meta.robots).toBe('noindex');
    expect(meta.ogType).toBe('profile');
    expect(meta.canonicalUrl).toBe('https://app.example.test/u/test_user');
    expect(meta.image?.url).toBe(`https://app.example.test/og/user/${USER_ID}.png?v=${HASH}`);
    expect(userPageMeta({ ...user, name: 'Fixture Name' }, ctx()).title).toBe(
      'Fixture Name (@test_user) | Fixture App',
    );
  });

  function post(caption: string | null, status: PostMetaInput['status'] = 'live'): PostMetaInput {
    return { id: POST_ID, author: { handle: 'test_user' }, caption, status };
  }

  it('post meta cuts the caption at a word', () => {
    const caption = sentence(200, 'caption');
    const meta = postPageMeta(post(caption), ctx());
    expect(meta.description.length).toBeLessThanOrEqual(160);
    expect(meta.description.endsWith('\u2026')).toBe(true);
    expect(caption.startsWith(meta.description.slice(0, -1))).toBe(true);
    expect(meta.title).toBe('Post by @test_user | Fixture App');
    expect(meta.ogType).toBe('article');
    expect(meta.robots).toBe('noindex');
    expect(meta.canonicalUrl).toBe(`https://app.example.test/p/${POST_ID}`);
    expect(meta.image?.url).toBe(`https://app.example.test/og/post/${POST_ID}.png?v=${HASH}`);
    expect(postPageMeta(post('  A short caption.  '), ctx()).description).toBe('A short caption.');
  });

  it('a post without a shown caption uses the generic description', () => {
    for (const input of [post('A held caption.', 'held'), post('    '), post(null)]) {
      expect(postPageMeta(input, ctx()).description).toBe('A post by @test_user on Fixture App.');
    }
  });

  it('a post with no caption is described by its first slide', () => {
    const slides = { media: [{ description: null }, { description: 'Vote\non Tuesday' }] };
    expect(postPageMeta({ ...post(null), ...slides }, ctx()).description).toBe('Vote on Tuesday');
    expect(postPageMeta({ ...post('Mine'), ...slides }, ctx()).description).toBe('Mine');
    expect(postPageMeta({ ...post(null, 'held'), ...slides }, ctx()).description).toBe(
      'A post by @test_user on Fixture App.',
    );
  });

  it('explore meta: the words of the site, and one address whatever the query', () => {
    const meta = explorePageMeta(
      ctx({ image: { hash: HASH, alt: 'See the offices you could run for.' } }),
    );
    expect(meta.title).toBe('Fixture App: find an office you could run for');
    expect(meta.description).toBe(
      'See the elected offices you could run for: what each pays, the votes it takes to win and when filing closes.',
    );
    expect(meta.canonicalUrl).toBe('https://app.example.test/explore');
    expect(meta.image).toEqual({
      url: `https://app.example.test/og/default/site.png?v=${HASH}`,
      width: 1200,
      height: 630,
      alt: 'See the offices you could run for.',
    });
    expect(meta.robots).toBe('index');
    expect(meta.ogType).toBe('website');
    expect(PublicPageMetaSchema.parse(meta)).toEqual(meta);
  });

  it('landing meta: the words of the start, at the address of the site', () => {
    const meta = landingPageMeta(ctx({ image: { hash: HASH, alt: 'Fixture alt' } }));
    expect(meta.title).toBe('Fixture App: see who represents you');
    expect(meta.description).toBe(
      'Find the public offices around you, who holds them and who is running, and follow the ones you care about.',
    );
    expect(meta.canonicalUrl).toBe('https://app.example.test/');
    expect(meta.image?.url).toBe(`https://app.example.test/og/default/site.png?v=${HASH}`);
    expect(meta.robots).toBe('index');
    expect(PublicPageMetaSchema.parse(meta)).toEqual(meta);
  });

  it('not found meta', () => {
    const meta = notFoundPageMeta({ t, origin: APP_ORIGIN });
    expect(meta.title).toBe('Page not found | Fixture App');
    expect(meta.description).toBe('');
    expect(meta.canonicalUrl).toBe('https://app.example.test/');
    expect(meta.robots).toBe('noindex');
    expect(meta.image).toBeNull();
    expect(meta.twitterCard).toBe('summary');
    expect(meta.appleItunesApp).toBeNull();
  });

  it('the cuts keep short text and never exceed the limit', () => {
    expect(cutAtWord('short', 10)).toBe('short');
    expect(cutAtSentenceEnd('Short. Text.', 20)).toBe('Short. Text.');
    expect(cutAtWord('abcdefghijklmnop', 10)).toBe('abcdefghi\u2026');
    expect(cutAtSentenceEnd('One. Two three four five six.', 12)).toBe('One.');
    expect(cutAtSentenceEnd('No end here at all and more', 12)).toBe('No end\u2026');
  });
});
