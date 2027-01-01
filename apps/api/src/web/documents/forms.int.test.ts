import { fileURLToPath } from 'node:url';
import {
  FLAG_CACHE_MS,
  createDb,
  createPool,
  dayPeriod,
  moderationFlags,
  posts,
  removalRequests,
  users,
} from '@citizenrun/db';
import {
  getTestDatabaseUrl,
  insertPerson,
  insertPost,
  insertPostMedia,
  insertRateCounter,
  insertUser,
  itWithFeedOpen,
} from '@citizenrun/db/testing';
import { BRAND, LEGAL_DATE, brandVariant, createI18n, formatDate, newId } from '@citizenrun/shared';
import { signToken, verifyToken } from '@citizenrun/shared/crypto';
import { itemUrl } from '@citizenrun/shared/record';
import { FakeClock } from '@citizenrun/shared/testing';
import { eq, sql } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';
import { networkHashOf } from '../../middleware/rate-limit.ts';
import {
  insertWorkedExamples,
  turnFundingOff,
  turnFundingOn,
} from '../../services/funding/testing/worked-examples.ts';
import { turnRecordSwitches } from '../../services/records/testing/record-fixture.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { duringChange } from '../../testing/held-writes.ts';
import { queuedJobs } from '../../testing/jobs.ts';
import { LEGAL_PAGES, loadLegalDocuments } from './load.ts';

// TEST-documents (the six pages and the two forms), TEST-api-SAFE and TEST-intimate-image's public
// form (E-WEB-26 to E-WEB-33; CTL-78, CTL-80 rows 15 and 16). Every request goes to the app in
// process; contacts are visibly fake.

const DOCUMENTS_DIR = fileURLToPath(new URL('../../../assets/documents/', import.meta.url));
const APP_NAME = brandVariant('development').displayName;
const ORIGIN = 'https://app.example.test';
const PENDING = 'Not published yet.';
const FORM_TYPE = 'application/x-www-form-urlencoded';
const SECOND_MS = 1000;
const MINUTE_MS = 60 * SECOND_MS;
const HOUR_MS = 60 * MINUTE_MS;
const STATEMENT =
  'I have a good-faith belief that this image of me was published without my consent, and the information in this request is accurate.';
// Each page with the date its wording last changed.
const NEW_PAGES = [
  ['/child-safety', formatDate(LEGAL_DATE, 'en', 'long')],
  ['/delete-account', formatDate(LEGAL_DATE, 'en', 'long')],
  ['/dmca', 'December 31, 2026'],
  ['/credits', 'December 21, 2026'],
] as const;
const FORM_PAGES = [
  ['/support', 'December 21, 2026'],
  ['/report-intimate-image', 'December 31, 2026'],
] as const;
const FOOTER_HREFS = LEGAL_PAGES.map((page) => page.path);
// A Friday, 15:00 in New York (EST).
const FRIDAY_3PM = '2027-01-15T20:00:00.000Z';
const NEXT_FRIDAY_3PM = '2027-01-22T20:00:00.000Z';
const FEC_SOURCE = 'https://www.fec.gov/data/committee/C99000001/?cycle=2026';
// A deployed environment's required values, visibly fake.
const DEPLOYED_FIXTURE_VALUES = {
  RESEND_API_KEY: 're_fixture_0000000000',
  EMAIL_FROM: 'Fixture <alerts@mail.example.test>',
  ADMIN_EMAILS: 'admin@example.test',
};

let ipCounter = 0;

/** A fresh client address per request, so the web_form limit counts only where a case means it to. */
function freshIp(): string {
  ipCounter += 1;
  return `198.51.100.${String(ipCounter % 250)}`;
}

type Sent = { status: number; headers: Headers; text: string };

async function send(
  testApp: TestApp,
  method: 'GET' | 'HEAD' | 'POST',
  path: string,
  init: { headers?: Record<string, string>; body?: string; ip?: string } = {},
): Promise<Sent> {
  const response = await testApp.app.request(new URL(path, ORIGIN).toString(), {
    method,
    headers: { 'x-real-ip': init.ip ?? freshIp(), ...init.headers },
    ...(init.body === undefined ? {} : { body: init.body }),
  });
  return { status: response.status, headers: response.headers, text: await response.text() };
}

function tokenOf(html: string): string {
  const token = /<input type="hidden" name="formToken" value="([^"]+)">/.exec(html)?.[1];
  expect(token).toBeDefined();
  return token ?? '';
}

/** Loads the form page and reads its token, then moves the clock 3 seconds, as a person filling it in. */
async function openForm(testApp: TestApp, path: string): Promise<string> {
  const page = await send(testApp, 'GET', path);
  expect(page.status).toBe(200);
  const token = tokenOf(page.text);
  testApp.fakes.clock.advance(3 * SECOND_MS);
  return token;
}

