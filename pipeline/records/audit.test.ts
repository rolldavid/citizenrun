import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createI18n } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { stringify } from 'yaml';
import { createMemoryBucket } from '../testing/memory-bucket.ts';
import {
  MINUTES_DRAW_SIZE,
  MinutesDrawMetaSchema,
  minutesDrawCandidates,
  minutesDrawPrefix,
  runMinutesAuditCheck,
} from './audit-minutes.ts';
import { auditCommandProblem, runRecordsAudit } from './build-audit.ts';
import { buildContext } from './build-testing.ts';
import { readMinutesOutput } from './minutes.ts';
import {
  MINUTES_NOW,
  minutesAudits,
  writeMinutesOutput,
} from './__fixtures__/minutes-bundle/zz-minutes-bundle.ts';
import {
  fairnessFixture,
  FAIRNESS_FIXTURE_ISSUES,
  ISRAEL_FAMILY,
  M4A_FAMILY,
  OTHER_FAMILY,
} from './__fixtures__/audit/zz-fairness.ts';
import {
  countsFrom,
  fixtureClaim,
  fixtureFamilyRow,
  fixtureLabel,
  fixturePerson,
  fixtureRollCall,
  syntheticBody,
} from './__fixtures__/audit/zz-synthetic-body.ts';
import {
  GOLIVE_FIRST,
  GOLIVE_SECOND,
  MONTHLY_EXTEND_TO,
  MONTHLY_N,
  drawGolive,
  drawGoliveContinuation,
  drawLines,
  drawMonthly,
  drawMonthlyContinuation,
  drawRecall,
  fairnessLines,
  labelPool,
  renderClaimLine,
  relatedRowsOf,
  renderClaimLines,
  weightedTake,
} from './audit-draws.ts';
import type { LinesContext, PoolLabel, RecallPoolRow } from './audit-draws.ts';
import { drawRandom } from './audit-random.ts';
import { labelSheetRow, lineSheetRow } from './audit-worksheets.ts';

const { t } = createI18n();

function poolLabel(
  n: number,
  familyId: string,
  yesMeans: 'advances' | 'reverses',
  weight: number,
): PoolLabel {
  const label = fixtureLabel({ measure: n, familyId, yesMeans });
  return {
    labelKey: label.source_key,
    measureKey: label.measure_key,
    versionKey: label.version_key,
    issueId: label.issue_id,
    familyId,
    yesMeans,
    weight,
  };
}

function keys(labels: readonly PoolLabel[]): string[] {
  return labels.map((label) => label.labelKey);
}

const body = syntheticBody();
const pool = labelPool(body.claims, body.labels);

describe('labelPool', () => {
  it('weights each label by its counted evidence entries across the body', () => {
    expect(pool).toHaveLength(200);
    for (const label of pool) {
      expect(label.weight).toBe(body.weights.get(label.labelKey));
    }
    expect(Math.min(...pool.map((label) => label.weight))).toBe(1);
    expect(Math.max(...pool.map((label) => label.weight))).toBe(150);
  });

  it('leaves out labels with no direction, withdrawn labels and uncited labels', () => {
    const [first, second, third] = body.labels;
    if (first === undefined || second === undefined || third === undefined)
      throw new Error('fixture');
    const labels = [
      { ...first, yes_means: null },
      { ...second, status: 'withdrawn' as const },
      third,
    ];
    const uncited = fixtureLabel({
      measure: 9999,
      familyId: 'climate.fixture-small-a',
      yesMeans: 'advances',
    });
    expect(keys(labelPool(body.claims, [...labels, uncited]))).toEqual([third.source_key]);
  });
});

