// PIPE-pay steps 3 and 4: a register's records mapped to offices by its title map and grouped per
// year, unit and office into one pay row each. A stated rate is the pay when every row of the group
// states it; amounts paid are the pay only when they agree (ruling R2); otherwise no pay.
import { PayRegisterRowSchema } from './schema.ts';
import type { PayRegisterRow } from './schema.ts';
import type { RegisterRate, RegisterRecord } from './register.ts';
import { normalizePosition } from './units.ts';

/** A record whose unit has been joined: its `census:<PID6>` key in place of the unit. */
export type MatchedRecord = Omit<RegisterRecord, 'unit'> & { readonly jurisdiction_key: string };

/** One row of a title map: a register position and the office it names. */
export type TitleMapRow = {
  readonly position: string;
  readonly office_type_id: string;
  readonly title_contains: string | null;
};

/** The key of one unit, office and year, for the previous-year comparison of the paid rule. */
export function payGroupKey(
  jurisdictionKey: string,
  officeTypeId: string,
  titleContains: string | null,
  year: number,
): string {
  return `${jurisdictionKey}|${officeTypeId}|${titleContains ?? ''}|${String(year)}`;
}

/** An amount in cents as the quote writes it: `$7,200` or `$7,200.50`. */
export function dollars(cents: number): string {
  const whole = Math.floor(cents / 100).toLocaleString('en-US');
  const rest = cents % 100;
  return rest === 0 ? `$${whole}` : `$${whole}.${String(rest).padStart(2, '0')}`;
}

type Group = {
  readonly map: TitleMapRow;
  readonly jurisdictionKey: string;
  readonly year: number;
  readonly records: MatchedRecord[];
};

