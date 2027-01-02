import { Readable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import {
  BOARD_5,
  FIXTURE_CODES,
  FIXTURE_COVERS,
  FIXTURE_LAYOUT,
  FIXTURE_TREASURER,
  FIXTURE_TX_CONTEXT,
  HOUSE_12,
  LT_GOV,
  SENATE_1,
  coversCsv,
  filersCsv,
  fixtureZip,
} from '../__fixtures__/tx-tec/zz-layout.fixtures.ts';
import { FilingFetchError, FilingFormatError } from '../filings/types.ts';
import { bucketKeys } from '../lib/bucket.ts';
import { captureLogger } from '../testing/capture-log.ts';
import { expectNoPersonalData } from '../testing/filings.ts';
import { scriptedRun } from './dataset.fixtures.ts';
import { EDITION_RECORD_FILE, EditionRecordSchema } from './dataset.ts';
import type { FinanceBalance } from './finance.ts';
import {
  SOURCE_IDS,
  TX_TEC_COVER_COLUMNS,
  TX_TEC_FILER_COLUMNS,
  TX_TEC_FRESH_DAYS,
  TX_TEC_LAYOUT,
  TX_TEC_OFFICE_CODES,
  TX_TEC_SEARCH_PAGE,
  TxTecLayoutUnknownError,
  createTxTecFinance,
  createTxTecRegistrationsAdapter,
  ensureTxTecEdition,
  parseTxTecRegistrations,
  parseTxTecRegistrationsWith,
  readTxTecBalances,
  resolveTxTecOffice,
  resolveTxTecOfficeWith,
  txTecFinance,
  txTecFilerUrl,
  txTecRegistrationsAdapter,
} from './tx-tec.ts';

const ZIP_URL = 'https://prd.tecprd.ethicsefile.com/public/cf/public/TEC_CF_CSV.zip';

async function balancesOf(input: { filers?: Buffer; covers?: Buffer }): Promise<FinanceBalance[]> {
  const out: FinanceBalance[] = [];
  for await (const balance of readTxTecBalances({
    filers: Readable.from([input.filers ?? filersCsv()]),
    covers: Readable.from([input.covers ?? coversCsv()]),
    sourceUrlFor: txTecFilerUrl,
    layout: FIXTURE_LAYOUT,
  })) {
    out.push(balance);
  }
  return out;
}

function balanceOf(
  balances: readonly FinanceBalance[],
  filerName: string,
): FinanceBalance | undefined {
  return balances.find((balance) => balance.filerName === filerName);
}

function registrations(body: Buffer = filersCsv()) {
  return parseTxTecRegistrationsWith(body, FIXTURE_TX_CONTEXT, {
    layout: FIXTURE_LAYOUT,
    codes: FIXTURE_CODES,
    sourceUrlFor: txTecFilerUrl,
  });
}

/** A memory bucket holding one edition of the fixture zip, dated `edition`, and a run at `now`. */
async function runWithEdition(edition: string, zip: Buffer, now: string) {
  const run = scriptedRun(() => undefined, new Date(now));
  await run.bucket.putBytes(
    bucketKeys.dataset('tx-tec', edition, 'TEC_CF_CSV.zip'),
    zip,
    'application/zip',
  );
  await run.bucket.putJson(
    bucketKeys.dataset('tx-tec', edition, EDITION_RECORD_FILE),
    {
      dataset: 'tx-tec',
      edition,
      downloaded_on: edition,
      source_url: ZIP_URL,
      seeded: true,
      files: [
        {
          name: 'TEC_CF_CSV.zip',
          url: ZIP_URL,
          sha256: '0'.repeat(64),
          bytes: zip.byteLength,
          etag: null,
          last_modified: null,
        },
      ],
    },
    EditionRecordSchema,
  );
  return run;
}

describe('Texas Ethics Commission balances', () => {
  it('the newest report wins', async () => {
    const balance = balanceOf(await balancesOf({}), 'Senator, Fixture A');
    expect(balance).toEqual({
      filerName: 'Senator, Fixture A',
      officeText: 'ZZSEN|01|',
      endingBalanceCents: 123450,
      reportDate: '2026-12-31',
      sourceUrl: TX_TEC_SEARCH_PAGE,
    });
  });

  it('an amendment replaces its report', async () => {
    const balance = balanceOf(await balancesOf({}), 'Representative, Fixture');
    expect(balance?.endingBalanceCents).toBe(7);
    expect(balance?.reportDate).toBe('2026-12-31');
  });

  it('dollars become cents without rounding drift', async () => {
    const balances = await balancesOf({});
    expect(balances.map((balance) => [balance.filerName, balance.endingBalanceCents])).toEqual([
      ['Senator, Fixture A', 123450],
      ['Representative, Fixture', 7],
      // The later report's negative balance is skipped: the newest readable one is used.
      ['Lieutenant, Fixture Jr', 100000099],
      ['Judge, Fixture', 25000],
    ]);
  });

  it('an empty balance is skipped', async () => {
    const judge = balanceOf(await balancesOf({}), 'Judge, Fixture');
    expect(judge).toMatchObject({ endingBalanceCents: 25000, reportDate: '2026-06-30' });
    const onlyEmpty = await balancesOf({
      covers: coversCsv(FIXTURE_COVERS.filter((cover) => cover.report === 'ZZR08')),
    });
    expect(onlyEmpty).toEqual([]);
  });

  it('never sums transactions', async () => {
    const read = async (amount: string) => {
      const { ctx } = await runWithEdition(
        '2027-02-27',
        fixtureZip({ contribAmount: amount }),
        '2027-03-01T12:00:00Z',
      );
      const finance = createTxTecFinance({ layout: FIXTURE_LAYOUT, codes: FIXTURE_CODES });
      const out: FinanceBalance[] = [];
      for await (const balance of finance.balances(ctx)) {
        out.push(balance);
      }
      return out;
    };
    const first = await read('100.00');
    expect(first).toHaveLength(4);
    expect(await read('987654.32')).toEqual(first);
  });

  it('only candidate and officeholder filers', async () => {
    const balances = await balancesOf({});
    expect(balanceOf(balances, 'Committee, Fixture')).toBeUndefined();
    // A challenger holds no office: a cover sheet gives no balance.
    expect(balanceOf(balances, 'Challenger, Fixture Q III')).toBeUndefined();
    expect(registrations().rows.map((row) => row.row.name)).not.toContain('Committee, Fixture');
  });

  it('a changed header fails', async () => {
    const renamed = filersCsv(undefined, [
      'fixtureFilerIdent',
      'fixtureFilerTypeRenamed',
      ...FIXTURE_LAYOUT.filerColumns.slice(2),
    ]);
    await expect(balancesOf({ filers: renamed })).rejects.toBeInstanceOf(FilingFormatError);
    expect(() => registrations(renamed)).toThrow(FilingFormatError);
    const covers = coversCsv(undefined, [
      'fixtureReportIdent',
      'fixtureFilerIdent',
      'fixturePeriodEndDt',
      'fixtureReceivedDt',
      'fixtureBalanceRenamed',
    ]);
    await expect(balancesOf({ covers })).rejects.toBeInstanceOf(FilingFormatError);
  });
});

describe('Texas Ethics Commission office codes', () => {
  it('office codes map to offices', () => {
    const offices = FIXTURE_TX_CONTEXT.offices;
    expect(resolveTxTecOfficeWith(FIXTURE_CODES, 'ZZSEN|01|', offices)).toBe(SENATE_1);
    expect(resolveTxTecOfficeWith(FIXTURE_CODES, 'ZZREP|012|', offices)).toBe(HOUSE_12);
    expect(resolveTxTecOfficeWith(FIXTURE_CODES, 'ZZLTGOV||', offices)).toBe(LT_GOV);
    expect(resolveTxTecOfficeWith(FIXTURE_CODES, 'ZZSBOE|5|', offices)).toBe(BOARD_5);
    expect(resolveTxTecOfficeWith(FIXTURE_CODES, 'ZZSEN|2|', offices)).toBeNull();
  });

  it("a judge's code has no office", () => {
    expect(
      resolveTxTecOfficeWith(FIXTURE_CODES, 'ZZJUDGE|5|', FIXTURE_TX_CONTEXT.offices),
    ).toBeNull();
  });

  it('populates verified non-judicial state-level TX office codes and leaves judicial/local unmapped', () => {
    const offices = [
      ...FIXTURE_TX_CONTEXT.offices,
      {
        slug: 'tx-governor',
        title: 'Governor',
        jurisdictionKey: 'state:TX',
        districtKey: 'tiger:state:48',
        officeTypeId: 'governor',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'tx-attorney-general',
        title: 'Attorney General',
        jurisdictionKey: 'state:TX',
        districtKey: 'tiger:state:48',
        officeTypeId: 'attorney-general',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'tx-comptroller',
        title: 'Comptroller of Public Accounts',
        jurisdictionKey: 'state:TX',
        districtKey: 'tiger:state:48',
        officeTypeId: 'state-treasurer',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'tx-land-commissioner',
        title: 'Commissioner of the General Land Office',
        jurisdictionKey: 'state:TX',
        districtKey: 'tiger:state:48',
        officeTypeId: 'oil-gas-land-commission',
        seats: 1,
        placeholder: false,
      },
      {
        slug: 'tx-railroad-commissioner',
        title: 'Railroad Commissioner',
        jurisdictionKey: 'state:TX',
        districtKey: 'tiger:state:48',
        officeTypeId: 'oil-gas-land-commission',
        seats: 1,
        placeholder: false,
      },
    ];
    expect(resolveTxTecOffice('STATESEN|01|', offices)).toBe(SENATE_1);
    expect(resolveTxTecOffice('STATEREP|012|', offices)).toBe(HOUSE_12);
    expect(resolveTxTecOffice('LTGOVERNOR||', offices)).toBe(LT_GOV);
    expect(resolveTxTecOffice('AGRICULTUR||', offices)).toBe('zz-fixture-agriculture-commissioner');
    expect(resolveTxTecOffice('GOVERNOR||', offices)).toBe('tx-governor');
    expect(resolveTxTecOffice('ATTYGEN||', offices)).toBe('tx-attorney-general');
    expect(resolveTxTecOffice('COMPTROLLER||', offices)).toBe('tx-comptroller');
    expect(resolveTxTecOffice('LANDCOMM||', offices)).toBe('tx-land-commissioner');
    expect(resolveTxTecOffice('RRCOMM||', offices)).toBe('tx-railroad-commissioner');
    expect(resolveTxTecOffice('STATEEDU|5|', offices)).toBe(BOARD_5);
    // Judicial, county, party, and local codes remain strictly excluded.
    for (const excluded of [
      'JUDGEDIST|5|',
      'JUSTICE_SC||',
      'CHIEFJUSTICE_SC||',
      'JUDGE_COCA||',
      'JUSTICE_COA|1|',
      'DISTATTY|1|',
      'PARTYCHAIRCO||',
      'AGUASUDDIR||',
      'NONE||',
    ]) {
      expect(resolveTxTecOffice(excluded, offices), excluded).toBeNull();
    }
    expect(Object.keys(TX_TEC_OFFICE_CODES).sort()).toEqual([
      'AGRICULTUR',
      'ATTYGEN',
      'COMPTROLLER',
      'GOVERNOR',
      'LANDCOMM',
      'LTGOVERNOR',
      'RRCOMM',
      'RRCOMM_UNEXPIRED',
      'STATEEDU',
      'STATEREP',
      'STATESEN',
    ]);
  });
});

describe('Texas Ethics Commission registrations', () => {
  it('a treasurer appointment is a registration', () => {
    const result = registrations();
    expect(result.errors).toBe(0);
    expect(result.rows).toEqual([
      {
        row: {
          name: 'Challenger, Fixture Q III',
          first_name: 'Fixture',
          middle_name: 'Q',
          last_name: 'Challenger',
          suffix: 'iii',
          office_text: 'STATE REPRESENTATIVE DISTRICT 12',
          district_text: '12',
          jurisdiction_text: 'Texas',
          party: 'republican',
          filed_on: null,
          status: 'committee_registered',
          election_date: '2028-03-07',
          source_url: TX_TEC_SEARCH_PAGE,
        },
        electionKind: 'primary',
        officeHint: HOUSE_12,
        facts: [],
      },
      {
        row: {
          name: 'Nonparty, Fixture',
          first_name: 'Fixture',
          middle_name: null,
          last_name: 'Nonparty',
          suffix: null,
          office_text: 'ZZSEN|1|',
          district_text: '1',
          jurisdiction_text: 'Texas',
          party: null,
          filed_on: null,
          status: 'committee_registered',
          election_date: '2028-11-07',
          source_url: TX_TEC_SEARCH_PAGE,
        },
        electionKind: 'general',
        officeHint: SENATE_1,
        facts: [],
      },
    ]);
    expect(result.partyLabels).toEqual(['REP']);
  });

  it('an inactive filer is not a registration', () => {
    expect(registrations().rows.map((row) => row.row.last_name)).not.toContain('Inactive');
  });

  it('an appointment from an earlier cycle is not a registration', () => {
    const names = registrations().rows.map((row) => row.row.last_name);
    expect(names).not.toContain('Earlier');
    expect(names).not.toContain('Senator');
    expect(names).not.toContain('Representative');
  });

  it('with no past general, appointments of the last 400 days count', () => {
    const context = {
      ...FIXTURE_TX_CONTEXT,
      elections: FIXTURE_TX_CONTEXT.elections.filter((election) => election.date > '2027-01-01'),
    };
    const parse = (ctxDate: string) =>
      parseTxTecRegistrationsWith(
        filersCsv(),
        { ...context, today: ctxDate },
        {
          layout: FIXTURE_LAYOUT,
          codes: FIXTURE_CODES,
          sourceUrlFor: txTecFilerUrl,
        },
      ).rows.map((row) => row.row.last_name);
    // 2027-03-01 minus 400 days is 2026-01-25: the 2026-06-01 appointment counts, 2020's does not.
    expect(parse('2027-03-01')).toEqual(['Challenger', 'Earlier', 'Nonparty']);
  });

  it('an unreadable appointment date is an error', () => {
    const body = Buffer.from(filersCsv().toString('utf8').replace('"20270115"', '"2027-01-15"'));
    const result = registrations(body);
    expect(result.errors).toBe(1);
    expect(result.rows.map((row) => row.row.last_name)).toEqual(['Nonparty']);
  });

  it('drops address, phone, email and treasurer', () => {
    const { rows } = registrations();
    expectNoPersonalData(rows);
    expect(JSON.stringify(rows)).not.toContain(FIXTURE_TREASURER);
    expect(JSON.stringify(rows)).not.toContain('Fixture St');
  });

  it('name parts of five rows', async () => {
    const parts = (name: string) => {
      const row = registrations().rows.find((filing) => filing.row.name === name)?.row;
      return [row?.first_name, row?.middle_name, row?.last_name, row?.suffix];
    };
    expect(parts('Challenger, Fixture Q III')).toEqual(['Fixture', 'Q', 'Challenger', 'iii']);
    expect(parts('Nonparty, Fixture')).toEqual(['Fixture', null, 'Nonparty', null]);
    // Balances carry the joined name, written last name first, as the matcher keys it.
    expect((await balancesOf({})).map((balance) => balance.filerName)).toEqual([
      'Senator, Fixture A',
      'Representative, Fixture',
      'Lieutenant, Fixture Jr',
      'Judge, Fixture',
    ]);
  });

  it('refuses an HTML error page', () => {
    expect(() =>
      registrations(Buffer.from('<html><body>Service Unavailable</body></html>')),
    ).toThrow(FilingFormatError);
  });
});

describe('the verified Texas Ethics Commission TEC_CF_CSV.zip layout', () => {
  function encodeRow(columns: readonly string[], fields: Readonly<Record<string, string>>): string {
    return columns
      .map((col) => {
        const val = fields[col] ?? '';
        return `"${val.replaceAll('"', '""')}"`;
      })
      .join(',');
  }

  it('records the verified filers.csv (132 columns) and cover.csv (128 columns) layout without reading PII columns', () => {
    expect(SOURCE_IDS).toEqual(['tx-tec']);
    expect(TX_TEC_LAYOUT).not.toBeNull();
    expect(TX_TEC_FILER_COLUMNS).toHaveLength(132);
    expect(TX_TEC_COVER_COLUMNS).toHaveLength(128);
    expect(TX_TEC_LAYOUT?.filersFile).toBe('filers.csv');
    expect(TX_TEC_LAYOUT?.coversFile).toBe('cover.csv');
    expect(TX_TEC_LAYOUT?.cover.balance).toBe('contribsMaintainedAmount');
    expect(TX_TEC_LAYOUT?.cover.infoOnlyFlag).toBe('infoOnlyFlag');
    // Verify none of the mapped filer/cover columns touches addresses, phones, emails, or treasurer names.
    const mapped = [
      ...Object.values(TX_TEC_LAYOUT?.filer ?? {}).flatMap((v) =>
        Array.isArray(v) ? v : typeof v === 'string' ? [v] : [],
      ),
      ...Object.values(TX_TEC_LAYOUT?.cover ?? {}).filter(
        (v): v is string => typeof v === 'string',
      ),
    ];
    for (const col of mapped) {
      expect(col).not.toMatch(/addr|city|postal|phone|email|treasName|chairName/iu);
    }
  });

  it('reads balances and registrations from the real TEC_CF_CSV.zip header, skipping infoOnlyFlag=Y and ended appointments', async () => {
    const filerHeader = TX_TEC_FILER_COLUMNS ?? [];
    const coverHeader = TX_TEC_COVER_COLUMNS ?? [];
    const realFilersCsv = Buffer.from(
      [
        filerHeader.join(','),
        // Sitting state senator holding office (COH)
        encodeRow(filerHeader, {
          recordType: 'FILER',
          filerIdent: '00090001',
          filerTypeCd: 'COH',
          filerNameLast: 'FixtureSen',
          filerNameFirst: 'Taylor',
          filerHoldOfficeCd: 'STATESEN',
          filerHoldOfficeDistrict: '1',
          filerStreetAddr1: '999 Private Ave',
          filerPrimaryPhoneNumber: '512-555-0199',
          treasNameLast: 'SecretTreasurer',
        }),
        // Active challenger seeking House District 12
        encodeRow(filerHeader, {
          recordType: 'FILER',
          filerIdent: '00090002',
          filerTypeCd: 'COH',
          committeeStatusCd: '',
          filerNameLast: 'FixtureChallenger',
          filerNameFirst: 'Morgan',
          ctaSeekOfficeCd: 'STATEREP',
          ctaSeekOfficeDistrict: '12',
          ctaSeekOfficeDescr: 'STATE REPRESENTATIVE DISTRICT 12',
          treasEffStartDt: '20270120',
          filerStreetAddr1: '101 Hidden Rd',
        }),
        // Ended appointment (treasEffStopDt set) -> must be skipped
        encodeRow(filerHeader, {
          recordType: 'FILER',
          filerIdent: '00090003',
          filerTypeCd: 'COH',
          committeeStatusCd: '',
          filerNameLast: 'EndedCandidate',
          filerNameFirst: 'Casey',
          ctaSeekOfficeCd: 'STATEREP',
          ctaSeekOfficeDistrict: '12',
          treasEffStartDt: '20270110',
          treasEffStopDt: '20270201',
        }),
        // Terminated committee -> must be skipped
        encodeRow(filerHeader, {
          recordType: 'FILER',
          filerIdent: '00090004',
          filerTypeCd: 'COH',
          committeeStatusCd: 'TERMINATED',
          filerNameLast: 'TerminatedCandidate',
          filerNameFirst: 'Jordan',
          ctaSeekOfficeCd: 'STATESEN',
          ctaSeekOfficeDistrict: '1',
          treasEffStartDt: '20270115',
        }),
      ].join('\n'),
      'latin1',
    );
    const realCoversCsv = Buffer.from(
      [
        coverHeader.join(','),
        // Regular report: balance $42,500.75
        encodeRow(coverHeader, {
          recordType: 'CVR1',
          reportInfoIdent: '100001',
          receivedDt: '20270115',
          infoOnlyFlag: 'N',
          filerIdent: '00090001',
          periodEndDt: '20261231',
          contribsMaintainedAmount: '42500.75',
        }),
        // Superseded infoOnlyFlag=Y report with newer date -> MUST be ignored!
        encodeRow(coverHeader, {
          recordType: 'CVR1',
          reportInfoIdent: '100002',
          receivedDt: '20270201',
          infoOnlyFlag: 'Y',
          filerIdent: '00090001',
          periodEndDt: '20270131',
          contribsMaintainedAmount: '999999.99',
        }),
      ].join('\n'),
      'latin1',
    );

    const balances: FinanceBalance[] = [];
    for await (const b of readTxTecBalances({
      filers: Readable.from([realFilersCsv]),
      covers: Readable.from([realCoversCsv]),
      sourceUrlFor: txTecFilerUrl,
    })) {
      balances.push(b);
    }
    expect(balances).toEqual([
      {
        filerName: 'FixtureSen, Taylor',
        officeText: 'STATESEN|1|',
        endingBalanceCents: 4_250_075,
        reportDate: '2026-12-31',
        sourceUrl: TX_TEC_SEARCH_PAGE,
      },
    ]);
    expect(JSON.stringify(balances)).not.toContain('999 Private Ave');
    expect(JSON.stringify(balances)).not.toContain('SecretTreasurer');

    const reg = parseTxTecRegistrations(realFilersCsv, FIXTURE_TX_CONTEXT);
    expect(reg.errors).toBe(0);
    expect(reg.rows).toHaveLength(1);
    expect(reg.rows[0]?.row).toMatchObject({
      name: 'FixtureChallenger, Morgan',
      first_name: 'Morgan',
      last_name: 'FixtureChallenger',
      district_text: '12',
      status: 'committee_registered',
      election_date: '2028-11-07',
      source_url: TX_TEC_SEARCH_PAGE,
    });
    expect(reg.rows[0]?.officeHint).toBe(HOUSE_12);
    expectNoPersonalData(reg.rows);
    expect(JSON.stringify(reg.rows)).not.toContain('101 Hidden Rd');
  });

  it('still refuses an explicit null layout without guessing', async () => {
    expect(() =>
      parseTxTecRegistrationsWith(filersCsv(), FIXTURE_TX_CONTEXT, {
        layout: null,
        codes: FIXTURE_CODES,
        sourceUrlFor: txTecFilerUrl,
      }),
    ).toThrow(FilingFormatError);
    const read = readTxTecBalances({
      filers: Readable.from([filersCsv()]),
      covers: Readable.from([coversCsv()]),
      sourceUrlFor: txTecFilerUrl,
      layout: null,
    });
    await expect(read[Symbol.asyncIterator]().next()).rejects.toBeInstanceOf(
      TxTecLayoutUnknownError,
    );

    const { ctx } = await runWithEdition('2027-02-27', fixtureZip(), '2027-03-01T12:00:00Z');
    const captured = captureLogger();
    const run = { ...ctx, log: captured.log };
    const nullFinance = createTxTecFinance({ layout: null, codes: {} });
    const balances: FinanceBalance[] = [];
    for await (const balance of nullFinance.balances(run)) {
      balances.push(balance);
    }
    expect(balances).toEqual([]);
    expect(captured.lines.map((line) => line.parsed['event'])).toContain('tx_tec.layout_unknown');
    const nullReg = createTxTecRegistrationsAdapter({ layout: null, codes: {} });
    await expect(nullReg.fetch({ run, parse: FIXTURE_TX_CONTEXT, previous: null })).rejects.toEqual(
      expect.objectContaining({ name: FilingFetchError.name, reason: 'fetch_failed' }),
    );
  });

  it('with no edition, nothing is read', async () => {
    const { ctx } = scriptedRun(
      () => ({ kind: 'disallowed', reason: 'blocked_host' }),
      new Date('2027-03-01T12:00:00Z'),
    );
    const adapter = createTxTecRegistrationsAdapter({
      layout: FIXTURE_LAYOUT,
      codes: FIXTURE_CODES,
    });
    expect(await adapter.fetch({ run: ctx, parse: FIXTURE_TX_CONTEXT, previous: null })).toBeNull();
    expect(adapter).toMatchObject({
      id: 'tx-tec',
      state: 'TX',
      class: 'single_file',
      conditional: false,
      coversLocalOffices: false,
    });
    expect(txTecFinance).toMatchObject({ id: 'tx-tec', state: 'TX' });
    expect(txTecRegistrationsAdapter).toMatchObject({ id: 'tx-tec', state: 'TX' });
  });

  it('revalidates recent and same-day editions conditionally instead of holding them stale for 6 days', async () => {
    expect(TX_TEC_FRESH_DAYS).toBe(0);
    const seedIn = async (
      edition: string,
      nowIso: string,
      answer: Parameters<typeof scriptedRun>[0],
    ) => {
      const run = scriptedRun(answer, new Date(nowIso));
      const zip = fixtureZip();
      const key = bucketKeys.dataset('tx-tec', edition, 'TEC_CF_CSV.zip');
      const stored = await run.bucket.putBytes(key, zip, 'application/zip');
      await run.bucket.putJson(
        bucketKeys.dataset('tx-tec', edition, EDITION_RECORD_FILE),
        {
          dataset: 'tx-tec',
          edition,
          downloaded_on: edition,
          source_url: ZIP_URL,
          seeded: false,
          files: [
            {
              name: 'TEC_CF_CSV.zip',
              url: ZIP_URL,
              sha256: stored.sha256,
              bytes: stored.bytes,
              etag: '"prev-etag"',
              last_modified: null,
            },
          ],
        },
        EditionRecordSchema,
      );
      return run;
    };

    // Unchanged 3-day-old edition sends a conditional request and keeps the stored edition on 304.
    const unchanged = await seedIn('2027-01-12', '2027-01-15T12:00:00Z', (url) =>
      url === ZIP_URL ? { kind: 'not_modified', finalUrl: url } : undefined,
    );
    expect(await ensureTxTecEdition(unchanged.ctx)).toEqual({
      edition: '2027-01-12',
      objectKey: bucketKeys.dataset('tx-tec', '2027-01-12', 'TEC_CF_CSV.zip'),
      sourceUrl: ZIP_URL,
    });
    expect(unchanged.fetcher.requests).toHaveLength(1);
    expect(unchanged.fetcher.requests[0]?.req).toMatchObject({
      url: ZIP_URL,
      conditional: { etag: '"prev-etag"', lastModified: null },
    });

    // Same-day due-date re-run still asks the source and downloads updated filings immediately.
    const updated = await seedIn('2027-01-15', '2027-01-15T20:00:00Z', (url) =>
      url === ZIP_URL
        ? { kind: 'body', contentType: 'application/zip', body: fixtureZip(), etag: '"due-day"' }
        : undefined,
    );
    expect(await ensureTxTecEdition(updated.ctx)).toEqual({
      edition: '2027-01-15',
      objectKey: bucketKeys.dataset('tx-tec', '2027-01-15', 'TEC_CF_CSV.zip'),
      sourceUrl: ZIP_URL,
    });
    expect(updated.fetcher.requests).toHaveLength(1);
    const record = await updated.bucket.readIndexFile(
      bucketKeys.dataset('tx-tec', '2027-01-15', EDITION_RECORD_FILE),
      EditionRecordSchema,
    );
    expect(record?.files[0]?.etag).toBe('"due-day"');
  });
});