describe('drawGolive', () => {
  it('draws by counted vote row', () => {
    const heavy = poolLabel(1, 'climate.fixture-a', 'advances', 150);
    const light = poolLabel(2, 'climate.fixture-a', 'advances', 1);
    let heavyDrawn = 0;
    for (let i = 0; i < 10_000; i += 1) {
      const [pick] = weightedTake([light, heavy], 1, drawRandom(`test|${String(i)}`));
      if (pick?.labelKey === heavy.labelKey) heavyDrawn += 1;
    }
    expect(heavyDrawn).toBeGreaterThanOrEqual(9_880);
    expect(heavyDrawn).toBeLessThanOrEqual(9_980);
  });

  it('small and audit_full families in full', () => {
    const drawn = new Set(keys(drawGolive(pool, body.auditFull, drawRandom('a|golive|r1'))));
    for (const familyId of [
      'climate.fixture-small-a',
      'healthcare.fixture-small-b',
      'schools.fixture-small-c',
      'defund-israel.fixture-full-a',
      'medicare-for-all.fixture-full-b',
    ]) {
      const family = pool.filter((label) => label.familyId === familyId);
      expect(family.length).toBeGreaterThan(0);
      for (const label of family) expect(drawn.has(label.labelKey)).toBe(true);
    }
    // A family of three counted labels is in full whatever else the pool holds.
    expect(pool.filter((label) => label.familyId === 'climate.fixture-small-a')).toHaveLength(3);
  });

  it('every family and both directions', () => {
    for (const seed of ['s1', 's2', 's3']) {
      const drawn = drawGolive(pool, body.auditFull, drawRandom(seed));
      const families = new Set(pool.map((label) => label.familyId));
      expect(new Set(drawn.map((label) => label.familyId))).toEqual(families);
      expect(new Set(drawn.map((label) => label.yesMeans))).toEqual(
        new Set(['advances', 'reverses']),
      );
    }
    // One light `reverses` label among 100 heavy `advances` labels is always drawn.
    const lopsided = [
      ...Array.from({ length: 100 }, (_, k) =>
        poolLabel(100 + k, 'transit.fixture-a', 'advances', 150),
      ),
      poolLabel(300, 'transit.fixture-a', 'reverses', 1),
    ];
    for (let i = 0; i < 20; i += 1) {
      const drawn = drawGolive(lopsided, new Set(), drawRandom(`dir|${String(i)}`));
      expect(drawn.some((label) => label.yesMeans === 'reverses')).toBe(true);
      expect(drawn).toHaveLength(GOLIVE_FIRST);
    }
  });

  it('first sheet of 65', () => {
    expect(drawGolive(pool, body.auditFull, drawRandom('x'))).toHaveLength(65);
    const forty = Array.from({ length: 40 }, (_, k) =>
      poolLabel(100 + k, 'transit.fixture-a', k % 2 === 0 ? 'advances' : 'reverses', 1 + k),
    );
    expect(drawGolive(forty, new Set(), drawRandom('x'))).toHaveLength(40);
    const eighty = [
      ...Array.from({ length: 40 }, (_, k) =>
        poolLabel(100 + k, 'defund-israel.fixture-a', 'advances', 2),
      ),
      ...Array.from({ length: 40 }, (_, k) =>
        poolLabel(200 + k, 'medicare-for-all.fixture-b', 'reverses', 3),
      ),
    ];
    const full = new Set(['defund-israel.fixture-a', 'medicare-for-all.fixture-b']);
    expect(drawGolive(eighty, full, drawRandom('x'))).toHaveLength(80);
    // The sheet has no repeat.
    const sheet = keys(drawGolive(pool, body.auditFull, drawRandom('y')));
    expect(new Set(sheet).size).toBe(sheet.length);
  });

  it('continuation of 45', () => {
    const first = drawGolive(pool, body.auditFull, drawRandom('a|golive|r1'));
    const drawn = new Set(keys(first));
    const second = drawGoliveContinuation(pool, drawn, drawRandom('a|golive-2|r1'));
    expect(second).toHaveLength(GOLIVE_SECOND);
    expect(new Set(keys(second)).size).toBe(GOLIVE_SECOND);
    for (const label of second) expect(drawn.has(label.labelKey)).toBe(false);
  });

  it('same seed, same draw', () => {
    const one = keys(drawGolive(pool, body.auditFull, drawRandom('a|golive|r1')));
    const two = keys(drawGolive([...pool].reverse(), body.auditFull, drawRandom('a|golive|r1')));
    const other = keys(drawGolive(pool, body.auditFull, drawRandom('a|golive|r2')));
    expect(two).toEqual(one);
    expect(other).not.toEqual(one);
  });
});

