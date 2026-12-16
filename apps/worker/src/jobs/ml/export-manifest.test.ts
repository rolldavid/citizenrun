import { describe, expect, it } from 'vitest';
import { buildManifest, buildPointer, exportPrefix } from './export-manifest.ts';
import { EXPORT_FILE_NAMES } from './export-writer.ts';
import type { FinishedFile } from './export-writer.ts';

const EXPORT_ID = '0190a000-0000-7000-8000-0000000000cc';
const CREATED = new Date('2026-12-13T10:30:00.000Z');

function finished(name: FinishedFile['name'], rows: number): FinishedFile {
  return { name, path: `/tmp/${name}`, rows, bytes: rows * 10, sha256: 'a'.repeat(64) };
}

describe('the export manifest', () => {
  it('the prefix is ml/exports/<export id>/', () => {
    expect(exportPrefix(EXPORT_ID)).toBe(`ml/exports/${EXPORT_ID}/`);
  });

  it('lists the five files in their fixed order whatever order they finished in', () => {
    const files = [...EXPORT_FILE_NAMES].reverse().map((name, index) => finished(name, index));
    const manifest = buildManifest(EXPORT_ID, CREATED, null, files);
    expect(Object.keys(manifest)).toEqual(['export_id', 'created_at', 'window_days', 'commit', 'files']);
    expect(manifest.created_at).toBe('2026-12-13T10:30:00.000Z');
    expect(manifest.window_days).toBe(180);
    expect(manifest.commit).toBeNull();
    expect(manifest.files.map((file) => file.name)).toEqual([...EXPORT_FILE_NAMES]);
    expect(Object.keys(manifest.files[0] ?? {})).toEqual(['name', 'rows', 'bytes', 'sha256']);
  });

  it('refuses a manifest with a file missing', () => {
    const files = EXPORT_FILE_NAMES.slice(1).map((name) => finished(name, 1));
    expect(() => buildManifest(EXPORT_ID, CREATED, 'abc1234', files)).toThrow();
  });

  it('the pointer is the manifest then the prefix', () => {
    const manifest = buildManifest(
      EXPORT_ID,
      CREATED,
      'abc1234',
      EXPORT_FILE_NAMES.map((name) => finished(name, 2)),
    );
    const pointer = buildPointer(manifest);
    expect(Object.keys(pointer)).toEqual([...Object.keys(manifest), 'prefix']);
    expect(pointer.prefix).toBe(exportPrefix(EXPORT_ID));
    expect(pointer.commit).toBe('abc1234');
  });
});
