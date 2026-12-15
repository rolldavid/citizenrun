import { Readable } from 'node:stream';
import { BJurisdictionSchema } from '@citizenrun/shared';
import type { BJurisdiction } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { storedZip } from '../lib/zip.fixtures.ts';
import { scriptedRun } from './dataset.fixtures.ts';
import type { Answer } from './dataset.fixtures.ts';
import {
  AspepLayoutError,
  CROSSWALK_FILE,
  EMPLOYEES_FIELD,
  FTE_FILE,
  FTE_LAYOUT,
  ID_LAYOUT,
  attachEmployees,
  joinEmployees,
  readAspep,
  readFteTotals,
  readUnitIds,
  withEmployees,
} from './aspep.ts';
import type { AspepInputs, Employees } from './aspep.ts';

// Data lines copied from 18empst.txt of the 2018 zip: Delaware's state government, Kent County
// (item 000 and item 023) and the City of Dover. The ID file lines are built in the documented
// layout with the legacy IDs, names, FIPS state and 2022 unit IDs of the same governments.
const DE_STATE =
  '08000000000000   000     23083 X   118764513 X      9557 X    15321154 X    918077 X     28376';
const KENT_TOTAL =
  '08100100100000   000       288 R     1337894 R        16 R        9389 R       846 R       293';
const KENT_FINANCE =
  '08100100100000   023        41 R      207970 R         0 R           0 R         0 R        41';
const DOVER_TOTAL =
  '08200100500000   000       340 R     1795566 R        60 R       43183 R      3144 R       358';

const NOW = new Date('2026-12-15T12:00:00.000Z');

/** An ID file line in the documented layout (section 1.2), 206 or, with a PID6, 213 characters. */
function idLine(legacyId: string, name: string, fipsState: string, pid6?: string): string {
  // The ID, the name to position 78, blanks to the FIPS state at 110-111, the worksheet code 04
  // at 205-206, and in the later layout a blank and the PID6 at 208-213.
  const line = `${legacyId}${name.padEnd(64)}`.padEnd(ID_LAYOUT.fipsState[0]) + fipsState;
  const legacy = `${line.padEnd(ID_LAYOUT.legacyLength - 2)}04`;
  return pid6 === undefined ? legacy : `${legacy} ${pid6}`;
}

const text = (lines: readonly string[]): Readable =>
  Readable.from([Buffer.from(`${lines.join('\r\n')}\r\n`)]);

const IDS_2018 = [
  idLine('00000000000000', 'United States', '00'),
  idLine('08000000000000', 'Delaware', '10'),
  idLine('08100100100000', 'Kent', '10'),
  idLine('08200100500000', 'Dover', '10'),
];
const IDS_2022 = [
  idLine('00000000000000', 'United States', '00', '000000'),
  idLine('08000000000000', 'Delaware', '10', '227523'),
  idLine('08100100100000', 'Kent', '10', '124143'),
  idLine('08200100500000', 'Dover', '10', '207645'),
];

const ZIP = 'application/zip';

function fteZip(data: readonly string[], ids: readonly string[] = IDS_2018): Buffer {
  return storedZip([
    { name: '18empst.txt', data: Buffer.from(`${data.join('\r\n')}\r\n`) },
    { name: '18empid.txt', data: Buffer.from(`${ids.join('\r\n')}\r\n`) },
    { name: '2018 ASPEP Individual Unit File Tech Doc.pdf', data: Buffer.from('%PDF-1.4') },
  ]);
}

function crosswalkZip(ids: readonly string[] = IDS_2022): Buffer {
  return storedZip([{ name: '22empid.txt', data: Buffer.from(`${ids.join('\r\n')}\r\n`) }]);
}

const zipAnswer = (body: Buffer): Answer => ({ kind: 'body', contentType: ZIP, body });

/** A county row of stage 1 with no employee fields, as an earlier revision wrote it. */
function countyRow(censusId: string | null, extra: Partial<BJurisdiction> = {}): BJurisdiction {
  return BJurisdictionSchema.parse({
    source_key: censusId === null ? 'census:none' : `census:${censusId}`,
    kind: 'county',
    name: 'Kent County',
    state: 'DE',
    census_id: censusId,
    parent_key: null,
    population: null,
    website: null,
    timezone: 'America/New_York',
    budget_cents: null,
    budget_year: null,
    census_active: true,
    label_lng: null,
    label_lat: null,
    field_meta: {},
    ...extra,
  });
}

function stateRow(): BJurisdiction {
  return { ...countyRow(null), source_key: 'state:DE', kind: 'state', name: 'Delaware' };
}

