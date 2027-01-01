// The statute pay maximums of Nebraska, Montana, Pennsylvania and Colorado reach their offices
// (PIPE-expand step 2, D-942 O-C) from the repository's statute pay files, also when the pay stage's
// stored output predates the entries.
import { describe, expect, it } from 'vitest';
import { NO_FETCHER, runStage } from '../../lib/runner.ts';
import type { StageModule, StageResult } from '../../lib/runner.ts';
import { CO_PREVIOUS_COUNTIES } from '../../pay/appropriations.ts';
import { loadStatutePayFile } from '../../pay/data-files.ts';
import type { StatutePayFile } from '../../pay/data-files.ts';
import type { StatuteMark, StatutePayRow } from '../../pay/schema.ts';
import { fixtureContext } from '../../templates/__fixtures__/zz-fake-fetcher.ts';
import { createMemoryBucket } from '../../testing/memory-bucket.ts';
import { currentStatuteRows, officePay, readPayInputs } from './pay.ts';
import type { DraftOfficeForPay, OfficePay, PayInputs } from './pay.ts';

const NOW = new Date('2026-12-13T12:00:00.000Z');
const CHECKED = '2026-12-06T18:55:00.000Z';
const GROUNDED: StatuteMark = { grounded: true, checked_at: CHECKED, reason: 'grounded' };

async function statuteFile(state: string): Promise<StatutePayFile> {
  const file = await loadStatutePayFile(state);
  if (file === null) {
    throw new Error(`no statute pay file for ${state}`);
  }
  return file;
}

/** The join's statute rows when the pay stage has never written the state's entries. */
async function freshInputs(state: string): Promise<PayInputs> {
  return {
    register: [],
    statute: currentStatuteRows([], await statuteFile(state), state).rows,
  };
}

function office(extra: Partial<DraftOfficeForPay> & Pick<DraftOfficeForPay, 'office_type_id'>) {
  return {
    source_key: 'census:999999|fixture|tiger:fixture',
    jurisdiction_key: 'census:999999',
    jurisdiction_kind: 'special_district',
    special_district_function: null,
    unit_name: 'Fixture District',
    population: null,
    title: 'Fixture District Board of Directors',
    placeholder: false,
    ...extra,
  } satisfies DraftOfficeForPay;
}

function join(draft: DraftOfficeForPay, inputs: PayInputs): OfficePay {
  return officePay({ office: draft, template: [], county: null, inputs, now: NOW });
}

function maxOf(result: OfficePay) {
  return {
    cents: result.columns.pay_max_cents,
    period: result.columns.pay_max_period,
    annual: result.columns.pay_max_annual_cents,
  };
}

describe('Nebraska statute pay maximums', () => {
  it('a rural fire protection district board takes Neb. Rev. Stat. 35-506(3)', async () => {
    const inputs = await freshInputs('NE');
    const result = join(
      office({
        office_type_id: 'fire-district-board',
        special_district_function: '24 - LOCAL FIRE PROTECTION',
        unit_name: 'Fixture Rural Fire Protection District',
      }),
      inputs,
    );
    expect(maxOf(result)).toEqual({ cents: 5000, period: 'meeting', annual: 60000 });
    expect(result.counts['pay_max_known']).toBe(1);
    expect(result.meta['pay_max_cents']?.source_url).toBe(
      'https://nebraskalegislature.gov/laws/statutes.php?statute=35-506',
    );
    // A maximum is never pay (D-317).
    expect(result.columns.pay_amount_cents).toBeNull();
  });

  it('a natural resources district board takes Neb. Rev. Stat. 2-3218 unless it is a placeholder', async () => {
    const inputs = await freshInputs('NE');
    const board = office({
      office_type_id: 'soil-water-conservation-board',
      unit_name: 'Fixture Natural Resources District',
    });
    expect(maxOf(join(board, inputs))).toEqual({ cents: 7000, period: 'day', annual: 360000 });
    expect(maxOf(join({ ...board, placeholder: true }, inputs))).toEqual({
      cents: null,
      period: null,
      annual: null,
    });
  });

  it('another function or type takes no Nebraska maximum', async () => {
    const inputs = await freshInputs('NE');
    const other = join(
      office({
        office_type_id: 'fire-district-board',
        special_district_function: '91 - WATER SUPPLY UTILITY',
      }),
      inputs,
    );
    expect(other.columns.pay_max_cents).toBeNull();
    expect(other.counts['pay_max_known']).toBe(0);
  });
});