describe('rendered lines', () => {
  it('rendered lines through the catalog', () => {
    const familyId = 'climate.fixture-a';
    const family = {
      ...fixtureFamilyRow(familyId, 1),
      effect_phrase: 'fixture effect phrase',
      reverse_phrase: 'remove a limit on greenhouse-gas emissions',
    };
    const votes = [1, 2, 3, 4].map((n) => ({
      label: fixtureLabel({ measure: 6000 + n, familyId, yesMeans: 'reverses' }),
      rollCall: fixtureRollCall({
        bodyKey: 'us-house',
        measure: 6000 + n,
        date: `2025-0${String(n)}-15`,
      }),
      vote: 'yes' as const,
    }));
    const claim = fixtureClaim({ person: fixturePerson(1), bodyKey: 'us-house', familyId, votes });
    const ctx: LinesContext = {
      families: new Map([[familyId, family]]),
      countsOf: countsFrom(votes.map((v) => v.rollCall)),
      relatedRows: () => 4,
      bodyName: 'House',
      t,
    };
    expect(renderClaimLine(claim, ctx)).toBe(
      'Voted for all 4 contested measures that would remove a limit on greenhouse-gas emissions. (2025 to 2025, House) The House passed 4 of these 4. Too few counted votes for a category.',
    );
    expect(renderClaimLines(claim, ctx).map((line) => line.template)).toEqual([
      'record.all_for',
      'record.body_line',
      'record.too_few',
    ]);
  });

  it('throws on a claim whose family is not given', () => {
    const [claim] = body.claims;
    if (claim === undefined) throw new Error('fixture');
    const ctx: LinesContext = {
      families: new Map(),
      countsOf: countsFrom(body.rollCalls),
      relatedRows: () => 0,
      bodyName: 'House',
      t,
    };
    expect(() => renderClaimLines(claim, ctx)).toThrow(RangeError);
  });

  it('30 lines, uniform', () => {
    const claims = Array.from({ length: 100 }, (_, k) =>
      fixtureClaim({
        person: fixturePerson(k < 99 ? k + 1 : 150),
        bodyKey: 'us-house',
        familyId: 'transit.fixture-a',
        votes: [
          {
            label: fixtureLabel({
              measure: 6100,
              familyId: 'transit.fixture-a',
              yesMeans: 'advances',
            }),
            rollCall: fixtureRollCall({ bodyKey: 'us-house', measure: 6100, date: '2025-02-01' }),
            vote: 'yes',
          },
        ],
      }),
    );
    const drawn = drawLines(claims, drawRandom('lines|1'));
    expect(drawn).toHaveLength(30);
    expect(new Set(drawn.map((claim) => claim.source_key)).size).toBe(30);
    expect(drawLines(claims.slice(0, 12), drawRandom('lines|1'))).toHaveLength(12);
    // Each claim is drawn about 30 times in 100 draws.
    const times = new Map<string, number>();
    for (let i = 0; i < 2_000; i += 1) {
      for (const claim of drawLines(claims, drawRandom(`lines|u|${String(i)}`))) {
        times.set(claim.source_key, (times.get(claim.source_key) ?? 0) + 1);
      }
    }
    expect(times.size).toBe(100);
    for (const count of times.values()) {
      expect(count).toBeGreaterThan(480);
      expect(count).toBeLessThan(720);
    }
  });
});

describe('drawRecall', () => {
  function recallRow(n: number): RecallPoolRow {
    return {
      body_key: 'us-house',
      measure_key: `congress:119:hr:${String(4000 + n)}`,
      identifier: `H.R. ${String(4000 + n)}`,
      title: 'Fixture measure',
      version_key: null,
      reason: 'no_label',
      source_url: 'https://example.test/measure',
    };
  }

  it('recall draws 30 or all', () => {
    const many = Array.from({ length: 75 }, (_, k) => recallRow(k));
    const drawn = drawRecall(many, drawRandom('us-house|recall|r1'));
    expect(drawn).toHaveLength(30);
    expect(new Set(drawn.map((row) => row.measure_key)).size).toBe(30);
    expect(drawRecall(many.slice(0, 9), drawRandom('us-house|recall|r1'))).toHaveLength(9);
    expect(drawRecall([], drawRandom('x'))).toEqual([]);
    expect(drawRecall([...many].reverse(), drawRandom('us-house|recall|r1'))).toEqual(drawn);
  });
});

