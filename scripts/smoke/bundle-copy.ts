// A copy of the sample bundle with one filing track's closing date moved (08 B-sample, B-manifest,
// PIPE-loader-gates). The copy keeps the sample's geometry_version, so the loader stages no
// geometry, and reads its assets from the copied folder.
import { cp, mkdir, open, readFile, stat, writeFile } from 'node:fs/promises';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { BundleManifestSchema } from '@citizenrun/shared';
import { SmokePreconditionError, sha256Hex } from './lib.ts';

export type TrackMove = { trackSourceKey: string; closesOn: string };
export type MovedField = 'closes_on' | 'opens_on';

const COPIED_FOLDERS = ['full', 'geometry', 'assets'] as const;

function pad(value: number, width = 2): string {
  return String(value).padStart(width, '0');
}

/** 'sample-' + YYYYMMDD + 'T' + HHMMSS + 'Z-full', in UTC. */
export function sampleVersionAt(now: Date): string {
  const date = `${pad(now.getUTCFullYear(), 4)}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}`;
  const time = `${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`;
  return `sample-${date}T${time}Z-full`;
}

/**
 * One NDJSON line of filing_tracks: when its source_key is the move's, closes_on becomes the new
 * date and an opens_on later than it becomes null (never an invented date); otherwise null.
 */
export function moveTrackInLine(
  line: string,
  move: TrackMove,
): { line: string; moved: MovedField[] } | null {
  const row: unknown = JSON.parse(line);
  if (typeof row !== 'object' || row === null) {
    return null;
  }
  const track = row as Record<string, unknown>;
  if (track.source_key !== move.trackSourceKey) {
    return null;
  }
  const moved: MovedField[] = [];
  if (track.closes_on !== move.closesOn) {
    track.closes_on = move.closesOn;
    moved.push('closes_on');
  }
  if (typeof track.opens_on === 'string' && track.opens_on > move.closesOn) {
    track.opens_on = null;
    moved.push('opens_on');
  }
  return { line: JSON.stringify(track), moved };
}

function isInside(root: string, path: string): boolean {
  const rel = relative(resolve(root), resolve(path));
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}

type MoveState = { matches: number; moved: MovedField[] };

function moveLines(move: TrackMove, state: MoveState) {
  const handle = (line: string): string => {
    if (line.trim() === '') {
      return line;
    }
    const result = moveTrackInLine(line, move);
    if (result === null) {
      return line;
    }
    state.matches += 1;
    state.moved = result.moved;
    return result.line;
  };
  return async function* (source: AsyncIterable<Buffer>): AsyncGenerator<Buffer> {
    const decoder = new TextDecoder('utf-8');
    let rest = '';
    for await (const chunk of source) {
      rest += decoder.decode(chunk, { stream: true });
      let newline = rest.indexOf('\n');
      while (newline >= 0) {
        yield Buffer.from(`${handle(rest.slice(0, newline))}\n`, 'utf8');
        rest = rest.slice(newline + 1);
        newline = rest.indexOf('\n');
      }
    }
    rest += decoder.decode();
    if (rest !== '') {
      yield Buffer.from(handle(rest), 'utf8');
    }
  };
}

/**
 * Copies full/, geometry/ and assets/ of `sampleDir` into `outDir` (outside `repoRoot`, not yet
 * there), moves the one track in the copy's filing_tracks file, and writes a manifest with a new
 * version, created_at and that file's sha256 and bytes.
 */
export async function copySampleWithMovedTrack(input: {
  sampleDir: string;
  outDir: string;
  repoRoot: string;
  move: TrackMove;
  now: Date;
}): Promise<{ manifestPath: string; version: string; moved: MovedField[] }> {
  const { sampleDir, outDir, repoRoot, move, now } = input;
  if (!isAbsolute(outDir) || isInside(repoRoot, outDir)) {
    throw new SmokePreconditionError('the bundle copy must be written outside the repository');
  }
  const exists = await stat(outDir).then(
    () => true,
    () => false,
  );
  if (exists) {
    throw new SmokePreconditionError('the bundle copy folder exists already; remove it first');
  }
  await mkdir(outDir, { recursive: true });
  for (const folder of COPIED_FOLDERS) {
    await cp(join(sampleDir, folder), join(outDir, folder), { recursive: true });
  }

  const manifestPath = join(outDir, 'full', 'manifest.json');
  // The raw object is what is written back, so every field the change leaves alone keeps its text.
  const raw = JSON.parse(await readFile(manifestPath, 'utf8')) as Record<string, unknown>;
  const manifest = BundleManifestSchema.parse(raw);
  const entry = manifest.files.find((file) => file.name === 'filing_tracks');
  if (entry === undefined) {
    throw new SmokePreconditionError('the sample has no filing_tracks file');
  }
  const source = await open(join(sampleDir, 'full', entry.path), 'r');
  const target = await open(join(outDir, 'full', entry.path), 'w');
  const state: MoveState = { matches: 0, moved: [] };
  try {
    await pipeline(
      source.createReadStream(),
      createGunzip(),
      moveLines(move, state),
      createGzip(),
      target.createWriteStream(),
    );
  } finally {
    await source.close().catch(() => undefined);
    await target.close().catch(() => undefined);
  }
  if (state.matches !== 1) {
    throw new SmokePreconditionError(
      `the track source key matched ${String(state.matches)} lines, not one`,
    );
  }
  if (!state.moved.includes('closes_on')) {
    throw new SmokePreconditionError('the track already closes on the new date');
  }

  const bytes = await readFile(join(outDir, 'full', entry.path));
  const version = sampleVersionAt(now);
  const files = Array.isArray(raw.files) ? (raw.files as Record<string, unknown>[]) : [];
  const next = {
    ...raw,
    version,
    created_at: now.toISOString(),
    files: files.map((file) =>
      file.name === 'filing_tracks'
        ? { ...file, sha256: sha256Hex(bytes), bytes: bytes.length }
        : file,
    ),
  };
  BundleManifestSchema.parse(next);
  await writeFile(manifestPath, `${JSON.stringify(next, null, 2)}\n`, 'utf8');
  return { manifestPath, version, moved: state.moved };
}