function byteOrder(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function sameRate(a: RegisterRate, b: RegisterRate): boolean {
  return a.kind === b.kind && a.amount_cents === b.amount_cents && a.period === b.period;
}

/** The one amount every record of a group reports paid, or null when they differ or one has none. */
function agreedPaid(records: readonly MatchedRecord[]): number | null {
  const first = records[0]?.paid_cents ?? null;
  if (first === null) {
    return null;
  }
  return records.every((record) => record.paid_cents === first) ? first : null;
}

/** True above 0 on every record, false at 0 on every record, else null (none or mixed). */
function contribution(values: readonly (number | null)[]): boolean | null {
  if (values.length === 0 || values.some((value) => value === null)) {
    return null;
  }
  if (values.every((value) => value !== null && value > 0)) {
    return true;
  }
  if (values.every((value) => value === 0)) {
    return false;
  }
  return null;
}

type GroupPay =
  | { readonly kind: 'pay'; readonly pay: RegisterRate; readonly quote: string }
  | { readonly kind: 'varies' }
  | { readonly kind: 'none' };

function groupPay(
  group: Group,
  position: string,
  previous: (year: number) => number | null,
): GroupPay {
  const { records, year } = group;
  const rates = records.map((record) => record.rate);
  if (rates.every((rate) => rate !== null)) {
    const [first, ...rest] = rates;
    if (first === undefined) {
      return { kind: 'none' };
    }
    if (rest.some((rate) => !sameRate(rate, first))) {
      return { kind: 'varies' };
    }
    return {
      kind: 'pay',
      pay: { kind: first.kind, amount_cents: first.amount_cents, period: first.period },
      quote: `${position}, ${String(year)}: rate ${dollars(first.amount_cents)} per ${first.period}`,
    };
  }
  if (rates.some((rate) => rate !== null)) {
    // Some rows state a rate and some do not: the group states no one pay.
    return { kind: 'varies' };
  }
  if (records.every((record) => record.paid_cents === null)) {
    return { kind: 'none' };
  }
  const paid = agreedPaid(records);
  if (paid === null) {
    return { kind: 'varies' };
  }
  if (records.length < 2 && previous(year - 1) !== paid) {
    return { kind: 'varies' };
  }
  return {
    kind: 'pay',
    pay: { kind: 'salary', amount_cents: paid, period: 'year' },
    quote: `${position}, ${String(year)}: ${dollars(paid)} reported`,
  };
}

function bump(counts: Record<string, number>, name: string, by = 1): void {
  counts[name] = (counts[name] ?? 0) + by;
}

/**
 * PIPE-pay steps 3 and 4 for one register. A record whose position no title map row names is
 * skipped and counted `positions_unmapped:<register>`; a group whose rows state no one pay is
 * counted `pay_varies:<register>` and gives no pay. A single paid row is the pay only when it equals
 * the same unit and office's amount of the year before: from the register's own records of that
 * year when they agree, else from `previousYear` (keyed by `payGroupKey`). A group with neither pay
 * nor both benefits is omitted unless its verified annual observations supersede an older
 * amount in this read. Rows are sorted by unit, office, title fragment and year.
 */
export function groupRegister(
  records: readonly MatchedRecord[],
  titleMap: readonly TitleMapRow[],
  previousYear: ReadonlyMap<string, number>,
  opts: { readonly register: string; readonly checkedAt: string },
): { rows: PayRegisterRow[]; counts: Record<string, number> } {
  const counts: Record<string, number> = {
    [`positions_unmapped:${opts.register}`]: 0,
    [`pay_varies:${opts.register}`]: 0,
    [`register_rows:${opts.register}`]: 0,
  };
  const maps = new Map<string, TitleMapRow>();
  for (const row of titleMap) {
    const position = normalizePosition(row.position);
    if (!maps.has(position)) {
      maps.set(position, row);
    }
  }
  const groups = new Map<string, Group>();
  for (const record of records) {
    const map = maps.get(normalizePosition(record.position));
    if (map === undefined) {
      bump(counts, `positions_unmapped:${opts.register}`);
      continue;
    }
    const key = payGroupKey(
      record.jurisdiction_key,
      map.office_type_id,
      map.title_contains,
      record.year,
    );
    const group = groups.get(key);
    if (group === undefined) {
      groups.set(key, {
        map,
        jurisdictionKey: record.jurisdiction_key,
        year: record.year,
        records: [record],
      });
    } else {
      group.records.push(record);
    }
  }

  const rows: PayRegisterRow[] = [];
  const keys = [...groups.keys()].sort(byteOrder);
  // A prior run or an absent row does not establish coverage. Only a
  // successfully read group for the same unit, type and title can supersede
  // a rate. The fixed-width year sorts last in payGroupKey.
  const lastAnnual = new Map<string, { year: number; count: number; positions: Set<string> }>();
  for (const key of keys) {
    const group = groups.get(key);
    if (group === undefined) continue;
    const sorted = [...group.records].sort(
      (a, b) => byteOrder(a.source_url, b.source_url) || byteOrder(a.position, b.position),
    );
    const position = sorted[0]?.position ?? group.map.position;
    const previous = (year: number): number | null => {
      const earlier = groups.get(
        payGroupKey(
          group.jurisdictionKey,
          group.map.office_type_id,
          group.map.title_contains,
          year,
        ),
      );
      if (earlier !== undefined) {
        return agreedPaid(earlier.records);
      }
      return (
        previousYear.get(
          payGroupKey(
            group.jurisdictionKey,
            group.map.office_type_id,
            group.map.title_contains,
            year,
          ),
        ) ?? null
      );
    };
    const pay = groupPay({ ...group, records: sorted }, position, previous);
    if (pay.kind === 'varies') {
      bump(counts, `pay_varies:${opts.register}`);
    }
    const health = contribution(sorted.map((record) => record.health_cents));
    const retirement = contribution(sorted.map((record) => record.retirement_cents));
    const benefits = health !== null && retirement !== null ? { health, retirement } : null;
    const scope = payGroupKey(
      group.jurisdictionKey,
      group.map.office_type_id,
      group.map.title_contains,
      0,
    );
    if (pay.kind === 'pay') {
      if (
        pay.pay.period === 'year' &&
        pay.pay.kind === 'salary' &&
        sorted.every((r) => r.annual_observed === true)
      ) {
        lastAnnual.set(scope, {
          year: group.year,
          count: sorted.length,
          positions: new Set(sorted.map((r) => normalizePosition(r.position))),
        });
      } else lastAnnual.delete(scope);
    } else if (benefits === null) {
      const prior = lastAnnual.get(scope);
      if (
        !prior ||
        prior.year >= group.year ||
        prior.count > sorted.length ||
        group.year > Number(opts.checkedAt.slice(0, 4)) ||
        !sorted.every(
          (r) => r.annual_observed === true && prior.positions.has(normalizePosition(r.position)),
        ) ||
        new Set(sorted.map((r) => normalizePosition(r.position))).size !== prior.positions.size
      )
        continue;
      bump(counts, 'register_no_current_rate:' + opts.register);
    }
    rows.push(
      PayRegisterRowSchema.parse({
        register: opts.register,
        year: group.year,
        jurisdiction_key: group.jurisdictionKey,
        office_type_id: group.map.office_type_id,
        title_contains: group.map.title_contains,
        position,
        rows_reported: sorted.length,
        pay: pay.kind === 'pay' ? pay.pay : null,
        benefits,
        source_url: sorted[0]?.source_url,
        quote:
          pay.kind === 'pay'
            ? pay.quote
            : benefits !== null
              ? `${position}, ${String(group.year)}: employer health and retirement contributions reported`
              : `${position}, ${String(group.year)}: no single annual pay rate established`,
        checked_at: opts.checkedAt,
      }),
    );
  }
  bump(counts, `register_rows:${opts.register}`, rows.length);
  return { rows, counts };
}
