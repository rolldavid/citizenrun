// Texas's state lobbying adapter (PIPE-money-lobbying-state; D-942 O-P) on the Texas Ethics
// Commission's Lobby Activities database, one zip of CSV files read through PIPE-fetch as `dataset`
// class and streamed entry by entry (nothing is stored, and no file is held whole). A Lobby
// Activities report is filed by a registrant: an individual lobbyist, or an entity that registered
// to report its own lobbying under the Commission's rules. Only an entity registrant is an employer
// (R1): its cover sheet's expenditure totals are its employer-year, and the persons its schedules
// name as benefiting are its official records. A report filed by an individual lobbyist is counted
// and never read further, so no lobbyist is named, and the on-behalf entities an individual lists
// are not read, because the report does not divide its totals between them. Addresses, venues and
// the signer are never read past the parser. A person's filed name stays in memory for the
// reviewed match (R3); no name is logged. The file carries no second total of the same figures, so
// every row is single-source. Every year the run asks for, from 2018 (D-1024), is read from the
// same zip.
import { createHash } from 'node:crypto';
import { PassThrough } from 'node:stream';
import type { Readable } from 'node:stream';
import { readDelimited } from '../../lib/csv.ts';
import { loadSources } from '../../lib/data-files.ts';
import type { SourceEntry } from '../../lib/data-files.ts';
import type { RunContext, StageResult } from '../../lib/runner.ts';
import { readZipSequential } from '../../lib/zip-stream.ts';
import { AmountFormatError, parseCents } from '../../money/amounts.ts';
import { editionsDiffer, storedEditions } from '../../money/lobbying-state/editions.ts';
import { LobbyDatasetError } from '../../money/lobbying-state/types.ts';
import type {
  LobbyAdapterReport,
  LobbyBenefitKind,
  LobbyEmployerYear,
  LobbyOfficialRecord,
  StateLobbyingAdapter,
} from '../../money/lobbying-state/types.ts';

export const TX_LOBBY_ADAPTER_ID = 'tx-lobby';
export const TX_LOBBY_ACTIVITIES = 'tx-lobby-activities';
export const TX_LOBBY_DATASETS = [TX_LOBBY_ACTIVITIES] as const;
/** The fault of a file whose header is not its data/sources.yaml `files` columns, or that is missing. */
export const TX_LOBBY_FIELDS_CHANGED = 'tx_lobby_fields_changed';

/** The largest zip read (it was 17 MB in December 2026; 08 7.1 caps a held file at 200 MB). */
export const TX_LOBBY_ZIP_MAX_BYTES = 200_000_000;

export const TX_LOBBY_COVER_FILE = 'LaCvr.csv';

/** The schedules that name a person benefiting: the record id's prefix and the benefit's kind. */
export const TX_LOBBY_SCHEDULES: Readonly<
  Record<string, { readonly prefix: string; readonly kind: LobbyBenefitKind }>
> = {
  'LaFood.csv': { prefix: 'food', kind: 'entertainment' },
  'LaEnt.csv': { prefix: 'ent', kind: 'entertainment' },
  'LaGift.csv': { prefix: 'gift', kind: 'gift' },
  'LaAwrd.csv': { prefix: 'award', kind: 'gift' },
  'LaTran.csv': { prefix: 'travel', kind: 'travel' },
  'LaEvnt.csv': { prefix: 'event', kind: 'other' },
};

/** The cover sheet's expenditure totals, summed into an entity's expenses. */
const EXPEND_COLUMNS = [
  'totalExpendTransportation',
  'totalExpendFood',
  'totalExpendEntertainment',
  'totalExpendGift',
  'totalExpendAward',
  'totalExpendEvent',
  'totalExpendMedia',
] as const;