/** A browser's form post: url-encoded, with this site's Origin. */
function postForm(
  testApp: TestApp,
  path: string,
  fields: Record<string, string>,
  options: { origin?: string | null; ip?: string } = {},
): Promise<Sent> {
  const origin = options.origin === undefined ? ORIGIN : options.origin;
  return send(testApp, 'POST', path, {
    headers: { 'Content-Type': FORM_TYPE, ...(origin === null ? {} : { Origin: origin }) },
    body: new URLSearchParams(fields).toString(),
    ...(options.ip === undefined ? {} : { ip: options.ip }),
  });
}

function supportFields(token: string, overrides: Record<string, string> = {}) {
  return {
    formToken: token,
    kind: 'photo',
    fullName: 'Fixture Requester',
    contact: 'requester@example.test',
    url: '',
    description: 'Please remove this photo.',
    website: '',
    ...overrides,
  };
}

function imageFields(token: string, overrides: Record<string, string> = {}) {
  return {
    formToken: token,
    fullName: 'Fixture Requester',
    contact: 'requester@example.test',
    url: '',
    description: '',
    affirm: 'yes',
    website: '',
    ...overrides,
  };
}

async function submitSupport(testApp: TestApp, overrides: Record<string, string> = {}) {
  const token = await openForm(testApp, '/support');
  return postForm(testApp, '/support', supportFields(token, overrides));
}

async function submitImage(testApp: TestApp, overrides: Record<string, string> = {}) {
  const token = await openForm(testApp, '/report-intimate-image');
  return postForm(testApp, '/report-intimate-image', imageFields(token, overrides));
}

type RequestRow = typeof removalRequests.$inferSelect;

async function requests(testApp: TestApp): Promise<RequestRow[]> {
  return testApp.deps.db.select().from(removalRequests).orderBy(removalRequests.number);
}

type FormCounter = 'removal.public.day' | 'removal.intimate.day';

async function dailyCount(
  testApp: TestApp,
  name: FormCounter = 'removal.public.day',
): Promise<number | null> {
  const today = testApp.deps.clock.now().toISOString().slice(0, 10);
  const [row] = await testApp.deps.db.execute<{ count: number | string }>(
    sql`select count from usage_counters where name = ${name} and period = ${today}`,
    'objects',
  );
  return row === undefined ? null : Number(row.count);
}

async function setDailyCount(
  testApp: TestApp,
  count: number,
  name: FormCounter = 'removal.public.day',
): Promise<void> {
  const today = testApp.deps.clock.now().toISOString().slice(0, 10);
  await testApp.deps.db.execute(
    sql`insert into usage_counters (name, period, count)
        values (${name}, ${today}, ${count})
        on conflict (name, period) do update set count = excluded.count`,
  );
}

function numberIn(html: string): number {
  const found = /Your request number is (\d+)\./.exec(html)?.[1];
  expect(found).toBeDefined();
  return Number(found);
}

async function alerts(testApp: TestApp): Promise<unknown[]> {
  return (await queuedJobs(testApp.deps.db, 'notify.event')).map((job) => job.data);
}

async function postStatus(testApp: TestApp, postId: string): Promise<string | undefined> {
  const [row] = await testApp.deps.db
    .select({ status: posts.status })
    .from(posts)
    .where(eq(posts.id, postId));
  return row?.status;
}

