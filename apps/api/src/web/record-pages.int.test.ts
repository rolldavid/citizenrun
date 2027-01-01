import {
  MONEY_MARKER_CENTS,
  insertDonorEntity,
  insertMeasure,
  insertMoneySurfaceFixture,
  insertPerson,
  insertRecordBody,
  insertRecordHold,
} from '@citizenrun/db/testing';
import type { MoneySurfaceFixture } from '@citizenrun/db/testing';
import {
  PersonRecordSchema,
  PersonVoteRowPageSchema,
  RecordPageDataSchema,
  brandVariant,
  newId,
} from '@citizenrun/shared';
import type { RecordPageData } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetRecordContextCache } from '../services/records/context.ts';
import {
  insertRecordFixture,
  turnRecordSwitches,
} from '../services/records/testing/record-fixture.ts';
import type { RecordFixture } from '../services/records/testing/record-fixture.ts';
import { createTestApp } from '../testing/app.ts';
import { testPublicUrl } from '../testing/env.ts';
import type { TestApp } from '../testing/app.ts';
import type { TestResponse } from '../testing/request.ts';

// TEST-api-RWEB: the record pages (E-RWEB-01 to E-RWEB-08) on the money surface fixture and the
// shared record fixture, logged out.

const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const FLAG_CACHE_MS = 30_000;
// web_page allows 240 a minute, held at half per replica in memory (D-240).
const PAGES_PER_REPLICA = 120;
const NOINDEX = 'noindex';
const NOT_FOUND_TITLE = `<title>Page not found | ${brandVariant('development').displayName}</title>`;
const PRODUCTION_NAME = brandVariant('production').displayName;
// Owner values of a deployed environment, all fixtures (never real): only production is indexable.
const DEPLOYED_FIXTURE_VALUES = {
  APP_ENV: 'production',
  RESEND_API_KEY: 're_fixture_0000000000',
  EMAIL_FROM: 'Fixture <alerts@mail.example.test>',
  ADMIN_EMAILS: 'admin@example.test',
};

let app: TestApp;
let fixture: MoneySurfaceFixture;

beforeEach(async () => {
  app = await createTestApp();
  const now = app.deps.clock.now();
  app.deps.clock.set(new Date(Math.floor(now.getTime() / MINUTE_MS) * MINUTE_MS + 5 * SECOND_MS));
  fixture = await insertMoneySurfaceFixture(app.deps.db);
  resetRecordContextCache();
  app.deps.clock.advance(FLAG_CACHE_MS);
});

function holderSlug(): string {
  return fixture.personSlugs[0] ?? '';
}

function get(path: string, ip = '203.0.113.60'): Promise<TestResponse> {
  return app.request.get(path, { client: null, ip });
}

async function switchFundingOff(): Promise<void> {
  await app.deps.db.execute(sql`update app_flags set enabled = false where key = 'funding_on'`);
  resetRecordContextCache();
  app.deps.clock.advance(FLAG_CACHE_MS);
}

async function switchRecordsOff(): Promise<void> {
  await app.deps.db.execute(sql`update app_flags set enabled = false where key = 'records_on'`);
  resetRecordContextCache();
  app.deps.clock.advance(FLAG_CACHE_MS);
}

async function switchBothOff(): Promise<void> {
  await app.deps.db.execute(
    sql`update app_flags set enabled = false where key in ('funding_on', 'records_on')`,
  );
  resetRecordContextCache();
  app.deps.clock.advance(FLAG_CACHE_MS);
}

const DATA_BLOCK = /<script type="application\/json" id="os-page-data">([\s\S]*?)<\/script>/;

/** The parsed page-data block of a record page's HTML. */
function pageData(html: string): RecordPageData {
  const match = DATA_BLOCK.exec(html);
  expect(match, 'os-page-data').not.toBeNull();
  return RecordPageDataSchema.parse(JSON.parse(match?.[1] ?? 'null'));
}

/** A 200 record page with the shell's headers; its HTML. */
async function okPage(response: TestResponse): Promise<string> {
  const html = await response.text();
  expect(response.status, html.slice(0, 200)).toBe(200);
  expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
  expect(response.headers.get('cache-control')).toBe('no-cache');
  expect(response.headers.get('vary')).toMatch(/^Cookie\b/);
  return html;
}