/** The columns read from the cover sheet; every other column is passed over at parse. */
const COVER_COLUMNS = [
  'reportInfoIdent',
  'applicableYear',
  'filerIdent',
  'filerPersentTypeCd',
  'filerNameOrganization',
  ...EXPEND_COLUMNS,
] as const;
/** The columns read from a schedule; the travel schedule's row id is `lobactivityTravelId`. */
const SCHEDULE_COLUMNS = [
  'reportInfoIdent',
  'applicableYear',
  'recipientPersentTypeCd',
  'recipientNameFirst',
  'recipientNameLast',
  'recipientNamePrefixCd',
] as const;

const ROLE_MAX = 200;
const NUMERIC_ID = /^\d{1,12}$/;
const DECIMAL = /^\d{1,10}(\.\d{1,2})?$/;
const HTML = /text\/html/i;

export type TxLobbyOptions = {
  /** data/sources.yaml's entries; read from the repository when absent. */
  readonly sources?: () => Promise<readonly SourceEntry[]>;
};

type Report = {
  readonly reportId: string;
  readonly filerId: string;
  readonly name: string;
  readonly year: number;
  readonly expenses: number | null;
};

type Benefit = {
  readonly schedule: string;
  readonly reportId: string;
  readonly rowId: string;
  readonly name: string;
  readonly prefix: string | null;
  readonly reportYear: number;
  readonly activityYear: number | null;
  readonly amountText: string | null;
};

type ZipRead = {
  readonly reports: ReadonlyMap<string, Report>;
  readonly benefits: readonly Benefit[];
};

