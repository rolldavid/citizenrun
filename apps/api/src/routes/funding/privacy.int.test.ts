import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  baseMoneyRows,
  insertMoneySurfaceFixture,
  insertRecordOverride,
  insertRecordSurfaceFixture,
  insertUser,
} from '@citizenrun/db/testing';
import type { MoneySurfaceFixture } from '@citizenrun/db/testing';
import { PersonMoneySchema } from '@citizenrun/shared';
import { findForbiddenKeys } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetRecordContextCache } from '../../services/records/context.ts';
import { insertM16FundingFixture } from '../../services/funding/testing/m16-funding-fixture.ts';
import type { M16FundingFixture } from '../../services/funding/testing/m16-funding-fixture.ts';
import { signIn } from '../../testing/auth.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';

// TEST-money-privacy, the API file (INV-75, CTL-111): no funding or record response holds a key
// that would name an individual, no count of individuals under five is sent, no committed money
// fixture names an individual, and the API reads no private prefix.

const FLAG_CACHE_MS = 30_000;
const DAY_MS = 24 * 60 * 60 * 1000;
const REPO_ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));
const API_SRC = fileURLToPath(new URL('../../', import.meta.url));
const THIS_FILE = fileURLToPath(import.meta.url);
/** The folders of committed money fixtures. */
const FIXTURE_FOLDERS = [
  'packages/db/src/bundle/__fixtures__/money',
  'packages/db/src/seed/sample-bundle/money',
  'packages/shared/src/funding/__fixtures__',
  'apps/api/src/services/funding/testing',
];
/** The keys a record of an individual's contribution would carry, in either spelling. */
const INDIVIDUAL_KEYS = [
  'transaction_id',
  'tran_id',
  'sub_id',
  'memo_text',
  'purpose',
  'contributor_name',
  'employer',
  'occupation',
  'address',
  'street',
  'city',
  'zip_code',
  'lobbyist_name',
];
const CAMEL_INDIVIDUAL_KEYS = INDIVIDUAL_KEYS.map((key) =>
  key.replace(/_([a-z])/g, (_whole, letter: string) => letter.toUpperCase()),
);
/** The prefixes only the pipeline and the job named for each read; written split, so this file holds none. */
const PRIVATE_PREFIXES = [
  ['raw/fec', '-filings/'],
  ['funding', '-private/'],
  ['notices', '-private/'],
].map(([a, b]) => `${a ?? ''}${b ?? ''}`);

let app: TestApp;
let fixture: MoneySurfaceFixture;

beforeEach(async () => {
  app = await createTestApp();
  fixture = await insertMoneySurfaceFixture(app.deps.db);
  resetRecordContextCache();
  app.deps.clock.advance(FLAG_CACHE_MS);
});

function filesUnder(dir: string): string[] {
  if (!existsSync(dir)) {
    return [];
  }
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? filesUnder(path) : [path];
  });
}

/** Every object in a JSON value, at any depth. */
function objectsOf(value: unknown): Record<string, unknown>[] {
  if (Array.isArray(value)) {
    return value.flatMap(objectsOf);
  }
  if (typeof value === 'object' && value !== null) {
    const record = value as Record<string, unknown>; // a parsed JSON object
    return [record, ...Object.values(record).flatMap(objectsOf)];
  }
  return [];
}

