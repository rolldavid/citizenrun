import { RecordNoticeContactRowSchema } from '@citizenrun/shared/kinds';
import { rmSync } from 'node:fs';
import { afterAll, describe, expect, it } from 'vitest';
import { loadRecordsBodies } from '../lib/data-files-records.ts';
import type { RecordsBodyEntry } from '../lib/data-files-records.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import type { MemoryBucket } from '../testing/memory-bucket.ts';
import { CONGRESS_DATASET, LEGISLATORS_FILE } from '../sources/congress.ts';
import { OPENSTATES_DATASET } from '../sources/openstates.ts';
import { NoticeListError } from './notice-list-common.ts';
import { clerkRow, deliveryFor, readMemberContacts, runRecordsNoticeList } from './notice-list.ts';
import type { MemberContact } from './notice-list.ts';
import {
  NOTICE_EDITION,
  congressCsv,
  noticeContext,
  noticeDataDir,
  openStatesCsv,
  putDatasetText,
  putNoticeDatasets,
} from './notice-list.fixtures.ts';

const NOTICE_DATA_DIR = noticeDataDir();
afterAll(() => {
  rmSync(NOTICE_DATA_DIR, { recursive: true, force: true });
});

const BODIES = loadRecordsBodies(NOTICE_DATA_DIR) ?? [];
const FORM = 'https://fixture-member-1.example.test/contact';
const POSTAL = ['123 Fixture St', 'Testville, ZZ 00000'];
const OS_ID = 'ocd-person/00000000-0000-4000-8000-000000000011';

function body(key: string): RecordsBodyEntry {
  const found = BODIES.find((entry) => entry.key === key);
  if (found === undefined) {
    throw new Error(`no fixture body ${key}`);
  }
  return found;
}

function contact(overrides: Partial<MemberContact>): MemberContact {
  return {
    personKey: 'bioguide:Z900011',
    email: null,
    webFormUrl: null,
    postal: null,
    ...overrides,
  };
}

async function congressMembers(
  rows: readonly Readonly<Record<string, string>>[],
  key = 'us-house',
): Promise<MemberContact[]> {
  const bucket = createMemoryBucket();
  await putDatasetText(
    bucket,
    CONGRESS_DATASET,
    NOTICE_EDITION,
    LEGISLATORS_FILE,
    congressCsv(rows),
  );
  return readMemberContacts(noticeContext(bucket, captureLogger().log), body(key));
}

async function stateMembers(
  rows: readonly Readonly<Record<string, string>>[],
): Promise<MemberContact[]> {
  const bucket = createMemoryBucket();
  await putDatasetText(bucket, OPENSTATES_DATASET, NOTICE_EDITION, 'zz.csv', openStatesCsv(rows));
  return readMemberContacts(noticeContext(bucket, captureLogger().log), body('zz-house'));
}

const rep = (cells: Readonly<Record<string, string>>): Record<string, string> => ({
  bioguide_id: 'Z900011',
  type: 'rep',
  last_name: 'Member',
  full_name: 'Fixture Member 1',
  ...cells,
});
const lower = (cells: Readonly<Record<string, string>>): Record<string, string> => ({
  id: OS_ID,
  name: 'Fixture Member 4',
  current_chamber: 'lower',
  ...cells,
});

