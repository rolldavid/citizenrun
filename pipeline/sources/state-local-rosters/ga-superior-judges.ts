// Georgia Superior Court Judges directory reader (`ga-superior-judges`):
// Combines the public OpenElections copy of Georgia's May 2024 nonpartisan general election and
// June 2024 runoff exports (`openelections-sources-ga`) with the Association County Commissioners
// of Georgia (ACCG) May 2026 election results CSV (`ers.accg.org`) to emit sitting and incoming
// Superior Court judges across all 51 Georgia judicial circuits.
//
// Safety & accuracy guards:
// - Streams every remote payload strictly in memory (`transientStream: true`).
// - Verifies a minimum 2024 Superior Court contest floor (>= 135) before publishing.
// - Never emits judge contact data (no phone, email, or address).
// - Preserves last-good rows on fetch or format failure.
import type { RunContext } from '../../lib/runner.ts';
import { readInMemory } from '../../lib/fetch/recipes/json-export.ts';
import {
  GA_ACCG_JUNE_2026_RUNOFF_URL,
  GA_ACCG_MAY_2026_URL,
  GA_OPENELECTIONS_JUN_2024_RUNOFF_URL,
  GA_OPENELECTIONS_MAY_2024_URL,
  extractGaStateCourtJudges,
  extractGaSuperiorCourtJudges,
  parseGaAccgCsv,
  parseGaData,
} from '../state-results/ga.ts';
import type { ContestTally } from '../state-results/types.ts';
import { cleanRows, countsOf, directoryRow, failureOf, holderName, readFailure } from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';

export const SOURCE_IDS = ['ga-superior-judges'] as const;

export const GA_SUPERIOR_JUDGES: DirectorySource = {
  key: 'ga-superior-judges',
  state: 'GA',
  name: 'Georgia Superior Court Judges (2024 State Results Archive & 2026 ACCG Results)',
  publisher: 'OpenElections / Association County Commissioners of Georgia (ACCG)',
  url: GA_OPENELECTIONS_MAY_2024_URL,
  hosts: ['raw.githubusercontent.com', 'ers.accg.org'],
  form: 'json',
  cadence: 'monthly',
  terms: {
    decision: 'allow',
    url: 'https://openelections.net/about/',
    sentence:
      'Public OpenElections source copy of Georgia Secretary of State May/June 2024 election results paired with public ACCG county election results CSV exports.',
    readOn: '2026-12-27',
  },
  fields: ['officeTitle', 'seat', 'holder', 'termStart', 'termEnd', 'selection'],
  notes:
    'Extracts Georgia Superior Court judges across all 51 judicial circuits from May 2024 nonpartisan general + June 2024 runoff exports and May 2026 ACCG results; court pages take precedence where Governor appointments changed seats between elections.',
};

const MAX_EXPORT_BYTES = 20_000_000;
const MIN_2024_SUPERIOR_JUDGES = 135;

const GA_CONSOLIDATED_STATE_COURT_UNITS: Readonly<
  Record<string, { readonly name: string; readonly kind: 'city' }>
> = {
  bibb: { name: 'Macon-Bibb County', kind: 'city' },
  clarke: { name: 'Athens-Clarke County unified government', kind: 'city' },
  muscogee: { name: 'Columbus city', kind: 'city' },
};

/**
 * Converts parsed Georgia May/June 2024 and May/June 2026 tallies into `DirectoryRow` records
 * for Georgia Superior Court judges across all 51 judicial circuits and State Court judges from
 * the May/June 2026 ACCG results (terms beginning January 1, 2027).
 */
