// The LD-203 registrant link (PIPE-money-lobbying; D-582 item 7): each PAC name an organisation's
// LD-203 report lists, normalised, is matched exactly to the committees of the build and queued
// for the owner's review; only a link recorded in `data/funding/lda-registrants.yaml` gives a
// committee its registrant's ids, its name as it files and its LD-2 issue codes. A queued match
// never sets a field. Nothing here reads or returns a lobbyist's name (L-41).
import { BDonorEntitySchema } from '@citizenrun/shared/kinds';
import type { FundingFiles } from '../lib/data-files-funding.ts';
import { HOUSE_LDA_FORMAT } from '../sources/house-lda.ts';
import type { Ld203OrgReport, Ld2Registrant } from '../sources/house-lda.ts';
import type { BDonorEntity, CmRow } from './types.ts';

export const PAC_NAME_DROP_WORDS: readonly string[] = [
  'PAC',
  'POLITICAL',
  'ACTION',
  'COMMITTEE',
  'FUND',
  'INC',
  'INCORPORATED',
  'LLC',
  'LLP',
  'CORP',
  'CORPORATION',
  'CO',
  'COMPANY',
  'THE',
];

const DROP = new Set(PAC_NAME_DROP_WORDS);

/**
 * NFKD with combining marks removed, upper case, `&` as ` AND `, every character that is not a
 * letter, digit or space as a space; then the drop words and every one-letter word dropped.
 */
export function normalisePacName(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toUpperCase()
    .replaceAll('&', ' AND ')
    .replace(/[^\p{L}\p{N} ]/gu, ' ')
    .split(' ')
    .filter((token) => token.length > 1 && !DROP.has(token))
    .join(' ');
}

export type RegistrantQueueItem = {
  committeeId: string;
  cmName: string;
  cmCycle: number;
  designation: string | null;
  pacNameAsFiled: string;
  normalised: string;
  registrant: { houseRegId: string | null; senateRegId: string | null; nameAsFiled: string };
  ld203: { filingId: string; year: number; period: string };
  issueCodes: string[] | null;
  otherCommitteesWithSameName: string[];
};

export type RegistrantCounts = {
  pacNames: number;
  matched: number;
  notEntity: number;
  alreadyReviewed: number;
};

type Reviewed = FundingFiles['ldaRegistrants'];

const byteOrder = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

const committeeKey = (committeeId: string): string => `fec:${committeeId}`;

/** The LD-2 registrant of an LD-203 report: by its House id, else by its Senate id. */
function ld2Of(
  report: Pick<Ld203OrgReport, 'houseRegId' | 'senateRegId'>,
  ld2: ReadonlyMap<string, Ld2Registrant> | null,
): Ld2Registrant | null {
  if (ld2 === null) {
    return null;
  }
  const byHouse = report.houseRegId === null ? undefined : ld2.get(`house:${report.houseRegId}`);
  if (byHouse !== undefined) {
    return byHouse;
  }
  const bySenate =
    report.senateRegId === null ? undefined : ld2.get(`senate:${report.senateRegId}`);
  return bySenate ?? null;
}

/**
 * Exact matches of the LD-203 PAC names to the build's committees, for the owner's review. A
 * committee that is not an entity of the build, or that already has a reviewed entry, is counted
 * and not queued. Items are sorted by committee id, then filing id.
 */
export function proposeRegistrantLinks(input: {
  reports: readonly Ld203OrgReport[];
  cm: readonly CmRow[];
  entityCommittees: ReadonlySet<string>;
  reviewed: Reviewed;
  ld2: ReadonlyMap<string, Ld2Registrant> | null;
}): { queue: RegistrantQueueItem[]; counts: RegistrantCounts } {
  // Newest cycle first, so each committee's name, cycle and designation are its newest row's.
  const rows = [...input.cm].sort(
    (a, b) => b.cycle - a.cycle || byteOrder(a.committeeId, b.committeeId),
  );
  const newest = new Map<string, CmRow>();
  const byName = new Map<string, string[]>();
  for (const row of rows) {
    if (!newest.has(row.committeeId)) {
      newest.set(row.committeeId, row);
    }
    const key = normalisePacName(row.name);
    if (key === '') {
      continue;
    }
    const ids = byName.get(key) ?? [];
    if (!ids.includes(row.committeeId)) {
      ids.push(row.committeeId);
      byName.set(key, ids);
    }
  }
  const reviewed = new Set(input.reviewed.map((entry) => entry.entity));
  const counts: RegistrantCounts = { pacNames: 0, matched: 0, notEntity: 0, alreadyReviewed: 0 };
  const queue: RegistrantQueueItem[] = [];
  const queued = new Set<string>();
  for (const report of input.reports) {
    for (const pacName of report.pacNames) {
      counts.pacNames += 1;
      const normalised = normalisePacName(pacName);
      const ids = normalised === '' ? undefined : byName.get(normalised);
      if (ids === undefined) {
        continue;
      }
      counts.matched += 1;
      for (const committeeId of ids) {
        if (!input.entityCommittees.has(committeeId)) {
          counts.notEntity += 1;
          continue;
        }
        if (reviewed.has(committeeKey(committeeId))) {
          counts.alreadyReviewed += 1;
          continue;
        }
        const seen = `${committeeId}|${report.filingId}`;
        if (queued.has(seen)) {
          continue;
        }
        queued.add(seen);
        const row = newest.get(committeeId) as CmRow;
        queue.push({
          committeeId,
          cmName: row.name,
          cmCycle: row.cycle,
          designation: row.designation,
          pacNameAsFiled: pacName,
          normalised,
          registrant: {
            houseRegId: report.houseRegId,
            senateRegId: report.senateRegId,
            nameAsFiled: report.organisationName,
          },
          ld203: { filingId: report.filingId, year: report.year, period: report.period },
          issueCodes: ld2Of(report, input.ld2)?.issueCodes ?? null,
          otherCommitteesWithSameName: ids.filter((id) => id !== committeeId).sort(byteOrder),
        });
      }
    }
  }
  queue.sort(
    (a, b) =>
      byteOrder(a.committeeId, b.committeeId) || byteOrder(a.ld203.filingId, b.ld203.filingId),
  );
  return { queue, counts };
}