describe('drawMonthly', () => {
  const house = pool.slice(0, 100);
  const senate = pool.slice(100);
  const batches = [
    { bodyKey: 'us-house', batch: house },
    { bodyKey: 'us-senate', batch: senate },
  ];

  it('monthly', () => {
    const plain = drawMonthly(batches, new Set(), drawRandom('us-house|monthly|2027-02-10'));
    const plainKeys = [...plain.values()].flat().map((label) => label.labelKey);
    expect(plainKeys).toHaveLength(MONTHLY_N);
    expect([...plain.keys()]).toEqual(['us-house', 'us-senate']);
    const notDrawn = senate.find((label) => !plainKeys.includes(label.labelKey));
    if (notDrawn === undefined) throw new Error('fixture');
    const withUpheld = drawMonthly(
      batches,
      new Set([notDrawn.labelKey]),
      drawRandom('us-house|monthly|2027-02-10'),
    );
    const allKeys = [...withUpheld.values()].flat().map((label) => label.labelKey);
    expect(allKeys).toHaveLength(MONTHLY_N + 1);
    expect(withUpheld.get('us-senate')?.map((label) => label.labelKey)).toContain(
      notDrawn.labelKey,
    );
    for (const key of plainKeys) expect(allKeys).toContain(key);

    // The continuation reaches 110, or the end of the batch.
    const drawnHouse = new Set(plain.get('us-house')?.map((label) => label.labelKey) ?? []);
    const toEnd = drawMonthlyContinuation(house, drawnHouse, drawRandom('c1'));
    expect(drawnHouse.size + toEnd.length).toBe(house.length);
    const whole = drawMonthlyContinuation(pool, drawnHouse, drawRandom('c1'));
    expect(drawnHouse.size + whole.length).toBe(MONTHLY_EXTEND_TO);
    for (const label of whole) expect(drawnHouse.has(label.labelKey)).toBe(false);
  });
});

describe('fairnessLines', () => {
  const fixture = fairnessFixture();
  const render = (claim: Parameters<typeof renderClaimLines>[0]) =>
    renderClaimLines(claim, {
      families: new Map(fixture.families.map((family) => [family.source_key, family])),
      countsOf: countsFrom(fixture.rollCalls),
      relatedRows: () => 0,
      bodyName: claim.body_key === 'us-house' ? 'House' : 'Senate',
      t,
    });

  it('fairness lines', () => {
    const lines = fairnessLines({
      claims: fixture.claims,
      families: fixture.families,
      fairnessIssueIds: FAIRNESS_FIXTURE_ISSUES,
      render,
    });
    const shared = lines.filter(
      (line) =>
        line.familyId === ISRAEL_FAMILY && line.bodyKey === 'us-house' && line.members === 2,
    );
    expect(shared).toHaveLength(1);
    expect(shared[0]?.text).toBe(
      'Voted for all 3 contested measures that would fixture effect phrase. (2025 to 2025, House)',
    );
    expect(shared[0]?.examplePersonKey).toBe(fixturePerson(1));
    expect(shared[0]?.exampleEvidence).toBe(
      'house:119:1:5001:yes:advances;house:119:1:5002:yes:advances;house:119:1:5003:yes:advances',
    );
    // A fast-track note and a body line are not rows.
    for (const line of lines) {
      expect(line.text).not.toMatch(/passed \d+ of these/);
      expect(line.text).not.toMatch(/bring the measure to a vote/);
    }
    const senator = fixture.claims.find((claim) => claim.body_key === 'us-senate');
    if (senator === undefined) throw new Error('fixture');
    const senatorTemplates = render(senator).map((line) => line.template);
    expect(senatorTemplates).toContain('record.fast_track_note');
    expect(senatorTemplates).toContain('record.body_line');
    expect(lines.some((line) => line.bodyKey === 'us-senate')).toBe(true);
    // Only families of the issues given appear.
    expect(new Set(lines.map((line) => line.familyId))).toEqual(
      new Set([ISRAEL_FAMILY, M4A_FAMILY]),
    );
    expect(lines.some((line) => line.familyId === OTHER_FAMILY)).toBe(false);
    // Sorted by family, body and text.
    const order = lines.map((line) => [line.familyId, line.bodyKey, line.text].join('\u0000'));
    expect([...order].sort()).toEqual(order);
    expect(
      fairnessLines({
        claims: fixture.claims,
        families: fixture.families,
        fairnessIssueIds: ['medicare-for-all'],
        render,
      }).every((line) => line.familyId === M4A_FAMILY),
    ).toBe(true);
  });
});