describe('Montana statute pay maximums', () => {
  const water = (population: number) =>
    office({
      office_type_id: 'water-district-board',
      unit_name: 'Fixture County Water and Sewer District',
      population,
    });

  it('a county water and sewer district board takes the tier of its population', async () => {
    const inputs = await freshInputs('MT');
    expect(maxOf(join(water(300), inputs))).toEqual({
      cents: 6000,
      period: 'month',
      annual: 72000,
    });
    expect(maxOf(join(water(3000), inputs))).toEqual({
      cents: 8000,
      period: 'month',
      annual: 96000,
    });
    expect(maxOf(join(water(9000), inputs))).toEqual({
      cents: 10000,
      period: 'month',
      annual: 120000,
    });
  });

  it('a district with no population, or a water authority, takes none', async () => {
    const inputs = await freshInputs('MT');
    expect(join({ ...water(300), population: null }, inputs).columns.pay_max_cents).toBeNull();
    expect(
      join({ ...water(300), unit_name: 'Fixture Regional Water Authority District' }, inputs)
        .columns.pay_max_cents,
    ).toBeNull();
  });
});

describe('Pennsylvania statute pay maximums', () => {
  const supervisors = (population: number) =>
    office({
      office_type_id: 'township-board',
      jurisdiction_kind: 'township',
      template_key: 'township-supervisors',
      unit_name: 'Fixture Township',
      title: 'Fixture Township Board of Supervisors',
      population,
    });

  it('a board of supervisors takes the tier of its township population', async () => {
    const file = await statuteFile('PA');
    const inputs: PayInputs = {
      register: [],
      statute: file.entries.map((entry) => stored(file, entry.key, 'PA')),
    };
    const tiers: [number, number][] = [
      [1200, 314500],
      [7500, 419000],
      [12000, 545000],
      [20000, 691500],
      [30000, 733500],
      [60000, 838500],
    ];
    for (const [population, cents] of tiers) {
      expect(maxOf(join(supervisors(population), inputs))).toEqual({
        cents,
        period: 'year',
        annual: cents,
      });
    }
  });

  it('a borough council takes no township maximum', async () => {
    const inputs = await freshInputs('PA');
    const council = join(
      office({
        office_type_id: 'city-council',
        jurisdiction_kind: 'city',
        unit_name: 'Fixture Borough',
        population: 1200,
      }),
      inputs,
    );
    expect(council.columns.pay_max_cents).toBeNull();
  });

  it('a borough council and borough mayor take the Borough Code population tier once grounded', async () => {
    const file = await statuteFile('PA');
    const groundedInputs: PayInputs = {
      register: [],
      statute: file.entries.map((entry) => stored(file, entry.key, 'PA')),
    };
    const councilTiers: [number, number][] = [
      [1200, 314500],
      [7500, 419000],
      [12000, 545000],
      [20000, 691500],
      [30000, 733500],
      [40000, 838500],
    ];
    for (const [population, cents] of councilTiers) {
      const result = join(
        office({
          office_type_id: 'city-council',
          jurisdiction_kind: 'city',
          template_key: 'borough-council',
          unit_name: 'Fixture borough',
          population,
        }),
        groundedInputs,
      );
      expect(maxOf(result)).toEqual({ cents, period: 'year', annual: cents });
      expect(result.columns.pay_amount_cents).toBeNull();
    }
    const mayorTiers: [number, number][] = [
      [1200, 419000],
      [7500, 838500],
      [12000, 1257500],
    ];
    for (const [population, cents] of mayorTiers) {
      const result = join(
        office({
          office_type_id: 'mayor',
          jurisdiction_kind: 'city',
          template_key: 'borough-mayor',
          unit_name: 'Fixture borough',
          population,
        }),
        groundedInputs,
      );
      expect(maxOf(result)).toEqual({ cents, period: 'year', annual: cents });
      expect(result.columns.pay_amount_cents).toBeNull();
    }
    // Boroughs over 15,000 use a per-thousand-resident formula for mayor, not a fixed cap.
    expect(
      join(
        office({
          office_type_id: 'mayor',
          jurisdiction_kind: 'city',
          template_key: 'borough-mayor',
          unit_name: 'Fixture borough',
          population: 20000,
        }),
        groundedInputs,
      ).columns.pay_max_cents,
    ).toBeNull();
  });
});

