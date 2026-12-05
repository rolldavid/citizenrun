import {
  MONEY_MARKER_CENTS,
  MONEY_MARKER_NAME,
  insertConsents,
  insertMoneySurfaceFixture,
  insertNotification,
  insertUser,
  setUserDistricts,
  setUserIssues,
} from '@citizenrun/db/testing';
import type { MoneySurfaceFixture } from '@citizenrun/db/testing';
import { OfficeDetailSchema } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { buildOpenApiDocument } from '../openapi.ts';
import { resetRecordContextCache } from '../services/records/context.ts';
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
