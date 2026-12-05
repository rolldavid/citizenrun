import { access, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { repoRoot } from '../lib/paths.ts';
import { FIELD_SEPARATOR } from '../sources/fec-raw/lines.ts';
import { fieldsFor, loadFecMapping } from '../sources/fec-raw/mapping.ts';
import { FixtureWriteError, writeFixture } from './money-fixtures.ts';
import type { FixtureSidecar } from './money-fixtures.ts';
import { RedactionRefusedError, redactFecFiling, redactFecLines } from './money-redact.ts';
import { SidecarSchema, sidecarPath } from './saved-sample.ts';

// Fully synthetic input: made-up people, committees and ids, never a real filing.
const mapping = loadFecMapping(repoRoot());
const VERSION = '8.5';
const FILER = 'C00000001';

function line(type: string, values: Readonly<Record<string, string>>): string {
  const names = fieldsFor(mapping, type, VERSION);
  if (names === null) {
    throw new Error(`no mapping for ${type}`);
  }
  for (const name of Object.keys(values)) {
    if (!names.includes(name)) {
      throw new Error(`${type} has no field ${name}`);
    }
  }
  return names.map((name) => values[name] ?? '').join(FIELD_SEPARATOR);
}

function hdr(): string {
  const names = fieldsFor(mapping, 'HDR', VERSION) ?? [];
  return names
    .map((_, at) => (at === 0 ? 'HDR' : at === 1 ? 'FEC' : at === 2 ? VERSION : ''))
    .join(FIELD_SEPARATOR);
}

const PERSON = {
  contributor_last_name: 'Zyxwold',
  contributor_first_name: 'Quentara',
  contributor_middle_name: 'Bexley',
  contributor_street_1: '9 Orchardvale Rd',
  contributor_city: 'Marblecrest',
  contributor_state: 'NY',
  contributor_zip_code: '10001',
  contributor_employer: 'Vantorell Widgets',
  contributor_occupation: 'Glassblower',
};

function filing(extra: readonly string[] = []): Uint8Array {
  const lines = [
    hdr(),
    line('F3XN', { form_type: 'F3XN', filer_committee_id_number: FILER }),
    line('SA11AI', {
      form_type: 'SA11AI',
      filer_committee_id_number: FILER,
      transaction_id: 'SA11AI.4411',
      entity_type: 'IND',
      ...PERSON,
      contribution_date: '20261005',
      contribution_amount: '250.00',
      memo_text_description: 'Earmarked for Fixture Victory Committee via conduit',
    }),
    line('SB23', {
      form_type: 'SB23',
      filer_committee_id_number: FILER,
      transaction_id_number: 'SB23.9001',
      back_reference_tran_id_number: 'SA11AI.4411',
      entity_type: 'CCM',
      payee_organization_name: 'Fixture Victory Committee',
      expenditure_date: '20261006',
      expenditure_amount: '250.00',
      beneficiary_committee_fec_id: 'C00000002',
      beneficiary_committee_name: 'Fixture Victory Committee',
      memo_text_description: 'EARMARK OF Fixture Original',
    }),
    line('SB23', {
      form_type: 'SB23',
      filer_committee_id_number: FILER,
      transaction_id_number: 'SB23.9002',
      entity_type: 'CCM',
      payee_organization_name: 'Fixture Second Committee',
      expenditure_date: '20261007',
      expenditure_amount: '1000.00',
      beneficiary_committee_fec_id: 'C00000003',
      beneficiary_committee_name: 'Fixture Second Committee',
      memo_text_description: 'Contribution',
    }),
    ...extra,
  ];
  return new TextEncoder().encode(`${lines.join('\n')}\n`);
}

const text = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);
const typeOf = (row: string): string => row.split(FIELD_SEPARATOR)[0] ?? '';