describe('worksheet rows', () => {
  it('counts the related rows of a claim in its body and family', () => {
    const familyId = 'transit.fixture-a';
    const labelled = fixtureLabel({ measure: 6200, familyId, yesMeans: 'advances' });
    const other = fixtureLabel({
      measure: 6201,
      familyId: 'climate.fixture-a',
      yesMeans: 'advances',
    });
    const passage = fixtureRollCall({ bodyKey: 'us-house', measure: 6200, date: '2025-02-01' });
    const rollCalls = [
      passage,
      {
        ...fixtureRollCall({ bodyKey: 'us-house', measure: 6200, date: '2025-01-15' }),
        source_key: 'house:119:1:6199',
      },
      fixtureRollCall({ bodyKey: 'us-house', measure: 6201, date: '2025-02-01' }),
      fixtureRollCall({ bodyKey: 'us-senate', measure: 6200, date: '2025-02-01' }),
    ];
    const person = fixturePerson(7);
    const memberVotes = rollCalls.map((rollCall) => ({
      source_key: `${rollCall.source_key}|${person}`,
      roll_call_key: rollCall.source_key,
      person_key: person,
      option: 'not_voting' as const,
    }));
    const related = relatedRowsOf({
      bodyKey: 'us-house',
      memberVotes,
      rollCalls,
      labels: [labelled, other],
    });
    const claim = fixtureClaim({
      person,
      bodyKey: 'us-house',
      familyId,
      votes: [{ label: labelled, rollCall: passage, vote: 'yes' }],
    });
    expect(related(claim)).toBe(2);
    expect(related({ ...claim, family_id: 'climate.fixture-a' })).toBe(1);
    expect(related({ ...claim, person_key: fixturePerson(8) })).toBe(0);
    const withdrawn = relatedRowsOf({
      bodyKey: 'us-house',
      memberVotes,
      rollCalls,
      labels: [{ ...labelled, status: 'withdrawn' }],
    });
    expect(withdrawn(claim)).toBe(0);
  });

  it('builds the label and line sheet rows from a draw', () => {
    const [drawn] = drawGolive(pool, body.auditFull, drawRandom('rows'));
    if (drawn === undefined) throw new Error('fixture');
    const label = body.labels.find((entry) => entry.source_key === drawn.labelKey);
    if (label === undefined) throw new Error('fixture');
    expect(labelSheetRow(drawn, label, 'whole')).toEqual({
      label_key: drawn.labelKey,
      measure_key: label.measure_key,
      version_key: label.version_key,
      text_basis: 'whole',
      quote: label.quote,
      family_id: label.family_id,
      country: null,
      yes_means: label.yes_means,
      clean: 'clean',
      member_rows: body.weights.get(drawn.labelKey),
    });
    const otherLabel = body.labels.find((entry) => entry.source_key !== drawn.labelKey);
    if (otherLabel === undefined) throw new Error('fixture');
    expect(() => labelSheetRow(drawn, otherLabel, 'whole')).toThrow(RangeError);
    const [claim] = drawLines(body.claims, drawRandom('rows'));
    if (claim === undefined) throw new Error('fixture');
    const ctx: LinesContext = {
      families: new Map(body.families.map((family) => [family.source_key, family])),
      countsOf: countsFrom(body.rollCalls),
      relatedRows: () => 0,
      bodyName: 'House',
      t,
    };
    const row = lineSheetRow(claim, ctx, 'Fixture Member');
    expect(row.line).toBe(renderClaimLine(claim, ctx));
    expect(row.line).not.toMatch(/record\./);
    expect(row.evidence.split(';')).toHaveLength(claim.evidence.length);
  });
});