/** The page as a production app serves it, where no robots header is sent: its HTML. */
async function productionPage(path: string): Promise<string> {
  const production = await createTestApp({ env: DEPLOYED_FIXTURE_VALUES, db: app.deps.db });
  production.deps.clock.set(app.deps.clock.now());
  resetRecordContextCache();
  const response = await production.request.get(path, { client: null, ip: '203.0.113.62' });
  expect(response.headers.get('x-robots-tag')).toBeNull();
  return okPage(response);
}

/** The `unknown` class's not-found shell. */
async function notFoundPage(response: TestResponse): Promise<void> {
  const html = await response.text();
  expect(response.status).toBe(404);
  expect(response.headers.get('content-type')).toBe('text/html; charset=utf-8');
  expect(response.headers.get('cache-control')).toBe('no-cache');
  expect(html).toContain(NOT_FOUND_TITLE);
  expect(html).toContain('<meta name="robots" content="noindex">');
  expect(html).not.toContain('os-page-data');
}

function headOf(html: string): string {
  return html.slice(0, html.indexOf('</head>'));
}

/**
 * The head is the page's, as the production app serves it: the title and description, the canonical
 * URL on production's origin, indexed and with no image.
 */
function expectHead(html: string, title: string, description: string, path: string): void {
  const head = headOf(html);
  expect(head).toContain(`<title>${title}</title>`);
  expect(head).toContain(`<meta name="description" content="${description}">`);
  const canonical = `${new URL(testPublicUrl(DEPLOYED_FIXTURE_VALUES.APP_ENV)).origin}${path}`;
  expect(head).toContain(`<link rel="canonical" href="${canonical}">`);
  expect(head).toContain(`<meta property="og:title" content="${title}">`);
  expect(head).toContain(`<meta property="og:description" content="${description}">`);
  expect(head).toContain('<meta name="twitter:card" content="summary">');
  expect(head).not.toContain(NOINDEX);
  expect(head).not.toContain('og:image');
  expect(head).not.toContain('apple-itunes-app');
  expect(html).not.toContain('os-hero');
}

async function logOut(path: string): Promise<unknown> {
  const response = await app.request.get(path);
  expect(response.status).toBe(200);
  return response.json();
}