describe('redactFecFiling', () => {
  it('replaces every individual field and keeps amounts, dates and ids', () => {
    const out = text(redactFecFiling(filing(), mapping).bytes);
    for (const original of [
      'Zyxwold',
      'Quentara',
      'Bexley',
      'Orchardvale',
      'Marblecrest',
      '10001',
      'Vantorell',
      'Glassblower',
    ]) {
      expect([original, out.includes(original)]).toEqual([original, false]);
    }
    for (const fixture of ['Fixture', 'Person', '123 Fixture St', 'Testville', '00000']) {
      expect(out).toContain(fixture);
    }
    expect(out).toContain('250.00');
    expect(out).toContain('20261005');
    expect(out).toContain('C00000002');
  });

  it('a memo EARMARK OF Fixture Original becomes EARMARK OF FIXTURE PERSON', () => {
    const out = text(redactFecFiling(filing(), mapping).bytes);
    expect(out).not.toContain('Fixture Original');
    expect(out).toContain('EARMARK OF FIXTURE PERSON');
    // A memo that fails the earmark test is emptied.
    expect(out).not.toContain(`${FIELD_SEPARATOR}Contribution${FIELD_SEPARATOR}`);
  });

  it('an SA11AI memo that names a recipient as filed keeps that name after the earmark form', () => {
    const out = text(redactFecFiling(filing(), mapping).bytes);
    expect(out).toContain('EARMARK OF FIXTURE PERSON FOR Fixture Victory Committee');
  });

  it('transaction ids map consistently, so back references still pair', () => {
    const rows = text(redactFecFiling(filing(), mapping).bytes).split('\n');
    const sa = rows.find((row) => typeOf(row) === 'SA11AI')?.split(FIELD_SEPARATOR) ?? [];
    const sb = rows.find((row) => typeOf(row) === 'SB23')?.split(FIELD_SEPARATOR) ?? [];
    const saNames = fieldsFor(mapping, 'SA11AI', VERSION) ?? [];
    const sbNames = fieldsFor(mapping, 'SB23', VERSION) ?? [];
    const saId = sa[saNames.indexOf('transaction_id')];
    expect(saId).toMatch(/^FIXTURE-\d+$/);
    expect(sb[sbNames.indexOf('back_reference_tran_id_number')]).toBe(saId);
    expect(sb[sbNames.indexOf('transaction_id_number')]).toMatch(/^FIXTURE-\d+$/);
    expect(sb[sbNames.indexOf('transaction_id_number')]).not.toBe(saId);
  });

  it('refuses when an original name token survives in a field it does not know', () => {
    const leak = line('SA11AI', {
      form_type: 'SA11AI',
      filer_committee_id_number: FILER,
      transaction_id: 'SA11AI.4412',
      entity_type: 'IND',
      ...PERSON,
      contribution_amount: '5.00',
      election_other_description: 'Zyxwold',
    });
    expect(() => redactFecFiling(filing([leak]), mapping)).toThrow(RedactionRefusedError);
  });

  it("a redacted and cut filing's transformations begin with a redacted: entry and hold a cut to entry", () => {
    const { bytes, transformations } = redactFecFiling(filing(), mapping, {
      cutToRecipients: ['C00000002'],
    });
    const rows = text(bytes)
      .split('\n')
      .filter((row) => row !== '');
    expect(rows.map(typeOf)).toEqual(['HDR', 'F3XN', 'SB23']);
    expect(text(bytes)).not.toContain('C00000003');
    expect(transformations[0]?.startsWith('redacted: ')).toBe(true);
    expect(transformations.some((entry) => entry.startsWith('cut to '))).toBe(true);
    expect(transformations.find((entry) => entry.startsWith('cut to '))).toContain('C00000002');
    expect(transformations.length).toBeLessThanOrEqual(10);
    expect(transformations.every((entry) => entry.length <= 200)).toBe(true);
  });
});

