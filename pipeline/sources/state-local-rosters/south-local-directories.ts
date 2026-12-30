// South (Alabama, Arkansas, Georgia, Kentucky, Louisiana, Mississippi, Tennessee) county,
// regional, school-board, constable, fire-district, and municipal elected-officials directory
// readers driven by `data/county-local-directories.yaml` (`shape: 'south_local_directory'`).
//
// Enforces across every South directory:
// - Transient in-memory streaming (`streamTransient`) so raw contact blocks are never stored.
// - Zero-PII stripping before row construction plus `cleanRows` / `rowCarriesContact` validation.
// - Strict exclusion of appointed staff, interim/appointed placeholders, county administrators,
//   city/town clerks, police/fire chiefs, school superintendents, and vacant seats.
// - Per-row and per-page term-end / next-election expiry filtering so expired or lame-duck 2026
//   cohorts are held until post-election editions publish.
import type { CountyLocalDirectoryEntry } from '../../lib/data-files.ts';
import type { RunContext } from '../../lib/runner.ts';
import {
  finalizeDirectoryRead,
  isPdfBytes,
  pdfPageLines,
  streamTransient,
} from './batch23-shared.ts';
import {
  parseAlCahabaValleyFireBoard,
  parseAlJeffersonConstablesPdf,
  parseAlWarcRegionalDirectoryPdf,
  parseKyBigSandyCountyDirectory,
  parseKyBooneLocalDirectoryPdf,
  parseKyHopkinsCityMayors,
  parseKyPennyrileRegionalDirectoryPdf,
} from './south-local-al-ky.ts';
import {
  parseArAshleyMunicipalities,
  parseArCrawfordLocalDirectory,
  parseGaCarrollQualifiedCandidatesPdf,
  parseGaCoastalRegionalDirectoryPdf,
  parseGaDeKalbLocalDirectoryPdf,
  parseGaEffinghamLocalDirectory,
  parseGaFayetteLocalDirectory,
  parseGaForsythLocalDirectory,
  parseGaHenryLocalDirectory,
  parseGaHoustonLocalDirectory,
  parseGaMadisonMunicipalities,
  parseGaOconeeLocalDirectory,
  parseGaSwgaRegionalDirectoryPdf,
  parseGaTalbotLocalDirectory,
  parseGaWalkerLocalDirectoryDocx,
  parseGaWaltonLocalDirectory,
  parseGaWashingtonMunicipalities,
  parseLaJacksonMunicipalities,
  parseMsRankinLocalDirectory,
} from './south-local-ga-ar-ms-la.ts';
import {
  htmlCarriesPostTurnoverYear,
  resolveEditionPdfLink,
  type SouthParseContext,
  type SouthStateCode,
} from './south-local-shared.ts';
import {
  parseTnCrockettCities,
  parseTnCrockettSchoolBoards,
  parseTnDyerLocalDirectory,
  parseTnHamiltonLocalDirectory,
  parseTnHardemanLocalDirectory,
  parseTnHardinLocalDirectory,
  parseTnHumphreysSchoolBoard,
  parseTnJohnsonLocalDirectory,
  parseTnMonroeLocalDirectoryPdf,
  parseTnMontgomeryLocalDirectoryPdf,
  parseTnPickettLocalDirectoryPdf,
  parseTnScottLocalDirectory,
  parseTnScottOneidaSchoolBoard,
  parseTnScottSchoolBoard,
  parseTnScottTownDirectory,
  parseTnSullivanLocalDirectory,
  parseTnTiptonLocalDirectoryPdf,
  parseTnUnicoiLocalDirectoryPdf,
  parseTnVanBurenLocalDirectory,
  parseTnWpCardDirectory,
} from './south-local-tn.ts';
import { parseScUpperSavannahRegionalDirectoryPdf } from './sc-upper-savannah.ts';
import { readFailure, type DirectoryRead, type DirectoryRow } from './types.ts';

export * from './south-local-shared.ts';
export * from './south-local-al-ky.ts';
export * from './south-local-ga-ar-ms-la.ts';
export * from './south-local-tn.ts';