describe('deliveryFor', () => {
  it('a member with only a contact form is web_form', () => {
    expect(deliveryFor(contact({ webFormUrl: FORM }))).toEqual({
      addressee: 'member',
      person_key: 'bioguide:Z900011',
      entity_key: null,
      issue_id: null,
      delivery: 'web_form',
      email: null,
      web_form_url: FORM,
      postal_address: null,
    });
  });

  it('a member with nothing published is no_address and carries no contact field', () => {
    expect(deliveryFor(contact({}))).toEqual({
      addressee: 'member',
      person_key: 'bioguide:Z900011',
      entity_key: null,
      issue_id: null,
      delivery: 'no_address',
      email: null,
      web_form_url: null,
      postal_address: null,
    });
    expect(deliveryFor(contact({ postal: [] })).delivery).toBe('no_address');
  });

  it('email comes first', () => {
    const row = deliveryFor(
      contact({ email: 'fixture@example.test', webFormUrl: FORM, postal: POSTAL }),
    );
    expect(row).toMatchObject({
      delivery: 'email',
      email: 'fixture@example.test',
      web_form_url: null,
      postal_address: null,
    });
    expect(deliveryFor(contact({ webFormUrl: FORM, postal: POSTAL }))).toMatchObject({
      delivery: 'web_form',
      postal_address: null,
    });
    expect(deliveryFor(contact({ postal: POSTAL }))).toMatchObject({
      delivery: 'post',
      postal_address: POSTAL,
    });
  });

  it('deliveryFor sets exactly one contact field per delivery', () => {
    const cases: MemberContact[] = [
      contact({ email: 'fixture@example.test', webFormUrl: FORM, postal: POSTAL }),
      contact({ webFormUrl: FORM, postal: POSTAL }),
      contact({ postal: POSTAL }),
      contact({}),
    ];
    const deliveries = cases.map((c, index) => {
      const row = deliveryFor(c);
      const set = [row.email, row.web_form_url, row.postal_address].filter((v) => v !== null);
      expect(set.length).toBe(row.delivery === 'no_address' ? 0 : 1);
      expect(RecordNoticeContactRowSchema.safeParse({ ...row, line: index + 1 }).success).toBe(
        true,
      );
      return row.delivery;
    });
    expect(deliveries).toEqual(['email', 'web_form', 'post', 'no_address']);
  });
});

describe('clerkRow', () => {
  it('the clerk is a web_form row with clerk_contact_url, or no_address when it is null', () => {
    const withUrl = clerkRow(body('us-house').clerk_contact_url);
    expect(withUrl).toEqual({
      addressee: 'clerk',
      person_key: null,
      entity_key: null,
      issue_id: null,
      delivery: 'web_form',
      email: null,
      web_form_url: 'https://clerk.example.test/contact',
      postal_address: null,
    });
    const without = clerkRow(body('zz-house').clerk_contact_url);
    expect(without).toEqual({
      addressee: 'clerk',
      person_key: null,
      entity_key: null,
      issue_id: null,
      delivery: 'no_address',
      email: null,
      web_form_url: null,
      postal_address: null,
    });
    for (const row of [withUrl, without]) {
      expect(RecordNoticeContactRowSchema.safeParse({ ...row, line: 1 }).success).toBe(true);
    }
  });
});

