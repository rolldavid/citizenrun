import { describe, expect, it } from 'vitest';
import { topicLinesShown } from '../record/visibility.ts';
import type { RecordContext } from '../record/visibility.ts';
import {
  AIPAC_PAC,
  NAMES_EXAMPLE,
  NORPAC,
  NONE_EXAMPLE,
  listedCommittee,
  topicLineInput,
} from './__fixtures__/topic-lines.ts';
import type { TopicLineInput } from './__fixtures__/topic-lines.ts';
import { buildMoneyChanges, placementHidden } from './recompute.ts';
import { topicLineToRendered, topicMoneyLine } from './topic-line.ts';
import type { TopicMoneyLine } from './topic-line.ts';

const LINE_KEYS = [
  'checked',
  'committees',
  'status',
  'through',
  'unchecked',
  'uncheckedCommittees',
  'window',
];

type Row = TopicLineInput['rows'][number];

function row(entityKey: string, over: Partial<Row> = {}): Row {
  return {
    entityKey,
    channel: 'direct',
    recipientKind: 'campaign',
    cycle: 2026,
    amountNetCents: 500_000,
    smallGroup: false,
    held: false,
    ...over,
  };
}

const ONE = listedCommittee('C99999931', 'Fixture Giver', 'reconciled', '2026-09-30');
const WITH_ONE = topicLineInput({ listed: [ONE], rows: [row(ONE.entityKey)] });

describe('topicMoneyLine, each step with every earlier condition met', () => {
  it('step 1: not shown is not_live, with nothing else', () => {
    expect(topicMoneyLine({ ...WITH_ONE, shown: false })).toEqual({
      status: 'not_live',
      committees: [],
      window: null,
      through: null,
      checked: null,
      unchecked: null,
      uncheckedCommittees: [],
    });
  });

  it('a period with no report never says none, and keeps the line a giver reported', () => {
    expect(topicMoneyLine({ ...WITH_ONE, rows: [] }).status).toBe('none');
    for (const over of [{}, { campaignLinkEveryCycle: false }, { loadedCycles: [] }]) {
      expect(topicMoneyLine({ ...WITH_ONE, ...over, rows: [], noReport: true })).toEqual(
        topicMoneyLine({ ...WITH_ONE, shown: false }),
      );
    }
    expect(topicMoneyLine({ ...WITH_ONE, noReport: true })).toEqual(topicMoneyLine(WITH_ONE));
  });

  it('step 2: a held line, a held finance link or an override is under_review', () => {
    for (const over of [
      { topicLineHeld: true },
      { financeLinkHeld: true },
      { topicLineOverride: true },
    ]) {
      expect(topicMoneyLine({ ...WITH_ONE, ...over })).toEqual({
        status: 'under_review',
        committees: [],
        window: { fromCycle: 2026, toCycle: 2026 },
        through: null,
        checked: null,
        unchecked: null,
        uncheckedCommittees: [],
      });
    }
  });

  it('step 3: a pending race is race_pending', () => {
    expect(topicMoneyLine({ ...WITH_ONE, racePending: true }).status).toBe('race_pending');
  });

  it('step 4: a period of the window not loaded is window_gap', () => {
    const line = topicMoneyLine({ ...WITH_ONE, window: [2024, 2026], loadedCycles: [2026] });
    expect(line.status).toBe('window_gap');
    expect(line.window).toEqual({ fromCycle: 2024, toCycle: 2026 });
  });

  it('step 5: no campaign link in every period is no_link', () => {
    expect(topicMoneyLine({ ...WITH_ONE, campaignLinkEveryCycle: false }).status).toBe('no_link');
  });

  it('step 6: ids not checked this build is under_review', () => {
    expect(topicMoneyLine({ ...WITH_ONE, idsCheckedThisBuild: false }).status).toBe('under_review');
  });

  it('step 7: a held qualifying row is under_review', () => {
    const line = topicMoneyLine({ ...WITH_ONE, rows: [row(ONE.entityKey, { held: true })] });
    expect(line.status).toBe('under_review');
  });

  it('step 8: a qualifying row names its committee', () => {
    expect(topicMoneyLine(WITH_ONE)).toEqual({
      status: 'names',
      committees: [{ key: 'fec:C99999931', name: 'Fixture Giver' }],
      window: { fromCycle: 2026, toCycle: 2026 },
      through: null,
      checked: null,
      unchecked: null,
      uncheckedCommittees: [],
    });
  });

  it('step 9: no qualifying row is none', () => {
    expect(topicMoneyLine({ ...WITH_ONE, rows: [] })).toEqual({
      status: 'none',
      committees: [],
      window: { fromCycle: 2026, toCycle: 2026 },
      through: '2026-09-30',
      checked: 1,
      unchecked: 0,
      uncheckedCommittees: [],
    });
  });

  it('rows that do not qualify leave the line none', () => {
    for (const r of [
      row(ONE.entityKey, { amountNetCents: 99_999 }),
      row(ONE.entityKey, { amountNetCents: null }),
      row(ONE.entityKey, { channel: 'ie_support' }),
      row(ONE.entityKey, { channel: 'via_jfc' }),
      row(ONE.entityKey, { recipientKind: 'leadership_pac' }),
      row(ONE.entityKey, { cycle: 2024 }),
      row('fec:C99999999'),
      // A held row that does not qualify does not hold the line.
      row(ONE.entityKey, { amountNetCents: 99_999, held: true }),
    ]) {
      expect(topicMoneyLine({ ...WITH_ONE, rows: [r] }).status).toBe('none');
    }
    expect(
      topicMoneyLine({ ...WITH_ONE, rows: [row(ONE.entityKey, { amountNetCents: 100_000 })] })
        .status,
    ).toBe('names');
  });

  it('an empty window throws when the line is shown', () => {
    expect(() => topicMoneyLine({ ...WITH_ONE, window: [] })).toThrow(RangeError);
    expect(topicMoneyLine({ ...WITH_ONE, shown: false, window: [] }).status).toBe('not_live');
  });
});