describe('the minutes draw (records-audit --draw minutes --state <ST>)', () => {
  it('the minutes draw picks 20 rows by the hash order and the check passes only with no wrong row', async () => {
    const bucket = createMemoryBucket();
    const ctx = buildContext(bucket, { now: MINUTES_NOW });
    // Twelve agreed meetings, four printed votes each: 48 candidate rows.
    await writeMinutesOutput(ctx, { meetings: 12 });
    const output = await readMinutesOutput(ctx, 'ZZ');
    if (output === null) throw new Error('no minutes output');
    const candidates = minutesDrawCandidates(output);
    expect(candidates).toHaveLength(48);
    const lines: string[] = [];
    const cmd = { body: null, draw: 'minutes' as const, check: false, state: 'ZZ' };
    expect(auditCommandProblem(cmd)).toBeNull();
    expect(await runRecordsAudit(ctx, cmd, { print: (line) => lines.push(line) })).toBe(0);
    expect(lines.join('\n')).toContain('drew 20 of 48 rows');
    const prefix = minutesDrawPrefix('ZZ', ctx.today);
    expect(prefix).toBe(`reports/records/audit/minutes-ZZ/${ctx.today}/`);
    const meta = await bucket.getJson(`${prefix}run.json`, MinutesDrawMetaSchema);
    expect(meta).toMatchObject({ draw: 'minutes', state: 'ZZ', candidates: 48, rows: 20 });
    const csv = Buffer.from((await bucket.getBytes(`${prefix}rows.csv`)) ?? new Uint8Array())
      .toString('utf8')
      .trim()
      .split('\n');
    expect(csv[0]).toBe(
      'member_vote,body_key,meeting_date,document_url,printed_name,option,quote,read_name,read_option,verdict',
    );
    const drawn = csv.slice(1).map((line) => line.split(',')[0] ?? '');
    expect(drawn).toHaveLength(MINUTES_DRAW_SIZE);
    // The order is sha256(<draw date>|<member-vote key>), smallest first.
    const rank = (key: string) =>
      createHash('sha256').update(`${ctx.today}|${key}`, 'utf8').digest('hex');
    const expected = candidates
      .map((row) => row.member_vote)
      .sort((a, b) => (rank(a) < rank(b) ? -1 : rank(a) > rank(b) ? 1 : 0))
      .slice(0, MINUTES_DRAW_SIZE);
    expect(drawn).toEqual(expected);
    // Each row carries its printed name, option, document and vote sentence; never a direction.
    const first = candidates.find((row) => row.member_vote === drawn[0]);
    expect(first).toMatchObject({ printed_name: expect.stringMatching(/^Fixture Member [1-4]$/) });
    expect(first?.quote).toContain('Ayes:');
    expect(first?.document_url).toMatch(/^https:\/\/www\.fixture-city\.example\/minutes\//);

    // The check reads data/records/audits/minutes-ZZ.yaml: passed with no wrong row, else 1.
    const dir = mkdtempSync(join(tmpdir(), 'zz-minutes-audit-'));
    try {
      const audits = join(dir, 'records', 'audits');
      mkdirSync(audits, { recursive: true });
      const out: string[] = [];
      const err: string[] = [];
      const check = () =>
        runMinutesAuditCheck(
          'ZZ',
          dir,
          '2026-01-20',
          (line) => out.push(line),
          (line) => err.push(line),
        );
      expect(check()).toBe(0);
      expect(out).toEqual(['no runs']);
      writeFileSync(join(audits, 'minutes-ZZ.yaml'), stringify(minutesAudits('2026-01-15')));
      expect(check()).toBe(0);
      expect(out.at(-1)).toMatch(/ rows 4 wrong 0 result passed$/);
      writeFileSync(join(audits, 'minutes-ZZ.yaml'), stringify(minutesAudits('2026-01-15', 1)));
      expect(check()).toBe(1);
      expect(out.at(-1)).toMatch(/ rows 4 wrong 1 result failed$/);
      // A file that states passed with a wrong row is refused by its schema.
      const lying = { ...minutesAudits('2026-01-15', 1) };
      writeFileSync(
        join(audits, 'minutes-ZZ.yaml'),
        stringify({ ...lying, runs: lying.runs.map((run) => ({ ...run, result: 'passed' })) }),
      );
      expect(check()).toBe(1);
      expect(err.length).toBeGreaterThan(0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
    // The forms: a draw needs its state, a check its state alone, and no body goes with either.
    expect(auditCommandProblem({ body: null, draw: 'minutes', check: false })).not.toBeNull();
    expect(auditCommandProblem({ body: null, draw: null, check: true, state: 'ZZ' })).toBeNull();
    expect(
      auditCommandProblem({ body: 'us-house', draw: 'minutes', check: false, state: 'ZZ' }),
    ).not.toBeNull();
    expect(
      auditCommandProblem({ body: null, draw: 'monthly', check: false, state: 'ZZ' }),
    ).not.toBeNull();
  });
});
