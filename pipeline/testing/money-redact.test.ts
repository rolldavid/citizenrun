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

describe('redactFecFiling on Form 3L and Form 1', () => {
  // Made-up lobbyists and officers; no real person or committee.
  const LOBBYISTS = [
    { last: 'Quillfeather', first: 'Marenka', street: '41 Brindlewood Ln', city: 'Oxhollow' },
    { last: 'Thornvale', first: 'Desmira', street: '7 Larkspur Ct', city: 'Pennyrise' },
  ];

  function f3l(extra: Readonly<Record<string, string>> = {}): Uint8Array {
    const rows = [...LOBBYISTS, LOBBYISTS[0]].map((person, at) =>
      line('SA3L', {
        form_type: 'SA3L',
        filer_committee_id_number: FILER,
        transaction_id: `SA3L.${String(at + 1)}`,
        entity_type: 'IND',
        lobbyist_registrant_last_name: person?.last ?? '',
        lobbyist_registrant_first_name: person?.first ?? '',
        lobbyist_registrant_street_1: person?.street ?? '',
        lobbyist_registrant_city: person?.city ?? '',
        lobbyist_registrant_state: 'NY',
        lobbyist_registrant_zip_code: '10001',
        lobbyist_registrant_employer: 'Vantorell Widgets',
        lobbyist_registrant_occupation: 'Glassblower',
        bundled_amount_period: '30000.00',
        bundled_amount_semi_annual: '45000.00',
        ...(at === 0 ? extra : {}),
      }),
    );
    const lines = [
      hdr(),
      line('F3LN', {
        form_type: 'F3LN',
        filer_committee_id_number: FILER,
        committee_name: 'Fixture for Congress',
        report_code: 'Q3',
        coverage_from_date: '20260701',
        coverage_through_date: '20260930',
        quarterly_monthly_bundled_contributions: '115000.00',
        treasurer_last_name: 'Zyxwold',
        treasurer_first_name: 'Quentara',
      }),
      ...rows,
      line('SA3L', {
        form_type: 'SA3L',
        filer_committee_id_number: FILER,
        transaction_id: 'SA3L.9',
        entity_type: 'PAC',
        lobbyist_registrant_organization_name: 'Fixture Bundling PAC',
        bundled_amount_period: '25000.00',
        donor_committee_fec_id: 'C00000009',
        donor_committee_name: 'Fixture Bundling PAC',
      }),
    ];
    return new TextEncoder().encode(`${lines.join('\n')}\n`);
  }

  const valuesOf = (out: string, type: string): Record<string, string>[] => {
    const names = fieldsFor(mapping, type, VERSION) ?? [];
    return out
      .split('\n')
      .filter((row) => typeOf(row) === type)
      .map((row) => {
        const fields = row.split(FIELD_SEPARATOR);
        return Object.fromEntries(names.map((name, at) => [name, fields[at] ?? '']));
      });
  };

  it("an individual SA3L row's name, address, employer and occupation are replaced and amounts kept", () => {
    const { bytes, transformations } = redactFecFiling(f3l(), mapping);
    const out = text(bytes);
    for (const original of [
      'Quillfeather',
      'Marenka',
      'Thornvale',
      'Desmira',
      'Brindlewood',
      'Oxhollow',
      'Pennyrise',
      'Vantorell',
      'Glassblower',
      'Zyxwold',
      'Quentara',
      '10001',
    ]) {
      expect([original, out.includes(original)]).toEqual([original, false]);
    }
    const rows = valuesOf(out, 'SA3L');
    // The same original name gets the same number.
    expect(rows.slice(0, 3).map((row) => row['lobbyist_registrant_first_name'])).toEqual([
      'Lobbyist 1',
      'Lobbyist 2',
      'Lobbyist 1',
    ]);
    for (const row of rows.slice(0, 3)) {
      expect(row).toMatchObject({
        lobbyist_registrant_last_name: 'Fixture',
        lobbyist_registrant_street_1: '123 Fixture St',
        lobbyist_registrant_city: 'Testville',
        lobbyist_registrant_state: 'ZZ',
        lobbyist_registrant_zip_code: '00000',
        lobbyist_registrant_employer: 'Fixture',
        lobbyist_registrant_occupation: 'Fixture',
        bundled_amount_period: '30000.00',
        bundled_amount_semi_annual: '45000.00',
        entity_type: 'IND',
      });
    }
    // The committee bundler's row keeps its id, name and amount.
    expect(rows[3]).toMatchObject({
      donor_committee_fec_id: 'C00000009',
      donor_committee_name: 'Fixture Bundling PAC',
      bundled_amount_period: '25000.00',
    });
    // The cover keeps its dates and total.
    expect(valuesOf(out, 'F3LN')[0]).toMatchObject({
      coverage_from_date: '20260701',
      coverage_through_date: '20260930',
      quarterly_monthly_bundled_contributions: '115000.00',
      treasurer_last_name: 'Fixture',
      treasurer_first_name: 'Person',
    });
    expect(transformations[0]?.startsWith('redacted: ')).toBe(true);
    expect(transformations.join('\n')).toMatch(
      /replaced 3 first names of individual lobbyists on Form 3L rows with Lobbyist <n> \(2 distinct names\)/,
    );
    expect(transformations.every((entry) => entry.length <= 200)).toBe(true);
  });

  it("a Form 1's treasurer name, phone and email are replaced", () => {
    const lines = [
      hdr(),
      line('F1A', {
        form_type: 'F1A',
        filer_committee_id_number: FILER,
        committee_name: 'Fixture Leadership PAC',
        street_1: '9 Orchardvale Rd',
        city: 'Marblecrest',
        state: 'NY',
        zip_code: '10001',
        committee_email: 'quentara@example.com',
        leadership_pac: 'X',
        affiliated_candidate_id_number: 'H0ZZ00001',
        affiliated_relationship_code: 'LPS',
        custodian_last_name: 'Thornvale',
        custodian_first_name: 'Desmira',
        custodian_telephone: '2025550199',
        treasurer_last_name: 'Zyxwold',
        treasurer_first_name: 'Quentara',
        treasurer_street_1: '41 Brindlewood Ln',
        treasurer_city: 'Oxhollow',
        treasurer_state: 'NY',
        treasurer_zip_code: '10001',
        treasurer_telephone: '2025550123',
        agent_last_name: 'Quillfeather',
        agent_first_name: 'Marenka',
        agent_telephone: '2025550145',
      }),
    ];
    const { bytes, transformations } = redactFecFiling(
      new TextEncoder().encode(`${lines.join('\n')}\n`),
      mapping,
    );
    const out = text(bytes);
    for (const original of [
      'Zyxwold',
      'Quentara',
      'Thornvale',
      'Desmira',
      'Quillfeather',
      'Marenka',
      'Brindlewood',
      'Oxhollow',
      'Orchardvale',
      'Marblecrest',
      '2025550123',
      '2025550199',
      '2025550145',
      'quentara@example.com',
    ]) {
      expect([original, out.includes(original)]).toEqual([original, false]);
    }
    expect(valuesOf(out, 'F1A')[0]).toMatchObject({
      treasurer_last_name: 'Fixture',
      treasurer_first_name: 'Person',
      treasurer_street_1: '123 Fixture St',
      treasurer_city: 'Testville',
      treasurer_state: 'ZZ',
      treasurer_zip_code: '00000',
      treasurer_telephone: '555-0100',
      custodian_telephone: '555-0100',
      agent_telephone: '555-0100',
      committee_email: 'fixture@example.test',
      custodian_last_name: 'Fixture',
      agent_last_name: 'Fixture',
      // Ids and the committee's own name are kept.
      filer_committee_id_number: FILER,
      affiliated_candidate_id_number: 'H0ZZ00001',
      committee_name: 'Fixture Leadership PAC',
    });
    expect(transformations.join('\n')).toMatch(
      /replaced 4 on Form 1 with 555-0100 and fixture@example\.test/,
    );
  });

  it('the redactor refuses to write when an original name token survives', () => {
    // A lobbyist's surname left in a field the redactor keeps.
    expect(() =>
      redactFecFiling(f3l({ election_other_description: 'Quillfeather' }), mapping),
    ).toThrow(RedactionRefusedError);
    // An individual's row names no organisation: whatever it holds is dropped, never kept.
    const out = text(
      redactFecFiling(f3l({ lobbyist_registrant_organization_name: 'Quillfeather Group' }), mapping)
        .bytes,
    );
    expect(out).not.toContain('Quillfeather');
  });
});
