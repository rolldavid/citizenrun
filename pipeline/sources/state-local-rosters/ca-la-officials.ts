// City of Los Angeles City Council (Districts 1–15) and Los Angeles County Board of
// Supervisors (Districts 1–5) sitting elected officials from the official City of Los Angeles
// LAHub Boundaries ArcGIS REST service (`maps.lacity.org`).
//
// Queries ONLY `NAME`, `District`, `District_Name` (and `Effective` on Layer 4) with
// `returnGeometry=false&f=json` — zero contact fields exist or are requested.
import { z } from 'zod';
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource, DirectoryUnit } from './types.ts';

export const LA_CITY_COUNCIL_URL =
  'https://maps.lacity.org/lahub/rest/services/Boundaries/MapServer/13/query?where=1%3D1&outFields=NAME,District,District_Name&returnGeometry=false&f=json';

export const LA_COUNTY_SUPERVISORS_URL =
  'https://maps.lacity.org/lahub/rest/services/Boundaries/MapServer/4/query?where=1%3D1&outFields=NAME,District,District_Name,Effective&returnGeometry=false&f=json';

export const CA_LA_OFFICIALS: DirectorySource = {
  key: 'ca-la-officials',
  state: 'CA',
  publisher: 'City of Los Angeles',
  name: 'City of Los Angeles LAHub Boundaries — Council & Supervisors',
  url: LA_CITY_COUNCIL_URL,
  hosts: ['maps.lacity.org'],
  form: 'json',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://disclaimer.lacity.gov/disclaimer.htm',
    sentence: null,
    readOn: '2026-12-22',
  },
  fields: ['officeTitle', 'bodyName', 'seat', 'holder'],
  notes:
    'Sitting Los Angeles City Council Members (Districts 1-15, Layer 13) and Los Angeles County Supervisors (Districts 1-5, Layer 4) from the official LAHub Boundaries ArcGIS REST service; requests only NAME, District, District_Name and Effective with returnGeometry=false.',
};

const LA_CITY_UNIT: DirectoryUnit = {
  name: 'Los Angeles city',
  kind: 'city',
  state: 'CA',
  county: null,
};

const LA_COUNTY_UNIT: DirectoryUnit = {
  name: 'Los Angeles County',
  kind: 'county',
  state: 'CA',
  county: 'Los Angeles',
};

const NON_SITTING =
  /\b(?:vacan(?:t|cy)|acting|interim|former|elect|pending|open|unfilled|office of)\b/iu;

const ArcgisQueryResponseSchema = z.object({
  features: z
    .array(
      z.object({
        attributes: z.object({
          NAME: z.unknown().optional(),
          District: z.unknown().optional(),
          District_Name: z.unknown().optional(),
          Effective: z.unknown().optional(),
        }),
      }),
    )
    .min(1),
});

/** Exact office title in `data/templates/ca/{municipal,counties}.yaml` for rows from this roster. */
export function laCityOfficeTitle(
  unitName: string,
  officeTitle: string,
  seat: string | null,
): string | null {
  if (unitName === 'Los Angeles city') {
    if (officeTitle === 'Mayor') return 'Mayor of Los Angeles';
    if (officeTitle === 'City Attorney') return 'Los Angeles City Attorney';
    if (officeTitle === 'City Controller') return 'Los Angeles City Controller';
    if (officeTitle === 'City Council Member' && seat !== null) {
      return `Los Angeles City Council Member, ${seat}`;
    }
  }
  if (unitName === 'Los Angeles County' && officeTitle === 'Supervisor' && seat !== null) {
    return `Los Angeles County Supervisor, ${seat}`;
  }
  return null;
}

