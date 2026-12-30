// Places sitting judges from the batch-2 statewide appellate and trial-court directory adapters
// onto their exact non-placeholder judicial offices in `s09-local`.
import { nameKey, type BJurisdiction, type BOffice } from '@citizenrun/shared';
import { resolveDirectoryCheck } from './roster-retention.ts';
import { z } from 'zod';
import { AL_ALACOURT_JUDGES } from '../../sources/state-local-rosters/al-alacourt-judges.ts';
import { AR_DISTRICT_JUDGES } from '../../sources/state-local-rosters/ar-district-judges.ts';
import { AZ_APPELLATE_JUDGES } from '../../sources/state-local-rosters/az-appellate-judges.ts';
import { AZ_MARICOPA_JUDGES } from '../../sources/state-local-rosters/az-maricopa-judges.ts';
import { AZ_MARICOPA_JUSTICES } from '../../sources/state-local-rosters/az-maricopa-justices.ts';
import { CA_ALAMEDA_JUDGES } from '../../sources/state-local-rosters/ca-alameda-judges.ts';
import { CA_APPELLATE_JUDGES } from '../../sources/state-local-rosters/ca-appellate-judges.ts';
import { CA_FRESNO_JUDGES } from '../../sources/state-local-rosters/ca-fresno-judges.ts';
import { CA_KERN_JUDGES } from '../../sources/state-local-rosters/ca-kern-judges.ts';
import { CA_MARIN_JUDGES } from '../../sources/state-local-rosters/ca-marin-judges.ts';
import { CA_MONTEREY_JUDGES } from '../../sources/state-local-rosters/ca-monterey-judges.ts';
import { CA_OC_JUDGES } from '../../sources/state-local-rosters/ca-oc-judges.ts';
import { CA_SANMATEO_JUDGES } from '../../sources/state-local-rosters/ca-sanmateo-judges.ts';
import { CA_SANTABARBARA_JUDGES } from '../../sources/state-local-rosters/ca-santabarbara-judges.ts';
import { CA_SANTACRUZ_JUDGES } from '../../sources/state-local-rosters/ca-santacruz-judges.ts';
import { CA_SOLANO_JUDGES } from '../../sources/state-local-rosters/ca-solano-judges.ts';
import { CA_SONOMA_JUDGES } from '../../sources/state-local-rosters/ca-sonoma-judges.ts';
import { CA_STANISLAUS_JUDGES } from '../../sources/state-local-rosters/ca-stanislaus-judges.ts';
import {
  CA_BUTTE_JUDGES,
  CA_GLENN_JUDGES,
  CA_PLACER_JUDGES,
  CA_SANTACLARA_JUDGES,
  CA_SF_JUDGES,
  CA_TUOLUMNE_JUDGES,
} from '../../sources/state-local-rosters/ca-superior-judges-extra.ts';
import { CA_VENTURA_JUDGES } from '../../sources/state-local-rosters/ca-ventura-judges.ts';
import { FL_10CIR_JUDGES } from '../../sources/state-local-rosters/fl-10cir-judges.ts';
import { FL_11CIR_JUDGES } from '../../sources/state-local-rosters/fl-11cir-judges.ts';
import { FL_12CIR_JUDGES } from '../../sources/state-local-rosters/fl-12cir-judges.ts';
import { FL_13CIR_JUDGES } from '../../sources/state-local-rosters/fl-13cir-judges.ts';
import { FL_14CIR_JUDGES } from '../../sources/state-local-rosters/fl-14cir-judges.ts';
import { FL_15CIR_JUDGES } from '../../sources/state-local-rosters/fl-15cir-judges.ts';
import { FL_16CIR_JUDGES } from '../../sources/state-local-rosters/fl-16cir-judges.ts';
import { FL_17CIR_JUDGES } from '../../sources/state-local-rosters/fl-17cir-judges.ts';
import { FL_18CIR_JUDGES } from '../../sources/state-local-rosters/fl-18cir-judges.ts';
import { FL_19CIR_JUDGES } from '../../sources/state-local-rosters/fl-19cir-judges.ts';
import { FL_DCA_JUDGES } from '../../sources/state-local-rosters/fl-dca-judges.ts';
import { FL_1CIR_JUDGES } from '../../sources/state-local-rosters/fl-1cir-judges.ts';
import { FL_20CIR_JUDGES } from '../../sources/state-local-rosters/fl-20cir-judges.ts';
import { FL_2CIR_JUDGES } from '../../sources/state-local-rosters/fl-2cir-judges.ts';
import { FL_3CIR_JUDGES } from '../../sources/state-local-rosters/fl-3cir-judges.ts';
import { FL_4CIR_JUDGES } from '../../sources/state-local-rosters/fl-4cir-judges.ts';
import { FL_5CIR_JUDGES } from '../../sources/state-local-rosters/fl-5cir-judges.ts';
import { FL_6CIR_JUDGES } from '../../sources/state-local-rosters/fl-6cir-judges.ts';
import { FL_7CIR_JUDGES } from '../../sources/state-local-rosters/fl-7cir-judges.ts';
import { FL_8CIR_JUDGES } from '../../sources/state-local-rosters/fl-8cir-judges.ts';
import { FL_9CIR_JUDGES } from '../../sources/state-local-rosters/fl-9cir-judges.ts';
import { FL_DOS_ELECTED } from '../../sources/state-local-rosters/fl-dos-elected.ts';
import { GA_APPELLATE_JUDGES } from '../../sources/state-local-rosters/ga-appellate-judges.ts';
import { GA_SUPERIOR_JUDGES } from '../../sources/state-local-rosters/ga-superior-judges.ts';
import { ID_TRIAL_JUDGES } from '../../sources/state-local-rosters/id-trial-judges.ts';
import { IL_APPELLATE_JUDGES } from '../../sources/state-local-rosters/il-appellate-judges.ts';
import { IL_COOK_CIRCUIT_JUDGES } from '../../sources/state-local-rosters/il-cook-circuit-judges.ts';
import {
  IL_SBE_OFFICIALS,
  ilJudicialTermBoundary,
} from '../../sources/state-local-rosters/il-sbe-officials.ts';
import { IL_SUPREME_COURT } from '../../sources/state-local-rosters/il-supreme-court.ts';
import { IN_COURTS_JUDGES } from '../../sources/state-local-rosters/in-courts-judges.ts';
import { KY_APPELLATE_JUDGES } from '../../sources/state-local-rosters/ky-appellate-judges.ts';
import { MD_MSA_APPELLATE_JUDGES } from '../../sources/state-local-rosters/md-msa-appellate-judges.ts';
import { MD_MSA_CIRCUIT_JUDGES } from '../../sources/state-local-rosters/md-msa-circuit-judges.ts';
import { MI_COURTS_DIRECTORY } from '../../sources/state-local-rosters/mi-courts-directory.ts';
import { MN_CFB_OFFICIALS } from '../../sources/state-local-rosters/mn-cfb-officials.ts';
import { MO_APPELLATE_JUDGES } from '../../sources/state-local-rosters/mo-appellate-judges.ts';
import { MO_CIRCUIT_JUDGES } from '../../sources/state-local-rosters/mo-circuit-judges.ts';
import { MT_SUPREME_COURT } from '../../sources/state-local-rosters/mt-supreme-court.ts';
import { NE_JUDICIAL_JUDGES } from '../../sources/state-local-rosters/ne-judicial-judges.ts';
import { NM_DISTRICT_JUDGES } from '../../sources/state-local-rosters/nm-district-judges.ts';
import { NM_METRO_JUDGES } from '../../sources/state-local-rosters/nm-metro-judges.ts';
import { OH_SUPREME_COURT } from '../../sources/state-local-rosters/oh-supreme-court.ts';
import { OK_SEB_JUDGES } from '../../sources/state-local-rosters/ok-seb-judges.ts';
import { OR_JUDGES } from '../../sources/state-local-rosters/or-judges.ts';
import { PA_MDJ } from '../../sources/state-local-rosters/pa-magisterial-judges.ts';
import { SD_SUPREME_COURT } from '../../sources/state-local-rosters/sd-supreme-court.ts';
import { WA_COURTS } from '../../sources/state-local-rosters/wa-courts.ts';
import { WI_APPEALS_JUDGES } from '../../sources/state-local-rosters/wi-appeals-judges.ts';
import { WI_MUNICIPAL_JUDGES } from '../../sources/state-local-rosters/wi-municipal-judges.ts';
import type { RosterHolding } from '../s09-local.ts';
import type { OfficeRefRow } from '../shared/office-ref.ts';
import { directoryPlaceKey } from './directory-match.ts';
import type { DirectoryHolder, RosterRead, StoredDirectories } from './state.ts';

