import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  bundledKey,
  LA_AGENCY,
  LA_DIRECT_KEY,
  M16_LOAD_NOW,
  M16_LOCAL_BODY,
  M16_PLATFORM,
  M16_PLATFORM_CENTS,
  M16_PLATFORM_NAME,
  M16_REGISTRANT,
  US_HOUSE,
  WA_AGENCY,
  ZZ_HOUSE_REASON,
  insertM16World,
  loadM16Bundles,
  localRollCallKeyOf,
  m16StateRowUrls,
} from '@citizenrun/db/testing';
import type { InsertedM16World } from '@citizenrun/db/testing';
import {
  CommitteeDetailSchema,
  MoneyRowPageSchema,
  PersonMoneySchema,
  PersonRecordSchema,
  RecordCoverageSchema,
  RecordVoteRowPageSchema,
} from '@citizenrun/shared';
import type { MoneyPeriod, PersonMoney, PersonRecord } from '@citizenrun/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { earlyInMinute, okBody } from '../services/funding/testing/routes.ts';
import { resetRecordContextCache } from '../services/records/context.ts';
import { turnRecordSwitches } from '../services/records/testing/record-fixture.ts';
import { createTestApp } from '../testing/app.ts';
import type { TestApp } from '../testing/app.ts';

// The state scopes, Form 3L rows, platform totals, registrants, earlier offices and local lists,
// loaded through the real loaders from fixture bundles, read back through E-FND-01, E-FND-03,
// E-REC-01, E-REC-02 and E-REC-07, logged out.

const SENATE = 'zz-senate';
const ZZ_HOUSE = 'zz-house';

let app: TestApp;
let world: InsertedM16World;
let dir: string;