describe('the information pages', () => {
  it('each page answers logged out', async () => {
    const testApp = await createTestApp();
    for (const [path, effective] of NEW_PAGES) {
      const get = await send(testApp, 'GET', path);
      expect(get.status, path).toBe(200);
      expect(get.headers.get('content-type'), path).toBe('text/html; charset=utf-8');
      expect(get.headers.get('cache-control'), path).toBe('public, max-age=300');
      expect(get.text, path).toContain(`<p>Effective date: ${effective}</p>`);
      expect(get.text, path).toContain(`<link rel="canonical" href="${ORIGIN}${path}">`);
      const head = await send(testApp, 'HEAD', path);
      expect(head.status, path).toBe(200);
      expect(head.text, path).toBe('');
      expect(head.headers.get('content-length'), path).toBe(get.headers.get('content-length'));
    }
    for (const [path, effective] of FORM_PAGES) {
      const get = await send(testApp, 'GET', path);
      expect(get.status, path).toBe(200);
      expect(get.headers.get('content-type'), path).toBe('text/html; charset=utf-8');
      expect(get.headers.get('cache-control'), path).toBe('no-store');
      expect(get.text, path).toContain(`<p>Effective date: ${effective}</p>`);
      expect(get.text, path).toContain(`<form method="post" action="${path}">`);
      // The answer to a submission opens at the block under the document, not at the page's top.
      expect(get.text, path).toContain(`formaction="${path}#request"`);
      expect(get.text, path).toContain('</article><div id="request">');
      const head = await send(testApp, 'HEAD', path);
      expect(head.status, path).toBe(200);
      expect(head.text, path).toBe('');
    }
  });

  it('every page carries the nine-link footer', async () => {
    const testApp = await createTestApp();
    for (const page of LEGAL_PAGES) {
      const body = (await send(testApp, 'GET', page.path)).text;
      const footer = /<footer>([\s\S]*)<\/footer>/.exec(body)?.[1] ?? '';
      const hrefs = [...footer.matchAll(/<a href="([^"]+)"/g)].map((match) => match[1]);
      expect(hrefs, page.path).toEqual(FOOTER_HREFS);
    }
  });

  it('the api starts with every contact null', async () => {
    expect(BRAND.contacts.supportEmail).toBeNull();
    const testApp = await createTestApp({
      env: { APP_ENV: 'production', ...DEPLOYED_FIXTURE_VALUES },
    });
    for (const page of LEGAL_PAGES) {
      const response = await send(testApp, 'GET', page.path);
      expect(response.status, page.path).toBe(200);
      expect(response.text, page.path).not.toContain('{{');
    }
    const dmca = (await send(testApp, 'GET', '/dmca')).text;
    expect(dmca).toContain(`<li>${APP_NAME}</li>`);
    expect(dmca).toContain(`<li>Phone: ${PENDING}</li>`);
  });
});