describe('readMemberContacts', () => {
  it('an http contact form is upgraded and an invalid one is absent', async () => {
    const members = await congressMembers([
      rep({ bioguide_id: 'Z900011', contact_form: 'http://fixture-member-1.example.test/contact' }),
      rep({ bioguide_id: 'Z900012', contact_form: 'https://localhost/contact' }),
      rep({ bioguide_id: 'Z900013', contact_form: 'ftp://fixture-member-3.example.test/contact' }),
    ]);
    expect(members.map((m) => [m.personKey, m.webFormUrl])).toEqual([
      ['bioguide:Z900011', 'https://fixture-member-1.example.test/contact'],
      ['bioguide:Z900012', null],
      ['bioguide:Z900013', null],
    ]);
  });

  it('post uses the capitol address before the district address', async () => {
    const members = await stateMembers([
      lower({
        capitol_address: '123 Fixture St;Testville, ZZ 00000',
        district_address: '456 Fixture Ave;Testville, ZZ 00000',
      }),
      lower({
        id: 'ocd-person/00000000-0000-4000-8000-000000000012',
        name: 'Fixture Member 5',
        capitol_address: ' ; ',
        district_address: '456 Fixture Ave;Testville, ZZ 00000',
      }),
    ]);
    expect(members.map((m) => m.postal)).toEqual([
      ['123 Fixture St', 'Testville, ZZ 00000'],
      ['456 Fixture Ave', 'Testville, ZZ 00000'],
    ]);
    expect(members.map((m) => deliveryFor(m).delivery)).toEqual(['post', 'post']);
  });

  it('reads email only from a state file, and an empty or malformed one is absent', async () => {
    const members = await stateMembers([
      lower({ email: ' fixture@example.test ' }),
      lower({ id: 'ocd-person/00000000-0000-4000-8000-000000000012', email: 'not an address' }),
    ]);
    expect(members.map((m) => [m.personKey, m.email, m.webFormUrl])).toEqual([
      [`openstates:${OS_ID}`, 'fixture@example.test', null],
      ['openstates:ocd-person/00000000-0000-4000-8000-000000000012', null, null],
    ]);
    const congress = await congressMembers([rep({ address: '123 Fixture St' })]);
    expect(congress[0]?.email).toBeNull();
  });

  it("keeps only the body's chamber, in person-key byte order, one row per person", async () => {
    const house = await congressMembers([
      rep({ bioguide_id: 'Z900013' }),
      rep({ bioguide_id: 'Z900011' }),
      rep({ bioguide_id: 'Z900011', contact_form: FORM }),
      rep({ bioguide_id: 'Z900012', type: 'sen' }),
      rep({ bioguide_id: 'not-an-id' }),
    ]);
    expect(house.map((m) => m.personKey)).toEqual(['bioguide:Z900011', 'bioguide:Z900013']);
    const state = await stateMembers([
      lower({ current_chamber: 'upper' }),
      lower({ id: 'ocd-person/00000000-0000-4000-8000-000000000012' }),
    ]);
    expect(state.map((m) => m.personKey)).toEqual([
      'openstates:ocd-person/00000000-0000-4000-8000-000000000012',
    ]);
  });

  it('reads the newest stored edition', async () => {
    const bucket = createMemoryBucket();
    await putDatasetText(
      bucket,
      CONGRESS_DATASET,
      '2026-11-01',
      LEGISLATORS_FILE,
      congressCsv([rep({ bioguide_id: 'Z900013' })]),
    );
    await putDatasetText(
      bucket,
      CONGRESS_DATASET,
      NOTICE_EDITION,
      LEGISLATORS_FILE,
      congressCsv([rep({ bioguide_id: 'Z900011' })]),
    );
    const members = await readMemberContacts(
      noticeContext(bucket, captureLogger().log),
      body('us-house'),
    );
    expect(members.map((m) => m.personKey)).toEqual(['bioguide:Z900011']);
  });

  it('a header without a contact column fails with header_mismatch', async () => {
    const bucket = createMemoryBucket();
    const text = congressCsv([rep({})]).replace(',contact_form,', ',contact_page,');
    await putDatasetText(bucket, CONGRESS_DATASET, NOTICE_EDITION, LEGISLATORS_FILE, text);
    await expect(
      readMemberContacts(noticeContext(bucket, captureLogger().log), body('us-house')),
    ).rejects.toMatchObject({ code: 'notice_list.header_mismatch' });
  });

  it('a dataset file that is not stored fails with dataset_missing', async () => {
    const bucket = createMemoryBucket();
    await expect(
      readMemberContacts(noticeContext(bucket, captureLogger().log), body('zz-house')),
    ).rejects.toMatchObject({ code: 'notice_list.dataset_missing' });
  });
});

describe('runRecordsNoticeList', () => {
  async function run(bucket: MemoryBucket, key: string) {
    return runRecordsNoticeList(noticeContext(bucket, captureLogger().log), key, {
      dataDir: NOTICE_DATA_DIR,
    });
  }

  it('writes the members then the clerk for a state body', async () => {
    const bucket = createMemoryBucket();
    await putNoticeDatasets(bucket);
    const result = await run(bucket, 'zz-house');
    expect(result.rows).toBe(3);
    expect(bucket.keys().filter((k) => !k.startsWith('datasets/'))).toEqual([result.key]);
  });

  it('an unknown body writes nothing and is refused with exit 2', async () => {
    const bucket = createMemoryBucket();
    await putNoticeDatasets(bucket);
    const before = bucket.keys();
    const error: unknown = await run(bucket, 'zz-senate').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(NoticeListError);
    expect(error).toMatchObject({ code: 'notice_list.unknown_body', exitCode: 2 });
    expect(bucket.keys()).toEqual(before);
  });
});
