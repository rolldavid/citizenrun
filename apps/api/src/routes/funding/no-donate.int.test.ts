import {
  insertMoneySurfaceFixture,
  insertRecordSurfaceFixture,
  insertUser,
} from '@citizenrun/db/testing';
import type { MoneySurfaceFixture, RecordSurfaceFixture } from '@citizenrun/db/testing';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { resetRecordContextCache } from '../../services/records/context.ts';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { keysOf } from '../../services/funding/testing/routes.ts';

// TEST-no-donate-beside-funding, the API half, as D-948 reads it: the campaign's own published
// Donate and Volunteer links may stand beside Funding and the Record, but no funding or record
// response and no funding or record page carries a help value or any other donation path. The
// people here are claimed, with both links. Offers of help are built with the candidate tools;
// their case joins this file with them.

const FLAG_CACHE_MS = 30_000;
const DONATE_URL = 'https://donate.fixture.example.test/give';
const VOLUNTEER_URL = 'https://volunteer.fixture.example.test/join';
/** The keys that would carry a help control or a donation path. */
const HELP_KEYS = ['help', 'helpOffers', 'helpUrl', 'donateUrl', 'volunteerUrl', 'payment'];
/** Beside the Record, the campaign's own Donate and Volunteer may stand (D-948); no help value may. */
const RECORD_HELP_KEYS = ['help', 'helpOffers', 'helpUrl', 'payment'];

let app: TestApp;
let fixture: MoneySurfaceFixture;

beforeEach(async () => {
  app = await createTestApp();
  fixture = await insertMoneySurfaceFixture(app.deps.db);
  const owner = await insertUser(app.deps.db);
  await app.deps.db.execute(
    sql`update people set donate_url = ${DONATE_URL}, volunteer_url = ${VOLUNTEER_URL},
               claimed_by = ${owner.id}::uuid
        where id = ${fixture.personIds[0] ?? ''}::uuid`,
  );
  resetRecordContextCache();
  app.deps.clock.advance(FLAG_CACHE_MS);
});

describe('TEST-no-donate-beside-funding', () => {
  it('no funding response carries a help value', async () => {
    const holder = fixture.personIds[0] ?? '';
    const reads = [
      `/v1/people/${holder}/money`,
      `/v1/people/${holder}/money/rows?cycle=2026&channel=direct&recipientKind=campaign`,
      '/v1/money/method',
    ];
    for (const path of reads) {
      const response = await app.request.get(path);
      const text = await response.text();
      expect(response.status, `${path}: ${text.slice(0, 200)}`).toBe(200);
      const keys = keysOf(JSON.parse(text));
      expect(
        HELP_KEYS.filter((key) => keys.has(key)),
        path,
      ).toEqual([]);
      // Only the campaign's own links could ever appear, and these answers carry neither.
      expect(text, path).not.toContain(DONATE_URL);
      expect(text, path).not.toContain(VOLUNTEER_URL);
    }
  });

  it('the funding page shell carries no help control', async () => {
    const response = await app.request.get(`/c/${fixture.personSlugs[0] ?? ''}/funding`, {
      client: null,
    });
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).not.toMatch(/"help(?:Offers|Url)?":/);
    expect(html).not.toMatch(/"(?:donateUrl|volunteerUrl|payment)":/);
    expect(html).not.toContain(DONATE_URL);
    expect(html).not.toContain(VOLUNTEER_URL);
    expect(html.toLowerCase()).not.toContain("i'll help");
  });
});

describe('TEST-no-donate-beside-funding, the Record', () => {
  let record: RecordSurfaceFixture;

  beforeEach(async () => {
    record = await insertRecordSurfaceFixture(app.deps.db);
    const owner = await insertUser(app.deps.db);
    await app.deps.db.execute(
      sql`update people set donate_url = ${DONATE_URL}, volunteer_url = ${VOLUNTEER_URL},
                 claimed_by = ${owner.id}::uuid
          where id = ${record.holderId}::uuid`,
    );
    resetRecordContextCache();
    app.deps.clock.advance(FLAG_CACHE_MS);
  });

  it('no record response carries a help value', async () => {
    const reads = [
      `/v1/people/${record.holderId}/record`,
      `/v1/people/${record.holderId}/record/${record.issueId}/votes`,
      `/v1/people/${record.holderId}/quotes`,
    ];
    for (const path of reads) {
      const response = await app.request.get(path);
      const text = await response.text();
      expect(response.status, `${path}: ${text.slice(0, 200)}`).toBe(200);
      const keys = keysOf(JSON.parse(text));
      expect(
        RECORD_HELP_KEYS.filter((key) => keys.has(key)),
        path,
      ).toEqual([]);
    }
  });

  it('the record page shell carries no help control', async () => {
    const response = await app.request.get(`/c/${record.holderSlug}/record`, { client: null });
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain('os-page-data');
    expect(html).not.toMatch(/"help(?:Offers|Url)?":/);
    expect(html).not.toMatch(/"(?:payment)":/);
    expect(html.toLowerCase()).not.toContain("i'll help");
  });
});