describe('the public forms', () => {
  it('the token is fresh on each load', async () => {
    const testApp = await createTestApp();
    const first = tokenOf((await send(testApp, 'GET', '/support')).text);
    testApp.fakes.clock.advance(SECOND_MS);
    const second = tokenOf((await send(testApp, 'GET', '/support')).text);
    expect(first).not.toBe(second);
    for (const token of [first, second]) {
      const data = verifyToken(
        testApp.deps.keyRing,
        'public_form',
        token,
        testApp.deps.clock.now(),
      );
      expect(data).toMatchObject({ f: 'support' });
    }
    const image = tokenOf((await send(testApp, 'GET', '/report-intimate-image')).text);
    expect(
      verifyToken(testApp.deps.keyRing, 'public_form', image, testApp.deps.clock.now()),
    ).toMatchObject({ f: 'intimate_image' });
  });

  it('the forms work without scripts', async () => {
    const testApp = await createTestApp();
    for (const [path] of FORM_PAGES) {
      const page = await send(testApp, 'GET', path);
      expect(page.text, path).not.toContain('<script');
    }
    const response = await submitSupport(testApp);
    expect(response.status).toBe(200);
    expect(response.text).not.toContain('<script');
    expect(response.text).toContain('We received your request.');
  });

  it('a valid support request is stored with five business days', async () => {
    const testApp = await createTestApp({ clock: new FakeClock('2027-01-15T19:59:57.000Z') });
    const person = await insertPerson(testApp.deps.db);
    const response = await submitSupport(testApp, { url: `${ORIGIN}/c/${person.slug}` });
    expect(testApp.deps.clock.now().toISOString()).toBe(FRIDAY_3PM);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(response.text).toContain('We received your request.');
    const number = numberIn(response.text);
    const rows = await requests(testApp);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      number,
      kind: 'photo',
      requesterName: 'Fixture Requester',
      requesterContact: 'requester@example.test',
      targetUrl: `${ORIGIN}/c/${person.slug}`,
      targetType: 'person',
      targetId: person.id,
      statement: null,
      status: 'open',
      hiddenAt: null,
    });
    expect(rows[0]?.receivedAt.toISOString()).toBe(FRIDAY_3PM);
    expect(rows[0]?.dueAt.toISOString()).toBe(NEXT_FRIDAY_3PM);
    expect(await dailyCount(testApp)).toBe(1);
    expect(await alerts(testApp)).toEqual([]);
  });

  it('a resubmission within 10 minutes shows the same number', async () => {
    const testApp = await createTestApp();
    // Midday: the daily count starts again at midnight UTC, which 11 minutes must not cross.
    testApp.fakes.clock.set(`${testApp.fakes.clock.now().toISOString().slice(0, 10)}T12:00:00Z`);
    const url = `${ORIGIN}/office/fixture-office`;
    const first = numberIn((await submitSupport(testApp, { url })).text);
    testApp.fakes.clock.advance(9 * MINUTE_MS - 3 * SECOND_MS);
    const again = await submitSupport(testApp, { url, contact: 'REQUESTER@Example.TEST' });
    expect(numberIn(again.text)).toBe(first);
    expect(await requests(testApp)).toHaveLength(1);
    expect(await dailyCount(testApp)).toBe(1);
    testApp.fakes.clock.advance(2 * MINUTE_MS - 3 * SECOND_MS);
    const later = await submitSupport(testApp, { url });
    expect(numberIn(later.text)).not.toBe(first);
    expect(await requests(testApp)).toHaveLength(2);
    expect(await dailyCount(testApp)).toBe(2);
  });

  it('two requests without a link from one contact are duplicates', async () => {
    const testApp = await createTestApp();
    const first = numberIn((await submitSupport(testApp)).text);
    const again = numberIn((await submitSupport(testApp)).text);
    expect(again).toBe(first);
    expect(await requests(testApp)).toHaveLength(1);
  });

  it('a cross-site origin is refused', async () => {
    const testApp = await createTestApp();
    const token = await openForm(testApp, '/support');
    for (const origin of ['https://evil.example.test', null]) {
      const response = await postForm(testApp, '/support', supportFields(token), { origin });
      expect(response.status, String(origin)).toBe(403);
      expect(response.headers.get('content-type'), String(origin)).toMatch(/^text\/plain/);
      expect(response.text, String(origin)).toBe('Forbidden');
    }
    const image = await postForm(testApp, '/report-intimate-image', imageFields(token), {
      origin: 'https://evil.example.test',
    });
    expect(image.status).toBe(403);
    expect(await requests(testApp)).toEqual([]);
    expect(testApp.logs.some((line) => line.parsed['errorCode'] === 'origin_rejected')).toBe(true);
  });

  it('an oversized body is refused', async () => {
    const testApp = await createTestApp();
    const token = await openForm(testApp, '/support');
    const base = new URLSearchParams(supportFields(token, { description: '' })).toString();
    const body = `${base}${'x'.repeat(16_385 - base.length)}`;
    expect(Buffer.byteLength(body)).toBe(16_385);
    const response = await send(testApp, 'POST', '/support', {
      headers: { 'Content-Type': FORM_TYPE, Origin: ORIGIN },
      body,
    });
    expect(response.status).toBe(413);
    expect(await requests(testApp)).toEqual([]);
    expect(await dailyCount(testApp)).toBeNull();
  });

  it('a filled honeypot stores nothing', async () => {
    const testApp = await createTestApp();
    for (const [path] of FORM_PAGES) {
      const token = await openForm(testApp, path);
      const fields = path === '/support' ? supportFields(token) : imageFields(token);
      const response = await postForm(testApp, path, { ...fields, website: 'x' });
      expect(response.status, path).toBe(200);
      expect(response.text, path).toContain('We received your request.');
      expect(response.text, path).not.toContain('Your request number is');
      expect(response.text, path).toContain('<div id="request"><p role="status">');
    }
    expect(await requests(testApp)).toEqual([]);
    expect(await dailyCount(testApp)).toBeNull();
    expect(await alerts(testApp)).toEqual([]);
  });

  it('a stale token is refused', async () => {
    const testApp = await createTestApp();
    const expectExpired = (response: Sent, label: string): void => {
      expect(response.status, label).toBe(422);
      expect(response.text, label).toContain(
        '<p role="status">This form has expired. Please check your details and send it again.</p>',
      );
      expect(response.text, label).toContain('value="Fixture Requester"');
      expect(response.headers.get('cache-control'), label).toBe('no-store');
    };

    const early = tokenOf((await send(testApp, 'GET', '/support')).text);
    testApp.fakes.clock.advance(2 * SECOND_MS);
    const tooSoon = await postForm(testApp, '/support', supportFields(early));
    expectExpired(tooSoon, 'two seconds');
    expect(tokenOf(tooSoon.text)).not.toBe(early);

    const old = tokenOf((await send(testApp, 'GET', '/support')).text);
    testApp.fakes.clock.advance(2 * HOUR_MS + SECOND_MS);
    expectExpired(await postForm(testApp, '/support', supportFields(old)), 'two hours');

    const now = testApp.deps.clock.now();
    const otherForm = signToken(
      testApp.deps.keyRing,
      'public_form',
      { f: 'intimate_image', i: Math.floor(now.getTime() / SECOND_MS) - 60 },
      7200,
      new Date(now.getTime() - MINUTE_MS),
    );
    expectExpired(await postForm(testApp, '/support', supportFields(otherForm)), 'other form');

    const good = await openForm(testApp, '/support');
    const tampered = `${good.slice(0, -2)}${good.endsWith('AA') ? 'BB' : 'AA'}`;
    expectExpired(await postForm(testApp, '/support', supportFields(tampered)), 'tampered');

    expect(await requests(testApp)).toEqual([]);
    expect(testApp.logs.some((line) => line.parsed['errorCode'] === 'form_expired')).toBe(true);
  });

  it('invalid fields come back with errors', async () => {
    const testApp = await createTestApp();
    const cases: [Record<string, string>, string, string][] = [
      [
        { kind: '' },
        'role="radiogroup" aria-labelledby="kind-label" aria-invalid="true"',
        'Choose what you would like us to do.',
      ],
      [{ fullName: 'n'.repeat(201) }, 'name="fullName"', 'Enter your full name.'],
      [{ contact: 'not a contact' }, 'name="contact"', 'Enter an email address or a phone number.'],
      [
        { url: 'http://x.example.test' },
        'name="url"',
        'Enter a link that starts with https://, or leave it empty.',
      ],
      [
        { description: '' },
        'name="description"',
        'Describe your request in up to 4,000 characters.',
      ],
    ];
    for (const [overrides, field, error] of cases) {
      const response = await submitSupport(testApp, {
        ...overrides,
        fullName: overrides['fullName'] ?? '"><b>Fixture</b>',
      });
      expect(response.status, field).toBe(400);
      expect(response.headers.get('cache-control'), field).toBe('no-store');
      const fieldStart = response.text.indexOf(field);
      expect(fieldStart, field).toBeGreaterThan(0);
      const fieldEnd = response.text.indexOf('<p role="alert" id="', fieldStart);
      expect(response.text.slice(fieldStart, fieldEnd), field).toContain('aria-invalid="true"');
      // The field names the error under it.
      const id = /aria-describedby="([^"]+)"/.exec(response.text.slice(fieldStart, fieldEnd))?.[1];
      expect(response.text.slice(fieldEnd), field).toContain(
        `<p role="alert" id="${id ?? ''}">${error.replace("'", '&#39;')}</p>`,
      );
      if (overrides['fullName'] === undefined) {
        expect(response.text, field).toContain('value="&quot;&gt;&lt;b&gt;Fixture&lt;/b&gt;"');
        expect(response.text, field).not.toContain('<b>Fixture</b>');
      }
      expect(tokenOf(response.text), field).not.toBe('');
    }
    expect(await requests(testApp)).toEqual([]);
  });

  it('a body that is not a form post is refused with every required error', async () => {
    const testApp = await createTestApp();
    const response = await send(testApp, 'POST', '/support', {
      headers: { 'Content-Type': 'application/json', Origin: ORIGIN },
      body: '{}',
    });
    expect(response.status).toBe(400);
    expect(response.text).toContain('Choose what you would like us to do.');
    expect(response.text).toContain('Enter your full name.');
    expect(await requests(testApp)).toEqual([]);
  });

  it('the sixth submission in an hour is refused', async () => {
    const testApp = await createTestApp();
    // Each form moves the clock on: start in the middle of the day, so that no hour ends in between.
    testApp.fakes.clock.set(`${testApp.fakes.clock.now().toISOString().slice(0, 10)}T12:00:00Z`);
    const ip = '203.0.113.77';
    for (let n = 0; n < 5; n += 1) {
      const path = n % 2 === 0 ? '/support' : '/report-intimate-image';
      const token = await openForm(testApp, path);
      const contact = `requester${String(n)}@example.test`;
      const fields =
        path === '/support'
          ? supportFields(token, { contact })
          : imageFields(token, { contact, description: 'On a post.' });
      const response = await postForm(testApp, path, fields, { ip });
      expect(response.status, String(n)).toBe(200);
    }
    const token = await openForm(testApp, '/support');
    const sixth = await postForm(
      testApp,
      '/support',
      supportFields(token, { contact: 'requester5@example.test' }),
      { ip },
    );
    expect(sixth.status).toBe(429);
    expect(sixth.text).toBe('Too many requests');
    expect(Number(sixth.headers.get('retry-after'))).toBeGreaterThan(0);
    expect(await requests(testApp)).toHaveLength(5);
  });

  it('the daily ceiling sends people to email', async () => {
    const pendingApp = await createTestApp();
    await setDailyCount(pendingApp, 500);
    const pending = await submitSupport(pendingApp);
    expect(pending.status).toBe(503);
    expect(pending.text).toContain(
      '<p role="status">We cannot take more requests through this form today.</p>',
    );
    expect(await requests(pendingApp)).toEqual([]);
    expect(await dailyCount(pendingApp)).toBe(500);

    const documents = loadLegalDocuments({
      dir: DOCUMENTS_DIR,
      appName: APP_NAME,
      publicUrl: ORIGIN,
      contacts: { ...BRAND.contacts, supportEmail: 'support@example.test' },
      t: createI18n({ lng: 'en' }).getFixedT('en'),
    });
    const givenApp = await createTestApp({ documents });
    await setDailyCount(givenApp, 500, 'removal.intimate.day');
    const given = await submitImage(givenApp, { description: 'On a post.' });
    expect(given.status).toBe(503);
    expect(given.text).toContain('Please send your request by email to support@example.test.');
    expect(await requests(givenApp)).toEqual([]);
    expect(await dailyCount(givenApp, 'removal.intimate.day')).toBe(500);
    expect(await alerts(givenApp)).toEqual([]);
  });

  it('one IPv6 network sends at most twenty requests an hour, whatever its addresses', async () => {
    const testApp = await createTestApp();
    // Each form moves the clock on: start in the middle of the day, so that no hour ends in between.
    testApp.fakes.clock.set(`${testApp.fakes.clock.now().toISOString().slice(0, 10)}T12:00:00Z`);
    const from = async (ip: string, n: number) => {
      const token = await openForm(testApp, '/report-intimate-image');
      const contact = `requester${String(n)}@example.test`;
      const fields = imageFields(token, { contact, description: 'On a post.' });
      return (await postForm(testApp, '/report-intimate-image', fields, { ip })).status;
    };
    for (let n = 0; n < 20; n += 1) {
      expect(await from(`2001:db8:5:${String(n)}::1`, n), String(n)).toBe(200);
    }
    expect(await from('2001:db8:5:99::1', 20)).toBe(429);
    expect(await from('2001:db8:6:1::1', 21)).toBe(200);
    expect(await dailyCount(testApp, 'removal.intimate.day')).toBe(21);
  });

  it('one IPv6 network sends at most sixty requests a day', async () => {
    const testApp = await createTestApp();
    const from = async (ip: string, n: number) => {
      const token = await openForm(testApp, '/report-intimate-image');
      const contact = `requester${String(n)}@example.test`;
      const fields = imageFields(token, { contact, description: 'On a post.' });
      return (await postForm(testApp, '/report-intimate-image', fields, { ip })).status;
    };
    const now = testApp.deps.clock.now();
    const network = networkHashOf(testApp.deps.keyRing, '2001:db8:5:1::1', now) ?? '';
    await insertRateCounter(testApp.deps.db, {
      key: `ip:${network}:network_rmv:1d`,
      windowStart: new Date(`${dayPeriod(now)}T00:00:00.000Z`),
      count: 59,
    });
    expect(await from('2001:db8:5:1::1', 1)).toBe(200);
    expect(await from('2001:db8:5:2::1', 2)).toBe(429);
    expect(await from('2001:db8:6:1::1', 3)).toBe(200);
  });

  it('each form has a daily ceiling of its own', async () => {
    const testApp = await createTestApp();
    await setDailyCount(testApp, 500);
    expect((await submitSupport(testApp)).status).toBe(503);
    expect((await submitImage(testApp, { description: 'On a post.' })).status).toBe(200);
    expect(await dailyCount(testApp, 'removal.intimate.day')).toBe(1);
    expect(await dailyCount(testApp)).toBe(500);

    await setDailyCount(testApp, 0);
    await setDailyCount(testApp, 500, 'removal.intimate.day');
    expect((await submitImage(testApp, { description: 'On another post.' })).status).toBe(503);
    expect((await submitSupport(testApp)).status).toBe(200);
    expect(await dailyCount(testApp)).toBe(1);
  });

  itWithFeedOpen('the public form hides a live post at once', async () => {
    const testApp = await createTestApp();
    const post = await insertPost(testApp.deps.db, { status: 'live' });
    const media = await insertPostMedia(testApp.deps.db, { postId: post.id, withObject: true });
    const response = await submitImage(testApp, { url: `${ORIGIN}/p/${post.id}` });
    expect(response.status).toBe(200);
    expect(response.text).toContain('We received your request. We will review it within 48 hours.');
    const number = numberIn(response.text);
    const [row] = await requests(testApp);
    expect(row).toMatchObject({
      number,
      kind: 'intimate_image',
      statement: STATEMENT,
      targetType: 'post',
      targetId: post.id,
      description: null,
      status: 'open',
    });
    expect(row?.hiddenAt).not.toBeNull();
    expect((row?.dueAt.getTime() ?? 0) - (row?.receivedAt.getTime() ?? 0)).toBe(48 * HOUR_MS);
    expect(await postStatus(testApp, post.id)).toBe('held');
    const flags = await testApp.deps.db
      .select()
      .from(moderationFlags)
      .where(eq(moderationFlags.targetId, post.id));
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({ source: 'reports', label: 'intimate_image', verdict: 'hold' });
    expect((await send(testApp, 'GET', `/m/${media.objectKey}`)).status).toBe(404);
    expect((await send(testApp, 'GET', `/og/post/${post.id}.png`)).status).toBe(404);
    expect((await send(testApp, 'GET', `/p/${post.id}`)).status).toBe(404);
  });

  it('a media link hides its post', async () => {
    const testApp = await createTestApp();
    const post = await insertPost(testApp.deps.db, { status: 'live' });
    const media = await insertPostMedia(testApp.deps.db, { postId: post.id });
    const response = await submitImage(testApp, { url: `${ORIGIN}/m/${media.objectKey}` });
    expect(response.status).toBe(200);
    const [row] = await requests(testApp);
    expect(row).toMatchObject({ targetType: 'post_media', targetId: media.id });
    expect(row?.hiddenAt).not.toBeNull();
    expect(await postStatus(testApp, post.id)).toBe('held');
  });

  it('a request about a post that is deleted meanwhile names it by its link alone', async () => {
    const testApp = await createTestApp();
    const post = await insertPost(testApp.deps.db, { status: 'live' });
    const media = await insertPostMedia(testApp.deps.db, { postId: post.id });
    for (const url of [`${ORIGIN}/m/${media.objectKey}`, `${ORIGIN}/p/${post.id}`]) {
      const response = await duringChange(
        (tx) => tx.delete(posts).where(eq(posts.id, post.id)),
        () => submitImage(testApp, { url }),
      );
      expect(response.status).toBe(200);
    }
    const rows = await requests(testApp);
    expect(rows).toHaveLength(2);
    for (const row of rows) {
      expect(row).toMatchObject({ targetType: null, targetId: null, status: 'open' });
      expect(row.hiddenAt).toBeNull();
      expect(row.targetUrl).toContain(ORIGIN);
    }
  });

  it('an avatar is held at once', async () => {
    const testApp = await createTestApp();
    const id = newId();
    const avatarKey = `avatars/${id}/${newId()}/320.jpg`;
    const user = await insertUser(testApp.deps.db, { id, avatarKey });
    const handle = user.handle ?? '';
    const response = await submitImage(testApp, { url: `${ORIGIN}/u/${handle}` });
    expect(response.status).toBe(200);
    const [stored] = await testApp.deps.db.select().from(users).where(eq(users.id, user.id));
    expect(stored?.avatarKey).toBeNull();
    expect(stored?.avatarPendingKey).toBe(avatarKey);
    const flags = await testApp.deps.db
      .select()
      .from(moderationFlags)
      .where(eq(moderationFlags.targetId, user.id));
    expect(flags).toHaveLength(1);
    expect(flags[0]).toMatchObject({
      targetType: 'user',
      field: 'avatar',
      label: 'intimate_image',
    });
    const [row] = await requests(testApp);
    expect(row).toMatchObject({ targetType: null, targetId: null });
    expect(row?.hiddenAt).not.toBeNull();
    const profile = await testApp.request.get(`/v1/users/${handle}`);
    expect(profile.status).toBe(200);
    expect(await profile.json()).toMatchObject({ avatar: null });
  });

  it('a description alone is stored unresolved', async () => {
    const testApp = await createTestApp();
    const post = await insertPost(testApp.deps.db, { status: 'live' });
    const response = await submitImage(testApp, {
      description: 'A photo on a post from last week.',
    });
    expect(response.status).toBe(200);
    const [row] = await requests(testApp);
    expect(row).toMatchObject({
      targetUrl: null,
      targetType: null,
      targetId: null,
      hiddenAt: null,
      description: 'A photo on a post from last week.',
    });
    expect(await postStatus(testApp, post.id)).toBe('live');
  });

  it('neither link nor description is refused', async () => {
    const testApp = await createTestApp();
    const response = await submitImage(testApp);
    expect(response.status).toBe(400);
    expect(response.text).toContain(
      '<p role="alert" id="description-error">Add a link or describe where the image is, so we can find it.</p>',
    );
    expect(await requests(testApp)).toEqual([]);
  });

  it('an unticked statement is refused', async () => {
    const testApp = await createTestApp();
    const token = await openForm(testApp, '/report-intimate-image');
    const fields: Record<string, string> = imageFields(token, { description: 'On a post.' });
    delete fields['affirm'];
    const response = await postForm(testApp, '/report-intimate-image', fields);
    expect(response.status).toBe(400);
    expect(response.text).toContain(
      '<p role="alert" id="affirm-error">Tick the statement to send the request.</p>',
    );
    expect(await requests(testApp)).toEqual([]);
  });

  it('every admin is alerted', async () => {
    const testApp = await createTestApp();
    await submitSupport(testApp);
    expect(await alerts(testApp)).toEqual([]);
    const response = await submitImage(testApp, { description: 'On a post.' });
    expect(response.status).toBe(200);
    const row = (await requests(testApp)).find((request) => request.kind === 'intimate_image');
    expect(await alerts(testApp)).toEqual([
      {
        event: 'admin_alert',
        kind: 'intimate_image_request',
        subjectType: 'removal_request',
        subjectId: row?.id,
      },
    ]);
  });

  it('a foreign link is never fetched', async () => {
    const testApp = await createTestApp();
    const url = 'https://elsewhere.example.test/p/00000000-0000-7000-8000-000000000001';
    const response = await submitImage(testApp, { url });
    expect(response.status).toBe(200);
    const [row] = await requests(testApp);
    expect(row).toMatchObject({ targetUrl: url, targetType: null, targetId: null, hiddenAt: null });
    expect(testApp.fakes.outbound.calls).toEqual([]);
  });

  it('nothing typed is logged', async () => {
    const testApp = await createTestApp();
    await submitSupport(testApp, {
      fullName: 'Fixture Unlogged Name',
      description: 'Unlogged words.',
    });
    await submitImage(testApp, { contact: '+1 555 0199', description: 'Unlogged place.' });
    const logged = testApp.logs.map((line) => line.raw).join('\n');
    for (const value of ['Fixture Unlogged Name', 'Unlogged words', '555 0199', 'Unlogged place']) {
      expect(logged).not.toContain(value);
    }
    const jobs = JSON.stringify(await alerts(testApp));
    expect(jobs).not.toContain('Unlogged');
  });
});

