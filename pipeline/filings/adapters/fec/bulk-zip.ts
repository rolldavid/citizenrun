// The one text member of an FEC bulk zip, read synchronously so that a pure `parse` can take the
// archived zip as it was downloaded (PIPE-adapter-fec). It reads the zip's central directory, finds
// its only `.txt` entry and inflates it with `inflateRawSync`. A body that is not a zip is returned
// as it is: a stored text copy (a fixture, or a hand-saved copy, PIPE-local-fetch) is read the same.
import { inflateRawSync } from 'node:zlib';
import { FilingFormatError } from '../../types.ts';

/** The largest zip read whole. */
export const BULK_ZIP_MAX_BYTES = 200_000_000;
/** The largest text member inflated. */
export const BULK_MEMBER_MAX_BYTES = 1_000_000_000;

const LOCAL_SIGNATURE = 0x04034b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const EOCD_SIGNATURE = 0x06054b50;
const MAX_ENTRIES = 100;
const STORED = 0;
const DEFLATED = 8;

/** True when the body starts with a zip's local file header. */
export function isZip(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}

type Entry = {
  readonly name: string;
  readonly method: number;
  readonly compressedSize: number;
  readonly size: number;
  readonly localOffset: number;
};

function centralEntries(buf: Buffer): Entry[] {
  const min = Math.max(0, buf.length - 65_557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= min; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD_SIGNATURE) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) {
    throw new FilingFormatError('the archive has no zip directory');
  }
  const count = buf.readUInt16LE(eocd + 10);
  const offset = buf.readUInt32LE(eocd + 16);
  if (count > MAX_ENTRIES || offset >= buf.length) {
    throw new FilingFormatError('the zip directory is not readable');
  }
  const entries: Entry[] = [];
  let at = offset;
  for (let n = 0; n < count; n += 1) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== CENTRAL_SIGNATURE) {
      throw new FilingFormatError('the zip directory is not readable');
    }
    const nameLength = buf.readUInt16LE(at + 28);
    const extraLength = buf.readUInt16LE(at + 30);
    const commentLength = buf.readUInt16LE(at + 32);
    entries.push({
      name: buf.toString('utf8', at + 46, at + 46 + nameLength),
      method: buf.readUInt16LE(at + 10),
      compressedSize: buf.readUInt32LE(at + 20),
      size: buf.readUInt32LE(at + 24),
      localOffset: buf.readUInt32LE(at + 42),
    });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return entries;
}

function inflate(buf: Buffer, entry: Entry): Buffer {
  const local = entry.localOffset;
  if (local + 30 > buf.length || buf.readUInt32LE(local) !== LOCAL_SIGNATURE) {
    throw new FilingFormatError('the zip entry is not readable');
  }
  const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
  const end = start + entry.compressedSize;
  if (end > buf.length || entry.size > BULK_MEMBER_MAX_BYTES) {
    throw new FilingFormatError('the zip entry is not readable');
  }
  const raw = buf.subarray(start, end);
  if (entry.method === STORED) {
    return Buffer.from(raw);
  }
  if (entry.method !== DEFLATED) {
    throw new FilingFormatError('the zip entry uses an unknown compression');
  }
  try {
    return inflateRawSync(raw, { maxOutputLength: BULK_MEMBER_MAX_BYTES });
  } catch {
    throw new FilingFormatError('the zip entry does not inflate');
  }
}

/**
 * The text of a bulk file's body: the only `.txt` member when the body is a zip, else the body.
 * A zip with no `.txt` member, or more than one, fails the file.
 */
export function bulkText(bytes: Uint8Array): Uint8Array {
  if (!isZip(bytes)) {
    return bytes;
  }
  if (bytes.length > BULK_ZIP_MAX_BYTES) {
    throw new FilingFormatError('the archive is too large');
  }
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const members = centralEntries(buf).filter((entry) => entry.name.toLowerCase().endsWith('.txt'));
  const [member] = members;
  if (members.length !== 1 || member === undefined) {
    throw new FilingFormatError('the archive has not exactly one text member');
  }
  return inflate(buf, member);
}

/** The lines of a pipe-delimited bulk text, `\r` removed, empty lines skipped; an HTML page fails. */
export function bulkLines(bytes: Uint8Array): string[] {
  let text = new TextDecoder('utf-8').decode(bulkText(bytes));
  if (text.startsWith('﻿')) {
    text = text.slice(1);
  }
  if (text.trimStart().startsWith('<')) {
    throw new FilingFormatError('the body is not a bulk file');
  }
  const lines: string[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (line !== '') {
      lines.push(line);
    }
  }
  return lines;
}
