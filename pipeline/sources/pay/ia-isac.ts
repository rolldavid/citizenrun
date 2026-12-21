// The Iowa State Association of Counties' public FY2027 elected-official survey.
// The base rate is a county-reported position salary, not a payment or total compensation.
// Iowa Code 331.907(1)–(2) identifies the offices and July 1 start of the annual schedule.
import { loadSources, isReadSource } from '../../lib/data-files.ts';
import { openFormSession } from '../../lib/fetch/form-export.ts';
import type { FormSession } from '../../lib/fetch/form-export.ts';
import type { PipelineFetcher } from '../../lib/fetch/fetcher.ts';
import type { RunContext } from '../../lib/runner.ts';
import { readSheetsSync } from '../../lib/xlsx-sync.ts';
import { IA_ISAC_URL, IA_ISAC_REGISTER, IA_ISAC_FY27 } from '../../pay/county-period.ts';
import { dollars, type TitleMapRow } from '../../pay/group.ts';
import type { PayRegister, RegisterRecord } from '../../pay/register.ts';
import type { PayRegisterRow } from '../../pay/schema.ts';
import { matchUnit, normalizeUnitName, unitByPid6 } from '../../pay/units.ts';
import type { UnitIndex } from '../../pay/units.ts';

const columns = [
  [8, 'County Attorney', 'district-attorney', 'Attorney'],
  [14, 'County Auditor', 'county-clerk', 'Auditor'],
  [20, 'County Recorder', 'county-row-other', 'Recorder'],
  [26, 'County Sheriff', 'sheriff', 'Sheriff'],
  [32, 'County Treasurer', 'county-treasurer', 'Treasurer'],
] as const;

const positions: TitleMapRow[] = columns.map(([, position, office_type_id, title_contains]) => ({
  position,
  office_type_id,
  title_contains,
}));

const exportSelector =
  'div.col-sm-6:has-text("All Elected Officials") form a[title="Download report to Excel."]';
const heading =
  'Elected Officials Report: All Elected Officials County: All Counties Fiscal Year: 2027';

class IowaReportError extends Error {
  override readonly name = 'IowaReportError';
}

function requireReport(ok: unknown): asserts ok {
  if (!ok) throw new IowaReportError('Iowa county salary report could not be verified');
}

type Row = readonly (string | null)[];
type CountyRates = { county: string; rates: readonly RegisterRecord[] };

