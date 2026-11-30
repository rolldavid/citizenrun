import { createHash } from 'node:crypto';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { repoRoot } from '../../lib/paths.ts';
import { ACCEPTED_VERSIONS } from './header.ts';
import { KEPT_FIELDS, RECORD_TYPES } from './kept-fields.ts';
import type { FecLineType } from './kept-fields.ts';
import {
  FEC_MAPPING_DIR,
  FecMappingInvalid,
  fieldsFor,
  loadFecMapping,
  parseFecMapping,
} from './mapping.ts';

const temps: string[] = [];
afterEach(() => {
  for (const dir of temps.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function copyOfMapping(): string {
  const root = mkdtempSync(join(tmpdir(), 'fec-mapping-'));
  temps.push(root);
  cpSync(join(repoRoot(), FEC_MAPPING_DIR), join(root, FEC_MAPPING_DIR), { recursive: true });
  return root;
}

describe('the fecfile mapping', () => {
  it('the committed mapping parses and its hash matches source.json', () => {
    const dir = join(repoRoot(), FEC_MAPPING_DIR);
    const source = JSON.parse(readFileSync(join(dir, 'source.json'), 'utf8')) as Record<
      string,
      string
    >;
    expect(source['project']).toBe('fecfile');
    expect(source['licence']).toBe('Apache-2.0');
    expect(source['url']).toContain(source['version']);
    expect(
      createHash('sha256')
        .update(readFileSync(join(dir, 'mapping.json')))
        .digest('hex'),
    ).toBe(source['sha256']);
    expect(readFileSync(join(dir, 'LICENSE'), 'utf8')).toContain('Apache License');
    expect(loadFecMapping(repoRoot()).forms.length).toBeGreaterThan(50);
  });

  it('a changed byte fails the hash', () => {
    const root = copyOfMapping();
    const path = join(root, FEC_MAPPING_DIR, 'mapping.json');
    const bytes = readFileSync(path);
    bytes[bytes.length - 2] = bytes[bytes.length - 2] === 0x20 ? 0x09 : 0x20;
    writeFileSync(path, bytes);
    expect(() => loadFecMapping(root)).toThrow(FecMappingInvalid);
  });

  it('a file of another shape is refused', () => {
    expect(() => parseFecMapping({ '^sb': ['form_type'] })).toThrow(FecMappingInvalid);
    expect(() => parseFecMapping({ '^sb': { '(': ['form_type'] } })).toThrow(FecMappingInvalid);
  });

  it('fieldsFor finds the SB field list for 8.5 and for 8.1', () => {
    const mapping = loadFecMapping(repoRoot());
    for (const version of ['8.5', '8.1']) {
      const fields = fieldsFor(mapping, 'SB23', version);
      expect(fields?.[0]).toBe('form_type');
      expect(fields).toContain('beneficiary_committee_fec_id');
      expect(fields).toContain('memo_text_description');
    }
    expect(fieldsFor(mapping, 'sb23', '8.5')).toEqual(fieldsFor(mapping, 'SB23', '8.5'));
    expect(fieldsFor(mapping, 'SB23', '9.9')).toBeNull();
    expect(fieldsFor(mapping, 'ZZ99', '8.5')).toBeNull();
    // fecfile matches from the start of the value only.
    expect(fieldsFor(mapping, 'XSB23', '8.5')).toBeNull();
  });

  it('every kept field is named for every accepted version', () => {
    const mapping = loadFecMapping(repoRoot());
    for (const [type, codes] of Object.entries(RECORD_TYPES) as [
      FecLineType,
      readonly string[],
    ][]) {
      for (const code of codes) {
        for (const version of ACCEPTED_VERSIONS) {
          const fields = fieldsFor(mapping, code, version);
          expect(fields, `${code} ${version}`).not.toBeNull();
          for (const name of Object.values(KEPT_FIELDS[type])) {
            expect(fields, `${code} ${version} ${name}`).toContain(name);
          }
        }
      }
      // The bundler committee's FEC id is field 26 of an SA3L row.
      for (const version of ACCEPTED_VERSIONS) {
        expect(fieldsFor(mapping, 'SA3L', version)?.[25]).toBe('donor_committee_fec_id');
      }
    }
  });
});