describe('the money and record kinds of the support form', () => {
  it('the money kind shows only while funding shows', async () => {
    const testApp = await createTestApp();
    await insertWorkedExamples(testApp.deps.db);
    await turnRecordSwitches(testApp.deps.db, testApp.deps.clock, { records: false });
    await turnFundingOff(testApp);
    const off = (await send(testApp, 'GET', '/support')).text;
    expect(off).not.toContain('value="money"');
    expect(off).not.toContain('name="itemUrl"');
    const refused = await submitSupport(testApp, { kind: 'money' });
    expect(refused.status).toBe(400);
    expect(refused.text).toContain('Choose what you would like us to do.');

    await turnFundingOn(testApp);
    const on = (await send(testApp, 'GET', '/support')).text;
    expect(on).toContain('<input type="radio" name="kind" value="money">');
    expect(on).toContain('name="itemUrl"');
    expect(on).toContain('name="sourceUrl"');
  });

  it('a money request is stored with its report', async () => {
    const testApp = await createTestApp();
    const w = await insertWorkedExamples(testApp.deps.db);
    await turnFundingOn(testApp);
    const rowUrl =
      testApp.deps.env.PUBLIC_URL +
      itemUrl({
        targetType: 'money_row',
        targetKey: w.rows.gottheimerDirect.sourceKey,
        personSlug: 'josh-gottheimer',
        committeeFecId: null,
      });
    const missing = await submitSupport(testApp, { kind: 'money', description: 'Wrong amount.' });
    expect(missing.status).toBe(400);
    expect(missing.text).toContain('name="itemUrl"');

    const response = await submitSupport(testApp, {
      kind: 'money',
      description: 'The amount on this row is not what the filing shows.',
      itemUrl: rowUrl,
      sourceUrl: FEC_SOURCE,
    });
    expect(response.status).toBe(200);
    const number = numberIn(response.text);
    const [row] = await requests(testApp);
    expect(row).toMatchObject({
      number,
      kind: 'money',
      targetType: 'record_report',
      targetUrl: rowUrl,
    });
    expect(await dailyCount(testApp)).toBe(1);
  });

  it('a money request takes one connection, whenever the switches were last read', async () => {
    const fixtures = await createTestApp();
    const w = await insertWorkedExamples(fixtures.deps.db);
    await turnFundingOn(fixtures);
    // One connection: a read through the pool while the transaction is open can never be served.
    // The pool gives up on it here, where the service's own would wait for ever.
    const pool = createPool(getTestDatabaseUrl(), { max: 1, applicationName: 'os-test-one' });
    pool.options.connectionTimeoutMillis = 2000;
    try {
      const clock = new FakeClock();
      const db = createDb(pool);
      const transaction = db.transaction.bind(db);
      let opened = 0;
      // Every cached switch and scope rule is too old once the transaction is open.
      db.transaction = (work, config) =>
        transaction((tx) => {
          opened += 1;
          clock.advance(FLAG_CACHE_MS);
          return work(tx);
        }, config);
      const testApp = await createTestApp({ db, clock });

      const response = await submitSupport(testApp, {
        kind: 'money',
        description: 'The amount on this row is not what the filing shows.',
        itemUrl:
          testApp.deps.env.PUBLIC_URL +
          itemUrl({
            targetType: 'money_row',
            targetKey: w.rows.gottheimerDirect.sourceKey,
            personSlug: 'josh-gottheimer',
            committeeFecId: null,
          }),
        sourceUrl: FEC_SOURCE,
      });

      expect(response.status).toBe(200);
      expect(opened).toBeGreaterThan(0);
      expect(await requests(fixtures)).toHaveLength(1);
    } finally {
      await pool.end();
    }
  });
});