export function buildGaSuperiorJudgeRows(
  input: {
    readonly may2024Tallies?: readonly ContestTally[];
    readonly jun2024RunoffTallies?: readonly ContestTally[];
    readonly may2026Tallies?: readonly ContestTally[];
    readonly jun2026RunoffTallies?: readonly ContestTally[];
  },
  today: string,
): { readonly rows: DirectoryRow[]; readonly droppedContact: number; readonly unread: number } {
  const winners = extractGaSuperiorCourtJudges(input);
  const stateCourtWinners = extractGaStateCourtJudges({
    ...(input.may2026Tallies !== undefined ? { may2026Tallies: input.may2026Tallies } : {}),
    ...(input.jun2026RunoffTallies !== undefined
      ? { jun2026RunoffTallies: input.jun2026RunoffTallies }
      : {}),
  });
  const rawRows: DirectoryRow[] = [];
  let unread = 0;

  for (const winner of winners) {
    const holder = holderName(winner.winnerName);
    if (!holder?.first || !holder.last) {
      unread += 1;
      continue;
    }
    const sourceUrl =
      winner.sourceKind === 'openelections_2024'
        ? winner.decidedIn === 'nonpartisan_runoff'
          ? GA_OPENELECTIONS_JUN_2024_RUNOFF_URL
          : GA_OPENELECTIONS_MAY_2024_URL
        : winner.decidedIn === 'nonpartisan_runoff'
          ? GA_ACCG_JUNE_2026_RUNOFF_URL
          : GA_ACCG_MAY_2026_URL;
    const cycleLabel =
      winner.electionYear === 2024
        ? winner.decidedIn === 'nonpartisan_runoff'
          ? 'June 2024 Nonpartisan Runoff'
          : 'May 2024 Nonpartisan General'
        : winner.decidedIn === 'nonpartisan_runoff'
          ? 'June 2026 Nonpartisan Runoff'
          : 'May 2026 Nonpartisan General';

    rawRows.push(
      directoryRow({
        directory: GA_SUPERIOR_JUDGES.key,
        unit: { state: 'GA', name: 'Georgia', kind: null, county: null },
        officeTitle: winner.officeTitle,
        bodyName: `${winner.circuitName} Judicial Circuit Superior Court`,
        seat: winner.seatTag,
        holder,
        party: null,
        termStart: winner.termStart,
        termEnd: winner.termEnd,
        selection: 'elected',
        sourceUrl,
        quote: [
          cycleLabel,
          `${winner.officeTitle} (${winner.seatTag})`,
          winner.winnerName,
          `${String(winner.winnerVotes)} of ${String(winner.totalVotes)} votes`,
        ].join(' … '),
        readOn: today,
        asOf: winner.electionDate,
      }),
    );
  }

  for (const winner of stateCourtWinners) {
    const holder = holderName(winner.winnerName);
    if (!holder?.first || !holder.last) {
      unread += 1;
      continue;
    }
    const consolidated = GA_CONSOLIDATED_STATE_COURT_UNITS[winner.countyName.toLowerCase()];
    const unit =
      consolidated !== undefined
        ? { state: 'GA', name: consolidated.name, kind: consolidated.kind, county: null }
        : {
            state: 'GA',
            name: `${winner.countyName} County`,
            kind: 'county' as const,
            county: null,
          };
    const sourceUrl =
      winner.decidedIn === 'nonpartisan_runoff'
        ? GA_ACCG_JUNE_2026_RUNOFF_URL
        : GA_ACCG_MAY_2026_URL;
    const cycleLabel =
      winner.decidedIn === 'nonpartisan_runoff'
        ? 'June 2026 Nonpartisan Runoff'
        : 'May 2026 Nonpartisan General';

    rawRows.push(
      directoryRow({
        directory: GA_SUPERIOR_JUDGES.key,
        unit,
        officeTitle: winner.officeTitle,
        bodyName: `State Court of ${winner.countyName} County`,
        seat: winner.seatTag,
        holder,
        party: null,
        termStart: winner.termStart,
        termEnd: winner.termEnd,
        selection: 'elected',
        sourceUrl,
        quote: [
          cycleLabel,
          `${winner.officeTitle} (${winner.seatTag})`,
          winner.winnerName,
          `${String(winner.winnerVotes)} of ${String(winner.totalVotes)} votes`,
        ].join(' … '),
        readOn: today,
        asOf: winner.electionDate,
      }),
    );
  }

  const cleaned = cleanRows(rawRows);
  return {
    rows: cleaned.rows,
    droppedContact: cleaned.droppedContact,
    unread,
  };
}

