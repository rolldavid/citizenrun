import type { Db } from '@citizenrun/db';
import { insertPerson } from '@citizenrun/db/testing';
import { localMemberVoteKey } from '@citizenrun/shared/record';
import type { RecordContext } from '@citizenrun/shared/record';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import { resolveItemUrl, resolveRecordTarget } from './targets.ts';
import { insertLocalRecordFixture } from './testing/record-fixture.ts';
import type { LocalRecordFixture } from './testing/record-fixture.ts';

// The dispute targets of a local body (L-record-keys' `legistar:` keys): a council member's vote
// and a matter's label resolve, show and link as a chamber's do, under the same switch, scope rule
// and body stage, and a key that is not a local form is still missing.

const ORIGIN = 'https://app.example.test';
const ZZ_ON: RecordContext = {
  switches: { fundingOn: false, recordsOn: true, topicLinesOn: false },
  scopeRules: new Map([['ZZ', { lists: 'on', directions: 'off' }]]),
  moneyScopes: new Map(),
};

let db: Db;
let f: LocalRecordFixture;

beforeEach(async () => {
  db = (await createTestApp()).deps.db;
  f = await insertLocalRecordFixture(db);
});

const voteKey = (personKey: string = f.member.key): string =>
  localMemberVoteKey({ rollCallKey: f.rollCallKey, personKey });

function resolve(targetType: string, targetKey: string, ctx: RecordContext = ZZ_ON) {
  return resolveRecordTarget(db, ctx, { targetType, targetKey });
}

describe('the dispute targets of a local body', () => {
  it("a council member's vote resolves and shows, with its roll call, voter, hosts and link", async () => {
    const vote = await resolve('member_vote', voteKey());
    expect(vote).toMatchObject({
      targetType: 'member_vote',
      targetKey: voteKey(),
      targetId: f.rollCallId,
      personId: f.member.id,
      personIds: [f.member.id],
      personSlug: f.member.slug,
      exists: true,
      shows: true,
      allowedHosts: [f.officialHost],
      clockPersonIds: [f.member.id],
      itemUrl: `/c/${f.member.slug}/record/${f.issueId}?vote=${encodeURIComponent(f.rollCallKey)}`,
      issueId: f.issueId,
      measureId: f.measure.id,
      measureKey: f.measure.key,
      bodyId: f.bodyId,
    });
  });

  it("a matter's label resolves and shows, with the council's hosts and clock", async () => {
    expect(await resolve('measure_label', f.measure.key)).toMatchObject({
      targetType: 'measure_label',
      targetKey: f.measure.key,
      targetId: f.measure.id,
      exists: true,
      shows: true,
      allowedHosts: [f.officialHost],
      itemUrl: `/measures/${f.measure.slug}?label=1`,
      issueId: f.issueId,
      measureId: f.measure.id,
      measureKey: f.measure.key,
      bodyId: f.bodyId,
      clockBodyId: f.bodyId,
    });
  });

  it("the vote's link names the vote again", async () => {
    const vote = await resolve('member_vote', voteKey());
    const resolved = await resolveItemUrl(db, ZZ_ON, `${ORIGIN}${String(vote?.itemUrl)}`, ORIGIN);
    expect(resolved).toMatchObject({ targetKey: voteKey(), personId: f.member.id, shows: true });
  });

  it('the same switch, scope rule and body stage hide them as they hide a chamber', async () => {
    const hidden: [string, RecordContext][] = [
      ['records off', { ...ZZ_ON, switches: { ...ZZ_ON.switches, recordsOn: false } }],
      [
        'ZZ lists off',
        { ...ZZ_ON, scopeRules: new Map([['ZZ', { lists: 'off', directions: 'off' }]]) },
      ],
      ['no ZZ rule', { ...ZZ_ON, scopeRules: new Map() }],
    ];
    for (const [name, ctx] of hidden) {
      for (const [type, key] of [
        ['member_vote', voteKey()],
        ['measure_label', f.measure.key],
      ] as const) {
        expect(await resolve(type, key, ctx), `${name} ${type}`).toMatchObject({
          exists: true,
          shows: false,
        });
      }
    }
    await db.execute(sql`update record_bodies set stage = 'off' where id = ${f.bodyId}::uuid`);
    expect(await resolve('member_vote', voteKey())).toMatchObject({ exists: true, shows: false });
    expect(await resolve('measure_label', f.measure.key)).toMatchObject({
      exists: true,
      shows: false,
    });
  });

  it('a key that is not a local form, or a vote not cast, is missing', async () => {
    const stranger = await insertPerson(db);
    const missing: [string, string][] = [
      ['member_vote', `${f.rollCallKey}x|${f.member.key}`],
      ['member_vote', `${f.bodyKey}|${f.member.key}`],
      ['member_vote', `${f.rollCallKey}|`],
      ['member_vote', voteKey(stranger.sourceKey)],
      ['measure_label', `${f.measure.key}x`],
      ['measure_label', f.bodyKey],
      ['measure_label', `${f.bodyKey}:99999`],
    ];
    for (const [type, key] of missing) {
      expect(await resolve(type, key), key).toMatchObject({ exists: false, shows: false });
    }
  });
});
