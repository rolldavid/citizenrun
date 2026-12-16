import {
  MONEY_MARKER_CENTS,
  MONEY_MARKER_NAME,
  RECORD_MARKER,
  insertConsents,
  insertMoneySurfaceFixture,
  insertNotification,
  insertRecordSurfaceFixture,
  insertUser,
  setRecordScopeRule,
  setUserDistricts,
  setUserIssues,
} from '@citizenrun/db/testing';
import type { MoneySurfaceFixture, RecordSurfaceFixture } from '@citizenrun/db/testing';
import { OfficeDetailSchema } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildOpenApiDocument } from '../openapi.ts';
import { civicReadContextOf, loadOfficeSummaries } from '../services/civic/loaders.ts';
import { resetRecordContextCache } from '../services/records/context.ts';
import { districtOf, winLinesOf, withoutWinLineItems } from './record-boundary.fixtures.ts';
import { signIn } from '../testing/auth.ts';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';
import type { TestAuth } from '../testing/request.ts';

// TEST-money-surfaces (INV-80, CTL-110, as D-948 and D-949 read them). No surface carries money
// at this point: the office summary, search results, Explore items and notifications have no money
// key and no money value. The record pages carry their own data block (D-949) and nothing else, and
// the office page's pointer is one object for every person listed. The feed items, the public
// pages' data and the preview input are built later; their cases join this file with them.

const IOS = 'ios/1.4.0';
const FLAG_CACHE_MS = 30_000;
/** The surface shapes of the document that may carry no money key. */
const SURFACE_SCHEMAS = [
  'OfficeSummary',
  'OfficeExploreItem',
  'ExploreItem',
  'OfficeSearchItem',
  'SearchItem',
  'SearchResult',
  'NotificationView',
];
const MONEY_KEYS = [
  'funding',
  'fundingPointer',
  'periods',
  'groups',
  'amountCents',
  'recipientCommittee',
  'channel',
  'filerStatus',
  'reportTarget',
  'underReview',
  'smallGroup',
  'sideLine',
];
/** The marker amount as cents, as whole dollars and as a formatted dollar figure. */
const MARKER_FIGURES = [String(MONEY_MARKER_CENTS), '9876543', '9,876,543'];
const DATA_BLOCK = /<script type="application\/json" id="os-page-data">[\s\S]*?<\/script>/;

let app: TestApp;
let fixture: MoneySurfaceFixture;
let auth: TestAuth;
let userId: string;

