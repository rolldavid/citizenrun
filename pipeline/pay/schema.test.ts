import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { StatutePayFileSchema } from './data-files.ts';
import { PayRegisterRowSchema, StatutePageRowSchema, StatutePayRowSchema } from './schema.ts';

const ROW = {
  register: 'zz-register',
  year: 2025,
  jurisdiction_key: 'census:990002',
  office_type_id: 'city-council',
  title_contains: null,
  position: 'Council Member',
  rows_reported: 3,
  pay: { kind: 'salary', amount_cents: 60_000, period: 'month' },
  benefits: { health: true, retirement: false },
  source_url: 'https://example.test/zz/register/2025.csv',
  quote: 'Council Member, 2025: rate $600 per month',
  checked_at: '2026-12-06T12:00:00.000Z',
};

async function zzEntries() {
  const text = await readFile(
    join(import.meta.dirname, '__fixtures__', 'statutes', 'zz.yaml'),
    'utf8',
  );
  return StatutePayFileSchema.parse(parse(text)).entries;
}

describe('PayRegisterRowSchema', () => {
  it('reads a register row', () => {
    expect(PayRegisterRowSchema.parse(ROW)).toEqual(ROW);
  });

  it('has no place for a name, an employee id or a department', () => {
    for (const extra of [{ name: 'Fixture Person' }, { employee_id: '1' }, { department: 'x' }]) {
      expect(PayRegisterRowSchema.safeParse({ ...ROW, ...extra }).success).toBe(false);
    }
  });

  it('accepts a state key and refuses an invalid unit key, an http source and a pay of kind none', () => {
    expect(PayRegisterRowSchema.safeParse({ ...ROW, jurisdiction_key: 'state:ZZ' }).success).toBe(
      true,
    );
    expect(PayRegisterRowSchema.safeParse({ ...ROW, jurisdiction_key: 'county:99' }).success).toBe(
      false,
    );
    expect(
      PayRegisterRowSchema.safeParse({ ...ROW, source_url: 'http://example.test/x' }).success,
    ).toBe(false);
    expect(
      PayRegisterRowSchema.safeParse({ ...ROW, pay: { ...ROW.pay, kind: 'none' } }).success,
    ).toBe(false);
  });
});

describe('StatutePayRowSchema', () => {
  it('extends a statute entry with its state and a mark per cited part', async () => {
    const [entry] = await zzEntries();
    const row = {
      ...entry,
      state: 'ZZ',
      grounded: {
        pay: { grounded: true, checked_at: '2026-12-06T12:00:00.000Z', reason: 'grounded' },
        full_time: {
          grounded: false,
          checked_at: '2026-12-06T12:00:00.000Z',
          reason: 'unreachable',
        },
      },
    };
    expect(StatutePayRowSchema.parse(row)).toEqual(row);
    expect(
      StatutePayRowSchema.safeParse({ ...row, grounded: { salary: row.grounded.pay } }).success,
    ).toBe(false);
    expect(StatutePayRowSchema.safeParse({ ...row, state: 'zz' }).success).toBe(false);
  });

  it('keeps the entry rule that a maximum is never beside unpaid service', async () => {
    const entries = await zzEntries();
    const unpaid = entries.find((entry) => entry.pay?.kind === 'none');
    const maximum = entries.find((entry) => entry.pay_max !== null)?.pay_max;
    expect(unpaid).toBeDefined();
    expect(
      StatutePayRowSchema.safeParse({ ...unpaid, pay_max: maximum, state: 'ZZ', grounded: {} })
        .success,
    ).toBe(false);
  });
});

describe('StatutePageRowSchema', () => {
  it('holds a page’s validators and text hash, never its text', () => {
    const page = {
      url: 'https://example.test/zz/pay-code',
      etag: '"v1"',
      last_modified: null,
      text_sha256: 'a'.repeat(64),
      checked_at: '2026-12-06T12:00:00.000Z',
    };
    expect(StatutePageRowSchema.parse(page)).toEqual(page);
    expect(StatutePageRowSchema.safeParse({ ...page, text: 'x' }).success).toBe(false);
  });
});