function oneLine(value: string | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

/** A Last-Modified date as an ISO instant; null when absent or not a date. */
function instantOf(httpDate: string | null): string | null {
  if (httpDate === null) return null;
  const time = Date.parse(httpDate);
  return Number.isNaN(time) ? null : new Date(time).toISOString();
}

/** A filed amount as the report gives it: the exact figure, or the range chosen from the list. */
export function txAmountText(row: Readonly<Record<string, string>>): string | null {
  const exact = oneLine(row['activityExactAmount']);
  const low = oneLine(row['activityAmountRangeLow']);
  const high = oneLine(row['activityAmountRangeHigh']);
  if (DECIMAL.test(exact)) return `$${exact}`;
  if (DECIMAL.test(low) && DECIMAL.test(high)) {
    return low === high ? `$${low}` : `$${low} to $${high}`;
  }
  return null;
}

function sumOrNull(values: readonly (number | null)[]): number | null {
  return values.every((value) => value === null)
    ? null
    : values.reduce<number>((sum, value) => sum + (value ?? 0), 0);
}

/** Texas's adapter; one per run (`report()` counts this instance's requests). */
export function createTxLobbyAdapter(opts: TxLobbyOptions = {}): StateLobbyingAdapter {
  const datasets: Record<string, StageResult['datasets'][string]> = {};
  const dropped = new Map<string, number>();
  const counts = { rowsRead: 0, requests: 0 };
  const reads = new Map<string, Promise<ZipRead>>();
  let sources: Promise<readonly SourceEntry[]> | null = null;

  const drop = (reason: string): void => {
    dropped.set(reason, (dropped.get(reason) ?? 0) + 1);
  };

  const entryOf = async (): Promise<SourceEntry & { files: NonNullable<SourceEntry['files']> }> => {
    sources ??= (opts.sources ?? (() => loadSources()))();
    const entry = (await sources).find((source) => source.id === TX_LOBBY_ACTIVITIES);
    if (entry?.files === undefined || !entry.url.startsWith('https://')) {
      throw new LobbyDatasetError(TX_LOBBY_ACTIVITIES, 'not_registered');
    }
    return entry as SourceEntry & { files: NonNullable<SourceEntry['files']> };
  };

  /** Cents of a cover total; null when empty, and null (counted) when negative or unreadable. */
  const centsOf = (value: string | undefined): number | null => {
    const text = oneLine(value);
    if (text === '') return null;
    try {
      const cents = parseCents(text);
      if (cents < 0) {
        drop('negative_amount');
        return null;
      }
      return cents;
    } catch (error) {
      if (error instanceof AmountFormatError) {
        drop('unparsable_amount');
        return null;
      }
      throw error;
    }
  };

  /**
   * Reads one CSV entry: the columns it reads must be registered, and its header must be the
   * registered columns; each row is handed on.
   */
  const readEntry = async (
    body: Readable,
    columns: readonly string[],
    read: readonly string[],
    onRow: (row: Readonly<Record<string, string>>) => void,
  ): Promise<void> => {
    if (read.some((name) => !columns.includes(name))) {
      throw new LobbyDatasetError(TX_LOBBY_ACTIVITIES, TX_LOBBY_FIELDS_CHANGED);
    }
    let header: readonly string[] | null = null;
    for await (const { record } of readDelimited(body, {
      delimiter: ',',
      header: true,
      encoding: 'utf8',
    })) {
      if (header === null) {
        header = record.map((name) => name.trim());
        if (header.length !== columns.length || header.some((name, i) => name !== columns[i])) {
          throw new LobbyDatasetError(TX_LOBBY_ACTIVITIES, TX_LOBBY_FIELDS_CHANGED);
        }
        continue;
      }
      counts.rowsRead += 1;
      const row: Record<string, string> = {};
      header.forEach((name, i) => {
        row[name] = record[i] ?? '';
      });
      onRow(row);
    }
  };

  /** The zip read once per run: the entity reports of the window and the benefits they list. */
  const readZip = (ctx: RunContext, years: readonly number[]): Promise<ZipRead> => {
    const key = [...years].sort((a, b) => a - b).join(',');
    let found = reads.get(key);
    if (found === undefined) {
      found = (async () => {
        const entry = await entryOf();
        const files = new Map(entry.files.map((file) => [file.name, file.columns]));
        const wanted = new Set(years);
        const reports = new Map<string, Report>();
        const benefits: Benefit[] = [];
        const seen = new Set<string>();
        const hash = createHash('sha256');
        const state: { failure: unknown; lastModified: string | null } = {
          failure: null,
          lastModified: null,
        };

        const onCover = (row: Readonly<Record<string, string>>): void => {
          const year = Number(row['applicableYear']);
          if (!wanted.has(year)) return;
          if (oneLine(row['filerPersentTypeCd']) !== 'ENTITY') {
            drop('individual_filer');
            return;
          }
          const reportId = oneLine(row['reportInfoIdent']);
          const filerId = oneLine(row['filerIdent']);
          const name = oneLine(row['filerNameOrganization']);
          if (!NUMERIC_ID.test(reportId) || !NUMERIC_ID.test(filerId) || name === '') {
            drop('row_unreadable');
            return;
          }
          reports.set(reportId, {
            reportId,
            filerId,
            name,
            year,
            expenses: sumOrNull(EXPEND_COLUMNS.map((column) => centsOf(row[column]))),
          });
        };

        const onSchedule =
          (schedule: string) =>
          (row: Readonly<Record<string, string>>): void => {
            const reportYear = Number(row['applicableYear']);
            if (!wanted.has(reportYear)) return;
            if (oneLine(row['recipientPersentTypeCd']) !== 'INDIVIDUAL') {
              drop('recipient_not_individual');
              return;
            }
            const rowId = oneLine(
              schedule === 'LaTran.csv' ? row['lobactivityTravelId'] : row['lobbyActivityId'],
            );
            const name = oneLine(
              `${row['recipientNameFirst'] ?? ''} ${row['recipientNameLast'] ?? ''}`,
            );
            const reportId = oneLine(row['reportInfoIdent']);
            if (!NUMERIC_ID.test(rowId) || !NUMERIC_ID.test(reportId) || name === '') {
              drop('row_unreadable');
              return;
            }
            const date = /^(\d{4})\d{4}$/.exec(oneLine(row['activityDate']));
            const prefix = oneLine(row['recipientNamePrefixCd']);
            benefits.push({
              schedule,
              reportId,
              rowId,
              name,
              prefix: prefix === '' ? null : prefix.slice(0, ROLE_MAX),
              reportYear,
              activityYear: date === null ? null : Number(date[1]),
              amountText: txAmountText(row),
            });
          };

        counts.requests += 1;
        const result = await ctx.fetcher.stream(
          {
            url: entry.url,
            class: 'dataset',
            state: 'TX',
            maxBytes: TX_LOBBY_ZIP_MAX_BYTES,
          },
          async (body, meta) => {
            state.lastModified = meta.lastModified;
            if (meta.status < 200 || meta.status > 299) {
              state.failure = new LobbyDatasetError(TX_LOBBY_ACTIVITIES, 'failed');
              return 'abort';
            }
            if (HTML.test(meta.contentType ?? '')) {
              // A page where the zip was expected is a gate or an error page, never parsed.
              state.failure = new LobbyDatasetError(TX_LOBBY_ACTIVITIES, 'layout_changed');
              return 'abort';
            }
            const tee = new PassThrough();
            body.on('data', (chunk: Buffer) => hash.update(chunk));
            body.on('error', (error) => tee.destroy(error));
            body.pipe(tee);
            try {
              await readZipSequential(tee, async (name, openEntry) => {
                const file = name.slice(name.lastIndexOf('/') + 1);
                const schedule = TX_LOBBY_SCHEDULES[file];
                if (file !== TX_LOBBY_COVER_FILE && schedule === undefined) return 'skip';
                const columns = files.get(file);
                if (columns === undefined) {
                  throw new LobbyDatasetError(TX_LOBBY_ACTIVITIES, TX_LOBBY_FIELDS_CHANGED);
                }
                seen.add(file);
                await readEntry(
                  openEntry(),
                  columns,
                  file === TX_LOBBY_COVER_FILE
                    ? COVER_COLUMNS
                    : [
                        ...SCHEDULE_COLUMNS,
                        file === 'LaTran.csv' ? 'lobactivityTravelId' : 'lobbyActivityId',
                      ],
                  file === TX_LOBBY_COVER_FILE ? onCover : onSchedule(file),
                );
                return 'consume';
              });
            } catch (error) {
              state.failure = error;
              body.destroy();
              tee.destroy();
              return 'abort';
            }
            return 'done';
          },
        );
        if (state.failure !== null) {
          if (state.failure instanceof LobbyDatasetError) throw state.failure;
          throw new LobbyDatasetError(TX_LOBBY_ACTIVITIES, 'layout_changed');
        }
        if (result.kind !== 'streamed' || result.aborted) {
          const refused =
            result.kind === 'disallowed' ||
            result.kind === 'challenge' ||
            (result.kind === 'error' && result.status === 403);
          throw new LobbyDatasetError(TX_LOBBY_ACTIVITIES, refused ? 'refused' : 'failed');
        }
        if ([TX_LOBBY_COVER_FILE, ...Object.keys(TX_LOBBY_SCHEDULES)].some((f) => !seen.has(f))) {
          throw new LobbyDatasetError(TX_LOBBY_ACTIVITIES, TX_LOBBY_FIELDS_CHANGED);
        }
        datasets[TX_LOBBY_ACTIVITIES] = {
          edition: instantOf(state.lastModified) ?? `sha256:${hash.digest('hex')}`,
          downloaded_on: ctx.today,
          source_url: entry.url,
        };
        return { reports, benefits };
      })();
      reads.set(key, found);
    }
    return found;
  };

  /** Per filer, the name of its newest report in the window. */
  const filerNames = (reports: ReadonlyMap<string, Report>): Map<string, string> => {
    const newest = new Map<string, Report>();
    for (const report of reports.values()) {
      const known = newest.get(report.filerId);
      if (known === undefined || Number(report.reportId) > Number(known.reportId)) {
        newest.set(report.filerId, report);
      }
    }
    return new Map([...newest].map(([filerId, report]) => [filerId, report.name]));
  };

  return {
    id: TX_LOBBY_ADAPTER_ID,
    state: 'TX',
    datasets: TX_LOBBY_DATASETS,
    keyDatasets: { employerYears: TX_LOBBY_ACTIVITIES, officialRecords: TX_LOBBY_ACTIVITIES },

    async *employerYears(ctx, years): AsyncIterable<LobbyEmployerYear> {
      const read = await readZip(ctx, years);
      const entry = await entryOf();
      const names = filerNames(read.reports);
      const groups = new Map<
        string,
        { filerId: string; year: number; expenses: (number | null)[] }
      >();
      for (const report of read.reports.values()) {
        const key = `${report.filerId}|${String(report.year)}`;
        const group = groups.get(key) ?? {
          filerId: report.filerId,
          year: report.year,
          expenses: [],
        };
        group.expenses.push(report.expenses);
        groups.set(key, group);
      }
      for (const group of [...groups.values()].sort(
        (a, b) => a.year - b.year || Number(a.filerId) - Number(b.filerId),
      )) {
        yield {
          employerId: group.filerId,
          employerNameAsFiled: names.get(group.filerId) ?? '',
          year: group.year,
          compensationCents: null,
          expensesCents: sumOrNull(group.expenses),
          sourceUrl: entry.url,
        };
      }
    },

    async *officialRecords(ctx, years): AsyncIterable<LobbyOfficialRecord> {
      const read = await readZip(ctx, years);
      const entry = await entryOf();
      const wanted = new Set(years);
      const names = filerNames(read.reports);
      for (const benefit of read.benefits) {
        const report = read.reports.get(benefit.reportId);
        if (report === undefined) {
          // A report of an individual lobbyist: the employer is not on the file.
          drop('benefit_individual_filer');
          continue;
        }
        const schedule = TX_LOBBY_SCHEDULES[benefit.schedule];
        if (schedule === undefined) continue;
        yield {
          recordId: `${schedule.prefix}-${benefit.rowId}`,
          kind: 'official_benefit',
          employerId: report.filerId,
          employerNameAsFiled: names.get(report.filerId) ?? report.name,
          officialNameAsFiled: benefit.name,
          roleText: benefit.prefix,
          year:
            benefit.activityYear !== null && wanted.has(benefit.activityYear)
              ? benefit.activityYear
              : benefit.reportYear,
          amountText: benefit.amountText,
          benefitKind: schedule.kind,
          sourceUrl: entry.url,
        };
      }
    },

    async changed(ctx): Promise<boolean> {
      const stored = (await storedEditions(ctx, 'TX'))?.[TX_LOBBY_ACTIVITIES];
      const storedTime = stored === undefined ? NaN : Date.parse(stored);
      if (stored === undefined || Number.isNaN(storedTime)) {
        return true;
      }
      const entry = await entryOf();
      const seen: { lastModified: string | null } = { lastModified: null };
      counts.requests += 1;
      // A conditional request: an unchanged file answers 304 and sends nothing (D-945).
      const result = await ctx.fetcher.stream(
        {
          url: entry.url,
          class: 'dataset',
          state: 'TX',
          maxBytes: TX_LOBBY_ZIP_MAX_BYTES,
          conditional: { etag: null, lastModified: new Date(storedTime).toUTCString() },
        },
        (_body, meta) => {
          seen.lastModified = meta.lastModified;
          return Promise.resolve('abort' as const);
        },
      );
      if (result.kind === 'not_modified') {
        return false;
      }
      if (result.kind === 'streamed') {
        return editionsDiffer(
          { [TX_LOBBY_ACTIVITIES]: stored },
          { [TX_LOBBY_ACTIVITIES]: instantOf(seen.lastModified) ?? 'unknown' },
        );
      }
      // What is left is a refusal (disallowed, a challenge or a 403) or an error.
      const refused = result.kind === 'error' ? result.status === 403 : true;
      throw new LobbyDatasetError(TX_LOBBY_ACTIVITIES, refused ? 'refused' : 'failed');
    },

    report(): LobbyAdapterReport {
      return {
        datasets: { ...datasets },
        rowsRead: counts.rowsRead,
        requests: counts.requests,
        rowsDropped: [...dropped]
          .map(([reason, count]) => ({ reason, count }))
          .sort((a, b) => (a.reason < b.reason ? -1 : a.reason > b.reason ? 1 : 0)),
      };
    },
  };
}