const BATCH2_KEYS_BY_STATE: Readonly<Record<string, readonly string[]>> = {
  AL: [AL_ALACOURT_JUDGES.key],
  AR: [AR_DISTRICT_JUDGES.key],
  AZ: [AZ_APPELLATE_JUDGES.key, AZ_MARICOPA_JUDGES.key, AZ_MARICOPA_JUSTICES.key],
  CA: [
    CA_APPELLATE_JUDGES.key,
    CA_OC_JUDGES.key,
    CA_ALAMEDA_JUDGES.key,
    CA_FRESNO_JUDGES.key,
    CA_STANISLAUS_JUDGES.key,
    CA_MONTEREY_JUDGES.key,
    CA_MARIN_JUDGES.key,
    CA_KERN_JUDGES.key,
    CA_VENTURA_JUDGES.key,
    CA_SANMATEO_JUDGES.key,
    CA_SANTABARBARA_JUDGES.key,
    CA_SOLANO_JUDGES.key,
    CA_SANTACRUZ_JUDGES.key,
    CA_SONOMA_JUDGES.key,
    CA_SF_JUDGES.key,
    CA_SANTACLARA_JUDGES.key,
    CA_PLACER_JUDGES.key,
    CA_BUTTE_JUDGES.key,
    CA_TUOLUMNE_JUDGES.key,
    CA_GLENN_JUDGES.key,
  ],
  FL: [
    FL_1CIR_JUDGES.key,
    FL_2CIR_JUDGES.key,
    FL_3CIR_JUDGES.key,
    FL_4CIR_JUDGES.key,
    FL_5CIR_JUDGES.key,
    FL_6CIR_JUDGES.key,
    FL_7CIR_JUDGES.key,
    FL_8CIR_JUDGES.key,
    FL_9CIR_JUDGES.key,
    FL_10CIR_JUDGES.key,
    FL_11CIR_JUDGES.key,
    FL_12CIR_JUDGES.key,
    FL_13CIR_JUDGES.key,
    FL_14CIR_JUDGES.key,
    FL_15CIR_JUDGES.key,
    FL_16CIR_JUDGES.key,
    FL_17CIR_JUDGES.key,
    FL_18CIR_JUDGES.key,
    FL_DCA_JUDGES.key,
    FL_19CIR_JUDGES.key,
    FL_20CIR_JUDGES.key,
    FL_DOS_ELECTED.key,
  ],
  GA: [GA_APPELLATE_JUDGES.key, GA_SUPERIOR_JUDGES.key],
  ID: [ID_TRIAL_JUDGES.key],
  IL: [
    IL_SUPREME_COURT.key,
    IL_APPELLATE_JUDGES.key,
    IL_COOK_CIRCUIT_JUDGES.key,
    IL_SBE_OFFICIALS.key,
  ],
  IN: [IN_COURTS_JUDGES.key],
  KY: [KY_APPELLATE_JUDGES.key],
  MD: [MD_MSA_CIRCUIT_JUDGES.key, MD_MSA_APPELLATE_JUDGES.key],
  MI: [MI_COURTS_DIRECTORY.key],
  MN: [MN_CFB_OFFICIALS.key],
  MO: [MO_APPELLATE_JUDGES.key, MO_CIRCUIT_JUDGES.key],
  MT: [MT_SUPREME_COURT.key],
  NE: [NE_JUDICIAL_JUDGES.key],
  NM: [NM_DISTRICT_JUDGES.key, NM_METRO_JUDGES.key],
  NY: [
    'ny-clinton-local-directory',
    'ny-oneida-local-directory',
    'ny-tioga-local-directory',
    'ny-monroe-local-directory',
    'ny-erie-local-directory',
  ],
  OH: [OH_SUPREME_COURT.key],
  OK: [OK_SEB_JUDGES.key],
  OR: [OR_JUDGES.key],
  PA: [PA_MDJ.key],
  SD: [SD_SUPREME_COURT.key],
  WA: [WA_COURTS.key],
  WI: [WI_APPEALS_JUDGES.key, WI_MUNICIPAL_JUDGES.key],
};