describe('redactFecLines', () => {
  const FIELDS = [
    'CMTE_ID',
    'AMNDT_IND',
    'RPT_TP',
    'TRANSACTION_PGI',
    'IMAGE_NUM',
    'TRANSACTION_TP',
    'ENTITY_TP',
    'NAME',
    'CITY',
    'STATE',
    'ZIP_CODE',
    'EMPLOYER',
    'OCCUPATION',
    'TRANSACTION_DT',
    'TRANSACTION_AMT',
    'OTHER_ID',
    'TRAN_ID',
    'FILE_NUM',
    'MEMO_CD',
    'MEMO_TEXT',
    'SUB_ID',
  ];
  const row = (values: Partial<Record<string, string>>): string =>
    FIELDS.map((name) => values[name] ?? '').join('|');

  it('replaces the individual fields and ids of individuals and earmarks, and keeps committee rows', () => {
    const individual = row({
      CMTE_ID: 'C00000001',
      ENTITY_TP: 'IND',
      NAME: 'ZYXWOLD, QUENTARA',
      CITY: 'MARBLECREST',
      STATE: 'NY',
      ZIP_CODE: '10001',
      EMPLOYER: 'VANTORELL',
      OCCUPATION: 'GLASSBLOWER',
      TRAN_ID: 'T1',
      SUB_ID: '4001',
      IMAGE_NUM: '2026',
      TRANSACTION_AMT: '25',
    });
    const earmark = row({
      CMTE_ID: 'C00000001',
      ENTITY_TP: 'PAC',
      NAME: 'FIXTURE PAC',
      MEMO_TEXT: 'EARMARK OF QUENTARA ZYXWOLD',
      TRAN_ID: 'T1',
      SUB_ID: '4002',
      IMAGE_NUM: '2027',
      OTHER_ID: 'C00000002',
      TRANSACTION_AMT: '25',
    });
    const plain = row({
      CMTE_ID: 'C00000001',
      ENTITY_TP: 'PAC',
      NAME: 'FIXTURE OTHER PAC',
      MEMO_TEXT: 'CONTRIBUTION',
      TRAN_ID: 'T9',
      SUB_ID: '4003',
      TRANSACTION_AMT: '500',
    });
    const { lines, transformations } = redactFecLines([individual, earmark, plain, ''], FIELDS);
    const out = lines.join('\n');
    for (const original of [
      'ZYXWOLD',
      'QUENTARA',
      'MARBLECREST',
      '10001',
      'VANTORELL',
      'GLASSBLOWER',
      '4001',
      '4002',
    ]) {
      expect([original, out.includes(original)]).toEqual([original, false]);
    }
    expect(lines[1]).toContain('EARMARK OF FIXTURE PERSON');
    // The same TRAN_ID gets the same number on both rows.
    const tranAt = FIELDS.indexOf('TRAN_ID');
    expect(lines[0]?.split('|')[tranAt]).toBe(lines[1]?.split('|')[tranAt]);
    expect(lines[2]).toBe(plain);
    expect(transformations[0]?.startsWith('redacted: ')).toBe(true);
  });

  it('refuses a line of another field count', () => {
    expect(() => redactFecLines(['a|b'], FIELDS)).toThrow(RedactionRefusedError);
  });
});

describe('writeFixture', () => {
  const dirs: string[] = [];
  afterEach(async () => {
    for (const dir of dirs.splice(0)) {
      await rm(dir, { recursive: true, force: true });
    }
  });
  const SIDECAR: FixtureSidecar = {
    url: 'https://docquery.fec.gov/dcdev/posted/1000001.fec',
    fetchedAt: '2026-12-04T12:00:00.000Z',
    contentType: 'text/plain',
    originalSha256: 'a'.repeat(64),
    transformations: ['redacted: replaced the individual fields with fixture values'],
  };

  it('writeFixture writes a sidecar SidecarSchema accepts, with originalSha256 and transformations and no other key', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'money-fixture-'));
    dirs.push(dir);
    const path = join(dir, 'fixture-filing.fec');
    await writeFixture(path, new TextEncoder().encode('HDR\n'), SIDECAR);
    const sidecar: unknown = JSON.parse(await readFile(sidecarPath(path), 'utf8'));
    expect(SidecarSchema.safeParse(sidecar).success).toBe(true);
    expect(Object.keys(sidecar as object).sort()).toEqual(
      ['contentType', 'fetchedAt', 'originalSha256', 'sha256', 'transformations', 'url'].sort(),
    );
  });

  it('writeFixture refuses a sidecar with an extra key such as redacted', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'money-fixture-'));
    dirs.push(dir);
    const path = join(dir, 'fixture-filing.fec');
    const bad = { ...SIDECAR, redacted: true } as unknown as FixtureSidecar;
    await expect(writeFixture(path, new TextEncoder().encode('HDR\n'), bad)).rejects.toThrow();
    await expect(access(path)).rejects.toThrow();
  });

  it('writeFixture refuses originalSha256 without transformations, and a made-up zz- name', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'money-fixture-'));
    dirs.push(dir);
    const half: FixtureSidecar = {
      url: SIDECAR.url,
      fetchedAt: SIDECAR.fetchedAt,
      contentType: SIDECAR.contentType,
      originalSha256: 'a'.repeat(64),
    };
    await expect(
      writeFixture(join(dir, 'half.fec'), new TextEncoder().encode('HDR\n'), half),
    ).rejects.toThrow();
    await expect(access(join(dir, 'half.fec'))).rejects.toThrow();
    await expect(
      writeFixture(join(dir, 'zz-made-up.fec'), new TextEncoder().encode('HDR\n'), SIDECAR),
    ).rejects.toThrow(FixtureWriteError);
  });
});