/** Reads any registered South directory entry (`shape: 'south_local_directory'`). */
export async function readSouthLocalDirectory(
  ctx: RunContext,
  entry: CountyLocalDirectoryEntry,
): Promise<DirectoryRead> {
  let targetUrl = entry.edition_link.direct_url;
  let documents = 0;

  if (entry.edition_link.pick === 'newest_year') {
    const landing = await streamTransient(ctx, entry.landing_url, entry.state, 3_000_000);
    if (landing.kind === 'ok') {
      documents += 1;
      const resolved = resolveEditionPdfLink(
        landing.bytes.toString('utf8'),
        landing.finalUrl,
        entry.edition_link.href_pattern,
      );
      if (resolved !== null) targetUrl = resolved;
    }
  }

  const maxBytes = entry.max_bytes ?? (entry.format === 'pdf' ? 12_000_000 : 5_000_000);
  const fetched = await streamTransient(ctx, targetUrl, entry.state, maxBytes);
  if (fetched.kind !== 'ok') return readFailure(entry.directory, fetched);
  documents += 1;

  const parseCtx: SouthParseContext = {
    directory: entry.directory,
    state: entry.state as SouthStateCode,
    county: entry.county,
    sourceUrl: fetched.finalUrl,
    readOn: ctx.today,
  };

  const postTurnoverMinYear =
    entry.effective_from !== null ? Number(entry.effective_from.slice(0, 4)) : null;

  let rows: readonly DirectoryRow[];
  if (entry.format === 'docx') {
    if (entry.directory === 'ga-walker-local-directory') {
      rows = parseGaWalkerLocalDirectoryDocx(new Uint8Array(fetched.bytes), parseCtx);
    } else {
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
  } else if (entry.format === 'pdf') {
    if (!isPdfBytes(fetched.bytes)) {
      return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
    const pages = await pdfPageLines(new Uint8Array(fetched.bytes));
    switch (entry.directory) {
      case 'al-jefferson-constables':
        rows = parseAlJeffersonConstablesPdf(pages, parseCtx);
        break;
      case 'al-warc-regional-directory':
        rows = parseAlWarcRegionalDirectoryPdf(pages, parseCtx);
        break;
      case 'ga-dekalb-local-directory':
        rows = parseGaDeKalbLocalDirectoryPdf(pages, parseCtx);
        break;
      case 'ga-coastal-rc-regional-directory':
        rows = parseGaCoastalRegionalDirectoryPdf(pages, parseCtx);
        break;
      case 'ga-swga-rc-regional-directory':
        rows = parseGaSwgaRegionalDirectoryPdf(pages, parseCtx);
        break;
      case 'ga-carroll-unopposed-2025':
        rows = parseGaCarrollQualifiedCandidatesPdf(pages, parseCtx);
        break;
      case 'ky-boone-local-directory':
        rows = parseKyBooneLocalDirectoryPdf(pages, parseCtx);
        break;
      case 'ky-pennyrile-regional-directory':
        rows = parseKyPennyrileRegionalDirectoryPdf(pages, parseCtx);
        if (rows.length === 0 && postTurnoverMinYear !== null) {
          return { kind: 'deferred', directory: entry.directory };
        }
        break;
      case 'tn-tipton-local-directory':
        rows = parseTnTiptonLocalDirectoryPdf(pages, parseCtx);
        break;
      case 'tn-monroe-local-directory':
        rows = parseTnMonroeLocalDirectoryPdf(pages, parseCtx);
        break;
      case 'tn-montgomery-local-directory':
        rows = parseTnMontgomeryLocalDirectoryPdf(pages, parseCtx);
        break;
      case 'tn-unicoi-local-directory':
        rows = parseTnUnicoiLocalDirectoryPdf(pages, parseCtx);
        break;
      case 'sc-upper-savannah-regional-directory':
        rows = parseScUpperSavannahRegionalDirectoryPdf(pages, {
          directory: entry.directory,
          sourceUrl: fetched.finalUrl,
          readOn: ctx.today,
        });
        break;
      case 'tn-pickett-local-directory':
        rows = parseTnPickettLocalDirectoryPdf(pages, parseCtx);
        break;
      default:
        return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
  } else {
    const html = fetched.bytes.toString('utf8');
    if (postTurnoverMinYear !== null && !htmlCarriesPostTurnoverYear(html, postTurnoverMinYear)) {
      return { kind: 'deferred', directory: entry.directory };
    }
    switch (entry.directory) {
      case 'al-cahaba-valley-fire-district':
        rows = parseAlCahabaValleyFireBoard(html, parseCtx);
        break;
      case 'ar-crawford-local-directory':
        rows = parseArCrawfordLocalDirectory(html, parseCtx);
        break;
      case 'ar-ashley-municipalities':
        rows = parseArAshleyMunicipalities(html, parseCtx);
        break;
      case 'ga-houston-local-directory':
        rows = parseGaHoustonLocalDirectory(html, parseCtx);
        break;
      case 'ga-effingham-local-directory':
        rows = parseGaEffinghamLocalDirectory(html, parseCtx);
        break;
      case 'ga-fayette-local-directory':
        rows = parseGaFayetteLocalDirectory(html, parseCtx);
        break;
      case 'ga-forsyth-local-directory':
        rows = parseGaForsythLocalDirectory(html, parseCtx);
        break;
      case 'ga-henry-local-directory':
        rows = parseGaHenryLocalDirectory(html, parseCtx);
        break;
      case 'ga-oconee-local-directory':
        rows = parseGaOconeeLocalDirectory(html, parseCtx);
        break;
      case 'ga-talbot-local-directory':
        rows = parseGaTalbotLocalDirectory(html, parseCtx);
        break;
      case 'ga-walton-local-directory':
        rows = parseGaWaltonLocalDirectory(html, parseCtx);
        break;
      case 'ga-washington-municipalities':
        rows = parseGaWashingtonMunicipalities(html, parseCtx);
        break;
      case 'ga-madison-municipalities':
        rows = parseGaMadisonMunicipalities(html, parseCtx);
        break;
      case 'ky-hopkins-city-mayors':
        rows = parseKyHopkinsCityMayors(html, parseCtx);
        break;
      case 'ky-pike-local-directory':
      case 'ky-floyd-local-directory':
        rows = parseKyBigSandyCountyDirectory(html, parseCtx);
        break;
      case 'la-jackson-municipalities':
        rows = parseLaJacksonMunicipalities(html, parseCtx);
        break;
      case 'ms-rankin-local-directory':
        rows = parseMsRankinLocalDirectory(html, parseCtx);
        break;
      case 'tn-sullivan-local-directory':
        rows = parseTnSullivanLocalDirectory(html, parseCtx);
        break;
      case 'tn-dyer-local-directory':
        rows = parseTnDyerLocalDirectory(html, parseCtx);
        break;
      case 'tn-wilson-local-directory':
      case 'tn-dekalb-local-directory':
        rows = parseTnWpCardDirectory(html, parseCtx);
        break;
      case 'tn-hamilton-local-directory':
        rows = parseTnHamiltonLocalDirectory(html, parseCtx);
        break;
      case 'tn-hardin-local-directory':
        rows = parseTnHardinLocalDirectory(html, parseCtx);
        break;
      case 'tn-hardeman-local-directory':
        rows = parseTnHardemanLocalDirectory(html, parseCtx);
        break;
      case 'tn-johnson-local-directory':
        rows = parseTnJohnsonLocalDirectory(html, parseCtx);
        break;
      case 'tn-crockett-cities-directory':
        rows = parseTnCrockettCities(html, parseCtx);
        break;
      case 'tn-crockett-school-boards':
        rows = parseTnCrockettSchoolBoards(html, parseCtx);
        break;
      case 'tn-humphreys-school-board':
        rows = parseTnHumphreysSchoolBoard(html, parseCtx);
        break;
      case 'tn-scott-local-directory':
        rows = parseTnScottLocalDirectory(html, parseCtx);
        break;
      case 'tn-scott-school-board':
        rows = parseTnScottSchoolBoard(html, parseCtx);
        break;
      case 'tn-scott-town-of-huntsville':
        rows = parseTnScottTownDirectory(html, parseCtx, 'Huntsville');
        break;
      case 'tn-scott-town-of-oneida':
        rows = parseTnScottTownDirectory(html, parseCtx, 'Oneida');
        break;
      case 'tn-scott-town-of-winfield':
        rows = parseTnScottTownDirectory(html, parseCtx, 'Winfield');
        break;
      case 'tn-scott-oneida-special-school-district':
        rows = parseTnScottOneidaSchoolBoard(html, parseCtx);
        break;
      case 'tn-van-buren-local-directory':
        rows = parseTnVanBurenLocalDirectory(html, parseCtx);
        break;
      default:
        return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
    }
  }

  if (rows.length === 0) {
    return { kind: 'format', directory: entry.directory, url: fetched.finalUrl };
  }
  return finalizeDirectoryRead(entry.directory, fetched.finalUrl, rows, documents);
}