describe('TEST-money-privacy', () => {
  it('no funding or record response holds a forbidden key', async () => {
    const holder = fixture.personIds[0] ?? '';
    const reads = [
      `/v1/people/${holder}/money`,
      `/v1/people/${holder}/money?cycle=2026`,
      `/v1/people/${holder}/money/rows?cycle=2026&channel=direct&recipientKind=campaign`,
      `/v1/people/${holder}/money/rows?cycle=2026&channel=earmarked_through&recipientKind=campaign`,
      `/v1/committees/${fixture.fecId}`,
      '/v1/money/method',
      '/v1/corrections',
      `/v1/people/${holder}`,
      `/v1/offices/${fixture.officeSlug}`,
    ];
    for (const path of reads) {
      const response = await app.request.get(path);
      const text = await response.text();
      expect(response.status, `${path}: ${text.slice(0, 200)}`).toBe(200);
      expect(findForbiddenKeys(JSON.parse(text)), path).toEqual([]);
    }
    // The report route's answer.
    const createdAt = new Date(app.deps.clock.now().getTime() - 30 * DAY_MS);
    const user = await insertUser(app.deps.db, { createdAt, onboardedAt: createdAt });
    const auth = await signIn(app.deps.db, user, 'bearer');
    const created = await app.request.post('/v1/record-reports', {
      auth,
      body: {
        targetType: 'money_row',
        targetKey: fixture.heldRowKey,
        sourceUrl: 'https://www.fec.gov/data/committee/C99997003/',
        reason: 'wrong_value',
        note: 'Fixture note.',
      },
    });
    expect(created.status).toBe(201);
    expect(findForbiddenKeys(await created.json())).toEqual([]);
  });

  it('no record response holds a forbidden key', async () => {
    const record = await insertRecordSurfaceFixture(app.deps.db);
    resetRecordContextCache();
    app.deps.clock.advance(FLAG_CACHE_MS);
    const holder = record.holderId;
    const reads = [
      `/v1/people/${holder}/record`,
      `/v1/people/${holder}/record/${record.issueId}/votes`,
      `/v1/people/${holder}/record/${record.issueId}/votes?group=larger`,
      `/v1/measures/${record.measureSlug}`,
      '/v1/rubric',
      '/v1/records/coverage',
      '/v1/records/coverage?scope=US',
      `/v1/people/${holder}/quotes`,
      '/v1/corrections',
      `/v1/money/topics/${record.issueId}`,
      `/v1/people/${holder}`,
      `/v1/offices/${record.officeSlug}`,
    ];
    for (const path of reads) {
      const response = await app.request.get(path);
      const text = await response.text();
      expect(response.status, `${path}: ${text.slice(0, 200)}`).toBe(200);
      expect(findForbiddenKeys(JSON.parse(text)), path).toEqual([]);
    }
  });

  it('no earmarked count under five is ever sent', async () => {
    // A correction in force sets the earmarked row's count to 4.
    const [row] = await app.deps.db.execute<{ id: string; source_key: string }>(
      sql`select id, source_key from money_receipts
          where channel = 'earmarked_through' and committee_id = ${fixture.fecId}`,
      'objects',
    );
    await insertRecordOverride(app.deps.db, {
      targetType: 'money_row',
      targetKey: row?.source_key ?? '',
      targetId: row?.id ?? '',
      personId: fixture.personIds[0] ?? '',
      action: 'set',
      value: { target_type: 'money_row', action: 'set', amount_net_cents: 300_000, count: 4 },
    });
    const response = await app.request.get(`/v1/people/${fixture.personIds[0] ?? ''}/money`);
    expect(response.status).toBe(200);
    const money = PersonMoneySchema.parse(await response.json());
    const rows = money.periods.flatMap((period) => period.groups.flatMap((group) => group.rows));
    const corrected = rows.find((each) => each.key === row?.source_key);
    expect(corrected).toMatchObject({ smallGroup: true, amountCents: null, count: null });
    // No row anywhere carries a count of individuals under five.
    for (const each of rows) {
      if (each.channel === 'earmarked_through' && each.count !== null) {
        expect(each.count).toBeGreaterThanOrEqual(5);
      }
    }
    expect(JSON.stringify(money)).not.toContain('300000');
  });

  it('no committed money fixture names an individual', () => {
    const files = FIXTURE_FOLDERS.flatMap((folder) => filesUnder(join(REPO_ROOT, folder)));
    expect(files.length).toBeGreaterThan(0);
    const objects: { label: string; object: Record<string, unknown> }[] = [];
    for (const file of files) {
      const label = relative(REPO_ROOT, file);
      const text = readFileSync(file, 'utf8');
      if (file.endsWith('.ndjson')) {
        for (const line of text.split('\n').filter((each) => each.trim() !== '')) {
          objects.push(...objectsOf(JSON.parse(line)).map((object) => ({ label, object })));
        }
      } else if (file.endsWith('.json')) {
        objects.push(...objectsOf(JSON.parse(text)).map((object) => ({ label, object })));
      }
    }
    // The rows of the committed money bundle fixture, as its builder writes them to NDJSON.
    const rows = baseMoneyRows({
      personA: 'fixture-person-a',
      personB: 'fixture-person-b',
      officeKey: null,
      electionKey: null,
    });
    for (const [file, list] of Object.entries(rows)) {
      objects.push(
        ...list.flatMap(objectsOf).map((object) => ({ label: `money/${file}`, object })),
      );
    }
    expect(objects.length).toBeGreaterThan(0);
    for (const { label, object } of objects) {
      expect(
        Object.keys(object).filter(
          (key) => INDIVIDUAL_KEYS.includes(key) || CAMEL_INDIVIDUAL_KEYS.includes(key),
        ),
        label,
      ).toEqual([]);
      // A receipt row of individuals' contributions: its count is null or at least five.
      if (object['channel'] === 'earmarked_through' && 'count' in object) {
        const count = object['count'];
        expect(count === null || (typeof count === 'number' && count >= 5), label).toBe(true);
      }
    }
    // The worked examples written as code name no such key in either spelling.
    for (const file of files.filter((each) => each.endsWith('worked-examples.ts'))) {
      const text = readFileSync(file, 'utf8');
      for (const key of [...INDIVIDUAL_KEYS, ...CAMEL_INDIVIDUAL_KEYS]) {
        expect(
          new RegExp(`\\b${key}\\s*:`).test(text),
          `${relative(REPO_ROOT, file)}: ${key}`,
        ).toBe(false);
      }
    }
  });

  it('the API reads no private prefix', () => {
    const files = filesUnder(API_SRC).filter((file) => file !== THIS_FILE);
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const text = readFileSync(file, 'utf8');
      for (const prefix of PRIVATE_PREFIXES) {
        expect(text.includes(prefix), `${relative(REPO_ROOT, file)}: ${prefix}`).toBe(false);
      }
    }
  });
});

