// Colorado County Commissioners from the Colorado Counties, Inc. (CCI)
// 2026 Colorado County Commissioners map PDF
// (`https://ccionline.org/wp-content/uploads/2026/09/County-Commissioner-Map-Sep-26-update.pdf`).
//
// Extracts sitting elected County Commissioners across all 62 non-consolidated Colorado
// counties by PDF coordinate proximity to each uppercase county label (excluding the
// consolidated City and County of Denver and City and County of Broomfield sidebars).
// The PDF contains no personal contact data; every emitted row passes `cleanRows`.
import type { RunContext } from '../../lib/runner.ts';
import {
  cleanRows,
  countsOf,
  directoryRow,
  fetchBody,
  hasUnsafeComma,
  holderName,
  readFailure,
  words,
} from './types.ts';
import type { DirectoryRead, DirectoryRow, DirectorySource } from './types.ts';
import { pdfItems } from './va.ts';
import type { PdfItem, PdfItemsReader } from './va.ts';

export const CO_CCI_COMMISSIONERS_URL =
  'https://ccionline.org/wp-content/uploads/2026/09/County-Commissioner-Map-Sep-26-update.pdf';

export const CO_CCI_COMMISSIONERS: DirectorySource = {
  key: 'co-cci-commissioners',
  state: 'CO',
  name: 'Colorado Counties, Inc. (CCI) County Commissioners Roster',
  publisher: 'Colorado Counties, Inc.',
  url: CO_CCI_COMMISSIONERS_URL,
  hosts: ['ccionline.org'],
  form: 'pdf',
  cadence: 'weekly',
  terms: {
    decision: 'allow',
    url: 'https://ccionline.org/privacy-policy/',
    sentence:
      'Public directory of sitting Colorado county commissioners; the privacy policy governs website visitor analytics and states no restriction on automated reading or reuse.',
    readOn: '2026-12-23',
  },
  fields: ['officeTitle', 'bodyName', 'holder', 'selection', 'asOf'],
  notes:
    'Sitting elected County Commissioners across all 62 non-consolidated Colorado counties from the Colorado Counties, Inc. PDF map; excludes consolidated Denver and Broomfield sidebars and contains no contact fields.',
};

const PDF_MAX_BYTES = 5_000_000;
const SAME_LINE_Y = 2;

/** All 62 non-consolidated Colorado counties in canonical Census title case. */
const CO_COUNTIES: Readonly<Record<string, string>> = {
  ADAMS: 'Adams County',
  ALAMOSA: 'Alamosa County',
  ARAPAHOE: 'Arapahoe County',
  ARCHULETA: 'Archuleta County',
  BACA: 'Baca County',
  BENT: 'Bent County',
  BOULDER: 'Boulder County',
  CHAFFEE: 'Chaffee County',
  CHEYENNE: 'Cheyenne County',
  'CLEAR CREEK': 'Clear Creek County',
  CONEJOS: 'Conejos County',
  COSTILLA: 'Costilla County',
  CROWLEY: 'Crowley County',
  CUSTER: 'Custer County',
  DELTA: 'Delta County',
  DOLORES: 'Dolores County',
  DOUGLAS: 'Douglas County',
  EAGLE: 'Eagle County',
  'EL PASO': 'El Paso County',
  ELBERT: 'Elbert County',
  FREMONT: 'Fremont County',
  GARFIELD: 'Garfield County',
  GILPIN: 'Gilpin County',
  GRAND: 'Grand County',
  GUNNISON: 'Gunnison County',
  HINSDALE: 'Hinsdale County',
  HUERFANO: 'Huerfano County',
  JACKSON: 'Jackson County',
  JEFFERSON: 'Jefferson County',
  KIOWA: 'Kiowa County',
  'KIT CARSON': 'Kit Carson County',
  'LA PLATA': 'La Plata County',
  LAKE: 'Lake County',
  LARIMER: 'Larimer County',
  'LAS ANIMAS': 'Las Animas County',
  LINCOLN: 'Lincoln County',
  LOGAN: 'Logan County',
  MESA: 'Mesa County',
  MINERAL: 'Mineral County',
  MOFFAT: 'Moffat County',
  MONTEZUMA: 'Montezuma County',
  MONTROSE: 'Montrose County',
  MORGAN: 'Morgan County',
  OTERO: 'Otero County',
  OURAY: 'Ouray County',
  PARK: 'Park County',
  PHILLIPS: 'Phillips County',
  PITKIN: 'Pitkin County',
  PROWERS: 'Prowers County',
  PUEBLO: 'Pueblo County',
  'RIO BLANCO': 'Rio Blanco County',
  'RIO GRANDE': 'Rio Grande County',
  ROUTT: 'Routt County',
  SAGUACHE: 'Saguache County',
  'SAN JUAN': 'San Juan County',
  'SAN MIGUEL': 'San Miguel County',
  SEDGWICK: 'Sedgwick County',
  SUMMIT: 'Summit County',
  TELLER: 'Teller County',
  WASHINGTON: 'Washington County',
  WELD: 'Weld County',
  YUMA: 'Yuma County',
};

