import { describe, expect, it } from 'vitest';

import { toHex } from './digest';
import { pdfFileName } from './file-name';
import {
  FormFillValuesSchema,
  REMEMBER_CHUNK_CODE_POINTS,
  decodeRemembered,
  encodeRemembered,
} from './remember-codec';
import type { FormFillValues } from './types';

const EMPTY: FormFillValues = {
  name: null,
  address: null,
  office: null,
  district: null,
  election_date: null,
  party: null,
};

const OWNER = '01890000-0000-7000-8000-000000004001';

const encoder = new TextEncoder();

function jsonOf(values: FormFillValues): string {
  return JSON.stringify({
    owner: OWNER,
    name: values.name,
    address: values.address,
    office: values.office,
    district: values.district,
    election_date: values.election_date,
    party: values.party,
  });
}

function expectChunksFit(chunks: readonly string[]): void {
  for (const chunk of chunks) {
    expect(Array.from(chunk).length).toBeLessThanOrEqual(REMEMBER_CHUNK_CODE_POINTS);
    expect(encoder.encode(chunk).byteLength).toBeLessThanOrEqual(2000);
  }
}

describe('pdf helpers', () => {
  it('file names', () => {
    expect(pdfFileName('Declaration of Candidacy (Form 1)')).toBe(
      'Declaration-of-Candidacy-Form-1.pdf',
    );
    expect(pdfFileName('  Petition  -- Sheet ')).toBe('Petition-Sheet.pdf');
    expect(pdfFileName('Déclaration')).toBe('Dclaration.pdf');
    expect(pdfFileName('¿?')).toBe('form.pdf');
    expect(pdfFileName('')).toBe('form.pdf');
    expect(pdfFileName('\t\n ')).toBe('form.pdf');

    const eighty = 'Petition Sheet '.repeat(6).slice(0, 80);
    expect(eighty).toHaveLength(80);
    const name = pdfFileName(eighty);
    const stem = name.slice(0, -'.pdf'.length);
    expect(name.endsWith('.pdf')).toBe(true);
    expect(stem.length).toBeLessThanOrEqual(60);
    expect(stem.endsWith('-')).toBe(false);
    expect(stem).toMatch(/^[A-Za-z0-9-]+$/);
    // a cut that lands just after a space leaves no hyphen at the end
    const cutAtSpace = `${'a'.repeat(59)} ${'b'.repeat(20)}`;
    expect(pdfFileName(cutAtSpace)).toBe(`${'a'.repeat(59)}.pdf`);
  });

  it('hex', () => {
    expect(toHex(new Uint8Array([0, 15, 255]).buffer)).toBe('000fff');
    expect(toHex(new ArrayBuffer(0))).toBe('');
  });

  it('chunks of ASCII', () => {
    const values: FormFillValues = { ...EMPTY, address: 'a'.repeat(1700) };
    const chunks = encodeRemembered({ owner: OWNER, values });
    expect(chunks).not.toBeNull();
    if (chunks === null) return;
    expect(chunks.length).toBeGreaterThan(1);
    expectChunksFit(chunks);
    expect(chunks.join('')).toBe(jsonOf(values));
    expect(decodeRemembered(chunks)).toEqual({ owner: OWNER, values });
  });

  it('chunks never cut a surrogate pair', () => {
    const emoji = '\u{1F5F3}'; // outside the basic plane: two UTF-16 units, four UTF-8 bytes
    const values: FormFillValues = { ...EMPTY, name: emoji.repeat(600) };
    const chunks = encodeRemembered({ owner: OWNER, values });
    expect(chunks).not.toBeNull();
    if (chunks === null) return;
    expectChunksFit(chunks);
    for (const chunk of chunks) {
      const first = chunk.charCodeAt(0);
      const last = chunk.charCodeAt(chunk.length - 1);
      expect(first >= 0xdc00 && first <= 0xdfff).toBe(false);
      expect(last >= 0xd800 && last <= 0xdbff).toBe(false);
    }
    expect(decodeRemembered(chunks)).toEqual({ owner: OWNER, values });
  });

  it('too much to remember', () => {
    const base = jsonOf({ ...EMPTY, address: '' });
    const fill = 50_001 - Array.from(base).length;
    const values: FormFillValues = { ...EMPTY, address: 'a'.repeat(fill) };
    expect(Array.from(jsonOf(values))).toHaveLength(50_001);
    expect(encodeRemembered({ owner: OWNER, values })).toBeNull();

    // exactly 100 chunks still fit
    const most: FormFillValues = { ...EMPTY, address: 'a'.repeat(fill - 1) };
    expect(encodeRemembered({ owner: OWNER, values: most })).toHaveLength(100);
  });

  it('the remembered schema', () => {
    expect(
      FormFillValuesSchema.safeParse({
        name: 'Fixture Runner',
        address: null,
        office: 'Fixture office',
        district: null,
        election_date: '2027-11-02',
        party: null,
      }).success,
    ).toBe(true);
    expect(FormFillValuesSchema.safeParse(EMPTY).success).toBe(true);
    expect(FormFillValuesSchema.safeParse({ ...EMPTY, extra: 'x' }).success).toBe(false);
    const { party: _party, ...missing } = EMPTY;
    expect(FormFillValuesSchema.safeParse(missing).success).toBe(false);
    expect(FormFillValuesSchema.safeParse({ ...EMPTY, name: 12 }).success).toBe(false);
    expect(FormFillValuesSchema.safeParse({ ...EMPTY, name: 'a'.repeat(50_001) }).success).toBe(
      false,
    );
    expect(decodeRemembered(['{"name":'])).toBeNull();
    expect(decodeRemembered([JSON.stringify({ owner: OWNER, ...EMPTY, extra: null })])).toBeNull();
    // details of an earlier version name nobody, so they are nobody's
    expect(decodeRemembered([JSON.stringify(EMPTY)])).toBeNull();
    expect(decodeRemembered([JSON.stringify({ owner: 'x', ...EMPTY })])).toBeNull();
  });
});