function parseLayerFeatures(
  rawJson: string,
  opts: {
    readonly directory: string;
    readonly unit: DirectoryUnit;
    readonly officeTitle: string;
    readonly bodyName: string;
    readonly maxDistrict: number;
    readonly sourceUrl: string;
    readonly day: string;
  },
): { rows: DirectoryRow[]; skippedVacant: number } | null {
  let raw: unknown;
  try {
    raw = JSON.parse(rawJson);
  } catch {
    return null;
  }
  const parsed = ArcgisQueryResponseSchema.safeParse(raw);
  if (!parsed.success) {
    return null;
  }

  const seenSeats = new Set<string>();
  const seenNames = new Set<string>();
  const rows: DirectoryRow[] = [];
  let skippedVacant = 0;

  for (const feature of parsed.data.features) {
    const attrs = feature.attributes;
    const rawDistrict = attrs.District;
    const districtNum =
      typeof rawDistrict === 'number'
        ? rawDistrict
        : typeof rawDistrict === 'string' && /^\d+$/u.test(rawDistrict.trim())
          ? Number(rawDistrict.trim())
          : Number.NaN;
    if (!Number.isInteger(districtNum) || districtNum < 1 || districtNum > opts.maxDistrict) {
      return null;
    }
    const seat = `District ${String(districtNum)}`;
    if (seenSeats.has(seat)) return null;
    seenSeats.add(seat);

    const rawName = typeof attrs.NAME === 'string' ? words(attrs.NAME) : '';
    if (!rawName || NON_SITTING.test(rawName)) {
      skippedVacant += 1;
      continue;
    }
    const holder = holderName(rawName);
    if (!holder) continue;
    const identity = holder.full.toLowerCase();
    if (seenNames.has(identity)) return null;
    seenNames.add(identity);

    rows.push(
      directoryRow({
        directory: opts.directory,
        unit: opts.unit,
        officeTitle: opts.officeTitle,
        bodyName: opts.bodyName,
        seat,
        holder,
        sourceUrl: opts.sourceUrl,
        readOn: opts.day,
        quote: `${opts.officeTitle} ${seat} - ${holder.full}`,
      }),
    );
  }

  return rows.length > 0 ? { rows, skippedVacant } : null;
}

export function parseLaArcgisRosters(
  councilJson: string,
  supervisorsJson: string | null,
  day: string,
): DirectoryRead {
  const directory = CA_LA_OFFICIALS.key;
  const invalid = { kind: 'format', directory, url: LA_CITY_COUNCIL_URL } as const;
  if (!/^20\d\d-\d\d-\d\d$/u.test(day)) return invalid;

  const council = parseLayerFeatures(councilJson, {
    directory,
    unit: LA_CITY_UNIT,
    officeTitle: 'City Council Member',
    bodyName: 'City Council',
    maxDistrict: 15,
    sourceUrl: LA_CITY_COUNCIL_URL,
    day,
  });
  if (council === null) return invalid;

  let skippedVacant = council.skippedVacant;
  const candidates: DirectoryRow[] = [...council.rows];
  let pagesRead = 1;

  if (supervisorsJson !== null) {
    const supervisors = parseLayerFeatures(supervisorsJson, {
      directory,
      unit: LA_COUNTY_UNIT,
      officeTitle: 'Supervisor',
      bodyName: 'Board of Supervisors',
      maxDistrict: 5,
      sourceUrl: LA_COUNTY_SUPERVISORS_URL,
      day,
    });
    if (supervisors === null) {
      return { kind: 'format', directory, url: LA_COUNTY_SUPERVISORS_URL };
    }
    candidates.push(...supervisors.rows);
    skippedVacant += supervisors.skippedVacant;
    pagesRead += 1;
  }

  const { rows, droppedContact } = cleanRows(candidates);
  if (rows.length === 0) return invalid;
  return {
    kind: 'ok',
    directory,
    rows,
    counts: countsOf(rows, pagesRead, droppedContact, skippedVacant),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}

export async function readLaCityOfficials(ctx: RunContext): Promise<DirectoryRead> {
  const directory = CA_LA_OFFICIALS.key;
  const fetchOpts = { class: 'adapter' as const, maxBytes: 1_000_000, state: 'CA' };
  const councilRes = await fetchBody(ctx, LA_CITY_COUNCIL_URL, fetchOpts);
  if (councilRes.kind !== 'ok') {
    return readFailure(directory, councilRes);
  }

  const decoder = new TextDecoder();
  const supRes = await fetchBody(ctx, LA_COUNTY_SUPERVISORS_URL, fetchOpts);
  const supervisorsJson = supRes.kind === 'ok' ? decoder.decode(supRes.bytes) : null;
  return parseLaArcgisRosters(decoder.decode(councilRes.bytes), supervisorsJson, ctx.today);
}