const NON_INCUMBENT =
  /\b(?:vacant|vacancy|interim|acting|temporary|tbd|pending|retired|former|resigned|deceased|elect|none|n\/a|unknown)\b/iu;

type MergedLine = {
  readonly x: number;
  readonly y: number;
  readonly text: string;
};

/** Merges PDF text items that share a baseline and are horizontally adjacent into clean lines. */
function mergeNearbyLines(items: readonly PdfItem[]): MergedLine[] {
  const sorted = [...items]
    .filter((item) => item.str.trim() !== '')
    .sort((a, b) => b.y - a.y || a.x - b.x);

  const groups: PdfItem[][] = [];
  for (const item of sorted) {
    // Only merge onto an existing group when both y is within tolerance AND x is close to the group's last item,
    // and never merge two distinct multi-word person names sitting side-by-side in adjacent counties.
    const itemHasSpace = /\s/u.test(item.str.trim());
    let target: PdfItem[] | undefined;
    for (const group of groups) {
      const first = group[0];
      const last = group[group.length - 1];
      if (!first || !last) continue;
      const lastHasSpace = /\s/u.test(last.str.trim());
      if (itemHasSpace && lastHasSpace) continue;
      const maxXGap = itemHasSpace || lastHasSpace ? 28 : 42;
      if (
        Math.abs(first.y - item.y) <= SAME_LINE_Y &&
        item.x - last.x >= -2 &&
        item.x - last.x <= maxXGap
      ) {
        target = group;
        break;
      }
    }
    if (target) target.push(item);
    else groups.push([item]);
  }

  return groups.map((group) => {
    const ordered = [...group].sort((a, b) => a.x - b.x);
    let text = '';
    let prev: PdfItem | null = null;
    for (const part of ordered) {
      const piece = part.str.trim();
      if (piece === '') continue;
      if (prev === null) {
        text = piece;
      } else {
        const prevText = prev.str.trim();
        // Rejoin split-kerning word fragments (e.g. "Sh"+"iloh", "Dea"+"c"+"on", "McMil"+"l"+"ian", "T"+"om", "J"+"J", "HI"+"NS"+"DALE", "202"+"6")
        // without ever fusing distinct capitalized name tokens like "Troy" + "Devlin" or "iloh" + "Freed".
        const isSplitFragment =
          (/^[a-z]+$/u.test(piece) && /[A-Za-z]$/u.test(prevText)) ||
          (/^[A-Z]$/u.test(prevText) && /^[A-Z](?:\s|$)/u.test(piece) && part.x - prev.x < 6) ||
          (/^[A-Z]{2,4}$/u.test(prevText) && /^[A-Z]{2,4}$/u.test(piece) && part.x - prev.x < 12) ||
          (/^\d{2,3}$/u.test(prevText) && /^\d$/u.test(piece) && part.x - prev.x < 30);
        text = isSplitFragment ? `${text}${piece}` : `${text} ${piece}`;
      }
      prev = part;
    }
    return {
      x: ordered[0]?.x ?? 0,
      y: ordered[0]?.y ?? 0,
      text: words(text.replace(/"\s+([^"]+?)\s+"/gu, '"$1"').replace(/"([^"]+?)\s+"/gu, '"$1"')),
    };
  });
}

type CountyAnchor = {
  readonly county: string;
  readonly x: number;
  readonly y: number;
};

