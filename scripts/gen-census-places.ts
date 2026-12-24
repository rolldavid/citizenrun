// Writes the names of the Census designated places the map draws, from the Census files a person
// already has: the TIGER/Line place files (names and interior points) and the ACS populations.
//   pnpm exec tsx scripts/gen-census-places.ts --places <folder of tl_*_place.zip> --population <rows of sumlev, geoid, total as .ndjson.gz>
import { execFileSync } from 'node:child_process';
import { readFileSync, readdirSync, realpathSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { gunzipSync } from 'node:zlib';
import { stateByFips } from '../pipeline/lib/states.ts';

const OUT = fileURLToPath(
  new URL('../apps/worker/src/jobs/tiles/census-places.json', import.meta.url),
);
const PLACE_FILE = /^tl_\d{4}_\d{2}_place\.zip$/;
// The legal description code of a census designated place, and the summary level of a place.
const CDP_CODE = '57';
const PLACE_LEVEL = '160';
const MAX_BYTES = 256 * 1024 * 1024;

/** The rows of a dBASE III table, each field trimmed. */
export function readDbf(bytes: Buffer): Record<string, string>[] {
  const count = bytes.readUInt32LE(4);
  const headerBytes = bytes.readUInt16LE(8);
  const rowBytes = bytes.readUInt16LE(10);
  const fields: { name: string; width: number }[] = [];
  for (let at = 32; bytes[at] !== 0x0d; at += 32) {
    const name = bytes.toString('latin1', at, at + 11).split('\0')[0] ?? '';
    fields.push({ name, width: bytes.readUInt8(at + 16) });
  }
  return Array.from({ length: count }, (_, row) => {
    let at = headerBytes + row * rowBytes + 1;
    return Object.fromEntries(
      fields.map(({ name, width }) => {
        const value = bytes.toString('utf8', at, at + width).trim();
        at += width;
        return [name, value];
      }),
    );
  });
}

/** One place as `geoid|state|name|longitude|latitude|population`, the population empty where there is none; null for any other place. */
export function placeLine(
  row: Record<string, string>,
  populations: ReadonlyMap<string, number>,
): string | null {
  if (row['LSAD'] !== CDP_CODE) return null;
  const { GEOID: geoid = '', NAME: name = '' } = row;
  const state = stateByFips(geoid.slice(0, 2));
  const lng = Number.parseFloat(row['INTPTLON'] ?? '');
  const lat = Number.parseFloat(row['INTPTLAT'] ?? '');
  if (state === null || !/^[^|]+$/.test(name) || !Number.isFinite(lng + lat)) {
    throw new Error(`place row ${geoid}: a field is missing or malformed`);
  }
  const population = populations.get(geoid);
  return [
    geoid,
    state.code,
    name,
    lng.toFixed(4),
    lat.toFixed(4),
    population === undefined ? '' : String(population),
  ].join('|');
}

function readPopulations(file: string): Map<string, number> {
  const populations = new Map<string, number>();
  for (const line of gunzipSync(readFileSync(file)).toString('utf8').split('\n')) {
    if (line === '') continue;
    const row = JSON.parse(line) as { sumlev: string; geoid: string; total: number }; // the pipeline's own rows
    if (row.sumlev === PLACE_LEVEL) populations.set(row.geoid, row.total);
  }
  return populations;
}

function main(argv: readonly string[]): void {
  const { values } = parseArgs({
    args: [...argv],
    options: { places: { type: 'string' }, population: { type: 'string' } },
  });
  if (values.places === undefined || values.population === undefined) {
    throw new Error('give --places and --population');
  }
  const folder = values.places;
  const populations = readPopulations(values.population);
  const lines = readdirSync(folder)
    .filter((file) => PLACE_FILE.test(file))
    .flatMap((file) =>
      readDbf(
        execFileSync('unzip', ['-p', join(folder, file), file.replace(/\.zip$/, '.dbf')], {
          maxBuffer: MAX_BYTES,
        }),
      ),
    )
    .map((row) => placeLine(row, populations))
    .filter((line) => line !== null)
    .sort();
  writeFileSync(OUT, `${JSON.stringify(lines, null, 2)}\n`);
  process.stdout.write(`census places: ${String(lines.length)}\n`);
}

if (
  process.argv[1] !== undefined &&
  realpathSync(resolve(process.argv[1])) === fileURLToPath(import.meta.url)
) {
  main(process.argv.slice(2));
}