/**
 * Streams the 2024 OpenElections GA exports and 2026 ACCG CSV exports in memory and returns
 * Superior Court judge directory rows across Georgia's 51 circuits.
 */
export async function readGaSuperiorJudges(ctx: RunContext): Promise<DirectoryRead> {
  const directory = GA_SUPERIOR_JUDGES.key;
  const refused: string[] = [];
  const failed: string[] = [];
  let documents = 0;

  const fetchBytes = async (url: string, label: string): Promise<Uint8Array | null> => {
    const answer = await readInMemory(
      ctx.fetcher,
      {
        url,
        class: 'adapter',
        method: 'GET',
        state: 'GA',
        transientStream: true,
        purpose: `directory:${directory}:${label}`,
      },
      MAX_EXPORT_BYTES,
    );
    if (answer.kind !== 'read') {
      const outcome = readFailure(directory, failureOf(url, answer));
      if (outcome.kind === 'refused') refused.push(url);
      else failed.push(url);
      return null;
    }
    documents += 1;
    return answer.bytes;
  };

  const [may2024Bytes, jun2024Bytes, may2026Bytes, jun2026Bytes] = await Promise.all([
    fetchBytes(GA_OPENELECTIONS_MAY_2024_URL, 'may2024'),
    fetchBytes(GA_OPENELECTIONS_JUN_2024_RUNOFF_URL, 'jun2024'),
    fetchBytes(GA_ACCG_MAY_2026_URL, 'may2026'),
    fetchBytes(GA_ACCG_JUNE_2026_RUNOFF_URL, 'jun2026'),
  ]);

  if (documents === 0) {
    if (refused.length > 0) {
      return { kind: 'refused', directory, url: GA_OPENELECTIONS_MAY_2024_URL, status: null };
    }
    return { kind: 'fetch_error', directory, url: GA_OPENELECTIONS_MAY_2024_URL };
  }

  let may2024Tallies: readonly ContestTally[] | undefined;
  let jun2024RunoffTallies: readonly ContestTally[] | undefined;
  let may2026Tallies: readonly ContestTally[] | undefined;
  let jun2026RunoffTallies: readonly ContestTally[] | undefined;

  try {
    if (may2024Bytes !== null) may2024Tallies = parseGaData(may2024Bytes);
    if (jun2024Bytes !== null) jun2024RunoffTallies = parseGaData(jun2024Bytes);
    if (may2026Bytes !== null) may2026Tallies = parseGaAccgCsv(may2026Bytes);
    if (jun2026Bytes !== null) {
      jun2026RunoffTallies = parseGaAccgCsv(jun2026Bytes, {
        electionLabel: 'June 2026 Nonpartisan Runoff',
      });
    }
  } catch {
    return { kind: 'format', directory, url: GA_OPENELECTIONS_MAY_2024_URL };
  }

  const built = buildGaSuperiorJudgeRows(
    {
      ...(may2024Tallies !== undefined ? { may2024Tallies } : {}),
      ...(jun2024RunoffTallies !== undefined ? { jun2024RunoffTallies } : {}),
      ...(may2026Tallies !== undefined ? { may2026Tallies } : {}),
      ...(jun2026RunoffTallies !== undefined ? { jun2026RunoffTallies } : {}),
    },
    ctx.today,
  );

  // Guard against truncated 2024 files when the 2024 export loaded.
  const count2024 = built.rows.filter((r) => (r.asOf ?? '').startsWith('2024-')).length;
  if (may2024Bytes !== null && count2024 < MIN_2024_SUPERIOR_JUDGES) {
    return { kind: 'format', directory, url: GA_OPENELECTIONS_MAY_2024_URL };
  }
  if (built.rows.length === 0) {
    return { kind: 'format', directory, url: GA_OPENELECTIONS_MAY_2024_URL };
  }

  return {
    kind: 'ok',
    directory,
    rows: built.rows,
    counts: countsOf(built.rows, documents, built.droppedContact, built.unread),
    refused,
    failed,
    unreadLines: [],
  };
}