/** How a linked registrant's LD-2 reports were found, for the run report. */
export type RegistrantJoin = 'house' | 'senate' | 'none';

/** The newer of two LD-203 reports: the later year, then the later half, then the greater filing id. */
function newerLd203(a: Ld203OrgReport, b: Ld203OrgReport, periods: readonly string[]): boolean {
  if (a.year !== b.year) {
    return a.year > b.year;
  }
  const ha = periods.indexOf(a.period);
  const hb = periods.indexOf(b.period);
  if (ha !== hb) {
    return ha > hb;
  }
  return a.filingId > b.filingId;
}

const LD203_HALVES: readonly string[] =
  HOUSE_LDA_FORMAT === null
    ? []
    : [HOUSE_LDA_FORMAT.periods.midYear, HOUSE_LDA_FORMAT.periods.yearEnd];

function sameFields(
  entity: BDonorEntity,
  next: Pick<BDonorEntity, 'lda_registrant_ids' | 'lda_registrant_name' | 'lda_issue_codes'>,
): boolean {
  return (
    JSON.stringify([
      entity.lda_registrant_ids,
      entity.lda_registrant_name,
      entity.lda_issue_codes,
    ]) === JSON.stringify([next.lda_registrant_ids, next.lda_registrant_name, next.lda_issue_codes])
  );
}

/**
 * The registrant fields of every entity with a reviewed entry: its ids, the name on the newest
 * joined LD-2 report (else on the newest LD-203 organisation report carrying one of its ids) and
 * the sorted union of the joined LD-2 reports' issue codes (null when none joins). With no name
 * found the three fields stay null and the entity is listed in `notFound`. An entity with no entry
 * has all three null. `joins` says, per linked entity, how its LD-2 reports were found.
 */
export function applyRegistrants(input: {
  entities: readonly BDonorEntity[];
  reviewed: Reviewed;
  reports: readonly Ld203OrgReport[];
  ld2: ReadonlyMap<string, Ld2Registrant> | null;
}): { entities: BDonorEntity[]; notFound: string[]; joins: Record<string, RegistrantJoin> } {
  const entries = new Map(input.reviewed.map((entry) => [entry.entity, entry]));
  const notFound: string[] = [];
  const joins: Record<string, RegistrantJoin> = {};
  const entities = input.entities.map((entity) => {
    const entry = entries.get(entity.source_key);
    let next: Pick<BDonorEntity, 'lda_registrant_ids' | 'lda_registrant_name' | 'lda_issue_codes'> =
      {
        lda_registrant_ids: null,
        lda_registrant_name: null,
        lda_issue_codes: null,
      };
    if (entry !== undefined) {
      const ids = [...entry.registrant_ids].sort(byteOrder);
      const idSet = new Set(ids);
      const carrying = input.reports.filter(
        (report) => report.houseRegId !== null && idSet.has(report.houseRegId),
      );
      const joined: Ld2Registrant[] = [];
      let join: RegistrantJoin = 'none';
      if (input.ld2 !== null) {
        for (const id of ids) {
          const found = input.ld2.get(`house:${id}`);
          if (found !== undefined) {
            joined.push(found);
            join = 'house';
          }
        }
        const senateIds = new Set(
          carrying.map((report) => report.senateRegId).filter((id): id is string => id !== null),
        );
        for (const id of [...senateIds].sort(byteOrder)) {
          const found = input.ld2.get(`senate:${id}`);
          if (found !== undefined && !joined.includes(found)) {
            joined.push(found);
            if (join === 'none') {
              join = 'senate';
            }
          }
        }
      }
      const newestLd2 = joined.reduce<Ld2Registrant | null>(
        (best, report) =>
          best === null ||
          report.filingDate > best.filingDate ||
          (report.filingDate === best.filingDate && report.registrantName > best.registrantName)
            ? report
            : best,
        null,
      );
      const newestReport = carrying.reduce<Ld203OrgReport | null>(
        (best, report) => (best === null || newerLd203(report, best, LD203_HALVES) ? report : best),
        null,
      );
      const name = newestLd2?.registrantName ?? newestReport?.organisationName ?? null;
      joins[entity.source_key] = join;
      if (name === null) {
        notFound.push(entity.source_key);
      } else {
        next = {
          lda_registrant_ids: ids,
          lda_registrant_name: name,
          lda_issue_codes:
            joined.length === 0
              ? null
              : [...new Set(joined.flatMap((report) => report.issueCodes))].sort(byteOrder),
        };
      }
    }
    if (sameFields(entity, next)) {
      return entity;
    }
    return BDonorEntitySchema.parse({ ...entity, ...next });
  });
  return { entities, notFound: notFound.sort(byteOrder), joins };
}
