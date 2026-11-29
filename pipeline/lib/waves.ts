// The build waves of the remaining states, computed from data/wave-dates.yaml (D-381). Pure: no
// request, no bucket, no environment and no clock.
import { STATE_CODES } from '@citizenrun/shared';
import type { WaveDateRow } from './data-files.ts';

/** The pilot states finished before this register (D-080). Texas stays for the office types D-080 left out (D-415). */
export const WAVE_EXCLUDED_STATES = ['LA', 'NC', 'VA', 'WA'] as const;
/** Codes of STATE_CODES that are territories, which are not loaded at launch. */
export const TERRITORY_CODES = ['AS', 'GU', 'MP', 'PR', 'VI'] as const;
/** D-381: wave 1, in this order. */
export const WAVE_ONE = ['IL', 'CA', 'OH'] as const;
/** D-381: wave 2 starts with these, in this order. */
export const WAVE_TWO_LEAD = ['NE', 'MN'] as const;
/** D-381: the rest of wave 2 is every window that opens from the first to the last of these days. */
export const WAVE_TWO_FIRST_DAY = '2028-01-01';
export const WAVE_TWO_LAST_DAY = '2028-03-31';

export type WaveMember = {
  readonly state: string; // postal code
  readonly opens: string | null; // first_2028_window_opens; null when the state has no row
  readonly basis: WaveDateRow['basis'] | null; // null when the state has no row
  readonly placedBy: 'fixed' | 'date'; // fixed: WAVE_ONE or WAVE_TWO_LEAD
};
export type WavePlan = {
  readonly waves: readonly [
    readonly WaveMember[],
    readonly WaveMember[],
    readonly WaveMember[],
    readonly WaveMember[],
    readonly WaveMember[],
  ];
  readonly notPlaced: readonly string[]; // jurisdictions with no row that no fixed rule places, postal-code order
};

/** Texas is in the register only for the office types D-080 left to these waves (P8-71). */
const TEXAS = 'TX';

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

const EXCLUDED: ReadonlySet<string> = new Set<string>([
  ...TERRITORY_CODES,
  ...WAVE_EXCLUDED_STATES,
]);
const FIXED: ReadonlySet<string> = new Set<string>([...WAVE_ONE, ...WAVE_TWO_LEAD]);
const JURISDICTIONS: readonly string[] = Object.freeze(
  STATE_CODES.filter((code) => !EXCLUDED.has(code)).sort(compareText),
);

/** STATE_CODES minus TERRITORY_CODES minus WAVE_EXCLUDED_STATES, sorted by postal code: 47 codes, DC and TX included. */
export function waveJurisdictions(): readonly string[] {
  return JURISDICTIONS;
}

/** Sizes of waves 3, 4 and 5 for n states: as equal as possible, the earlier waves taking the remainder (D-381). */
export function splitSizes(n: number): readonly [number, number, number] {
  const base = Math.floor(n / 3);
  const r = n % 3;
  return [base + (r >= 1 ? 1 : 0), base + (r >= 2 ? 1 : 0), base];
}

/** The five waves and the jurisdictions no rule places; throws `wave_dates_invalid` on a row outside the register's states or a repeated state. */
export function computeWaves(rows: readonly WaveDateRow[]): WavePlan {
  const jurisdictions = new Set(waveJurisdictions());
  const byState = new Map<string, WaveDateRow>();
  for (const row of rows) {
    if (!jurisdictions.has(row.state) || byState.has(row.state)) {
      throw new Error(`wave_dates_invalid: ${row.state}`);
    }
    byState.set(row.state, row);
  }
  const member = (state: string, placedBy: WaveMember['placedBy']): WaveMember => {
    const row = byState.get(state);
    return {
      state,
      opens: row?.first_2028_window_opens ?? null,
      basis: row?.basis ?? null,
      placedBy,
    };
  };

  const waveOne = WAVE_ONE.map((state) => member(state, 'fixed'));
  const waveTwo = WAVE_TWO_LEAD.map((state) => member(state, 'fixed'));
  // Dates are YYYY-MM-DD strings, which sort as dates with no time zone involved.
  const rest = rows
    .filter((row) => !FIXED.has(row.state))
    .sort(
      (a, b) =>
        compareText(a.first_2028_window_opens, b.first_2028_window_opens) ||
        compareText(a.state, b.state),
    );
  const late: WaveMember[] = [];
  for (const row of rest) {
    const opens = row.first_2028_window_opens;
    if (opens >= WAVE_TWO_FIRST_DAY && opens <= WAVE_TWO_LAST_DAY) {
      waveTwo.push(member(row.state, 'date'));
    } else {
      // A window that opens before 2028 sorts first and so leads wave 3 (D-381 as changed).
      late.push(member(row.state, 'date'));
    }
  }
  const [a, b] = splitSizes(late.length);
  const notPlaced = waveJurisdictions().filter((state) => !byState.has(state) && !FIXED.has(state));
  return {
    waves: [waveOne, waveTwo, late.slice(0, a), late.slice(a, a + b), late.slice(a + b)],
    notPlaced,
  };
}

function memberLine(member: WaveMember): string {
  const parts = [
    member.state,
    member.opens ?? 'no date',
    member.basis ?? 'no basis',
    member.placedBy,
    ...(member.state === TEXAS ? ['remaining office types'] : []),
  ];
  return `  ${parts.join('  ')}\n`;
}

/** The plan as `pnpm pipeline waves` prints it: a header line per wave, one line per member, then `Not placed`. */
export function formatWaves(plan: WavePlan): string {
  let out = '';
  plan.waves.forEach((wave, i) => {
    out += `Wave ${String(i + 1)} (${String(wave.length)})\n`;
    for (const member of wave) {
      out += memberLine(member);
    }
  });
  out += `Not placed (${String(plan.notPlaced.length)})\n`;
  for (const state of plan.notPlaced) {
    out += `  ${state}\n`;
  }
  return out;
}

/** The plan as `pnpm pipeline waves --json` prints it. */
export function wavesJson(plan: WavePlan): string {
  return `${JSON.stringify({ waves: plan.waves, notPlaced: plan.notPlaced }, null, 2)}\n`;
}

export type WavesIo = {
  readonly rows: readonly WaveDateRow[];
  readonly json: boolean;
  readonly print: (text: string) => void;
};

/** Computes the plan from `io.rows`, prints it once as text or JSON, and returns the exit code 0. */
export function runWaves(io: WavesIo): number {
  const plan = computeWaves(io.rows);
  io.print(io.json ? wavesJson(plan) : formatWaves(plan));
  return 0;
}