const employees = (fte: number, line: string): Employees => ({
  fte,
  year: 2018,
  legacyId: line.slice(0, 14),
  line,
  sourceUrl: FTE_FILE.url,
  checkedAt: '2026-12-15T00:00:00.000Z',
});

describe('readFteTotals', () => {
  it('reads the item 000 line of each government and passes the functions over', async () => {
    const totals = await readFteTotals(text([DE_STATE, KENT_TOTAL, KENT_FINANCE, '', DOVER_TOTAL]));
    expect([...totals.keys()]).toEqual(['08000000000000', '08100100100000', '08200100500000']);
    expect(totals.get('08100100100000')).toEqual({
      legacyId: '08100100100000',
      fte: 293,
      line: KENT_TOTAL,
    });
    expect(totals.get('08000000000000')?.fte).toBe(28_376);
    expect(totals.get('08200100500000')?.fte).toBe(358);
  });

  it('takes the counts at the documented positions', () => {
    expect(KENT_TOTAL.slice(...FTE_LAYOUT.fullTime).trim()).toBe('288');
    expect(KENT_TOTAL.slice(...FTE_LAYOUT.partTime).trim()).toBe('16');
    expect(KENT_TOTAL.slice(...FTE_LAYOUT.partTimeHours).trim()).toBe('846');
    expect(KENT_TOTAL.slice(...FTE_LAYOUT.fte).trim()).toBe('293');
    expect(KENT_TOTAL).toHaveLength(FTE_LAYOUT.recordLength);
  });

  it('refuses a line not of the layout, by its line number', async () => {
    const cases = [
      KENT_TOTAL.slice(0, 90), // short: an 80-character file of 2021 on has no FTE
      `${KENT_TOTAL} `,
      `${KENT_TOTAL.slice(0, 84)}       2x3`,
      `0810010010000X${KENT_TOTAL.slice(14)}`,
      `${KENT_TOTAL.slice(0, 17)}0A0${KENT_TOTAL.slice(20)}`,
    ];
    for (const line of cases) {
      await expect(readFteTotals(text([DE_STATE, line])), line).rejects.toThrow(
        new AspepLayoutError('data file line 2 is not of the layout'),
      );
    }
  });

  it('refuses a second total line for one government', async () => {
    await expect(readFteTotals(text([KENT_TOTAL, KENT_TOTAL]))).rejects.toThrow(
      new AspepLayoutError('data file line 2: a second total line'),
    );
  });
});

describe('readUnitIds', () => {
  it('reads the 2018 layout without a PID6 and the 2022 layout with one', async () => {
    const ids2018 = await readUnitIds(text(IDS_2018), { withPid6: false });
    expect([...ids2018.keys()]).toEqual(['08000000000000', '08100100100000', '08200100500000']);
    expect(ids2018.get('08100100100000')).toEqual({
      legacyId: '08100100100000',
      name: 'Kent',
      fipsState: '10',
      pid6: null,
    });
    const ids2022 = await readUnitIds(text(IDS_2022), { withPid6: true });
    expect(ids2022.get('08100100100000')?.pid6).toBe('124143');
    // The United States line is not a government of a state.
    expect(ids2022.has('00000000000000')).toBe(false);
  });

  it('refuses a line of the other layout, a missing PID6 and a repeated ID', async () => {
    await expect(readUnitIds(text(IDS_2022), { withPid6: false })).rejects.toThrow(
      new AspepLayoutError('ID file line 1 is not of the layout'),
    );
    await expect(readUnitIds(text(IDS_2018), { withPid6: true })).rejects.toThrow(
      new AspepLayoutError('ID file line 1 is not of the layout'),
    );
    const blankPid6 = `${idLine('08100100100000', 'Kent', '10')}       `;
    await expect(readUnitIds(text([blankPid6]), { withPid6: true })).rejects.toThrow(
      new AspepLayoutError('ID file line 1 has no unit ID'),
    );
    await expect(
      readUnitIds(text([IDS_2018[2] ?? '', IDS_2018[2] ?? '']), { withPid6: false }),
    ).rejects.toThrow(new AspepLayoutError('ID file line 2: a second line for its ID'));
  });
});