describe('the worked examples', () => {
  it('Gottheimer names NORPAC, AIPAC PAC in FEC id order', () => {
    const line = topicMoneyLine(NAMES_EXAMPLE);
    expect(line.status).toBe('names');
    expect(line.committees).toEqual([
      { key: 'fec:C99999901', name: 'NORPAC' },
      { key: 'fec:C99999902', name: 'AIPAC PAC' },
    ]);
    expect(topicLineToRendered(line, 'Fixture Person')).toEqual({
      line: {
        template: 'money.pointer',
        values: {
          name: 'Fixture Person',
          fromCycle: 2026,
          toCycle: 2026,
          names: 'NORPAC, AIPAC PAC',
        },
      },
      footer: { template: 'money.limits_topic', values: {} },
    });
  });

  it('Tlaib prints none with 14 checked through 2026-09-30 and 4 unchecked', () => {
    const line = topicMoneyLine(NONE_EXAMPLE);
    expect(line).toEqual({
      status: 'none',
      committees: [],
      window: { fromCycle: 2026, toCycle: 2026 },
      through: '2026-09-30',
      checked: 14,
      unchecked: 4,
      uncheckedCommittees: [
        { key: 'fec:C99999925', name: 'Fixture Topic Committee 15' },
        { key: 'fec:C99999926', name: 'Fixture Topic Committee 16' },
        { key: 'fec:C99999927', name: 'Fixture Topic Committee 17' },
        { key: 'fec:C99999928', name: 'Fixture Topic Committee 18' },
      ],
    });
    expect(topicLineToRendered(line, 'Fixture Person')).toEqual({
      line: {
        template: 'money.pointer_none_unchecked',
        values: {
          floorCents: 100_000,
          name: 'Fixture Person',
          fromCycle: 2026,
          toCycle: 2026,
          count: 14,
          through: '2026-09-30',
          unchecked: 4,
        },
      },
      footer: { template: 'money.limits_topic', values: {} },
    });
  });
});