beforeEach(async () => {
  app = await createTestApp();
  fixture = await insertMoneySurfaceFixture(app.deps.db);
  resetRecordContextCache();
  app.deps.clock.advance(FLAG_CACHE_MS);
  const [office] = await app.deps.db.execute<{ district_id: string }>(
    sql`select district_id from offices where id = ${fixture.officeId}::uuid`,
    'objects',
  );
  const user = await insertUser(app.deps.db);
  userId = user.id;
  await insertConsents(app.deps.db, user.id);
  await setUserIssues(app.deps.db, user.id);
  await setUserDistricts(app.deps.db, user.id, [office?.district_id ?? '']);
  // A reminder about the fixture office's election, so the notification list has an item.
  const [election] = await app.deps.db.execute<{ id: string }>(
    sql`select id from elections where office_id = ${fixture.officeId}::uuid`,
    'objects',
  );
  await insertNotification(app.deps.db, {
    userId: user.id,
    type: 'deadline_reminder',
    target: {
      type: 'election',
      id: election?.id ?? fixture.officeId,
      office_id: fixture.officeId,
      declaration_id: fixture.officeId,
      days: 14,
      threshold: 14,
      closes_on: '2027-04-01',
      closes_time: null,
    },
  });
  auth = await signIn(app.deps.db, user, 'bearer');
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Every property name a schema of the document reaches, following $ref and combinators. */
function propertyNames(
  schemas: Record<string, unknown>,
  schema: unknown,
  seen = new Set<string>(),
): Set<string> {
  const names = new Set<string>();
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    if (!isRecord(node)) {
      return;
    }
    const ref = node['$ref'];
    if (typeof ref === 'string') {
      const name = ref.replace('#/components/schemas/', '');
      if (!seen.has(name)) {
        seen.add(name);
        walk(schemas[name]);
      }
      return;
    }
    const properties = node['properties'];
    if (isRecord(properties)) {
      for (const [key, child] of Object.entries(properties)) {
        names.add(key);
        walk(child);
      }
    }
    for (const key of ['items', 'additionalProperties', 'anyOf', 'oneOf', 'allOf']) {
      walk(node[key]);
    }
  };
  walk(schema);
  return names;
}

function expectNoMarker(text: string, label: string): void {
  expect(text, label).not.toContain(MONEY_MARKER_NAME);
  expect(text.toLowerCase(), label).not.toContain('zqxmoney');
  for (const figure of MARKER_FIGURES) {
    expect(text, label).not.toContain(figure);
  }
}

describe('the money surfaces', () => {
  it('no surface schema carries a money key', () => {
    const components = buildOpenApiDocument()['components'];
    const schemas =
      isRecord(components) && isRecord(components['schemas']) ? components['schemas'] : {};
    for (const name of SURFACE_SCHEMAS) {
      expect(schemas[name], name).toBeDefined();
      const names = propertyNames(schemas, schemas[name]);
      expect(names.size, name).toBeGreaterThan(0);
      expect(
        MONEY_KEYS.filter((key) => names.has(key)),
        name,
      ).toEqual([]);
    }
  });

  it('no surface body carries a money value', async () => {
    const reads: [string, string, Record<string, string>][] = [
      ['explore', '/v1/explore', {}],
      ['the nation', '/v1/offices', { scope: 'nation' }],
      ['search', '/v1/search', { q: 'Zqxmoney' }],
      ['search for the holder', '/v1/search', { q: 'Fixture Moneyholder' }],
      ['notifications', '/v1/notifications', {}],
    ];
    for (const [label, path, query] of reads) {
      const response = await app.request.get(path, { auth, client: IOS, query });
      const text = await response.text();
      expect(response.status, `${label}: ${text.slice(0, 200)}`).toBe(200);
      expectNoMarker(text, label);
    }
    // The office's and the person's public shells, logged out.
    for (const path of [`/office/${fixture.officeSlug}`, `/c/${fixture.personSlugs[0] ?? ''}`]) {
      const response = await app.request.get(path, { client: null, ip: '203.0.113.70' });
      expect(response.status, path).toBe(200);
      expectNoMarker(await response.text(), path);
    }
  });

  it('the record pages carry their values in their data block only', async () => {
    const pages = [
      `/c/${fixture.personSlugs[0] ?? ''}/funding`,
      `/committees/${fixture.fecId}`,
      '/how-we-count',
      '/corrections',
    ];
    for (const path of pages) {
      const response = await app.request.get(path, { client: null, ip: '203.0.113.71' });
      const html = await response.text();
      expect(response.status, path).toBe(200);
      expect(html, path).toMatch(DATA_BLOCK);
      // Outside the data block, only a committee page's title names its own committee.
      const outside = html.replace(DATA_BLOCK, '').replace(/<title>[^<]*<\/title>/, '');
      const withoutOwnName = outside.replaceAll(
        `content="${MONEY_MARKER_NAME}: Committee`,
        'content="',
      );
      expectNoMarker(withoutOwnName, path);
      // The held row's and the withdrawn row's amounts are nowhere, the data block included.
      expect(html, path).not.toContain(String(fixture.heldRowCents));
      expect(html, path).not.toContain(String(fixture.overriddenRowCents));
    }
  });

  it('the pointer is the same for every person on the office page', async () => {
    const response = await app.request.get(`/v1/offices/${fixture.officeSlug}`, {
      auth,
      client: IOS,
    });
    expect(response.status).toBe(200);
    const office = OfficeDetailSchema.parse(await response.json());
    const pointers = [
      ...office.officeholders.map((each) => each.fundingPointer),
      ...office.candidates.map((each) => each.fundingPointer),
    ];
    expect(pointers).toHaveLength(2);
    expect(pointers[0]).not.toBeNull();
    expect(pointers.every((each) => JSON.stringify(each) === JSON.stringify(pointers[0]))).toBe(
      true,
    );
    // The pointer names a period, never a value.
    expectNoMarker(JSON.stringify(pointers), 'pointers');
  });
});

// TEST-records-surfaces (INV-80, CTL-110, 12c 13.1, as D-948 and D-949 read them). No surface
// carries a record value at this stage: Explore, search, the notifications list and the office and
// person shells hold no record text, and an office whose body is live shows no featured
// officeholder. The record pages carry their screen's logged-out read in their data block. The
// public pages' data (E-WEB-15, E-WEB-16), the feed and the og input are built later; their record
// cases join this file with them.

describe('the record surfaces', () => {
  let record: RecordSurfaceFixture;

  beforeEach(async () => {
    record = await insertRecordSurfaceFixture(app.deps.db);
    refresh();
    await setUserDistricts(app.deps.db, userId, [
      await districtOf(app.deps.db, fixture.officeId),
      await districtOf(app.deps.db, record.officeId),
    ]);
  });

  /** The switches and scope rules read afresh. */
  function refresh(): void {
    resetRecordContextCache();
    app.deps.clock.advance(FLAG_CACHE_MS);
  }

  function expectNoRecordMarker(text: string, label: string): void {
    expect(text.toLowerCase(), label).not.toContain(RECORD_MARKER.toLowerCase());
  }

  /** The surface reads of a signed-in user whose districts hold both fixture offices. */
  async function surfaceBodies(): Promise<Map<string, string>> {
    const reads: [string, string, Record<string, string>][] = [
      ['explore', '/v1/explore', {}],
      ['the nation', '/v1/offices', { scope: 'nation' }],
      ['search for the record marker', '/v1/search', { q: RECORD_MARKER }],
      ['search for the committee', '/v1/search', { q: 'Zqxmoney' }],
      ['search for the holder', '/v1/search', { q: 'Fixture Recordholder' }],
      ['notifications', '/v1/notifications', {}],
    ];
    const bodies = new Map<string, string>();
    for (const [label, path, query] of reads) {
      const response = await app.request.get(path, { auth, client: IOS, query });
      const text = await response.text();
      expect(response.status, `${label}: ${text.slice(0, 200)}`).toBe(200);
      bodies.set(label, text);
    }
    return bodies;
  }

  async function featuredOf(officeId: string) {
    const summaries = await loadOfficeSummaries(app.deps.db, {
      ids: [officeId],
      viewerId: null,
      now: app.deps.clock.now(),
      ctx: civicReadContextOf(app.deps),
    });
    const summary = summaries.get(officeId);
    expect(summary, officeId).toBeDefined();
    return summary?.featuredOfficeholder ?? null;
  }

  it('no surface body carries a record value outside the win line, whose item has its receipt', async () => {
    // D-948: a card, row, Explore item or search result carries its holder's record only in
    // winLine.record (12c 13.1, 13.2 item 4), with the row's official link, as-of and page.
    let items = 0;
    for (const [label, text] of await surfaceBodies()) {
      const body: unknown = JSON.parse(text);
      expectNoRecordMarker(JSON.stringify(withoutWinLineItems(body)), label);
      for (const { winLine } of winLinesOf(body)) {
        if (winLine.record !== null && winLine.record !== undefined) {
          items += 1;
          expect(winLine.record.proof?.sourceUrl, label).toMatch(/^https:\/\//);
          expect(winLine.record.proof?.checkedAt, label).toEqual(expect.any(String));
          expect(winLine.record.latest?.itemUrl, label).toEqual(expect.any(String));
        }
      }
    }
    // The live body's office is listed with its holder's record item.
    expect(items).toBeGreaterThan(0);
    for (const path of [`/office/${record.officeSlug}`, `/c/${record.holderSlug}`]) {
      const response = await app.request.get(path, { client: null, ip: '203.0.113.72' });
      expect(response.status, path).toBe(200);
      expectNoRecordMarker(await response.text(), path);
    }
  });

  it('the record pages carry their read', async () => {
    const pages: [string, string][] = [
      [`/c/${record.holderSlug}/record`, `/v1/people/${record.holderId}/record`],
      [
        `/c/${record.holderSlug}/record/${record.issueId}`,
        `/v1/people/${record.holderId}/record/${record.issueId}/votes`,
      ],
      [`/measures/${record.measureSlug}`, `/v1/measures/${record.measureSlug}`],
    ];
    for (const [page, read] of pages) {
      const response = await app.request.get(page, { client: null, ip: '203.0.113.73' });
      const html = await response.text();
      expect(response.status, page).toBe(200);
      const match = DATA_BLOCK_JSON.exec(html);
      expect(match, page).not.toBeNull();
      const data: unknown = JSON.parse(match?.[1] ?? 'null');
      const logged = await app.request.get(read, { ip: '203.0.113.74' });
      expect(logged.status, read).toBe(200);
      expect(data, page).toMatchObject({ v: 1, mode: 'placeholder', data: await logged.json() });
    }
  });

  it("the Run-against card's featured officeholder is null once the body is live", async () => {
    // Listed, with records on: no featured officeholder.
    expect(await featuredOf(record.officeId)).toBeNull();
    // Records off: the officeholder.
    await app.deps.db.execute(sql`update app_flags set enabled = false where key = 'records_on'`);
    refresh();
    expect((await featuredOf(record.officeId))?.id).toBe(record.holderId);
    // Records on, the body off: the officeholder.
    await app.deps.db.execute(sql`update app_flags set enabled = true where key = 'records_on'`);
    await app.deps.db.execute(
      sql`update record_bodies set stage = 'off' where source_key = 'us-house'`,
    );
    refresh();
    expect((await featuredOf(record.officeId))?.id).toBe(record.holderId);
    // The body listed, the US scope's lists off: the officeholder.
    await app.deps.db.execute(
      sql`update record_bodies set stage = 'listed' where source_key = 'us-house'`,
    );
    await setRecordScopeRule(app.deps.db, 'US', { lists: 'off' });
    refresh();
    expect((await featuredOf(record.officeId))?.id).toBe(record.holderId);
    // Lists back on: null again.
    await setRecordScopeRule(app.deps.db, 'US', { lists: 'on' });
    refresh();
    expect(await featuredOf(record.officeId)).toBeNull();
  });

  it("the record pointer stays off a listed body's office page", async () => {
    const response = await app.request.get(`/v1/offices/${record.officeSlug}`, {
      auth,
      client: IOS,
    });
    expect(response.status).toBe(200);
    const office = OfficeDetailSchema.parse(await response.json());
    const pointers = [
      ...office.officeholders.map((each) => each.recordPointer),
      ...office.candidates.map((each) => each.recordPointer),
    ];
    expect(pointers).toEqual([null, null]);
  });

  it('a topic line never reaches a surface', async () => {
    for (const [label, text] of await surfaceBodies()) {
      expect(text, label).not.toContain('money.pointer');
      expect(text, label).not.toContain('money.topic');
      expect(text, label).not.toContain(MONEY_MARKER_NAME);
      expect(text, label).not.toContain('moneyLine');
    }
  });
});

const DATA_BLOCK_JSON = /<script type="application\/json" id="os-page-data">([\s\S]*?)<\/script>/;
