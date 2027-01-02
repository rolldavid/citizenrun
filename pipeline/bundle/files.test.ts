import { gunzipSync } from 'node:zlib';
import { BJurisdictionSchema, BOfficeSchema } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { BundleRowInvalid, encodeFile, encodeFileAsync } from './files.ts';
import { jurisdiction, office, proof } from './testing/rows.ts';

function lines(bytes: Uint8Array): string[] {
  return gunzipSync(bytes).toString('utf8').split('\n');
}

describe('encodeFile', () => {
  it('sorts rows given in reverse order by source_key in byte order', () => {
    const rows = [jurisdiction('census:a'), jurisdiction('census:B'), jurisdiction('census:A')];
    const out = encodeFile(rows, BJurisdictionSchema, 'jurisdictions');
    const keys = lines(out.bytes)
      .filter((line) => line !== '')
      .map((line) => (JSON.parse(line) as { source_key: string }).source_key);
    // Byte order: upper case before lower case, unlike locale order.
    expect(keys).toEqual(['census:A', 'census:B', 'census:a']);
    expect(out.rows).toBe(3);
  });

  it("writes keys in the schema's order and field_meta keys sorted, one line per row ending \\n", () => {
    const row = office('zz-office', {
      record_activity: null,
      seats_known: null,
      pay_min_cents: null,
      pay_min_period: null,
      pay_min_annual_cents: null,
      pay_annual_cents: 100,
      where_to_file: 'Fixture Office of Elections',
      field_meta: { where_to_file: proof(), pay_annual_cents: proof({ rule_citation: 'Code 1' }) },
    });
    const shuffled = Object.fromEntries(Object.entries(row).reverse()) as typeof row;
    const text = gunzipSync(encodeFile([shuffled], BOfficeSchema).bytes).toString('utf8');
    expect(text.endsWith('}\n')).toBe(true);
    expect(text.split('\n')).toHaveLength(2);
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const expectedKeys = Object.keys(BOfficeSchema.shape).filter((key) => key in parsed);
    expect(Object.keys(parsed)).toEqual(expectedKeys);
    const meta = parsed['field_meta'] as Record<string, Record<string, unknown>>;
    expect(Object.keys(meta)).toEqual(['pay_annual_cents', 'where_to_file']);
    expect(Object.keys(meta['pay_annual_cents'] ?? {})).toEqual([
      'source_url',
      'quote',
      'confidence',
      'checked_at',
      'rule_citation',
    ]);
    expect(text).not.toMatch(/": /);
  });

  it('writes a gzip header with mtime 0, the maximum compression flag and the fixed OS byte', () => {
    const { bytes } = encodeFile([jurisdiction('census:1')], BJurisdictionSchema);
    expect([...bytes.slice(0, 4)]).toEqual([0x1f, 0x8b, 0x08, 0x00]);
    expect([...bytes.slice(4, 10)]).toEqual([0x00, 0x00, 0x00, 0x00, 0x02, 0x03]);
  });

  it('gives equal bytes and hashes for two encodes of the same rows', () => {
    const rows = [jurisdiction('census:2'), jurisdiction('census:1')];
    const a = encodeFile(rows, BJurisdictionSchema);
    const b = encodeFile([...rows].reverse(), BJurisdictionSchema);
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(true);
    expect(a.sha256).toBe(b.sha256);
  });

  it('writes an empty file for no rows', () => {
    const out = encodeFile([], BJurisdictionSchema);
    expect(out.rows).toBe(0);
    expect(gunzipSync(out.bytes).toString('utf8')).toBe('');
  });

  it('throws BundleRowInvalid with the file and key for a row that fails its schema', () => {
    const bad = office('zz-bad', { seats: 0 });
    expect(() => encodeFile([bad], BOfficeSchema, 'offices')).toThrow(BundleRowInvalid);
    try {
      encodeFile([bad], BOfficeSchema, 'offices');
    } catch (error) {
      expect(error).toMatchObject({ file: 'offices', key: 'zz-bad' });
    }
  });

  it('encodeFileAsync streams multi-batch files byte-identically to encodeFile', async () => {
    const rows = Array.from({ length: 1500 }, (_, i) =>
      jurisdiction(`census:${String(1500 - i).padStart(4, '0')}`),
    );
    const sync = encodeFile(rows, BJurisdictionSchema, 'jurisdictions');
    const streamed = await encodeFileAsync(rows, BJurisdictionSchema, 'jurisdictions');
    expect(streamed.rows).toBe(sync.rows);
    expect(streamed.sha256).toBe(sync.sha256);
    expect(Buffer.from(streamed.bytes).equals(Buffer.from(sync.bytes))).toBe(true);
  });

  it('encodeFileAsync handles empty input and rejects invalid rows', async () => {
    const empty = await encodeFileAsync([], BJurisdictionSchema);
    expect(empty.rows).toBe(0);
    expect(gunzipSync(empty.bytes).toString('utf8')).toBe('');
    await expect(
      encodeFileAsync([office('zz-bad', { seats: 0 })], BOfficeSchema, 'offices'),
    ).rejects.toThrow(BundleRowInvalid);
  });

  it('orders supplementary Unicode source_keys identically to UTF-8 byte order', async () => {
    const rows = [
      jurisdiction('census:\u{1f3db}'),
      jurisdiction('census:\ue000'),
      jurisdiction('census:é'),
      jurisdiction('census:Z'),
    ];
    const sync = encodeFile(rows, BJurisdictionSchema, 'jurisdictions');
    const streamed = await encodeFileAsync(rows, BJurisdictionSchema, 'jurisdictions');
    expect(streamed.sha256).toBe(sync.sha256);
    const keys = lines(streamed.bytes)
      .filter((line) => line !== '')
      .map((line) => (JSON.parse(line) as { source_key: string }).source_key);
    // UTF-8 byte order: 'Z' (0x5a) < 'é' (0xc3) < U+E000 (0xee) < U+1F3DB (0xf0).
    expect(keys).toEqual(['census:Z', 'census:é', 'census:\ue000', 'census:\u{1f3db}']);
  });

  it('encodeFileAsync skips invalid rows inline via onInvalidRow and matches encodeFile on valid rows', async () => {
    const goodA = office('zz-a');
    const goodB = office('zz-b');
    const badSeats = office('zz-bad', { seats: 0 });
    const missingKey = { ...office('zz-no-key'), source_key: 123 as unknown as string };
    const held: string[] = [];
    const streamed = await encodeFileAsync(
      [goodB, badSeats, missingKey, goodA],
      BOfficeSchema,
      'offices',
      {
        onInvalidRow: (row) => {
          const key = (row as { source_key?: unknown }).source_key;
          held.push(typeof key === 'string' ? key : '(no key)');
        },
      },
    );
    const baseline = encodeFile([goodA, goodB], BOfficeSchema, 'offices');
    expect(held.sort()).toEqual(['(no key)', 'zz-bad']);
    expect(streamed.rows).toBe(2);
    expect(streamed.sha256).toBe(baseline.sha256);
    expect(Buffer.from(streamed.bytes).equals(Buffer.from(baseline.bytes))).toBe(true);
  });
});