describe('topicMoneyLine rules', () => {
  it('a small-group row from a listed committee names it', () => {
    const line = topicMoneyLine({
      ...WITH_ONE,
      rows: [
        row(ONE.entityKey, {
          channel: 'earmarked_through',
          amountNetCents: null,
          smallGroup: true,
        }),
      ],
    });
    expect(line.status).toBe('names');
    expect(line.committees).toEqual([{ key: 'fec:C99999931', name: 'Fixture Giver' }]);
  });

  it("a held placement removes the committee from every person's line", () => {
    const key = `${NORPAC.entityKey}|defund-israel`;
    const changes = buildMoneyChanges([{ targetType: 'entity_topic_link', targetKey: key }], []);
    const listed = NAMES_EXAMPLE.listed.map((c) => ({
      ...c,
      placementHeld: placementHidden(`${c.entityKey}|defund-israel`, changes),
    }));
    const first = topicMoneyLine({ ...NAMES_EXAMPLE, listed });
    expect(first.committees).toEqual([{ key: 'fec:C99999902', name: 'AIPAC PAC' }]);
    // A second person who had money from NORPAC only now reads none, with NORPAC not counted.
    const second = topicMoneyLine({
      ...NAMES_EXAMPLE,
      listed,
      rows: [row(NORPAC.entityKey, { channel: 'earmarked_through', amountNetCents: 300_000 })],
    });
    expect(second.status).toBe('none');
    expect(second.checked).toBe(1);
    expect(second.committees).toEqual([]);
  });

  it('two filed candidates in one covered race both get a names or none line, or both race_pending', () => {
    const giver = topicMoneyLine(WITH_ONE);
    const noGiver = topicMoneyLine({ ...WITH_ONE, rows: [] });
    expect([giver.status, noGiver.status]).toEqual(['names', 'none']);
    const pending = [
      topicMoneyLine({ ...WITH_ONE, racePending: true }),
      topicMoneyLine({ ...WITH_ONE, rows: [], racePending: true }),
    ];
    expect(pending.map((l) => l.status)).toEqual(['race_pending', 'race_pending']);
  });

  it('funding_on off makes every line not_live', () => {
    const ctx: RecordContext = {
      switches: { fundingOn: false, recordsOn: true, topicLinesOn: true },
      scopeRules: new Map([['US', { lists: 'on', directions: 'on' }]]),
      moneyScopes: new Map([['federal', { loadedCycles: [2024, 2026], topicLinesLive: true }]]),
    };
    const shown = topicLinesShown(ctx, 'US', 'federal');
    expect(shown).toBe(false);
    for (const input of [WITH_ONE, NAMES_EXAMPLE, NONE_EXAMPLE, topicLineInput()]) {
      const line = topicMoneyLine({ ...input, shown });
      expect(line.status).toBe('not_live');
      expect(topicLineToRendered(line, 'Fixture Person')).toBeNull();
    }
  });

  it('a queued or rejected link names no committee', () => {
    // The committee gave, but its placement is not listed: it is not in `listed`.
    const line = topicMoneyLine({
      ...WITH_ONE,
      listed: [],
      rows: [row(ONE.entityKey, { amountNetCents: 5_000_000 })],
    });
    expect(line.status).toBe('none');
    expect(line.committees).toEqual([]);
    expect(line.checked).toBe(0);
  });

  it('a topic line has no amount, count or median', () => {
    const lines: TopicMoneyLine[] = [
      topicMoneyLine(NAMES_EXAMPLE),
      topicMoneyLine(NONE_EXAMPLE),
      topicMoneyLine({ ...WITH_ONE, rows: [] }),
      topicMoneyLine({ ...WITH_ONE, racePending: true }),
      topicMoneyLine({ ...WITH_ONE, campaignLinkEveryCycle: false }),
      topicMoneyLine({ ...WITH_ONE, window: [2024, 2026], loadedCycles: [2026] }),
      topicMoneyLine({ ...WITH_ONE, topicLineHeld: true }),
      topicMoneyLine({ ...WITH_ONE, shown: false }),
    ];
    for (const line of lines) {
      expect(Object.keys(line).sort()).toEqual(LINE_KEYS);
      for (const committee of [...line.committees, ...line.uncheckedCommittees]) {
        expect(Object.keys(committee).sort()).toEqual(['key', 'name']);
      }
      const rendered = topicLineToRendered(line, 'Fixture Person');
      for (const value of rendered === null ? [] : [rendered.line, rendered.footer]) {
        for (const key of Object.keys(value.values)) {
          expect(key === 'floorCents' || !key.endsWith('Cents')).toBe(true);
        }
      }
    }
  });

  it('the footer is always limits_topic', () => {
    const statuses = new Set<string>();
    for (const input of [
      NAMES_EXAMPLE,
      NONE_EXAMPLE,
      { ...WITH_ONE, rows: [] },
      { ...WITH_ONE, racePending: true },
      { ...WITH_ONE, campaignLinkEveryCycle: false },
      { ...WITH_ONE, window: [2024, 2026], loadedCycles: [2026] },
      { ...WITH_ONE, topicLineHeld: true },
    ]) {
      const line = topicMoneyLine(input);
      statuses.add(line.status);
      expect(topicLineToRendered(line, 'Fixture Person')?.footer).toEqual({
        template: 'money.limits_topic',
        values: {},
      });
    }
    expect(statuses.size).toBe(6);
  });

  it('each status renders its template', () => {
    const render = (input: TopicLineInput) =>
      topicLineToRendered(topicMoneyLine(input), 'Fixture Person')?.line;
    expect(render({ ...WITH_ONE, rows: [] })).toEqual({
      template: 'money.pointer_none',
      values: {
        floorCents: 100_000,
        name: 'Fixture Person',
        fromCycle: 2026,
        toCycle: 2026,
        count: 1,
        through: '2026-09-30',
      },
    });
    expect(render({ ...WITH_ONE, topicLineHeld: true })).toEqual({
      template: 'money.under_review',
      values: {},
    });
    expect(render({ ...WITH_ONE, window: [2024, 2026], campaignLinkEveryCycle: false })).toEqual({
      template: 'money.no_link',
      values: { name: 'Fixture Person', cycle: 2026 },
    });
    expect(render({ ...WITH_ONE, window: [2024, 2026], loadedCycles: [2026] })).toEqual({
      template: 'money.window_gap',
      values: { cycle: 2024 },
    });
    expect(render({ ...WITH_ONE, racePending: true })).toEqual({
      template: 'money.race_pending',
      values: {},
    });
  });

  it('fallbackThrough is used when no checked committee sets a date', () => {
    const terminated = listedCommittee('C99999941', 'Fixture Ended', 'complete', '2026-03-31', {
      terminated: true,
    });
    const noReport = listedCommittee('C99999942', 'Fixture Quiet', 'no_report', '2026-08-31');
    const noDate = listedCommittee('C99999943', 'Fixture Undated', 'reconciled', null);
    const line = topicMoneyLine(
      topicLineInput({ listed: [terminated, noReport, noDate], fallbackThrough: '2026-10-15' }),
    );
    expect(line.status).toBe('none');
    expect(line.checked).toBe(3);
    expect(line.through).toBe('2026-10-15');
  });

  it('a committee missing a period of the window is not checked', () => {
    const partial = listedCommittee('C99999951', 'Fixture Partial', 'reconciled', '2026-09-30');
    const line = topicMoneyLine(
      topicLineInput({ listed: [partial], window: [2024, 2026], loadedCycles: [2024, 2026] }),
    );
    expect(line.checked).toBe(0);
    expect(line.unchecked).toBe(1);
    expect(line.uncheckedCommittees).toEqual([{ key: 'fec:C99999951', name: 'Fixture Partial' }]);
    expect(line.through).toBe('2026-10-15');
  });

  it('AIPAC PAC alone is named alone', () => {
    const line = topicMoneyLine({ ...NAMES_EXAMPLE, rows: NAMES_EXAMPLE.rows.slice(1) });
    expect(line.committees).toEqual([{ key: AIPAC_PAC.entityKey, name: 'AIPAC PAC' }]);
  });
});