describe('Colorado statute pay maximums', () => {
  it('a Special District Act board takes C.R.S. 32-1-902(3)(a)(II)', async () => {
    const inputs = await freshInputs('CO');
    for (const type of ['fire-district-board', 'water-district-board', 'hospital-district-board']) {
      expect(maxOf(join(office({ office_type_id: type }), inputs))).toEqual({
        cents: 10000,
        period: 'meeting',
        annual: 240000,
      });
    }
    const metro = office({
      office_type_id: 'special-district-other',
      unit_name: 'Fixture Metropolitan District No. 2',
    });
    expect(maxOf(join(metro, inputs))).toEqual({
      cents: 10000,
      period: 'meeting',
      annual: 240000,
    });
    // An other district outside the entry's name pattern takes none.
    expect(
      join({ ...metro, unit_name: 'Fixture Cemetery District' }, inputs).columns.pay_max_cents,
    ).toBeNull();
  });

  it('requires the current grounded county salary and takes no maximum', async () => {
    const file = await statuteFile('CO');
    const current = stored(file, 'co-county-officers-i-a', 'CO');
    const draft = office({
      office_type_id: 'county-treasurer',
      template_key: 'county-treasurer',
      jurisdiction_kind: 'county',
      unit_name: 'Adams County',
      title: 'Adams County Treasurer',
    });
    const treasurer = join(draft, { register: [], statute: [current] });
    expect(treasurer.columns.pay_amount_cents).toBe(15866900);
    expect(treasurer.columns.pay_max_cents).toBeNull();

    // The rate did not change in Adams County. The superseded table still
    // cannot supply the mark for the revised schedule or stand on its own.
    if (!current.pay) throw new Error('Missing county salary');
    const previous = {
      ...current,
      pay: { ...current.pay, source_url: CO_PREVIOUS_COUNTIES },
    };
    for (const statute of [[previous], currentStatuteRows([previous], file, 'CO').rows]) {
      expect(join(draft, { register: [], statute }).columns.pay_amount_cents).toBeNull();
    }
  });
});

/** A stored row of an entry as the pay stage wrote it, every cited part grounded. */
function stored(file: StatutePayFile, key: string, state: string): StatutePayRow {
  const entry = file.entries.find((row) => row.key === key);
  if (entry === undefined) {
    throw new Error(`no entry ${key}`);
  }
  return {
    ...entry,
    state,
    grounded: {
      ...(entry.pay === null ? {} : { pay: GROUNDED }),
      ...(entry.pay_max === null ? {} : { pay_max: GROUNDED }),
    },
  };
}