describe('joinEmployees', () => {
  const base = { sourceUrl: FTE_FILE.url, checkedAt: '2026-12-15T00:00:00.000Z' };

  async function inputs(ids2022: readonly string[] = IDS_2022) {
    return {
      totals: await readFteTotals(text([DE_STATE, KENT_TOTAL, DOVER_TOTAL])),
      ids2018: await readUnitIds(text(IDS_2018), { withPid6: false }),
      crosswalk: await readUnitIds(text(ids2022), { withPid6: true }),
      ...base,
    };
  }

  it('places the state government by FIPS and local ones by the crosswalk PID6', async () => {
    const table = joinEmployees(await inputs());
    expect(table.stateByFips.get('10')).toEqual(employees(28_376, DE_STATE));
    expect(table.byPid6.get('124143')).toEqual(employees(293, KENT_TOTAL));
    expect(table.byPid6.get('207645')?.fte).toBe(358);
    // The state government is never keyed by its PID6.
    expect(table.byPid6.has('227523')).toBe(false);
    expect(table).toMatchObject({ unlisted: 0, unjoined: 0, stateMismatch: 0, ambiguous: 0 });
  });

  it('leaves out a unit the crosswalk lacks, places elsewhere, or gives a shared PID6', async () => {
    const gone = joinEmployees(await inputs(IDS_2022.filter((line) => !line.includes('Dover'))));
    expect([...gone.byPid6.keys()]).toEqual(['124143']);
    expect(gone.unjoined).toBe(1);

    const moved = joinEmployees(
      await inputs([
        ...IDS_2022.filter((line) => !line.includes('Dover')),
        idLine('08200100500000', 'Dover', '24', '207645'),
      ]),
    );
    expect(moved.byPid6.has('207645')).toBe(false);
    expect(moved.stateMismatch).toBe(1);

    const shared = joinEmployees(
      await inputs([
        ...IDS_2022.filter((line) => !line.includes('Dover')),
        idLine('08200100500000', 'Dover', '10', '124143'),
      ]),
    );
    expect(shared.byPid6.size).toBe(0);
    expect(shared.ambiguous).toBe(2);
  });

  it('counts a total line whose ID the 2018 ID file lacks', async () => {
    const table = joinEmployees({
      ...(await inputs()),
      ids2018: await readUnitIds(text(IDS_2018.slice(0, 3)), { withPid6: false }),
    });
    expect(table.unlisted).toBe(1);
    expect(table.byPid6.has('207645')).toBe(false);
  });
});

describe('withEmployees', () => {
  it('sets the value, its year and its proof from the data line', () => {
    const row = withEmployees(countyRow('124143'), employees(293, KENT_TOTAL), NOW);
    expect(row.government_employees_fte).toBe(293);
    expect(row.government_employees_year).toBe(2018);
    expect(row.field_meta[EMPLOYEES_FIELD]).toEqual({
      source_url: FTE_FILE.url,
      quote: KENT_TOTAL,
      confidence: 'medium', // one source
      checked_at: '2026-12-15T00:00:00.000Z',
    });
  });

  it('keeps the place of an earlier proof among the others, and null clears all three', () => {
    const proof = {
      source_url: 'https://www.example.test/budget',
      quote: 'Total',
      confidence: 'medium' as const,
      checked_at: '2026-01-01T00:00:00.000Z',
    };
    const earlier = withEmployees(
      countyRow('124143', {
        budget_cents: 100,
        budget_year: 2022,
        field_meta: { budget_cents: proof },
      }),
      employees(250, KENT_TOTAL),
      NOW,
    );
    const withWebsite = { ...earlier, field_meta: { ...earlier.field_meta, website: proof } };
    const again = withEmployees(withWebsite, employees(293, KENT_TOTAL), NOW);
    expect(Object.keys(again.field_meta)).toEqual(['budget_cents', EMPLOYEES_FIELD, 'website']);
    expect(again.government_employees_fte).toBe(293);
    const cleared = withEmployees(again, null, NOW);
    expect(cleared.government_employees_fte).toBeNull();
    expect(cleared.government_employees_year).toBeNull();
    expect(Object.keys(cleared.field_meta)).toEqual(['budget_cents', 'website']);
    expect(cleared.budget_cents).toBe(100);
  });

  it('the bundle schema refuses a value without its year or proof, and a proof without a value', () => {
    const row = withEmployees(countyRow('124143'), employees(293, KENT_TOTAL), NOW);
    expect(BJurisdictionSchema.safeParse(row).success).toBe(true);
    expect(BJurisdictionSchema.safeParse({ ...row, government_employees_year: null }).success).toBe(
      false,
    );
    expect(BJurisdictionSchema.safeParse({ ...row, field_meta: {} }).success).toBe(false);
    expect(
      BJurisdictionSchema.safeParse({
        ...row,
        government_employees_fte: null,
        government_employees_year: null,
      }).success,
    ).toBe(false);
    expect(BJurisdictionSchema.safeParse({ ...row, government_employees_fte: -1 }).success).toBe(
      false,
    );
    // A row of an earlier revision has neither field and still parses.
    expect(BJurisdictionSchema.safeParse(countyRow('124143')).success).toBe(true);
  });
});