// Mixed-book directories (such as IL SBE and MN CFB official lists) must NOT be excluded from
// the general local-officials loop by `isStateJudgeBatch2Directory`, because their non-judicial
// rows are placed there while their judicial rows are placed here.
const MIXED_BATCH2_KEYS: ReadonlySet<string> = new Set([
  IL_SBE_OFFICIALS.key,
  MN_CFB_OFFICIALS.key,
  'ny-clinton-local-directory',
  'ny-oneida-local-directory',
  'ny-tioga-local-directory',
  'ny-monroe-local-directory',
  'ny-erie-local-directory',
]);

const ALL_BATCH2_KEYS: ReadonlySet<string> = new Set(
  Object.values(BATCH2_KEYS_BY_STATE)
    .flat()
    .filter((key) => !MIXED_BATCH2_KEYS.has(key)),
);

const JUDICIAL_OFFICE_TYPES: ReadonlySet<string> = new Set([
  'state-appellate-judge',
  'trial-judge',
  'justice-of-the-peace',
]);

const IsoDateSchema = z.iso.date();

/** True when `directory` is one of the batch-2 judicial roster directory keys. */
export function isStateJudgeBatch2Directory(directory: string): boolean {
  return ALL_BATCH2_KEYS.has(directory);
}

/** True when `state` has one or more batch-2 judicial roster readers. */
export function hasStateJudgeBatch2(state: string): boolean {
  return BATCH2_KEYS_BY_STATE[state] !== undefined;
}