beforeEach(async () => {
  app = await createTestApp();
  dir = await mkdtemp(join(tmpdir(), 'm16-read-'));
  world = await insertM16World(app.deps.db);
  const loaded = await loadM16Bundles(app.deps.db, world, dir, M16_LOAD_NOW);
  expect(loaded.money.stats.gates.filter((gate) => !gate.passed)).toEqual([]);
  expect(loaded.records.stats.gates.filter((gate) => !gate.passed)).toEqual([]);
  expect([loaded.money.status, loaded.records.status]).toEqual(['loaded', 'loaded']);
  resetRecordContextCache();
  earlyInMinute(app);
  await turnRecordSwitches(app.deps.db, app.fakes.clock, {
    records: true,
    funding: true,
    directions: ['US', 'ZZ'],
  });
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

async function read(path: string): Promise<unknown> {
  return okBody(await app.request.get(path));
}

async function moneyOf(personId: string, query = ''): Promise<PersonMoney> {
  return PersonMoneySchema.parse(await read(`/v1/people/${personId}/money${query}`));
}

async function recordOf(personId: string): Promise<PersonRecord> {
  return PersonRecordSchema.parse(await read(`/v1/people/${personId}/record`));
}

function periodOf(money: PersonMoney, cycle: number): MoneyPeriod {
  const period = money.periods.find((p) => p.cycle === cycle);
  if (period === undefined) {
    throw new Error(`no period ${String(cycle)}`);
  }
  return period;
}

function groupRows(period: MoneyPeriod, group: string) {
  return period.groups.find((g) => g.group === group)?.rows ?? [];
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Every rendered line's template id inside a value, with the subtrees under `skip` keys left out. */
function templatesIn(value: unknown, skip: ReadonlySet<string> = new Set()): string[] {
  const found: string[] = [];
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
    } else if (isObject(node)) {
      const template = node['template'];
      if (typeof template === 'string') {
        found.push(template);
      }
      for (const [key, child] of Object.entries(node)) {
        if (!skip.has(key)) {
          walk(child);
        }
      }
    }
  };
  walk(value);
  return found;
}

/** Every key inside a value, with the subtrees under `skip` keys left out. */
function keysOutside(value: unknown, skip: ReadonlySet<string>): Set<string> {
  const keys = new Set<string>();
  const walk = (node: unknown): void => {
    if (Array.isArray(node)) {
      node.forEach(walk);
    } else if (isObject(node)) {
      for (const [key, child] of Object.entries(node)) {
        if (skip.has(key)) {
          continue;
        }
        keys.add(key);
        walk(child);
      }
    }
  };
  walk(value);
  return keys;
}

describe('state, Form 3L, platform and registrant rows read back', () => {
  it('the Washington scope reads back', async () => {
    const money = await moneyOf(world.waLegislatorId, '?scope=WA');
    expect(money.scopes).toEqual(['WA']);
    expect(money.scope).toBe('WA');
    expect(money.stateSummary).toMatchObject({
      template: 'money.state_summary',
      values: { agency: WA_AGENCY, orgBp: 5000, partyBp: 1000, individualsBp: 3000 },
    });
    expect(money.asFiled).toBe(false);
    expect(money.stateSiteUrl).toBe(`https://${world.waHost}/`);
    // Contributions are in the state's group and independent spending with spending by others.
    const state = groupRows(periodOf(money, 2026), 'state');
    const spending = periodOf(money, 2026).groups.find((group) => group.group === 'others');
    // At $5,000 it is under the short list's floor, and the group's own query lists it.
    expect(spending).toMatchObject({ rows: [], rowCount: 1 });
    const all = MoneyRowPageSchema.parse(
      await read(
        `/v1/people/${world.waLegislatorId}/money/rows?scope=WA&cycle=2026&channel=${(spending?.showAll?.channels ?? []).join(',')}&recipientKind=${spending?.showAll?.recipientKind ?? ''}`,
      ),
    );
    const others = all.items;
    expect(state.map((row) => row.line.template)).toEqual(['money.state_row']);
    expect(others.map((row) => row.line.template)).toEqual(['money.state_ie_oppose']);
    const rows = [...state, ...others];
    const urls = m16StateRowUrls(world);
    for (const row of rows) {
      expect(row.matchedByName, row.key).toBe(false);
      expect(row.links, row.key).toEqual([
        {
          label: { template: 'money.link_state_report', values: { agency: WA_AGENCY } },
          url: urls[row.key],
          host: world.waHost,
        },
      ]);
    }
  });

  it('the Louisiana scope reads back as filed and matched by name', async () => {
    const money = await moneyOf(world.laLegislatorId, '?scope=LA');
    expect(money.scope).toBe('LA');
    expect(money.asFiled).toBe(true);
    // Louisiana files no party or caucus category: its total is said alone, with no share.
    expect(money.stateSummary?.template).toBe('money.state_total');
    const rows = groupRows(periodOf(money, 2024), 'state');
    expect(rows.map((row) => [row.key, row.line.template, row.matchedByName])).toEqual([
      [LA_DIRECT_KEY, 'money.state_row', true],
    ]);
    expect(rows[0]?.links).toEqual([
      {
        label: { template: 'money.link_state_report', values: { agency: LA_AGENCY } },
        url: m16StateRowUrls(world)[LA_DIRECT_KEY],
        host: world.laHost,
      },
    ]);
  });

  it('the Form 3L row reads back in the bundled group', async () => {
    const money = await moneyOf(world.personAId);
    const rows = groupRows(periodOf(money, 2026), 'bundled');
    expect(rows.map((row) => row.key)).toEqual([bundledKey()]);
    expect(rows[0]?.line).toMatchObject({
      template: 'money.bundled',
      values: { amountCents: 3_000_000, periodFrom: '2025-01-01', periodTo: '2026-06-30' },
    });
    expect(rows[0]?.links.map((link) => link.label.template)).toEqual([
      'money.link_form3l',
      'money.link_form3l',
    ]);
    expect(templatesIn(money).filter((id) => id.startsWith('money.bundled_people'))).toEqual([]);
  });

  it('the platform total reads back as a period line', async () => {
    const period = periodOf(await moneyOf(world.personAId), 2026);
    expect(period.platformTotals).toEqual([
      {
        template: 'money.platform_total',
        values: {
          platform: M16_PLATFORM_NAME,
          amountCents: M16_PLATFORM_CENTS,
          giftCount: 12,
          averageCents: 104_167,
          cycle: 2026,
        },
      },
    ]);
    expect(Object.keys(period.platformTotals[0]?.values ?? {}).sort()).toEqual([
      'amountCents',
      'averageCents',
      'cycle',
      'giftCount',
      'platform',
    ]);
    const keys = period.groups.flatMap((group) => group.rows.map((row) => row.committee.key));
    expect(keys).not.toContain(`fec:${M16_PLATFORM}`);
    const wa = await moneyOf(world.waLegislatorId, '?scope=WA');
    expect(wa.periods.map((p) => p.platformTotals)).toEqual(wa.periods.map(() => []));
    expect(wa.periods.length).toBeGreaterThan(0);
  });

  it('the registrant reads back on its committee page', async () => {
    const body = await read('/v1/committees/C99999901');
    const committee = CommitteeDetailSchema.parse(body);
    expect(committee.registrant).toEqual({
      name: M16_REGISTRANT.name,
      issueCodes: [...M16_REGISTRANT.issueCodes],
    });
    // No key names a lobbyist; `isLobbyistRegistrant` is the committee's own FEC designation flag.
    expect(
      [...keysOutside(body, new Set())].filter(
        (key) => /lobbyist/i.test(key) && key !== 'isLobbyistRegistrant',
      ),
    ).toEqual([]);
    expect(JSON.stringify(body)).not.toContain(M16_REGISTRANT.ids[0]);
  });
});

describe('earlier-office, local and fixed-state rows read back', () => {
  it('the earlier office reads back under its own body', async () => {
    const record = await recordOf(world.personAId);
    expect(record.bodies.map((body) => [body.bodyKey, body.relation])).toEqual([
      [US_HOUSE, 'current'],
      [SENATE, 'prior_office'],
    ]);
    const families = record.topics.flatMap((topic) => topic.families);
    const earlier = families.filter((family) => family.bodyKey === SENATE);
    expect(earlier.map((family) => family.kind)).toEqual(['prior_office_votes']);
    expect(earlier[0]?.lines[0]).toMatchObject({
      template: 'record.prior_office',
      values: { office: 'State senator', fromYear: 2019, toYear: 2024, x: 2, count: 3 },
    });
  });

  it('the local list reads back', async () => {
    const record = await recordOf(world.councilMemberId);
    expect(record.bodies.map((body) => [body.bodyKey, body.tier, body.stage])).toEqual([
      [M16_LOCAL_BODY, 'local', 'listed'],
    ]);
    expect(record.topics.flatMap((topic) => topic.families)).toEqual([]);
    const page = RecordVoteRowPageSchema.parse(
      await read(`/v1/people/${world.councilMemberId}/record/${world.issueId}/votes`),
    );
    const byKey = new Map(page.items.map((row) => [row.rollCallKey, row]));
    expect(byKey.get(localRollCallKeyOf(201))?.localLine).toEqual({
      template: 'record.approved_unanimous',
      values: { yes: 9, no: 0 },
    });
    expect(byKey.get(localRollCallKeyOf(202))?.localLine).toBeNull();
    expect(page.items.map((row) => row.label?.method)).toEqual(page.items.map(() => 'tag_only'));
    expect(page.items).toHaveLength(2);
  });

  it('the sheriff reads a fixed state', async () => {
    const record = await recordOf(world.sheriffId);
    expect(record.coverage).toBe('no_recorded_votes');
    expect(record.coverageLine).toEqual({ template: 'record.no_recorded_votes', values: {} });
    expect(record.bodies).toEqual([]);
  });

  it('coverage lists the new bodies', async () => {
    const coverage = RecordCoverageSchema.parse(await read('/v1/records/coverage'));
    const byKey = new Map(coverage.bodies.map((body) => [body.bodyKey, body]));
    expect(byKey.get(M16_LOCAL_BODY)).toMatchObject({ tier: 'local', stage: 'listed' });
    expect(byKey.get(ZZ_HOUSE)).toMatchObject({
      coverage: 'no_vote_data',
      stage: 'off',
      reason: ZZ_HOUSE_REASON,
    });
    expect(byKey.get(SENATE)).toMatchObject({ stage: 'directed' });
  });
});

describe('each person section holds its own family', () => {
  it('no funding body holds a record line, and no record body holds an amount or a money line outside its money line', async () => {
    // INV-77 as D-948 amends it: money and votes meet only in the win path and the win line.
    const money = [
      await read(`/v1/people/${world.waLegislatorId}/money?scope=WA`),
      await read(`/v1/people/${world.laLegislatorId}/money?scope=LA`),
      await read(`/v1/people/${world.personAId}/money`),
      await read('/v1/committees/C99999901'),
    ];
    // A committee's change log shares the corrections template of both sections; it is no vote.
    const changes = new Set(['changes']);
    for (const body of money) {
      expect(templatesIn(body, changes).filter((id) => id.startsWith('record.'))).toEqual([]);
    }
    const records = [
      await read(`/v1/people/${world.personAId}/record`),
      await read(`/v1/people/${world.councilMemberId}/record`),
      await read(`/v1/people/${world.councilMemberId}/record/${world.issueId}/votes`),
      await read(`/v1/people/${world.personAId}/record/${world.issueId}/votes`),
    ];
    const moneyLine = new Set(['moneyLine']);
    for (const body of records) {
      expect([...keysOutside(body, moneyLine)].filter((key) => key.endsWith('Cents'))).toEqual([]);
      expect(templatesIn(body, moneyLine).filter((id) => id.startsWith('money.'))).toEqual([]);
    }
  });
});