describe('GET /c/:slug/funding', () => {
  it('the head has the title and description, is indexed (no noindex in the head or the header), no image', async () => {
    const path = `/c/${holderSlug()}/funding`;
    const html = await productionPage(path);
    expectHead(
      html,
      `Fixture Moneyholder: Record | ${PRODUCTION_NAME}`,
      'Raised $4,000,000 in 2025-26.',
      path,
    );
  });

  it('the total of a person with several campaigns never stands without saying that some may be missing', async () => {
    await app.deps.db.execute(
      sql`update money_person_cycles set candidate_ids = array['H9ZZ00001', 'S6ZZ00001']
          where person_id = ${fixture.personIds[0] ?? ''}::uuid`,
    );
    const said =
      'Raised $4,000,000 in 2025-26. Some of their campaigns in this period may not be in these amounts.';
    for (const path of [`/c/${holderSlug()}/funding`, `/c/${holderSlug()}`]) {
      const head = headOf(await okPage(await get(path)));
      // The description, and what a link preview shows of it.
      expect(head.split('Raised $4,000,000').length, path).toBeGreaterThan(1);
      expect(head.split(said).length, path).toBe(head.split('Raised $4,000,000').length);
    }
  });

  it('a total that is not known is said in words, never as a figure', async () => {
    const path = `/c/${holderSlug()}/funding`;
    await app.deps.db.execute(
      sql`update money_person_cycles set total_receipts_cents = null
          where person_id = ${fixture.personIds[0] ?? ''}::uuid`,
    );
    const unknown = headOf(await okPage(await get(path)));
    expect(unknown).toContain(
      '<meta name="description" content="The total raised is not known yet.">',
    );
    // A period no report covers says why, in the words of the page.
    await app.deps.db.execute(
      sql`update money_person_cycles set coverage = 'race_pending', total_receipts_cents = 400000000
          where person_id = ${fixture.personIds[0] ?? ''}::uuid`,
    );
    const pending = headOf(await okPage(await get(path)));
    expect(pending).not.toContain('$');
    expect(pending).not.toContain('content="Record"');
  });

  it("a hold on the campaign's own link takes the figure out of the head on the next request", async () => {
    const path = `/c/${holderSlug()}/funding`;
    expect(headOf(await okPage(await get(path)))).toContain('Raised $4,000,000');
    const [link] = await app.deps.db.execute<{ id: string; source_key: string }>(
      sql`select id, source_key from finance_filer_links
          where person_id = ${fixture.personIds[0] ?? ''}::uuid and fec_committee_id is not null`,
      'objects',
    );
    await insertRecordHold(app.deps.db, {
      targetType: 'finance_link',
      targetKey: link?.source_key ?? '',
      targetId: link?.id ?? '',
      personId: fixture.personIds[0] ?? '',
    });
    for (const held of [path, `/c/${holderSlug()}`]) {
      expect(headOf(await okPage(await get(held))), held).not.toContain('Raised');
    }
  });

  it("the data block holds the page's values and nothing held", async () => {
    const html = await okPage(await get(`/c/${holderSlug()}/funding`));
    const block = pageData(html);
    expect(block.route).toBe('person_funding');
    expect(block.params).toEqual({ slug: holderSlug() });
    // The exact logged-out body of E-FND-01.
    const personId = fixture.personIds[0] ?? '';
    expect(block.data).toEqual(await logOut(`/v1/people/${personId}/money`));
    if (block.route !== 'person_funding') {
      throw new Error('not a funding block');
    }
    const period = block.data.periods.find((p) => p.cycle === 2026);
    const rows = period?.groups.flatMap((group) => group.rows) ?? [];
    // The default period with its receipts.
    const marker = rows.find((row) => row.amountCents === MONEY_MARKER_CENTS);
    expect(marker?.links.length).toBeGreaterThan(0);
    // The held row is under review with no amount and no link; the withdrawn row is gone.
    const held = rows.find((row) => row.key === fixture.heldRowKey);
    expect(held).toMatchObject({ underReview: true, amountCents: null, links: [] });
    expect(rows.some((row) => row.key === fixture.overriddenRowKey)).toBe(false);
    expect(html).not.toContain(String(fixture.heldRowCents));
    expect(html).not.toContain(String(fixture.overriddenRowCents));
    // No individual contributor is named: only committees and the person.
    expect(html).not.toMatch(/contributorName|memoText|transactionId/);
  });

  it('the switch off is 404', async () => {
    await switchFundingOff();
    await notFoundPage(await get(`/c/${holderSlug()}/funding`));
  });

  it('an unknown person is 404', async () => {
    await notFoundPage(await get('/c/no-such-fixture-person/funding'));
  });

  it('a roster-only person is 404', async () => {
    await insertPerson(app.deps.db, { slug: 'fixture-roster-only', rosterOnly: true });
    await notFoundPage(await get('/c/fixture-roster-only/funding'));
  });

  it("a merged person 301s to the survivor's funding page", async () => {
    await insertPerson(app.deps.db, {
      slug: 'fixture-merged-away',
      mergedInto: fixture.personIds[0] ?? '',
    });
    const response = await get('/c/fixture-merged-away/funding');
    expect(response.status).toBe(301);
    expect(response.headers.get('location')).toBe(`/c/${holderSlug()}/funding`);
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('an upper-case slug 301s', async () => {
    const response = await get('/c/Fixture-Moneyholder/funding');
    expect(response.status).toBe(301);
    expect(response.headers.get('location')).toBe('/c/fixture-moneyholder/funding');
    expect(response.headers.get('cache-control')).toBe('no-store');
  });

  it('the query string changes nothing', async () => {
    const plain = await okPage(await get(`/c/${holderSlug()}/funding`));
    const queried = await okPage(await get(`/c/${holderSlug()}/funding?cycle=2024&x=<b>`));
    expect(queried).toBe(plain);
  });

  it('a hold placed after one request is out of the HTML on the next', async () => {
    const path = `/c/${holderSlug()}/funding`;
    expect(await okPage(await get(path))).toContain(String(MONEY_MARKER_CENTS));
    // Every marker row of the person, held through its finance link.
    const [link] = await app.deps.db.execute<{ id: string; source_key: string }>(
      sql`select id, source_key from finance_filer_links
          where person_id = ${fixture.personIds[0] ?? ''}::uuid and fec_committee_id is not null`,
      'objects',
    );
    await app.deps.db.execute(
      sql`insert into record_holds (id, target_type, target_id, person_id, target_key, status, placed_by)
          values (gen_random_uuid(), 'finance_link', ${link?.id ?? ''}::uuid,
                  ${fixture.personIds[0] ?? ''}::uuid, ${link?.source_key ?? ''}, 'active', 'admin')`,
    );
    const after = await okPage(await get(path));
    const block = pageData(after);
    if (block.route !== 'person_funding') {
      throw new Error('not a funding block');
    }
    const amounts = block.data.periods
      .flatMap((p) => p.groups.flatMap((g) => g.rows))
      .filter((row) => row.channel !== 'ie_oppose' && row.channel !== 'ie_support')
      .map((row) => row.amountCents);
    expect(amounts.every((amount) => amount === null)).toBe(true);
  });
});

describe('GET /committees/:fecId', () => {
  it('the head has the title and description, is indexed (no noindex in the head or the header), no image', async () => {
    const path = `/committees/${fixture.fecId}`;
    const html = await productionPage(path);
    expectHead(
      html,
      `Zqxmoney Fixture Committee: Committee | ${PRODUCTION_NAME}`,
      'Committee',
      path,
    );
    // Receipts the page itself says: its description names them, with their period.
    await app.deps.db.execute(
      sql`update money_filers f set receipts_cents = 120000000, receipts_individuals_cents = 60000000,
            receipts_orgs_cents = 60000000, receipts_individual_contributors = 40
          from donor_entities e where e.id = f.entity_id and e.fec_committee_id = ${fixture.fecId}`,
    );
    await app.deps.db.execute(
      sql`update donor_entities set fec_committee_type = 'O' where fec_committee_id = ${fixture.fecId}`,
    );
    expectHead(
      await productionPage(path),
      `Zqxmoney Fixture Committee: Committee | ${PRODUCTION_NAME}`,
      'Zqxmoney Fixture Committee reported $1,200,000 in receipts for 2025-26.',
      path,
    );
  });

  it("the data block holds the page's values and nothing held", async () => {
    const html = await okPage(await get(`/committees/${fixture.fecId}`));
    const block = pageData(html);
    expect(block.route).toBe('committee');
    expect(block.params).toEqual({ fecId: fixture.fecId });
    expect(block.data).toEqual(await logOut(`/v1/committees/${fixture.fecId}`));
    expect(html).not.toMatch(/contributorName|memoText|transactionId|recipients/);
  });

  it('the switch off is 404', async () => {
    await switchFundingOff();
    await notFoundPage(await get(`/committees/${fixture.fecId}`));
  });

  it('a committee without a page is 404', async () => {
    await insertDonorEntity(app.deps.db, { fecCommitteeId: 'C99997099' });
    await notFoundPage(await get('/committees/C99997099'));
    await notFoundPage(await get('/committees/C99997098'));
  });

  it('a lower-case committee id is 404', async () => {
    await notFoundPage(await get(`/committees/${fixture.fecId.toLowerCase()}`));
    await notFoundPage(await get('/committees/C9999'));
  });
});

describe('GET /how-we-count and /corrections', () => {
  it('the head has the title and description, is indexed (no noindex in the head or the header), no image', async () => {
    const count = await productionPage('/how-we-count');
    expectHead(
      count,
      `How we count | ${PRODUCTION_NAME}`,
      'How votes and committee money are shown, and what is not shown.',
      '/how-we-count',
    );
    const corrections = await productionPage('/corrections');
    expectHead(
      corrections,
      `Corrections | ${PRODUCTION_NAME}`,
      'Label changes and corrections in force.',
      '/corrections',
    );
  });

  it("the data block holds the page's values and nothing held", async () => {
    const count = pageData(await okPage(await get('/how-we-count')));
    expect(count.route).toBe('how_we_count');
    expect(count.data).toEqual({
      money: await logOut('/v1/money/method'),
      rubric: await logOut('/v1/rubric'),
    });
    const corrections = pageData(await okPage(await get('/corrections')));
    expect(corrections.route).toBe('corrections');
    expect(corrections.data).toEqual(await logOut('/v1/corrections'));
    if (corrections.route !== 'corrections') {
      throw new Error('not a corrections block');
    }
    // The label change and the correction in force are listed.
    expect(corrections.data.items.map((item) => item.kind).sort()).toEqual([
      'correction',
      'label_change',
    ]);
  });

  it('says in the head whether the request came with a session', async () => {
    const html = await okPage(await get('/how-we-count'));
    expect(headOf(html)).toContain('<meta id="os-viewer" name="os-viewer" content="visitor">');
  });

  it('the switch off is 404', async () => {
    await switchBothOff();
    await notFoundPage(await get('/how-we-count'));
    await notFoundPage(await get('/corrections'));
  });

  it('the query string changes nothing', async () => {
    const plain = await okPage(await get('/corrections'));
    expect(await okPage(await get('/corrections?cursor=abc&limit=1'))).toBe(plain);
  });
});

describe('GET /c/:slug/record, /c/:slug/record/:issueId and /measures/:slug', () => {
  let f: RecordFixture;

  beforeEach(async () => {
    f = await insertRecordFixture(app.deps.db);
    resetRecordContextCache();
  });

  async function recordsOn(lists: 'on' | 'off' = 'on'): Promise<void> {
    await turnRecordSwitches(app.deps.db, app.deps.clock, { records: true, lists: { US: lists } });
  }

  function measureSlug(): string {
    return f.measures[0]?.slug ?? '';
  }

  function paths(): string[] {
    return [
      `/c/${f.member.slug}/record`,
      `/c/${f.member.slug}/record/${f.issueId}`,
      `/measures/${measureSlug()}`,
    ];
  }

  it('records off is 404', async () => {
    await switchRecordsOff();
    for (const path of paths()) {
      await notFoundPage(await get(path));
    }
  });

  it('with no label in the edition the votes are listed and nothing is said by topic', async () => {
    await app.deps.db.execute(sql`delete from position_claims`);
    await app.deps.db.execute(sql`delete from measure_labels`);
    await recordsOn();
    const base = `/c/${f.member.slug}`;
    const pages = [base, `${base}/record`, `${base}/record/${f.issueId}`, `${base}/record/votes`];
    for (const path of pages) {
      const html = await okPage(await get(path));
      expect(html, path).not.toMatch(/recorded votes? on |listed by topic|no listed votes/iu);
    }
    const votes = await app.request.get(`/v1/people/${f.member.id}/record/votes`);
    const { items } = PersonVoteRowPageSchema.parse(await votes.json());
    expect(items.length).toBeGreaterThan(0);
    expect(items.every((row) => row.topic === null && row.label === null)).toBe(true);
    const record = await app.request.get(`/v1/people/${f.member.id}/record`);
    const { topics } = PersonRecordSchema.parse(await record.json());
    // What is left under a topic is there for the person's own words.
    expect(topics.length).toBeGreaterThan(0);
    for (const topic of topics) {
      expect(topic).toMatchObject({ listedCount: 0, largerCount: 0 });
      expect(topic.ownWords).not.toBeNull();
    }
  });

  it('the head has the title and the summary line, is indexed, no image', async () => {
    await recordsOn();
    const record = await productionPage(`/c/${f.member.slug}/record`);
    // Every roll call the page lists, counted once however many topics it stands under.
    const [listed] = await app.deps.db.execute<{ count: number }>(
      sql`select count(distinct mv.roll_call_id)::int as count
          from member_votes mv
          join roll_calls rc on rc.id = mv.roll_call_id
          join measure_labels ml on ml.measure_id = rc.measure_id
            and ml.status in ('tagged', 'audited') and ml.method <> 'title_only'
          where mv.person_id = ${f.member.id}::uuid`,
      'objects',
    );
    expect(listed?.count).toBeGreaterThan(1);
    const line = `${String(listed?.count)} recorded votes, listed by topic.`;
    expect(headOf(record)).toContain(`<meta name="description" content="${line}">`);
    // The person's own page says it after its sentence.
    const person = headOf(await okPage(await get(`/c/${f.member.slug}`)));
    expect(person).toMatch(
      /<meta name="description" content="[^"]+ \d+ recorded votes, listed by topic\.">/,
    );
    expect(person).toContain(line);
    expect(headOf(record)).not.toContain(NOINDEX);
    const issue = await okPage(await get(`/c/${f.member.slug}/record/${f.issueId}`));
    expect(headOf(issue)).toMatch(/<meta name="description" content="\d+ recorded votes? on /);
    expect(headOf(issue)).not.toContain(NOINDEX);
    expect(headOf(issue)).not.toContain('og:image');
    const measure = await okPage(await get(`/measures/${measureSlug()}`));
    expect(headOf(measure)).toContain(': Measure | ');
    expect(headOf(measure)).not.toContain(NOINDEX);
    expect(measure).not.toContain('os-hero');
  });

  it('the data block equals the logged-out read', async () => {
    await recordsOn();
    const pages: [string, string, RecordPageData['route']][] = [
      [`/c/${f.member.slug}/record`, `/v1/people/${f.member.id}/record`, 'person_record'],
      [
        `/c/${f.member.slug}/record/${f.issueId}`,
        `/v1/people/${f.member.id}/record/${f.issueId}/votes`,
        'person_record_issue',
      ],
      [`/measures/${measureSlug()}`, `/v1/measures/${measureSlug()}`, 'measure'],
    ];
    for (const [page, read, route] of pages) {
      const data = pageData(await okPage(await get(page)));
      expect(data.route, page).toBe(route);
      expect(data.data, page).toEqual(await logOut(read));
    }
  });

  it('a hold placed between two requests leaves the second HTML without the held item', async () => {
    await recordsOn();
    const slug = measureSlug();
    const measure = f.measures[0];
    expect(measure).toBeDefined();
    const before = pageData(await okPage(await get(`/measures/${slug}`)));
    await insertRecordHold(app.deps.db, {
      targetType: 'measure_label',
      targetKey: measure?.key ?? '',
      targetId: measure?.id ?? '',
      measureId: measure?.id ?? '',
    });
    const after = pageData(await okPage(await get(`/measures/${slug}`)));
    expect(after.data).not.toEqual(before.data);
    expect(after.data).toEqual(await logOut(`/v1/measures/${slug}`));
  });

  it('an unknown person is 404', async () => {
    await recordsOn();
    await notFoundPage(await get('/c/no-such-fixture-person/record'));
    await notFoundPage(await get(`/c/no-such-fixture-person/record/${f.issueId}`));
  });

  it('a roster-only person is 404', async () => {
    await recordsOn();
    await insertPerson(app.deps.db, { slug: 'fixture-roster-only', rosterOnly: true });
    await notFoundPage(await get('/c/fixture-roster-only/record'));
  });

  it("a merged person 301s to the survivor's record page", async () => {
    await recordsOn();
    await insertPerson(app.deps.db, { slug: 'fixture-merged-away', mergedInto: f.member.id });
    const page = await get('/c/fixture-merged-away/record');
    expect(page.status).toBe(301);
    expect(page.headers.get('location')).toBe(`/c/${f.member.slug}/record`);
    expect(page.headers.get('cache-control')).toBe('no-store');
    const issue = await get(`/c/fixture-merged-away/record/${f.issueId}`);
    expect(issue.status).toBe(301);
    expect(issue.headers.get('location')).toBe(`/c/${f.member.slug}/record/${f.issueId}`);
  });

  it('an upper-case slug 301s', async () => {
    const upper = f.member.slug.toUpperCase();
    const page = await get(`/c/${upper}/record`);
    expect(page.status).toBe(301);
    expect(page.headers.get('location')).toBe(`/c/${f.member.slug}/record`);
    expect(page.headers.get('cache-control')).toBe('no-store');
    const issue = await get(`/c/${upper}/record/${f.issueId}`);
    expect(issue.headers.get('location')).toBe(`/c/${f.member.slug}/record/${f.issueId}`);
    const measure = await get(`/measures/${measureSlug().toUpperCase()}`);
    expect(measure.status).toBe(301);
    expect(measure.headers.get('location')).toBe(`/measures/${measureSlug()}`);
    expect(measure.headers.get('cache-control')).toBe('no-store');
  });

  it('a scope whose lists is off is 404 for its legislator', async () => {
    await recordsOn('off');
    for (const path of paths()) {
      await notFoundPage(await get(path));
    }
  });

  it('an unknown issue is 404', async () => {
    await recordsOn();
    await notFoundPage(await get(`/c/${f.member.slug}/record/no-such-fixture-issue`));
    await notFoundPage(await get(`/c/${f.member.slug}/record/${f.issueId}/votes`));
  });

  it('a measure of a body shown off is 404', async () => {
    await recordsOn();
    const offBody = await insertRecordBody(app.deps.db);
    const measure = await insertMeasure(app.deps.db, { bodyId: offBody.id });
    await notFoundPage(await get(`/measures/${measure.slug}`));
    await notFoundPage(await get('/measures/no-such-fixture-measure'));
  });

  it('a measure slug of 161 characters is 404', async () => {
    await recordsOn();
    const long = 'a'.repeat(161);
    await notFoundPage(await get(`/measures/${long}`));
    // Upper case does not redirect to a slug the rule refuses.
    await notFoundPage(await get(`/measures/${long.toUpperCase()}`));
    await notFoundPage(await get('/measures/not--a-slug'));
  });

  it('the query string changes nothing', async () => {
    const upper = f.member.slug.toUpperCase();
    const page = await get(`/c/${upper}/record?vote=x&family=y`);
    expect(page.status).toBe(301);
    expect(page.headers.get('location')).toBe(`/c/${f.member.slug}/record`);
  });
});

describe('GET /c/:slug/record/actions', () => {
  let f: RecordFixture;

  beforeEach(async () => {
    f = await insertRecordFixture(app.deps.db);
    // One made-up act of the member in the fixture's office.
    await app.deps.db.execute(
      sql`insert into executive_actions (
            id, source_key, kind, scope, office_id, person_id, holder_basis, holder_conflict,
            measure_key, measure_id, identifier, title, action_date, action_text, number,
            agreement_model, source_url, document_url, checked_at)
          values (
            ${newId()}::uuid, 'exec:US:executive_order:fixture-1', 'executive_order', 'US',
            ${f.officeId}::uuid, ${f.member.id}::uuid, 'term_dates', false, null, null,
            null, 'Fixture act', '2025-03-03'::date, 'Fixture words', '99001', null,
            'https://fixture.example.gov/actions/', null, '2026-12-01T12:00:00Z'::timestamptz)`,
    );
    resetRecordContextCache();
  });

  function actionsPath(slug = f.member.slug): string {
    return `/c/${slug}/record/actions`;
  }

  async function recordsOn(): Promise<void> {
    await turnRecordSwitches(app.deps.db, app.deps.clock, { records: true, lists: { US: 'on' } });
  }

  it('records off is 404', async () => {
    await switchRecordsOff();
    await notFoundPage(await get(actionsPath()));
  });

  it('answers 200 with noindex and the first page of the logged-out read as its data block', async () => {
    await recordsOn();
    const html = await okPage(await get(actionsPath()));
    expect(headOf(html)).toContain('<meta name="robots" content="noindex">');
    expect(headOf(html)).toContain(
      `<link rel="canonical" href="${new URL(testPublicUrl(undefined)).origin}${actionsPath()}">`,
    );
    const data = pageData(html);
    expect(data.route).toBe('person_record_actions');
    expect(data.params).toEqual({ slug: f.member.slug });
    expect(data.data).toEqual(await logOut(`/v1/people/${f.member.id}/executive-actions?limit=20`));
    expect(data.route === 'person_record_actions' ? data.data.items : []).toHaveLength(1);
  });

  it('a production app still answers it noindex', async () => {
    await recordsOn();
    const html = await productionPage(actionsPath());
    expect(headOf(html)).toContain('<meta name="robots" content="noindex">');
  });

  it('an upper-case slug and a merged person 301 to the actions page', async () => {
    await recordsOn();
    const upper = await get(actionsPath(f.member.slug.toUpperCase()));
    expect(upper.status).toBe(301);
    expect(upper.headers.get('location')).toBe(actionsPath());
    expect(upper.headers.get('cache-control')).toBe('no-store');
    await insertPerson(app.deps.db, { slug: 'fixture-merged-away', mergedInto: f.member.id });
    const merged = await get(actionsPath('fixture-merged-away'));
    expect(merged.status).toBe(301);
    expect(merged.headers.get('location')).toBe(actionsPath());
  });

  it('an unknown person, a roster-only person and a scope whose lists is off are 404', async () => {
    await recordsOn();
    await notFoundPage(await get(actionsPath('no-such-fixture-person')));
    await insertPerson(app.deps.db, { slug: 'fixture-roster-only', rosterOnly: true });
    await notFoundPage(await get(actionsPath('fixture-roster-only')));
    await turnRecordSwitches(app.deps.db, app.deps.clock, { lists: { US: 'off' } });
    await notFoundPage(await get(actionsPath()));
  });
});

describe('GET /c/:slug/record/votes', () => {
  let f: RecordFixture;

  beforeEach(async () => {
    f = await insertRecordFixture(app.deps.db);
    resetRecordContextCache();
  });

  function votesPath(slug = f.member.slug): string {
    return `/c/${slug}/record/votes`;
  }

  async function recordsOn(): Promise<void> {
    await turnRecordSwitches(app.deps.db, app.deps.clock, { records: true, lists: { US: 'on' } });
  }

  it('records off is 404', async () => {
    await switchRecordsOff();
    await notFoundPage(await get(votesPath()));
  });

  it('answers 200 with noindex and the first page of the logged-out read as its data block', async () => {
    await recordsOn();
    const html = await okPage(await get(votesPath()));
    expect(headOf(html)).toContain('<meta name="robots" content="noindex">');
    expect(headOf(html)).toContain(
      `<link rel="canonical" href="${new URL(testPublicUrl(undefined)).origin}${votesPath()}">`,
    );
    const data = pageData(html);
    expect(data.route).toBe('person_record_votes');
    expect(data.params).toEqual({ slug: f.member.slug });
    expect(data.data).toEqual(await logOut(`/v1/people/${f.member.id}/record/votes?limit=20`));
    const items = data.route === 'person_record_votes' ? data.data.items : [];
    expect(items.some((row) => row.topic?.issueId === f.issueId)).toBe(true);
    expect(items.some((row) => row.topic === null)).toBe(true);
  });

  it('a production app still answers it noindex', async () => {
    await recordsOn();
    const html = await productionPage(votesPath());
    expect(headOf(html)).toContain('<meta name="robots" content="noindex">');
  });

  it('an upper-case slug and a merged person 301 to the page of all votes', async () => {
    await recordsOn();
    const upper = await get(votesPath(f.member.slug.toUpperCase()));
    expect(upper.status).toBe(301);
    expect(upper.headers.get('location')).toBe(votesPath());
    expect(upper.headers.get('cache-control')).toBe('no-store');
    await insertPerson(app.deps.db, { slug: 'fixture-merged-away', mergedInto: f.member.id });
    const merged = await get(votesPath('fixture-merged-away'));
    expect(merged.status).toBe(301);
    expect(merged.headers.get('location')).toBe(votesPath());
  });

  it('an unknown person, a roster-only person and a scope whose lists is off are 404', async () => {
    await recordsOn();
    await notFoundPage(await get(votesPath('no-such-fixture-person')));
    await insertPerson(app.deps.db, { slug: 'fixture-roster-only', rosterOnly: true });
    await notFoundPage(await get(votesPath('fixture-roster-only')));
    await turnRecordSwitches(app.deps.db, app.deps.clock, { lists: { US: 'off' } });
    await notFoundPage(await get(votesPath()));
  });
});

describe('the method pages with records on', () => {
  beforeEach(async () => {
    await insertRecordFixture(app.deps.db);
    resetRecordContextCache();
  });

  it('corrections answers while only records is on', async () => {
    await switchBothOff();
    await notFoundPage(await get('/corrections'));
    await turnRecordSwitches(app.deps.db, app.deps.clock, { records: true });
    const corrections = pageData(await okPage(await get('/corrections')));
    expect(corrections.route).toBe('corrections');
    expect(corrections.data).toEqual(await logOut('/v1/corrections'));
  });

  it('how-we-count answers while only records is on', async () => {
    await switchBothOff();
    await notFoundPage(await get('/how-we-count'));
    await turnRecordSwitches(app.deps.db, app.deps.clock, { records: true });
    const count = pageData(await okPage(await get('/how-we-count')));
    expect(count.route).toBe('how_we_count');
    expect(count.data).toEqual({ money: null, rubric: await logOut('/v1/rubric') });
  });

  it('both are 404 with both switches off', async () => {
    await switchBothOff();
    await notFoundPage(await get('/how-we-count'));
    await notFoundPage(await get('/corrections'));
  });
});

describe('the web_page limit', () => {
  it('the 241st request in a minute is 429', async () => {
    await switchBothOff();
    // Each replica holds half of the 240 a minute in memory (D-240).
    for (let i = 0; i < PAGES_PER_REPLICA; i += 1) {
      const response = await get('/how-we-count', '203.0.113.61');
      expect(response.status).toBe(404);
      await response.text();
    }
    const over = await get('/how-we-count', '203.0.113.61');
    expect(over.status).toBe(429);
    expect(over.headers.get('retry-after')).not.toBeNull();
  });
});