function fullIsoDate(value: string | null | undefined): string | null {
  return value !== null && value !== undefined && IsoDateSchema.safeParse(value).success
    ? value
    : null;
}

function normalizedBatch2StateTitle(state: string, title: string): string {
  if (state === 'NE') {
    return title.replace(
      /^(Judge of the Nebraska (?:Supreme Court|Court of Appeals)), District ([1-6])$/u,
      '$1, Supreme Court Judicial District $2',
    );
  }
  if (state === 'IL') {
    return title.replace(
      /\bTwenty-(First|Second|Third|Fourth)\b/u,
      (_, second: string) => `Twenty-${second.toLowerCase()}`,
    );
  }
  return title;
}

function normalizedBatch2CountyTitle(state: string, title: string): string {
  if (state === 'IL') {
    const legacyResident =
      /^Resident Circuit Judge, ([A-Za-z-]+) Judicial Circuit, ([A-Za-z.' -]+ County)$/u.exec(
        title,
      );
    if (legacyResident?.[1] && legacyResident[2]) {
      const ord = legacyResident[1].replace(
        /^Twenty-(First|Second|Third|Fourth)$/iu,
        (_, second: string) => `Twenty-${second.toLowerCase()}`,
      );
      return `${legacyResident[2]} Resident Circuit Judge, ${ord} Circuit`;
    }
    return title.replace(
      /\bTwenty-(First|Second|Third|Fourth)\b/u,
      (_, second: string) => `Twenty-${second.toLowerCase()}`,
    );
  }
  return title;
}

function isExpiredJudicialTerm(
  directory: string,
  termEnd: string | null | undefined,
  todayIso: string,
): boolean {
  if (!termEnd) return false;
  const iso = fullIsoDate(termEnd);
  if (iso !== null) return iso <= todayIso;
  if (directory === IL_SBE_OFFICIALS.key && /^\d{4}$/u.test(termEnd.trim())) {
    const year = Number.parseInt(termEnd.trim(), 10);
    return ilJudicialTermBoundary(year) <= todayIso;
  }
  return false;
}

export type StateJudgesBatch2Input = {
  readonly read: RosterRead<StoredDirectories>;
  readonly now: Date;
  readonly refs: readonly OfficeRefRow[];
  readonly records: ReadonlyMap<string, BOffice>;
  readonly units: readonly BJurisdiction[];
  readonly blocked: ReadonlySet<string>;
};

/**
 * Matches stored batch-2 judicial directory rows onto their exact non-placeholder judicial offices
 * for `read.state`. Never overfills an office's seat count and skips blocked or ambiguous offices.
 */
export function stateJudgeSeatsBatch2(input: StateJudgesBatch2Input): RosterHolding[] {
  const { read, now, refs, records, units, blocked } = input;
  if (read.source !== 'directories') return [];

  const keys = BATCH2_KEYS_BY_STATE[read.state];
  if (!keys || keys.length === 0) return [];

  const readAtMs = Date.parse(read.read_at);
  if (!Number.isFinite(readAtMs) || readAtMs > now.getTime()) return [];

  const activeCountyByKey = new Map<string, string>();
  const activeCityByKey = new Map<string, string>();
  const activeTownshipByKey = new Map<string, string>();
  for (const unit of units) {
    if (unit.state !== read.state || !unit.census_active) continue;
    if (unit.kind === 'county') {
      activeCountyByKey.set(unit.source_key, unit.name);
    } else if (unit.kind === 'city') {
      activeCityByKey.set(unit.source_key, unit.name);
    } else if (unit.kind === 'township') {
      activeTownshipByKey.set(unit.source_key, unit.name);
    }
  }

  const stateOfficesByTitle = new Map<string, OfficeRefRow[]>();
  const countyOfficesByKey = new Map<string, OfficeRefRow[]>();
  const cityOfficesByKey = new Map<string, OfficeRefRow[]>();
  const townshipOfficesByKey = new Map<string, OfficeRefRow[]>();
  const townshipOfficesByCountyKey = new Map<string, OfficeRefRow[]>();
  const countyNameByFips = new Map<string, string>();
  for (const ref of refs) {
    if (ref.jurisdiction_kind === 'county' && ref.county_geoid) {
      const cname = activeCountyByKey.get(ref.jurisdiction_key);
      if (cname) countyNameByFips.set(ref.county_geoid, cname);
    }
  }

  for (const ref of refs) {
    if (!JUDICIAL_OFFICE_TYPES.has(ref.office_type_id)) continue;
    const office = records.get(ref.slug);
    if (
      !office ||
      office.placeholder ||
      office.slug !== ref.slug ||
      office.source_key !== ref.slug ||
      office.office_type_id !== ref.office_type_id ||
      ref.seats < 1 ||
      office.seats !== ref.seats
    ) {
      continue;
    }

    if (ref.jurisdiction_kind === 'state' && ref.jurisdiction_key === `state:${read.state}`) {
      const list = stateOfficesByTitle.get(office.title) ?? [];
      list.push(ref);
      stateOfficesByTitle.set(office.title, list);
      continue;
    }

    if (ref.jurisdiction_kind === 'county') {
      const countyName = activeCountyByKey.get(ref.jurisdiction_key);
      if (!countyName) continue;
      const mapKey = `${countyName}|${office.title}`;
      const list = countyOfficesByKey.get(mapKey) ?? [];
      list.push(ref);
      countyOfficesByKey.set(mapKey, list);
      continue;
    }

    if (ref.jurisdiction_kind === 'city') {
      const cityName = activeCityByKey.get(ref.jurisdiction_key);
      if (!cityName) continue;
      const mapKey = `${directoryPlaceKey(cityName)}|${office.title}`;
      const list = cityOfficesByKey.get(mapKey) ?? [];
      list.push(ref);
      cityOfficesByKey.set(mapKey, list);
      continue;
    }

    if (ref.jurisdiction_kind === 'township') {
      const townName = activeTownshipByKey.get(ref.jurisdiction_key);
      if (!townName) continue;
      const placeKey = directoryPlaceKey(townName);
      const mapKey = `${placeKey}|${office.title}`;
      const list = townshipOfficesByKey.get(mapKey) ?? [];
      list.push(ref);
      townshipOfficesByKey.set(mapKey, list);
      const countyName = ref.county_geoid ? countyNameByFips.get(ref.county_geoid) : undefined;
      if (countyName) {
        const countyMapKey = `${countyName.toLowerCase()}|${placeKey}|${office.title}`;
        const cList = townshipOfficesByCountyKey.get(countyMapKey) ?? [];
        cList.push(ref);
        townshipOfficesByCountyKey.set(countyMapKey, cList);
      }
    }
  }

  const { payload } = read;
  const todayIso = now.toISOString().slice(0, 10);
  const out: RosterHolding[] = [];
  const placedOffices = new Set<string>();

  for (const key of keys) {
    const check = resolveDirectoryCheck(read, key, now.getTime());
    if (check === null) continue;
    const { at } = check;

    const groups = new Map<
      string,
      { readonly target: OfficeRefRow; readonly rows: DirectoryHolder[] }
    >();

    for (const row of payload.rows) {
      if (row.directory !== key || !row.office_title || !row.name) continue;
      if (isExpiredJudicialTerm(row.directory, row.term_end, todayIso)) continue;
      const candidates =
        row.unit_kind === 'county'
          ? (countyOfficesByKey.get(`${row.unit_name}|${row.office_title}`) ??
            countyOfficesByKey.get(
              `${row.unit_name}|${normalizedBatch2CountyTitle(read.state, row.office_title)}`,
            ))
          : row.unit_kind === 'city'
            ? cityOfficesByKey.get(`${directoryPlaceKey(row.unit_name)}|${row.office_title}`)
            : row.unit_kind === 'township'
              ? row.unit_county
                ? townshipOfficesByCountyKey.get(
                    `${row.unit_county.toLowerCase()}|${directoryPlaceKey(row.unit_name)}|${row.office_title}`,
                  )
                : townshipOfficesByKey.get(
                    `${directoryPlaceKey(row.unit_name)}|${row.office_title}`,
                  )
              : row.unit_kind === null
                ? (stateOfficesByTitle.get(row.office_title) ??
                  stateOfficesByTitle.get(normalizedBatch2StateTitle(read.state, row.office_title)))
                : undefined;
      if (!candidates || candidates.length !== 1) continue;
      const target = candidates[0];
      if (!target || blocked.has(target.slug) || placedOffices.has(target.slug)) continue;

      const existing = groups.get(target.slug);
      if (existing) existing.rows.push(row);
      else groups.set(target.slug, { target, rows: [row] });
    }

    for (const { target, rows } of groups.values()) {
      const deduped = new Map<string, DirectoryHolder>();
      for (const row of rows) {
        const personKey = nameKey(row.first, row.last);
        if (!personKey || !row.name) continue;
        if (!deduped.has(personKey)) deduped.set(personKey, row);
      }

      if (deduped.size === 0 || deduped.size > target.seats) continue;
      placedOffices.add(target.slug);

      const officeRecord = records.get(target.slug);
      for (const row of deduped.values()) {
        if (!row.name) continue;
        const rowCarried = check.carried || row.saved_at !== undefined;
        const rowCheckedAt = row.saved_at ?? at;
        const proof = {
          source_url: row.source_url,
          quote: row.quote,
          confidence: 'medium' as const,
          checked_at: rowCheckedAt,
        };
        const since = fullIsoDate(row.term_start);
        const termEnd = fullIsoDate(row.term_end);

        out.push({
          kind: 'directory',
          directory: row.directory,
          ...(rowCarried ? { carried: true as const } : {}),
          officeKey: target.slug,
          name: row.name,
          first: row.first,
          middle: row.middle,
          last: row.last,
          suffix: row.suffix,
          ...(row.roster_party && officeRecord?.partisan !== false
            ? { rosterParty: row.roster_party }
            : {}),
          seatLabel: row.seat ?? null,
          since,
          termEnd,
          website: null,
          proof,
          sinceProof: since ? proof : null,
          termEndProof: termEnd ? proof : null,
        });
      }
    }
  }

  return out;
}
