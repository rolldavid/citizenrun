// Share one verified pass through the pinned files. Keep only the join keys and compressed
// partitions between tables. A state's arrays are expanded once and released after measurement.
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import type { z } from 'zod';
import type { DataBucket } from '../../../lib/bucket.ts';
import { InputIncomplete, verifiedRows } from './reader.ts';
import type { ManifestFile } from './reader.ts';

type States = readonly string[];
type Block = { rows: string[]; units: number; parts: Buffer[] };

// The join graph can cross state lines, particularly for people. Reuse the incoming list for
// unique keys. Never infer a state from an identifier prefix, a file name or a manifest partition.
export class StateIndex {
  private readonly owners = new Map<string, States>();

  add(key: string, states: States): void {
    const previous = this.owners.get(key);
    if (previous === undefined) {
      this.owners.set(key, states);
    } else if (previous !== states && states.some((s) => !previous.includes(s))) {
      this.owners.set(key, [...new Set([...previous, ...states])]);
    }
  }

  lookup(key: string | null): States {
    return key === null ? [] : (this.owners.get(key) ?? []);
  }

  clear(): void {
    this.owners.clear();
  }
}

function flush(block: Block): void {
  if (block.rows.length === 0) return;
  block.parts.push(deflateRawSync('[' + block.rows.join(',') + ']', { level: 1 }));
  block.rows = [];
  block.units = 0;
}

/** T is a validated JSON row from the edition. Nothing is spilled to disk or to the data bucket. */
export class StateRows<T> {
  private readonly blocks = new Map<string, Block>();
  readonly input: string;
  constructor(input: string) {
    this.input = input;
  }

  add(row: T, states: States): void {
    const line = JSON.stringify(row);
    for (const state of states) {
      let block = this.blocks.get(state);
      if (!block) {
        block = { rows: [], units: 0, parts: [] };
        this.blocks.set(state, block);
      }
      block.rows.push(line);
      block.units += line.length;
      if (block.units >= 256 * 1024) flush(block);
    }
  }

  seal(): void {
    for (const block of this.blocks.values()) flush(block);
  }

  take(state: string, inputs: Record<string, number>): T[] {
    const block = this.blocks.get(state);
    const rows: T[] = [];
    if (block) {
      flush(block);
      for (const part of block.parts) {
        // The bytes never leave this object. Each row passed its exact schema before compression.
        const values = JSON.parse(inflateRawSync(part).toString('utf8')) as T[];
        for (const value of values) rows.push(value);
      }
      block.parts = [];
    }
    inputs[this.input] = rows.length;
    return rows;
  }
}

/**
 * All states share the file checks. A malformed routing key or changed file fails the shared
 * read. Invalid content with a usable key only affects the states that requested that row.
 */
export async function partitionRows<L, T>(
  bucket: DataBucket,
  manifestKey: string,
  files: readonly ManifestFile[],
  input: string,
  failures: Map<string, InputIncomplete>,
  filter: z.ZodType<L>,
  route: (row: L) => States,
  schema: z.ZodType<T>,
  visit?: (row: T, states: States) => void,
  retain = true,
): Promise<StateRows<T>> {
  const rows = new StateRows<T>(input);
  for (const file of files) {
    for await (const row of verifiedRows(bucket, manifestKey, file, filter, input)) {
      const states = route(row);
      if (states.length === 0 || states.every((s) => failures.has(s))) continue;
      const parsed = schema.safeParse(row);
      if (!parsed.success) {
        for (const state of states) {
          if (!failures.has(state)) failures.set(state, new InputIncomplete('file_invalid', input));
        }
        continue;
      }
      visit?.(parsed.data, states);
      if (retain) rows.add(parsed.data, states);
    }
  }
  rows.seal();
  return rows;
}
