// Test readers of the saved links excerpts (the congress-legislators file and the FEC's cm, cn and
// ccl files), by the field order of the verified lists in data/sources.yaml. Test code only.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { repoRoot } from '../lib/paths.ts';
import { CclRowSchema, CmRowSchema, CnRowSchema } from './types.ts';
import type { CclRow, CmRow, CnRow } from './types.ts';

export const LINK_FIXTURES = join(repoRoot(), 'pipeline', 'money', '__fixtures__', 'links');

/** The text of one saved excerpt. */
export function linkFixture(name: string): string {
  return readFileSync(join(LINK_FIXTURES, name), 'utf8');
}

function lines(name: string): string[][] {
  return linkFixture(name)
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => line.split('|'));
}

const blank = (value: string | undefined): string | null =>
  value === undefined || value.trim() === '' ? null : value.trim();
const year = (value: string | undefined): number | null =>
  blank(value) === null ? null : Number(value);

export function cmRows(name: string, cycle: number): CmRow[] {
  return lines(name).map((f) =>
    CmRowSchema.parse({
      cycle,
      committeeId: f[0],
      name: f[1],
      designation: blank(f[8]),
      type: blank(f[9]),
      filingFrequency: blank(f[11]),
      orgType: blank(f[12]),
      connectedOrgName: blank(f[13]),
      candidateId: blank(f[14]),
    }),
  );
}

export function cnRows(name: string, cycle: number): CnRow[] {
  return lines(name).map((f) =>
    CnRowSchema.parse({
      cycle,
      candidateId: f[0],
      name: f[1],
      electionYear: year(f[3]),
      officeState: blank(f[4]),
      office: f[5],
      district: blank(f[6]),
      incumbentChallenger: blank(f[7]),
      status: blank(f[8]),
      principalCommitteeId: blank(f[9]),
    }),
  );
}

export function cclRows(name: string, cycle: number): CclRow[] {
  return lines(name).map((f) =>
    CclRowSchema.parse({
      cycle,
      candidateId: f[0],
      candidateElectionYear: year(f[1]),
      fecElectionYear: year(f[2]),
      committeeId: f[3],
      committeeType: blank(f[4]),
      designation: blank(f[5]),
      linkageId: f[6],
    }),
  );
}