describe('currentStatuteRows', () => {
  it('the pay stage output written before the maximums gains them, ungrounded until it runs', async () => {
    const file = await statuteFile('CO');
    // The pay stage last ran when the file held the county entries only.
    const before = file.entries
      .filter((entry) => entry.pay_max === null)
      .map((entry) => stored(file, entry.key, 'CO'));
    const current = currentStatuteRows(before, file, 'CO');
    expect(current.rows.map((row) => row.key)).toEqual(file.entries.map((entry) => entry.key));
    expect(current.unmarkedParts).toBe(2);
    const inputs: PayInputs = { register: [], statute: current.rows };

    const board = join(office({ office_type_id: 'fire-district-board' }), inputs);
    expect(board.columns.pay_max_cents).toBe(10000);
    expect(board.meta['pay_max_cents']).toMatchObject({
      source_url: 'https://olls.info/crs/crs2026-title-32.htm',
      quote: null,
      confidence: 'low',
    });
    // A carried mark keeps its grounding: the county salary reads as the pay stage grounded it.
    const treasurer = join(
      office({
        office_type_id: 'county-treasurer',
        template_key: 'county-treasurer',
        jurisdiction_kind: 'county',
        unit_name: 'Adams County',
      }),
      inputs,
    );
    expect(treasurer.meta['pay_amount_cents']?.confidence).toBe('medium');
    expect(treasurer.meta['pay_amount_cents']?.checked_at).toBe(CHECKED);
  });

  it('a grounded maximum stays grounded, and a changed quote or page drops its mark', async () => {
    const file = await statuteFile('NE');
    const row = stored(file, 'ne-fire-protection-district-maximum', 'NE');
    expect(currentStatuteRows([row], file, 'NE').rows[0]?.grounded).toEqual({
      pay_max: GROUNDED,
    });
    const moved = { ...row, pay_max: row.pay_max === null ? null : { ...row.pay_max, quote: 'x' } };
    const current = currentStatuteRows([moved], file, 'NE');
    // Neither the two maxima, the three judicial rates, nor the unpaid school-board rule inherit a changed mark.
    expect(current.rows.map((r) => [r.key, r.grounded])).toEqual([
      ['ne-fire-protection-district-maximum', {}],
      ['ne-natural-resources-district-maximum', {}],
      ['ne-district-juvenile', {}],
      ['ne-county', {}],
      ['ne-appeals', {}],
      ['ne-school-board-unpaid', {}],
    ]);
    expect(current.unmarkedParts).toBe(6);
  });

  it('an entry the file no longer holds is dropped, and with no file the stored rows stand', async () => {
    const file = await statuteFile('PA');
    const gone = { ...stored(file, 'pa-township-supervisors-to-4999', 'PA'), key: 'pa-gone' };
    expect(currentStatuteRows([gone], file, 'PA').rows.map((row) => row.key)).not.toContain(
      'pa-gone',
    );
    expect(currentStatuteRows([gone], null, 'PA').rows).toEqual([gone]);
  });
});

describe('readPayInputs', () => {
  /** A stage module that writes the given rows as the state's output. */
  function writer(state: string, files: Readonly<Record<string, readonly unknown[]>>): StageModule {
    return {
      id: 's03-pay',
      milestone: 11,
      blockingChecks: [],
      states: () => Promise.resolve([state]),
      async run(_ctx, _state, opts) {
        const written: StageResult['files'][number][] = [];
        for (const [name, rows] of Object.entries(files)) {
          written.push(
            await opts.out.writeRows(name, rows as readonly Readonly<Record<string, unknown>>[]),
          );
        }
        return { files: written, checks: [], datasets: {} };
      },
    };
  }

  it("reads the stored rows brought up to the repository's statute pay file", async () => {
    const bucket = createMemoryBucket();
    const ctx = fixtureContext({ bucket, fetcher: NO_FETCHER, now: NOW });
    // The stored output of the state holds no statute entry, as the pay run of 2026-12-06 wrote it.
    const write = writer('MT', { register_pay: [], statute_pay: [] });
    expect((await runStage(write, ctx, ['MT'], { dryRun: false })).exitCode).toBe(0);
    const inputs = await readPayInputs(ctx, 'MT');
    expect(inputs.statute.map((row) => row.key)).toEqual([
      'mt-county-water-sewer-district-maximum-500',
      'mt-county-water-sewer-district-maximum-5000',
      'mt-county-water-sewer-district-maximum-over-5000',
      'mt-district-judge-base',
      'mt-chief-justice-base',
      'mt-justice-base',
      'mt-clerk-base',
      'mt-lieutenant-base',
      'mt-attorney-base',
      'mt-secretary-base',
      'mt-instruction-base',
      'mt-auditor-base',
      'mt-county-attorney-full-time',
      'mt-school-trustees-unpaid',
    ]);
    // An injected file stands in for the repository's.
    const none = await readPayInputs(ctx, 'MT', () => Promise.resolve(null));
    expect(none.statute).toEqual([]);
  });
});