export function readIowaRates(rows: readonly Row[]): CountyRates[] {
  const [title, header] = rows;
  requireReport(
    rows.length === 104 &&
      title?.[0] === 'ISAC Salary Survey Report' &&
      title[5]?.trim().replace(/\s+/g, ' ') === heading &&
      header?.length === 48 &&
      header[0] === 'County' &&
      header[1] === 'Population Rank' &&
      header[38] === '# of Supervisors' &&
      header[39] === 'BOS Chair Stipend' &&
      rows
        .slice(-3)
        .map((row) => row[0])
        .join('|') === 'Total|Average|Median',
  );
  // Never read the multi-member supervisor column or include stipends, totals,
  // rankings, changes, or rates with mixed/multiple employment counts.
  for (const [i, label] of columns) {
    for (const [offset, suffix] of [
      '',
      ' Rank',
      ' % Change',
      ' Full-Time Count',
      ' Part-Time Count',
      ' Seasonal Count',
    ].entries())
      requireReport(header[i + offset] === label + suffix);
  }
  const seen = new Set<string>();
  return rows.slice(2, -3).map((row) => {
    const county = row[0]?.trim();
    requireReport(row.length === 48 && county && /^[A-Za-z][A-Za-z '.-]+$/.test(county));
    const name = normalizeUnitName(county);
    requireReport(!seen.has(name));
    seen.add(name);
    const rates: RegisterRecord[] = [];
    for (const [i, position] of columns) {
      // A removed recorder's duties may pass to the auditor (§ 331.610).
      // Neither of these counties reports a normal separate recorder rate.
      if ((name === 'marshall' || name === 'woodbury') && (i === 14 || i === 20)) continue;
      const counts = row.slice(i + 3, i + 6).join('/');
      requireReport(counts === '1/0/0' || counts === '0/1/0');
      if (counts !== '1/0/0') continue;
      const dollars = row[i] ?? '';
      requireReport(/^\$\d{2,3},\d{3}\.\d{2}$/.test(dollars));
      rates.push({
        year: 2026,
        unit: { name: county, county, kind: 'county' },
        position,
        rate: {
          kind: 'salary',
          amount_cents: Number(dollars.replace(/[$,.]/g, '')),
          period: 'year',
        },
        paid_cents: null,
        health_cents: null,
        retirement_cents: null,
        source_url: IA_ISAC_URL,
      });
    }
    return { county, rates };
  });
}

// Fail the refresh rather than silently replace the last complete stage with
// a partial join. Each of the 99 county names must resolve uniquely through R1.
export function verifiedIowaRecords(
  report: readonly CountyRates[],
  units: UnitIndex,
): RegisterRecord[] {
  requireReport(units.state === 'IA' && report.length === 99);
  const seen = new Set<string>();
  for (const { county } of report) {
    const unit = matchUnit(units, { name: county, county, kind: 'county' });
    requireReport(typeof unit !== 'string' && !seen.has(unit.key));
    seen.add(unit.key);
  }
  return report.flatMap((row) => row.rates);
}

export function iowaProof(row: PayRegisterRow, units: UnitIndex): PayRegisterRow {
  const county = unitByPid6(units, row.jurisdiction_key.slice('census:'.length));
  requireReport(county?.kind === 'county' && row.pay?.period === 'year' && row.rows_reported === 1);
  return {
    ...row,
    quote: `ISAC All Elected Officials, FY2027 (July 2026 through June 2027), ${county.name}, ${row.position}: ${dollars(row.pay.amount_cents)} per year excluding separate stipends`,
  };
}

async function sessionFor(ctx: RunContext): Promise<FormSession> {
  const source = (await loadSources()).find((s) => s.id === IA_ISAC_REGISTER);
  requireReport(
    source &&
      isReadSource(source) &&
      source.url === IA_ISAC_URL &&
      source.mode === 'browser' &&
      source.mode_reason === 'form_export' &&
      source.terms_read_on,
  );
  const f = ctx.fetcher as Partial<PipelineFetcher>;
  requireReport(
    ctx.env.PIPELINE_BROWSER &&
      typeof f.robotsFor === 'function' &&
      typeof f.acquireHostSlot === 'function' &&
      typeof f.reportChallenge === 'function',
  );
  return openFormSession(ctx.fetcher as PipelineFetcher, ctx.log);
}

export function iowaRegister(open = sessionFor): PayRegister {
  const checked = new WeakMap<RunContext, CountyRates[]>();
  return {
    id: IA_ISAC_REGISTER,
    states: ['IA'],
    titleMap: () => Promise.resolve(positions),
    async fetch(ctx) {
      checked.delete(ctx);
      if (ctx.today < IA_ISAC_FY27.from || ctx.today > IA_ISAC_FY27.through) return null;
      const session = await open(ctx);
      try {
        const { bytes, finalUrl } = await session.exportAfterForm({
          pageUrl: IA_ISAC_URL,
          state: 'IA',
          steps: [],
          exportSelector,
          exportVisibleTimeoutMs: 15_000,
          downloadTimeoutMs: 120_000,
          maxBytes: 500_000,
        });
        requireReport(finalUrl === IA_ISAC_URL + 'Report/DownloadReport');
        const sheets = readSheetsSync(bytes, 2);
        requireReport(sheets.length === 1 && sheets[0]);
        checked.set(ctx, readIowaRates(sheets[0].rows));
        return { edition: 'FY2027', downloaded_on: ctx.today, source_url: IA_ISAC_URL };
      } finally {
        await session.close();
      }
    },
    rows(ctx, state, units) {
      const report = checked.get(ctx);
      requireReport(state === 'IA' && report);
      const records = verifiedIowaRecords(report, units);
      return {
        [Symbol.asyncIterator]() {
          const iterator = records.values();
          return { next: () => Promise.resolve(iterator.next()) };
        },
      };
    },
  };
}