describe('topicMoneyLine over a state scope', () => {
  /** A listed state donor: no FEC id, complete in the window period through its summary date. */
  function stateDonor(slug: string, name: string): TopicLineInput['listed'][number] {
    return {
      entityKey: `state:ZZ:${slug}`,
      fecId: null,
      name,
      placementHeld: false,
      statusByCycle: new Map([[2026, 'complete']]),
      coverageEndByCycle: new Map([[2026, '2026-06-30']]),
      terminated: false,
    };
  }
  const BUILDERS = stateDonor('fixture-builders-association', 'Fixture Builders Association');
  const GUILD = stateDonor('acme-fixture-guild', 'acme fixture guild');
  const COUNCIL = stateDonor('fixture-voters-council', 'Fixture Voters Council');
  const stateRow = (entityKey: string, over: Partial<Row> = {}): Row =>
    row(entityKey, { channel: 'state_direct', amountNetCents: 250_000, ...over });

  it("a state donor's contribution names it on a state scope's line", () => {
    const line = topicMoneyLine(
      topicLineInput({ listed: [BUILDERS], rows: [stateRow(BUILDERS.entityKey)] }),
    );
    expect(line.status).toBe('names');
    expect(line.committees).toEqual([
      { key: 'state:ZZ:fixture-builders-association', name: 'Fixture Builders Association' },
    ]);
    // Under the floor, it does not qualify.
    const under = topicMoneyLine(
      topicLineInput({
        listed: [BUILDERS],
        rows: [stateRow(BUILDERS.entityKey, { amountNetCents: 99_999 })],
      }),
    );
    expect(under.status).toBe('none');
  });

  it('a state spending row never names a donor', () => {
    const line = topicMoneyLine(
      topicLineInput({
        listed: [COUNCIL],
        rows: [stateRow(COUNCIL.entityKey, { channel: 'state_ie', amountNetCents: 5_000_000 })],
      }),
    );
    expect(line.status).toBe('none');
    expect(line.committees).toEqual([]);
  });

  it('state donors are named in key order', () => {
    const line = topicMoneyLine(
      topicLineInput({
        listed: [BUILDERS, COUNCIL, GUILD],
        rows: [
          stateRow(COUNCIL.entityKey),
          stateRow(BUILDERS.entityKey),
          stateRow(GUILD.entityKey),
        ],
      }),
    );
    expect(line.committees.map((c) => c.key)).toEqual([
      'state:ZZ:acme-fixture-guild',
      'state:ZZ:fixture-builders-association',
      'state:ZZ:fixture-voters-council',
    ]);
  });

  it('a state line with no qualifying row is none', () => {
    const line = topicMoneyLine(topicLineInput({ listed: [COUNCIL, BUILDERS], rows: [] }));
    expect(line).toEqual({
      status: 'none',
      committees: [],
      window: { fromCycle: 2026, toCycle: 2026 },
      through: '2026-06-30',
      checked: 2,
      unchecked: 0,
      uncheckedCommittees: [],
    });
    // A donor not complete in the window is unchecked, named in key order.
    const lagging = { ...COUNCIL, statusByCycle: new Map([[2026, 'lagging' as const]]) };
    const unchecked = topicMoneyLine(
      topicLineInput({ listed: [lagging, { ...GUILD, statusByCycle: new Map() }], rows: [] }),
    );
    expect(unchecked.uncheckedCommittees.map((c) => c.key)).toEqual([
      'state:ZZ:acme-fixture-guild',
      'state:ZZ:fixture-voters-council',
    ]);
  });

  it('the federal cases are unchanged', () => {
    // FEC id order still decides a federal list, whatever the entity keys say.
    const a = listedCommittee('C99999902', 'Fixture B', 'reconciled', '2026-09-30', {
      entityKey: 'fec:zzz',
    });
    const b = listedCommittee('C99999901', 'Fixture A', 'reconciled', '2026-09-30', {
      entityKey: 'fec:aaa',
    });
    const line = topicMoneyLine(
      topicLineInput({ listed: [a, b], rows: [row(a.entityKey), row(b.entityKey)] }),
    );
    expect(line.committees.map((c) => c.name)).toEqual(['Fixture A', 'Fixture B']);
    expect(topicMoneyLine(NAMES_EXAMPLE).committees.map((c) => c.name)).toEqual([
      'NORPAC',
      'AIPAC PAC',
    ]);
  });
});
