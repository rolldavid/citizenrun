// What a pay register reader gives PIPE-pay: its editions and its records. A record has no name
// field: a person's name, employee id or department is never read into one (D-084, D-116).
import type { RunContext } from '../lib/runner.ts';
import type { TitleMapRow } from './group.ts';
import type { UnitIndex, UnitKind } from './units.ts';

/** A rate the register states for a position: what the office pays, not what was paid. */
export type RegisterRate = {
  readonly kind: 'salary' | 'stipend' | 'per_meeting';
  readonly amount_cents: number;
  readonly period: 'year' | 'month' | 'meeting' | 'day';
};

/** The unit a record belongs to: its Census PID6, its two-letter state code, or its name, county and kind (ruling R1). */
export type RegisterUnit =
  | { readonly pid6: string }
  | { readonly state: string }
  | { readonly name: string; readonly county: string; readonly kind: UnitKind };

/** One row of a register: one position of one unit in one year. */
export type RegisterRecord = {
  readonly year: number;
  readonly unit: RegisterUnit;
  readonly position: string;
  /** The reader verified the calendar year and a numeric annual pay field,
   * including an explicit zero that gives no publishable rate. */
  readonly annual_observed?: boolean;
  readonly rate: RegisterRate | null;
  /** The amount reported paid in the year, when the register reports amounts paid. */
  readonly paid_cents: number | null;
  /** The employer's health contribution for the position in the year. */
  readonly health_cents: number | null;
  /** The employer's retirement contribution for the position in the year. */
  readonly retirement_cents: number | null;
  readonly source_url: string;
};

/** A stored edition of a register, as the stage's `_meta.json` records it. */
export type RegisterEdition = {
  readonly edition: string;
  readonly downloaded_on: string;
  readonly source_url: string;
};

export type PayRegister = {
  /** The register's data/sources.yaml id. */
  readonly id: string;
  /** The states whose units the register covers. */
  readonly states: readonly string[];
  /** A conditional request of the register's files through the fetcher; null when it stores none. */
  fetch(ctx: RunContext): Promise<RegisterEdition | null>;
  /** The records of the state from the newest stored edition. */
  rows(ctx: RunContext, state: string, units: UnitIndex): AsyncIterable<RegisterRecord>;
  /**
   * The register's own title map, when its positions are listed with it (PIPE-pay step 3); a
   * register without one is mapped by `data/pay/title-maps/<id>.yaml`.
   */
  titleMap?(): Promise<readonly TitleMapRow[]>;
};

/** An iterable that gives no record: the rows of a register with no reader yet. */
export function noRecords(): AsyncIterable<RegisterRecord> {
  return {
    [Symbol.asyncIterator]: () => ({
      next: () => Promise.resolve({ done: true as const, value: undefined }),
    }),
  };
}
