import type { Db } from '@citizenrun/db';
import {
  FIXTURE_BREAKDOWN_URL,
  insertMoneyFiling,
  insertDonorCategory,
  insertMoneyCategoryBreakdown,
  insertMoneyScope,
  insertStateLobbyingRow,
} from '@citizenrun/db/testing';
import { PersonMoneySchema, StateLobbyingLineSchema } from '@citizenrun/shared';
import { findForbiddenKeys } from '@citizenrun/shared/record';
import type { StateLobbyingLine } from '@citizenrun/shared';
import { sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { createTestApp } from '../../testing/app.ts';
import type { TestApp } from '../../testing/app.ts';
import { resetRecordContextCache, resolveRecordContext } from '../records/context.ts';
import { personLobbyingLines } from './lobbying.ts';
import { insertM16FundingFixture } from './testing/m16-funding-fixture.ts';
import { buildPersonMoney } from './person-money.ts';
import type { FundingReadContext } from './rows.ts';
import { earlyInMinute, expectEnvelope, keysOf, okBody } from './testing/routes.ts';
import {
  insertFederalScope,
  insertFundedPerson,
  insertOfficial,
  turnFundingOff,
  turnFundingOn,
} from './testing/worked-examples.ts';

// E-FND-01's `lobbying` (D-942): an official's state lobbying lines, behind their own switch and
// their own hosts, whatever campaign money the state has loaded. Fixture rows under real state codes,
// because the hosts are kept by state: employers `Fixture Employer <n>`; no real lobbying record.

const STATE = 'WA';
const HOSTS = ['data.example.test'];
const URLS: Readonly<Record<string, string>> = {
  WA: 'https://my.pdc.wa.gov/lobbyist/public/-/#/public/l7-report/zz-fixture',
  // Ohio and Maine have no campaign money scope, so no answer of theirs can be asked for by scope.
  OH: 'https://www2.jlec-olig.state.oh.us/olac/zz-fixture',
  ME: 'https://mainelobbying.com/zz-fixture',
};
const SPELLING_MARKER = 'ZQXLOBBYISTMARKER';
const LINE_KEYS = [
  'key',
  'state',
  'kind',
  'year',
  'employerName',
  'roleText',
  'benefitKind',
  'amountCents',
  'amountText',
  'sourceUrl',
  'checkedAt',
];

let testApp: TestApp;

beforeEach(async () => {
  testApp = await createTestApp();
  earlyInMinute(testApp);
  await insertFederalScope(testApp.deps.db);
});

/** A state's campaign money scope, whose hosts are never those of its lobbying filings. */
async function loadStateScope(db: Db, scope = STATE): Promise<void> {
  await insertMoneyScope(db, {
    scope,
    windowRule: 'latest_campaign',
    ruleM: null,
    officialHosts: HOSTS,
    stateSiteUrl: 'https://data.example.test/search',
    cycles: [2025],
    currentCycle: 2025,
  });
}

/** The context of a request, with the lobbying switch set by hand; `null` leaves it as resolved. */
async function readContext(lobbyingOn: boolean | null = true): Promise<FundingReadContext> {
  resetRecordContextCache();
  const record = await resolveRecordContext(testApp.deps, testApp.deps.clock.now());
  return {
    ...record,
    switches: lobbyingOn === null ? record.switches : { ...record.switches, lobbyingOn },
    log: testApp.deps.logger,
  };
}

async function official(slug = 'fixture-legislator') {
  return (await insertOfficial(testApp.deps.db, 'Fixture Legislator', slug)).person;
}

/** One lobbying row about an official, in `state`, linked to that state's own filing site. */
async function lobbyingRow(
  personId: string,
  state: string,
  id: string,
  more: Parameters<typeof insertStateLobbyingRow>[1] = {},
): Promise<void> {
  await insertStateLobbyingRow(testApp.deps.db, {
    personId,
    scope: state,
    sourceKey: `lobby:${state}:zz-fixture:${id}`,
    sourceUrl: URLS[state] ?? '',
    ...more,
  });
}

type Asked = { scope?: string; scopes?: readonly string[]; lobbyingOn?: boolean | null };

async function linesOf(personId: string, asked: Asked = {}): Promise<StateLobbyingLine[]> {
  const { scope = STATE, scopes = [scope], lobbyingOn = true } = asked;
  const lines = await personLobbyingLines(
    testApp.deps.db,
    await readContext(lobbyingOn),
    { id: personId, name: 'Fixture Legislator' },
    { scope, scopes },
  );
  return lines.map((l) => StateLobbyingLineSchema.parse(l));
}

const keysIn = (lines: readonly StateLobbyingLine[]): string[] => lines.map((l) => l.key);

describe("a person's state lobbying lines", () => {
  it("a state scope sends the person's lobbying lines newest year first", async () => {
    const db = testApp.deps.db;
    await turnFundingOn(testApp);
    const person = await official();
    const other = await official('fixture-other');
    await lobbyingRow(person.id, 'WA', 'b-2023', { year: 2023 });
    await lobbyingRow(person.id, 'WA', 'c-2025', {
      year: 2025,
      kind: 'official_benefit',
      benefitKind: 'travel',
      officialRoleText: 'State Senator',
      amountCents: null,
      amountText: 'Travel and lodging',
    });
    await lobbyingRow(person.id, 'WA', 'a-2025', { year: 2025 });
    await lobbyingRow(other.id, 'WA', 'o');
    await insertStateLobbyingRow(db, { scope: 'WA', sourceKey: 'lobby:WA:zz-fixture:employer' });

    const lines = await linesOf(person.id);
    expect(keysIn(lines)).toEqual([
      'lobby:WA:zz-fixture:a-2025',
      'lobby:WA:zz-fixture:c-2025',
      'lobby:WA:zz-fixture:b-2023',
    ]);
    expect(lines[1]).toEqual({
      key: 'lobby:WA:zz-fixture:c-2025',
      state: 'WA',
      kind: 'official_benefit',
      year: 2025,
      employerName: expect.stringMatching(/^Fixture Employer \d+$/) as unknown,
      roleText: 'State Senator',
      benefitKind: 'travel',
      amountCents: null,
      amountText: 'Travel and lodging',
      sourceUrl: URLS['WA'],
      checkedAt: expect.stringMatching(/Z$/) as unknown,
      // The employer's report about the official: the organisation, the official and the year.
      line: {
        template: 'money.lobby_expense_no_amount',
        values: {
          organization: lines[1]?.employerName ?? '',
          person: 'Fixture Legislator',
          period: 2025,
        },
      },
    });
    expect(lines[0]).toMatchObject({ amountCents: 500_000, amountText: '$5,000' });
  });

  it('an official of a state with no campaign money has the rows of that state', async () => {
    const db = testApp.deps.db;
    await turnFundingOn(testApp);
    const person = await official();
    await lobbyingRow(person.id, 'OH', 'a');
    await lobbyingRow(person.id, 'ME', 'b');

    const built = await buildPersonMoney(db, await readContext(), person.id, {});
    if (built === 'not_found') throw new Error('the section is missing');
    const money = PersonMoneySchema.parse(built);
    // No campaign money is loaded for the person, and none is made up.
    expect(money).toMatchObject({ scope: 'federal', coverage: 'not_covered', periods: [] });
    expect(keysIn(money.lobbying)).toEqual(['lobby:ME:zz-fixture:b', 'lobby:OH:zz-fixture:a']);
    // Rows of two states stand together, so each says which state it was reported to.
    expect(money.lobbying.map((l) => l.state)).toEqual(['ME', 'OH']);
  });

  it("a state's rows stand once, in that state's answer when the person has one", async () => {
    await turnFundingOn(testApp);
    const person = await official();
    await lobbyingRow(person.id, 'WA', 'wa');
    await lobbyingRow(person.id, 'OH', 'oh');
    const scopes = ['federal', 'WA'];

    // Washington's rows with Washington's money; Ohio has no answer of its own: with the first.
    expect(keysIn(await linesOf(person.id, { scope: 'WA', scopes }))).toEqual([
      'lobby:WA:zz-fixture:wa',
    ]);
    expect(keysIn(await linesOf(person.id, { scope: 'federal', scopes }))).toEqual([
      'lobby:OH:zz-fixture:oh',
    ]);
  });

  it('a state asked for by name sends its rows though the person has no money there', async () => {
    const db = testApp.deps.db;
    await loadStateScope(db);
    await turnFundingOn(testApp);
    const person = await official();
    await lobbyingRow(person.id, 'WA', 'wa');
    await lobbyingRow(person.id, 'OH', 'oh');
    const built = await buildPersonMoney(db, await readContext(), person.id, { scope: 'WA' });
    expect(built === 'not_found' ? null : keysIn(built.lobbying)).toEqual([
      'lobby:WA:zz-fixture:wa',
    ]);
  });

  it("a row read from a data file links to the state's page, and never to the file", async () => {
    await turnFundingOn(testApp);
    const person = await official();
    const file = 'https://prd.tecprd.ethicsefile.com/public/lobby/public/TEC_LA_CSV.zip';
    await lobbyingRow(person.id, 'TX', 'file', { sourceUrl: file });
    await lobbyingRow(person.id, 'TX', 'elsewhere', { sourceUrl: 'https://example.org/a.html' });
    const lines = await linesOf(person.id, { scope: 'TX' });
    expect(lines.map((l) => [l.key, l.sourceUrl])).toEqual([
      ['lobby:TX:zz-fixture:file', 'https://www.ethics.texas.gov/data-reports/lobby/'],
    ]);
    const logged = testApp.logs.filter((l) => l.parsed['event'] === 'funding.link_invalid');
    expect(logged.map((l) => l.parsed['key'])).toEqual(['lobby:TX:zz-fixture:elsewhere']);
  });

  it('nothing is sent while the lobbying switch is off, loaded campaign money or not', async () => {
    const db = testApp.deps.db;
    await loadStateScope(db);
    await turnFundingOn(testApp);
    const person = await official();
    await lobbyingRow(person.id, 'WA', 'wa');

    expect(await linesOf(person.id, { lobbyingOn: false })).toEqual([]);
    expect(await linesOf(person.id, { lobbyingOn: null })).toEqual([]);
    // As the route answers today: the switch is off until it is stored and turned on.
    const money = PersonMoneySchema.parse(
      await okBody(await testApp.request.get(`/v1/people/${person.id}/money?scope=WA`)),
    );
    expect(money.lobbying).toEqual([]);
    expect(keysIn(await linesOf(person.id))).toEqual(['lobby:WA:zz-fixture:wa']);
  });

  it('nothing is sent while funding is off, with the lobbying switch on', async () => {
    await turnFundingOff(testApp);
    const db = testApp.deps.db;
    const person = await official();
    await lobbyingRow(person.id, 'WA', 'wa');
    expect(await linesOf(person.id)).toEqual([]);
    expect(await buildPersonMoney(db, await readContext(), person.id, {})).toBe('not_found');
  });

  it('a state without a loaded money scope is still no scope to ask for', async () => {
    await turnFundingOn(testApp);
    const person = await official();
    await lobbyingRow(person.id, 'OH', 'oh');
    await expectEnvelope(
      await testApp.request.get(`/v1/people/${person.id}/money?scope=OH`),
      'not_found',
    );
  });

  it('no line carries a vote key or a lobbyist marker', async () => {
    await turnFundingOn(testApp);
    const person = await official();
    await lobbyingRow(person.id, 'WA', 'marked', {
      employerDisplayName: 'Fixture Employer Reviewed',
      employerNamesAsFiled: [`${SPELLING_MARKER} AND ASSOCIATES`, 'FIXTURE EMPLOYER REVIEWED'],
    });

    const lines = await linesOf(person.id);
    expect(lines).toHaveLength(1);
    expect(lines[0]?.employerName).toBe('Fixture Employer Reviewed');
    expect(JSON.stringify(lines).toUpperCase()).not.toContain(SPELLING_MARKER);
    // The line's own keys: a template, and the organisation, the official and the year it names.
    expect([...keysOf(lines)].sort()).toEqual(
      [...LINE_KEYS, 'line', 'template', 'values', 'organization', 'person', 'period'].sort(),
    );
    expect([...keysOf(lines)].filter((k) => /vote|roll|position|label|claim/i.test(k))).toEqual([]);
    expect(findForbiddenKeys(lines)).toEqual([]);
  });

  it("a link off the state's own list is left out and logged with its key only", async () => {
    const db = testApp.deps.db;
    // The campaign money scope names data.example.test: that list is not asked any more.
    await loadStateScope(db);
    await turnFundingOn(testApp);
    const person = await official();
    await lobbyingRow(person.id, 'WA', 'kept');
    await lobbyingRow(person.id, 'WA', 'money-host', {
      sourceUrl: 'https://data.example.test/resource/zz-fixture.json',
    });
    // Another state's official site is no place for a Washington filing.
    await lobbyingRow(person.id, 'WA', 'other-state', { sourceUrl: URLS['OH'] ?? '' });

    expect(keysIn(await linesOf(person.id))).toEqual(['lobby:WA:zz-fixture:kept']);
    const logged = testApp.logs.filter((l) => l.parsed['event'] === 'funding.link_invalid');
    expect(logged.map((l) => l.parsed['key'])).toEqual([
      'lobby:WA:zz-fixture:money-host',
      'lobby:WA:zz-fixture:other-state',
    ]);
    for (const line of logged) {
      expect(line.raw).not.toContain('example.test');
    }
  });
});

describe("a period's sources", () => {
  const CAMPAIGN = {
    fecId: 'C99040001',
    name: 'FIXTURE SOURCES FOR CONGRESS',
    candidateId: 'H9ZZ04001',
    group: 'house',
  };

  async function moneyOf(personId: string) {
    return PersonMoneySchema.parse(
      await okBody(await testApp.request.get(`/v1/people/${personId}/money`)),
    );
  }

  it('a period carries sources under the same visibility', async () => {
    const db = testApp.deps.db;
    const industry = await insertDonorCategory(db, { code: 'naics-11', sort: 10 });
    const group = await insertDonorCategory(db, {
      code: 'ig-labor',
      kind: 'interest_group',
      sort: 20,
    });
    const funded = await insertFundedPerson(db, {
      name: 'Fixture Sources',
      slug: 'fixture-sources',
      campaign: CAMPAIGN,
    });
    const person = { id: funded.person.id, sourceKey: funded.person.sourceKey };
    await insertMoneyCategoryBreakdown(db, { person });
    await insertMoneyCategoryBreakdown(db, {
      person,
      givers: 'committees',
      baseCents: 4_000,
      lines: [
        { code: 'naics-11', cents: 1_000 },
        { code: 'ig-labor', cents: 3_000 },
      ],
      smallerCents: null,
      notClassifiedCents: 0,
      agreement: 'agrees',
      secondSourceCents: 4_010,
    });
    await insertMoneyCategoryBreakdown(db, { person, cycle: 2024 });
    await insertMoneyCategoryBreakdown(db, { person, scope: STATE });

    // Funding off: nothing is sent.
    await turnFundingOff(testApp);
    await expectEnvelope(await testApp.request.get(`/v1/people/${person.id}/money`), 'not_found');

    await turnFundingOn(testApp);
    const money = await moneyOf(person.id);
    expect(money.periods.map((p) => p.cycle)).toEqual([2026]);
    expect(money.periods[0]?.sources).toEqual({
      individuals: {
        givers: 'individuals',
        baseCents: 1_250,
        lines: [
          { code: 'naics-11', kind: 'industry', name: industry.name, cents: 900, shareBp: 7200 },
        ],
        smallerCents: 350,
        smallerShareBp: 2800,
        smallerIncludesNotClassified: false,
        notClassifiedCents: 0,
        notClassifiedShareBp: 0,
        classifiedShareBp: 10_000,
        agreement: 'no_second_source',
        secondSourceCents: null,
      },
      individualsWithheld: null,
      committees: {
        givers: 'committees',
        baseCents: 4_000,
        lines: [
          { code: 'naics-11', kind: 'industry', name: industry.name, cents: 1_000, shareBp: 2500 },
          {
            code: 'ig-labor',
            kind: 'interest_group',
            name: group.name,
            cents: 3_000,
            shareBp: 7500,
          },
        ],
        smallerCents: null,
        smallerShareBp: null,
        smallerIncludesNotClassified: false,
        notClassifiedCents: 0,
        notClassifiedShareBp: 0,
        classifiedShareBp: 10_000,
        agreement: 'agrees',
        secondSourceCents: 4_010,
      },
      schemeVersion: 'fixture-1',
      sourceUrl: FIXTURE_BREAKDOWN_URL,
      checkedAt: expect.stringMatching(/Z$/) as unknown,
    });
    expect(findForbiddenKeys(money)).toEqual([]);
  });

  it('a period with no breakdown sends null, and a withheld one sends no amount', async () => {
    const db = testApp.deps.db;
    await insertDonorCategory(db, { code: 'naics-11', sort: 10 });
    await turnFundingOn(testApp);
    const plain = await insertFundedPerson(db, {
      name: 'Fixture Plain',
      slug: 'fixture-plain',
      campaign: CAMPAIGN,
    });
    expect((await moneyOf(plain.person.id)).periods[0]?.sources).toBeNull();

    const few = await insertFundedPerson(db, {
      name: 'Fixture Few',
      slug: 'fixture-few',
      campaign: { ...CAMPAIGN, fecId: 'C99040002', candidateId: 'H9ZZ04002' },
    });
    await insertMoneyCategoryBreakdown(db, {
      person: { id: few.person.id, sourceKey: few.person.sourceKey },
      withheld: 'few_contributors',
      baseCents: null,
      lines: [],
      smallerCents: null,
      notClassifiedCents: null,
    });
    const sources = (await moneyOf(few.person.id)).periods[0]?.sources;
    expect(sources?.individuals).toBeNull();
    expect(sources?.individualsWithheld).toBe('few_contributors');
    expect(sources?.committees).toBeNull();
  });
});

describe('a state scope and a Form 3L row, service level', () => {
  it('an unknown agency leaves out the summary and the state links and logs it', async () => {
    const db = testApp.deps.db;
    const m = await insertM16FundingFixture(db);
    await turnFundingOn(testApp);
    const built = await buildPersonMoney(
      db,
      await readContext(),
      m.race.candidateA.id,
      {},
      {
        credits: [],
      },
    );
    if (built === 'not_found') {
      throw new Error('not found');
    }
    expect(built.scope).toBe('ZZ');
    expect(built.stateSummary).toBeNull();
    const rows = built.periods.flatMap((p) => p.groups.flatMap((g) => g.rows));
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.links.length === 0)).toBe(true);
    const unknown = testApp.logs.filter(
      (l) => l.parsed['event'] === 'funding.state_agency_unknown',
    );
    expect(unknown.map((l) => l.parsed['scope'])).toEqual(['ZZ']);
    const invalid = testApp.logs.filter((l) => l.parsed['event'] === 'funding.link_invalid');
    expect(invalid.length).toBe(2);
    expect(invalid.every((l) => l.parsed['parts'] === 'agency:none')).toBe(true);
    for (const line of [...unknown, ...invalid]) {
      expect(line.raw).not.toContain('https://');
      expect(line.raw).not.toContain('Fixture ZZ');
      expect(line.raw).not.toContain('Fixture Candidate');
    }
  });

  it('the ZZ race answers with the fixture agency', async () => {
    const db = testApp.deps.db;
    const m = await insertM16FundingFixture(db);
    await turnFundingOn(testApp);
    const built = await buildPersonMoney(
      db,
      await readContext(),
      m.race.candidateB.id,
      {},
      {
        credits: m.credits,
      },
    );
    if (built === 'not_found') {
      throw new Error('not found');
    }
    expect(built.stateSummary).toMatchObject({
      template: 'money.state_summary',
      values: { agency: 'Fixture State Ethics Agency', from: '2023-01-01', to: '2024-12-31' },
    });
    const rows = built.periods.flatMap((p) => p.groups.flatMap((g) => g.rows));
    expect(rows.map((r) => r.links[0]?.label)).toEqual([
      { template: 'money.link_state_report', values: { agency: 'Fixture State Ethics Agency' } },
      { template: 'money.link_state_report', values: { agency: 'Fixture State Ethics Agency' } },
    ]);
    expect(rows.map((r) => r.committee.name)).toEqual(['Fixture ZZ Builders', 'Fixture ZZ Guild']);
  });

  it('totalsCheck carries the conflict line for a conflicting period and is null for a federal period', async () => {
    const db = testApp.deps.db;
    const m = await insertM16FundingFixture(db);
    await turnFundingOn(testApp);
    const summaryUrl = 'https://cf.example.test/fixture-summary/1';
    const read = async (personId: string) => {
      const built = await buildPersonMoney(
        db,
        await readContext(),
        personId,
        {},
        { credits: m.credits },
      );
      if (built === 'not_found') {
        throw new Error('not found');
      }
      return PersonMoneySchema.parse(built);
    };
    // A state person cycle from a bundle with no totals check sends none.
    const before = await read(m.race.candidateB.id);
    expect(before.periods.map((p) => p.totalsCheck)).toEqual([null]);

    // The summary states far more than the itemised rows: stored as a conflict, sent as filed.
    await db.execute(
      sql`update money_person_cycles
          set second_source_cents = 5050000, second_source_url = ${summaryUrl},
              totals_agreement = 'conflict'
          where person_id = ${m.race.candidateB.id}::uuid and scope = 'ZZ'`,
    );
    const conflict = await read(m.race.candidateB.id);
    const [period] = conflict.periods;
    expect(period?.totalsCheck).toEqual({
      agreement: 'conflict',
      rowsCents: 500_000,
      secondSourceCents: 5_050_000,
      secondSourceUrl: summaryUrl,
      line: {
        template: 'money.totals_conflict',
        values: {
          name: 'Fixture Candidate B',
          agency: 'Fixture State Ethics Agency',
          rowsCents: 500_000,
          secondSourceCents: 5_050_000,
          from: '2023-01-01',
          to: '2024-12-31',
        },
      },
    });
    // The state summary is a separate field and is unchanged by the check.
    expect(conflict.stateSummary).toEqual(before.stateSummary);

    // An agreeing period has the figures and no line; with no known agency a conflict has no line.
    await db.execute(
      sql`update money_person_cycles
          set second_source_cents = 500400, second_source_url = ${summaryUrl},
              totals_agreement = 'agrees'
          where person_id = ${m.race.candidateA.id}::uuid and scope = 'ZZ'`,
    );
    const agrees = await read(m.race.candidateA.id);
    expect(agrees.periods[0]?.totalsCheck).toMatchObject({
      agreement: 'agrees',
      rowsCents: 500_000,
      // A few people's gifts may be all that parts the two, so only one is given.
      secondSourceCents: null,
      line: null,
    });
    const unknownAgency = await buildPersonMoney(
      db,
      await readContext(),
      m.race.candidateB.id,
      {},
      { credits: [] },
    );
    if (unknownAgency === 'not_found') {
      throw new Error('not found');
    }
    expect(unknownAgency.periods[0]?.totalsCheck).toMatchObject({
      agreement: 'conflict',
      secondSourceCents: 5_050_000,
      line: null,
    });

    const federal = await read(m.memberF.id);
    expect(federal.scope).toBe('federal');
    expect(federal.periods.length).toBeGreaterThan(0);
    expect(federal.periods.every((p) => p.totalsCheck === null)).toBe(true);
  });

  it('a Form 3L row whose year has no threshold is not listed and is logged', async () => {
    const db = testApp.deps.db;
    const m = await insertM16FundingFixture(db);
    await turnFundingOn(testApp);
    // 2015 precedes every year of the threshold table.
    await insertMoneyFiling(db, {
      fileNumber: 90000103,
      filerCommitteeId: 'C99999811',
      form: 'F3L',
      coverageFrom: '2015-07-01',
      coverageThrough: '2015-12-31',
    });
    await db.execute(
      sql`update money_receipts set source_files = array[90000101, 90000102, 90000103]::bigint[]
          where source_key = ${m.keys.bundled}`,
    );
    const built = await buildPersonMoney(db, await readContext(), m.memberF.id, {});
    if (built === 'not_found') {
      throw new Error('not found');
    }
    const keys = built.periods.flatMap((p) => p.groups.flatMap((g) => g.rows.map((r) => r.key)));
    expect(keys).not.toContain(m.keys.bundled);
    const logged = testApp.logs.filter((l) => l.parsed['event'] === 'funding.row_line_missing');
    expect(logged.map((l) => [l.parsed['key'], l.parsed['reason']])).toEqual([
      [m.keys.bundled, 'form3l_facts'],
    ]);
  });
});