describe('TEST-money-privacy, state scopes, Form 3L rows and platform totals', () => {
  let m: M16FundingFixture;

  beforeEach(async () => {
    m = await insertM16FundingFixture(app.deps.db);
    resetRecordContextCache();
  });

  async function bodyOf(path: string): Promise<unknown> {
    const response = await app.request.get(path);
    const text = await response.text();
    expect(response.status, `${path}: ${text.slice(0, 200)}`).toBe(200);
    return JSON.parse(text);
  }

  function reads(): string[] {
    return [
      `/v1/people/${m.waLegislator.id}/money`,
      `/v1/people/${m.laLegislator.id}/money`,
      `/v1/people/${m.memberF.id}/money`,
      `/v1/people/${m.waLegislator.id}/money/rows?scope=WA&cycle=2026&channel=state_direct,state_ie&recipientKind=campaign`,
      `/v1/committees/${m.registrantFecId}`,
    ];
  }

  it('no state or Form 3L response holds a forbidden key', async () => {
    for (const path of reads()) {
      expect(findForbiddenKeys(await bodyOf(path)), path).toEqual([]);
    }
  });

  it("the lobbyists' total never leaves the server", async () => {
    for (const path of reads()) {
      const body = await bodyOf(path);
      const text = JSON.stringify(body);
      expect(text, path).not.toContain('4200000');
      const keys = objectsOf(body).flatMap((object) => Object.keys(object));
      expect(
        keys.filter((key) => key.toLowerCase().startsWith('form3l')),
        path,
      ).toEqual([]);
    }
  });

  it('state individuals appear only as a share', async () => {
    // Each legislator's stored individuals' total: WA 300,000, LA 250,000.
    for (const [personId, stored] of [
      [m.waLegislator.id, '300000'],
      [m.laLegislator.id, '250000'],
    ] as const) {
      const body = await bodyOf(`/v1/people/${personId}/money`);
      const keys = objectsOf(body).flatMap((object) => Object.keys(object));
      expect(keys.filter((key) => /individual/i.test(key) && /cents/i.test(key))).toEqual([]);
      expect(JSON.stringify(body)).not.toContain(stored);
    }
    const wa = PersonMoneySchema.parse(await bodyOf(`/v1/people/${m.waLegislator.id}/money`));
    expect(wa.stateSummary?.values['individualsBp']).toBe(3000);
    expect(wa.periods.every((p) => p.individualsTotal === null)).toBe(true);
    const la = PersonMoneySchema.parse(await bodyOf(`/v1/people/${m.laLegislator.id}/money`));
    expect(la.stateSummary?.template).toBe('money.state_total');
    expect(JSON.stringify(la)).not.toContain('individualsBp');
  });

  it("a platform total's count never leaves the server below the amount that proves five givers", async () => {
    const totalsOf = async () =>
      PersonMoneySchema.parse(await bodyOf(`/v1/people/${m.memberF.id}/money`)).periods.flatMap(
        (p) => p.platformTotals,
      );
    const store = (cents: number) =>
      app.deps.db.execute(
        sql`update money_person_cycles set platform_totals = jsonb_build_array(jsonb_build_object(
              'entity_key', 'fec:C99999951', 'amount_cents', ${cents}::bigint, 'contribution_count', 900))
            where person_id = ${m.memberF.id}::uuid and scope = 'federal'`,
      );
    const stored = await totalsOf();
    await store(9_999_999);
    const totals = [...stored, ...(await totalsOf())];
    expect(stored.length).toBeGreaterThan(0);
    const keys = objectsOf(totals).flatMap((object) => Object.keys(object));
    expect(keys.filter((key) => /contribution|Count|average/.test(key))).toEqual([]);
    for (const total of totals) {
      expect(total.template).toBe('money.platform_total');
      expect(Object.keys(total.values).sort()).toEqual(['amountCents', 'cycle', 'platform']);
    }
    await store(10_000_000);
    expect(await totalsOf()).toMatchObject([
      { template: 'money.platform_total_gifts', values: { giftCount: 900, averageCents: 11_111 } },
    ]);
  });
});