describe('attachEmployees', () => {
  async function table(): Promise<AspepInputs> {
    return {
      table: joinEmployees({
        totals: await readFteTotals(text([DE_STATE, KENT_TOTAL, DOVER_TOTAL])),
        ids2018: await readUnitIds(text(IDS_2018), { withPid6: false }),
        crosswalk: await readUnitIds(text(IDS_2022), { withPid6: true }),
        sourceUrl: FTE_FILE.url,
        checkedAt: '2026-12-15T00:00:00.000Z',
      }),
      used: [],
    };
  }

  it("sets the state's own row and its units by PID6, and only within the state", async () => {
    const coop = { ...countyRow('124143'), source_key: 'coop:1', kind: 'coop' as const };
    const rows = [stateRow(), countyRow('124143'), countyRow('999999'), coop];
    const delaware = attachEmployees(await table(), 'DE', rows, NOW);
    expect(delaware.rows.map((row) => row.government_employees_fte)).toEqual([
      28_376,
      293,
      null,
      null,
    ]);
    expect(delaware.withValue).toBe(2);
    // Another state's run finds no state government of its FIPS in the Delaware rows.
    const maryland = attachEmployees(
      await table(),
      'MD',
      [{ ...stateRow(), source_key: 'state:MD', state: 'MD' }],
      NOW,
    );
    expect(maryland.rows[0]?.government_employees_fte).toBeNull();
    expect(maryland.withValue).toBe(0);
  });

  it('with no table, every row is null and keeps its other proofs', () => {
    const proof = {
      source_url: 'https://www.example.test/budget',
      quote: 'Total',
      confidence: 'medium' as const,
      checked_at: '2026-01-01T00:00:00.000Z',
    };
    const earlier = withEmployees(
      countyRow('124143', {
        budget_cents: 100,
        budget_year: 2022,
        field_meta: { budget_cents: proof },
      }),
      employees(293, KENT_TOTAL),
      NOW,
    );
    const out = attachEmployees({ table: null, used: [] }, 'DE', [earlier], NOW);
    expect(out.withValue).toBe(0);
    expect(out.rows[0]).toMatchObject({
      government_employees_fte: null,
      government_employees_year: null,
      budget_cents: 100,
      field_meta: { budget_cents: proof },
    });
    expect(Object.keys(out.rows[0]?.field_meta ?? {})).toEqual(['budget_cents']);
  });
});

describe('readAspep', () => {
  it('downloads both zips once per run and joins them', async () => {
    const { ctx, fetcher } = scriptedRun((url) => {
      if (url === FTE_FILE.url) return zipAnswer(fteZip([DE_STATE, KENT_TOTAL, KENT_FINANCE]));
      if (url === CROSSWALK_FILE.url) return zipAnswer(crosswalkZip());
      return undefined;
    });
    const first = readAspep(ctx);
    expect(readAspep(ctx)).toBe(first);
    const inputs = await first;
    expect(inputs.table?.byPid6.get('124143')?.fte).toBe(293);
    expect(inputs.table?.stateByFips.get('10')?.fte).toBe(28_376);
    expect(inputs.table?.byPid6.get('124143')?.checkedAt).toBe('2026-11-26T00:00:00.000Z');
    expect(inputs.used).toEqual([
      ['aspep-2018', '2018'],
      ['aspep-2022', '2022'],
    ]);
    expect(fetcher.requests.map((request) => request.url)).toEqual([
      FTE_FILE.url,
      CROSSWALK_FILE.url,
    ]);
  });

  it('with either file missing, every value stays null', async () => {
    const none = scriptedRun(() => undefined);
    expect(await readAspep(none.ctx)).toEqual({ table: null, used: [] });
    const noCrosswalk = scriptedRun((url) =>
      url === FTE_FILE.url ? zipAnswer(fteZip([KENT_TOTAL])) : undefined,
    );
    expect(await readAspep(noCrosswalk.ctx)).toEqual({ table: null, used: [] });
  });

  it('an HTML page in place of a zip is never read', async () => {
    const { ctx } = scriptedRun((url) =>
      url === FTE_FILE.url
        ? { kind: 'body', contentType: 'text/html', body: '<html>Request Rejected</html>' }
        : zipAnswer(crosswalkZip()),
    );
    expect((await readAspep(ctx)).table).toBeNull();
  });

  it('a zip without its data file is refused', async () => {
    const { ctx } = scriptedRun((url) =>
      url === FTE_FILE.url
        ? zipAnswer(storedZip([{ name: '18empid.txt', data: Buffer.from(IDS_2018.join('\r\n')) }]))
        : zipAnswer(crosswalkZip()),
    );
    await expect(readAspep(ctx)).rejects.toThrow(
      new AspepLayoutError('the zip does not hold one data file'),
    );
  });
});