/** Parses the single-page CCI Colorado County Commissioners map PDF into `DirectoryRow` entries. */
export function parseCoCciCommissioners(
  pages: readonly (readonly PdfItem[])[],
  opts: { readonly sourceUrl: string; readonly readOn: string },
): {
  readonly rows: readonly DirectoryRow[];
  readonly droppedContact: number;
  readonly unread: number;
} | null {
  const page = pages[0];
  if (!page || page.length === 0) return null;

  const lines = mergeNearbyLines(page);

  // Detect the map banner year (e.g. "2026 COLORADO COUNTY COMMISSIONERS" or split "202 6 ...").
  let asOfYear: string | null = null;
  for (const line of lines) {
    const compactYear = line.text.replace(/\b(20\d)\s+(\d)\b/gu, '$1$2');
    const banner = /\b(20\d{2})\s+COLORADO\s+COUNTY\s+COMMISSIONERS\b/iu.exec(compactYear);
    if (banner?.[1]) {
      asOfYear = banner[1];
      break;
    }
  }
  if (asOfYear === null) return null;

  // Locate county anchors (combining two-line "SAN" + "MIGUEL" if split vertically).
  const anchors: CountyAnchor[] = [];
  const consumedHeading = new Set<number>();

  for (let i = 0; i < lines.length; i += 1) {
    if (consumedHeading.has(i)) continue;
    const line = lines[i];
    if (!line) continue;
    const upper = line.text.toUpperCase();

    // Ignore left-margin Denver / Broomfield consolidated city-county columns (x < 35).
    if (line.x < 35) {
      consumedHeading.add(i);
      continue;
    }
    if (
      upper === 'DENVER' ||
      upper === 'BROOMFIELD' ||
      /COLORADO COUNTY COMMISSIONERS/iu.test(upper)
    ) {
      consumedHeading.add(i);
      continue;
    }

    const direct = CO_COUNTIES[upper];
    if (direct !== undefined) {
      anchors.push({ county: direct, x: line.x, y: line.y });
      consumedHeading.add(i);
      continue;
    }

    // Handle stacked two-line county names such as "SAN" above "MIGUEL".
    if (upper === 'SAN') {
      const partnerIdx = lines.findIndex(
        (other, j) =>
          j !== i &&
          !consumedHeading.has(j) &&
          Math.abs(other.x - line.x) <= 15 &&
          line.y - other.y > 0 &&
          line.y - other.y <= 16 &&
          CO_COUNTIES[`SAN ${other.text.toUpperCase()}`] !== undefined,
      );
      if (partnerIdx >= 0) {
        const partner = lines[partnerIdx];
        const combined = partner ? CO_COUNTIES[`SAN ${partner.text.toUpperCase()}`] : undefined;
        if (combined !== undefined) {
          anchors.push({ county: combined, x: line.x, y: line.y });
          consumedHeading.add(i);
          consumedHeading.add(partnerIdx);
        }
      }
    }
  }

  if (anchors.length === 0) return null;

  const rawRows: DirectoryRow[] = [];
  const seen = new Set<string>();
  let unread = 0;

  for (let i = 0; i < lines.length; i += 1) {
    if (consumedHeading.has(i)) continue;
    const line = lines[i];
    if (!line || line.x < 35) continue;
    if (NON_INCUMBENT.test(line.text)) {
      unread += 1;
      continue;
    }

    const holder = holderName(line.text);
    if (
      holder === null ||
      holder.first === null ||
      holder.last === null ||
      hasUnsafeComma(line.text, holder)
    ) {
      unread += 1;
      continue;
    }

    // Assign each commissioner line to its closest matching county heading on the map.
    let bestAnchor: CountyAnchor | null = null;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const anchor of anchors) {
      const dx = line.x - anchor.x;
      const dy = anchor.y - line.y; // positive when name sits below heading
      // Allow slight upward offset (up to 15pt) for side-by-side labels (Dolores, San Miguel).
      if (dy < -15 || dy > 65 || Math.abs(dx) > 55) continue;
      // Prefer names directly beneath the county heading without penalizing side-by-side map blocks.
      const penalty = dy < 0 ? 4 : 0;
      const score = Math.abs(dx) * 0.8 + Math.abs(dy) + penalty;
      if (score < bestScore) {
        bestScore = score;
        bestAnchor = anchor;
      }
    }

    if (bestAnchor === null) {
      unread += 1;
      continue;
    }

    const dedupKey = `${bestAnchor.county.toLowerCase()}|${holder.full.toLowerCase()}`;
    if (seen.has(dedupKey)) continue;
    seen.add(dedupKey);

    rawRows.push(
      directoryRow({
        directory: CO_CCI_COMMISSIONERS.key,
        unit: { state: 'CO', name: bestAnchor.county, kind: 'county', county: null },
        officeTitle: 'Board of County Commissioners',
        bodyName: 'Board of County Commissioners',
        holder,
        selection: 'elected',
        asOf: asOfYear,
        sourceUrl: opts.sourceUrl,
        quote: `${bestAnchor.county} | ${asOfYear} Colorado County Commissioners | ${holder.full}`,
        readOn: opts.readOn,
      }),
    );
  }

  if (rawRows.length === 0) return null;
  rawRows.sort(
    (a, b) =>
      a.unit.name.localeCompare(b.unit.name) ||
      (a.holder?.full ?? '').localeCompare(b.holder?.full ?? ''),
  );
  const cleaned = cleanRows(rawRows);
  return { rows: cleaned.rows, droppedContact: cleaned.droppedContact, unread };
}

/** Fetches and parses the Colorado Counties, Inc. County Commissioners PDF roster. */
export async function readCoCciCommissioners(
  ctx: RunContext,
  deps: { readonly pdfItems?: PdfItemsReader } = {},
): Promise<DirectoryRead> {
  const directory = CO_CCI_COMMISSIONERS.key;
  const file = await fetchBody(ctx, CO_CCI_COMMISSIONERS_URL, {
    class: 'adapter',
    maxBytes: PDF_MAX_BYTES,
    state: 'CO',
  });
  if (file.kind !== 'ok') return readFailure(directory, file);

  let pages: PdfItem[][];
  try {
    pages = await (deps.pdfItems ?? pdfItems)(file.bytes);
  } catch {
    return { kind: 'fetch_error', directory, url: file.finalUrl };
  }

  const parsed = parseCoCciCommissioners(pages, {
    sourceUrl: file.finalUrl,
    readOn: ctx.today,
  });
  if (parsed === null || parsed.rows.length === 0) {
    return { kind: 'format', directory, url: file.finalUrl };
  }

  return {
    kind: 'ok',
    directory,
    rows: parsed.rows,
    counts: countsOf(parsed.rows, 1, parsed.droppedContact, parsed.unread),
    refused: [],
    failed: [],
    unreadLines: [],
  };
}
