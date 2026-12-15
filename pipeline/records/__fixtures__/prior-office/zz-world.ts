// The earlier-office fixture world: state ZZ with zz-senate (directed) and zz-house (listed),
// Fixture Member 1 (now in zz-house, earlier in zz-senate under another key), Fixture Member 2
// (now in zz-house, earlier in zz-senate under the same key) and Fixture Member 3 (former
// zz-senate member, no link). Every row is hand-made in its 12a shape; the composed build runs
// applyPriorOfficeLinks, the known-people filter, the members rule and the claims, body by body.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  BIssueFamilySchema,
  BMeasureLabelSchema,
  BMeasureSchema,
  BMeasureVersionSchema,
  BMemberVoteSchema,
  BRecordBodySchema,
  BRollCallSchema,
  type BIssueFamily,
  type BMeasure,
  type BMeasureLabel,
  type BMeasureVersion,
  type BMemberVote,
  type BPositionClaim,
  type BRecordBody,
  type BRecordBodyMember,
  type BRollCall,
} from '@citizenrun/shared/kinds';
import { memberVoteKey } from '@citizenrun/shared/record';
import { parse } from 'yaml';
import { z } from 'zod';
import {
  PriorOfficeFileSchema,
  RecordsAuditsFileSchema,
  RecordsFairnessFileSchema,
  type PriorOfficeFile,
  type RecordsAuditsFile,
  type RecordsFairnessFile,
} from '../../../lib/data-files.ts';
import { buildBodyMembersCounted } from '../../claims-members.ts';
import { buildVoteClaims, type ClaimMode, type VoteClaimsResult } from '../../claims.ts';
import {
  applyPriorOfficeLinks,
  linksForBody,
  type CurrentHolder,
  type FormerMembership,
  type PriorOfficeApplied,
  type PriorOfficeLink,
} from '../../prior-office.ts';

const DIR = import.meta.dirname;

export const MEMBER_1 = 'openstates:ocd-person/00000000-0000-4000-8000-000000000001';
export const MEMBER_2 = 'openstates:ocd-person/00000000-0000-4000-8000-000000000002';
export const MEMBER_3 = 'openstates:ocd-person/00000000-0000-4000-8000-000000000003';
/** The key zz-senate's source uses for Fixture Member 1. */
export const MEMBER_1_EARLIER = 'openstates:ocd-person/00000000-0000-4000-8000-000000000011';

const ServiceSchema = z.strictObject({
  body_key: z.string(),
  person_key: z.string(),
  first_day: z.string(),
  last_day: z.string().nullable(),
});
const OfficeholderSchema = z.strictObject({
  person_key: z.string(),
  body_key: z.string(),
  office_key: z.string(),
  since: z.string().nullable(),
});
const PersonSchema = z.strictObject({
  source_key: z.string(),
  name: z.string().regex(/^Fixture Member \d+$/),
});

function ndjson<T>(name: string, schema: z.ZodType<T>): T[] {
  return readFileSync(join(DIR, `zz-${name}.ndjson`), 'utf8')
    .split('\n')
    .filter((line) => line.length > 0)
    .map((line) => schema.parse(JSON.parse(line)));
}

function yamlFile<T>(name: string, schema: z.ZodType<T>): T {
  return schema.parse(parse(readFileSync(join(DIR, name), 'utf8')));
}

export type PriorOfficeWorld = {
  bodies: BRecordBody[];
  families: BIssueFamily[];
  measures: BMeasure[];
  versions: BMeasureVersion[];
  labels: BMeasureLabel[];
  rollCalls: BRollCall[];
  /** Every member vote of both bodies as their sources key them, before any link or filter. */
  votes: BMemberVote[];
  service: z.infer<typeof ServiceSchema>[];
  officeholders: z.infer<typeof OfficeholderSchema>[];
  /** The fixture `full` bundle's people. */
  people: z.infer<typeof PersonSchema>[];
  fairness: RecordsFairnessFile;
  audits: RecordsAuditsFile;
  priorOffice: PriorOfficeFile;
};

export function loadPriorOfficeWorld(): PriorOfficeWorld {
  return {
    bodies: ndjson('record_bodies', BRecordBodySchema),
    families: ndjson('issue_families', BIssueFamilySchema),
    measures: ndjson('measures', BMeasureSchema),
    versions: ndjson('measure_versions', BMeasureVersionSchema),
    labels: ndjson('measure_labels', BMeasureLabelSchema),
    rollCalls: ndjson('roll_calls', BRollCallSchema),
    votes: ndjson('member_votes', BMemberVoteSchema),
    service: ndjson('service', ServiceSchema),
    officeholders: ndjson('officeholders', OfficeholderSchema),
    people: ndjson('people', PersonSchema),
    fairness: yamlFile('zz-fairness.yaml', RecordsFairnessFileSchema),
    audits: yamlFile('zz-audits-zz-senate.yaml', RecordsAuditsFileSchema),
    priorOffice: yamlFile('zz-prior-office.yaml', PriorOfficeFileSchema),
  };
}

const ExpectedSchema = z.strictObject({
  member: z.string().startsWith('Fixture Member '),
  person_key: z.string(),
  earlier_person: z.string(),
  member_row: z.strictObject({
    body_key: z.string(),
    office_key: z.null(),
    first_day: z.string(),
    last_day: z.string(),
    is_current: z.literal(false),
    roll_calls_in_service: z.int(),
    roll_calls_linked: z.int(),
    complete: z.boolean(),
    votes_cast: z.int(),
  }),
  claim: z.strictObject({
    source_key: z.string(),
    body_key: z.string(),
    office_key: z.null(),
    family_id: z.string(),
    kind: z.literal('prior_office_votes'),
    advances: z.strictObject({ for: z.int(), of: z.int(), passed: z.int() }),
    reverses: z.strictObject({ for: z.int(), of: z.int(), passed: z.int() }),
    k_side: z.int(),
    m_counted: z.int(),
    fast_track: z.int(),
    not_voting: z.int(),
    category: z.enum(['mostly_for', 'mostly_against']).nullable(),
    window: z.strictObject({ from: z.string(), to: z.string() }),
  }),
});

export function loadPriorOfficeExpected(): z.infer<typeof ExpectedSchema> {
  return yamlFile('zz-expected.yaml', ExpectedSchema);
}

export function knownPeople(world: PriorOfficeWorld): Set<string> {
  return new Set(world.people.map((person) => person.source_key));
}

export function nameOf(world: PriorOfficeWorld): (personKey: string) => string | null {
  const names = new Map(world.people.map((person) => [person.source_key, person.name] as const));
  return (personKey) => names.get(personKey) ?? null;
}

export function currentHolders(world: PriorOfficeWorld): CurrentHolder[] {
  const stateOf = new Map(world.bodies.map((body) => [body.source_key, body.state] as const));
  return world.officeholders.map((holder) => ({
    personKey: holder.person_key,
    bodyKey: holder.body_key,
    state: stateOf.get(holder.body_key) ?? null,
    since: holder.since,
  }));
}

/** Ended memberships of the fixture's bodies, any key, known or not. */
export function formerMemberships(world: PriorOfficeWorld): FormerMembership[] {
  const stateOf = new Map(world.bodies.map((body) => [body.source_key, body.state] as const));
  return world.service.flatMap((row) =>
    row.last_day === null
      ? []
      : [
          {
            personKey: row.person_key,
            bodyKey: row.body_key,
            state: stateOf.get(row.body_key) ?? null,
            firstDay: row.first_day,
            lastDay: row.last_day,
          },
        ],
  );
}

export type BodyBuild = {
  applied: PriorOfficeApplied;
  members: BRecordBodyMember[];
  priorOfficeCurrent: number;
  result: VoteClaimsResult;
};

export type WorldBuild = {
  byBody: Map<string, BodyBuild>;
  members: BRecordBodyMember[];
  claims: BPositionClaim[];
};

/**
 * The composed build of the fixture: for each body, the reviewed links of that body applied to
 * its votes and service, the known-people filter, the members rule with the links' windows, then
 * the claims over every body's members and member votes.
 */
export function buildPriorOfficeWorld(
  world: PriorOfficeWorld,
  links: readonly PriorOfficeLink[],
  opts: {
    mode: ClaimMode;
    fairnessSigned: boolean;
    bodies?: readonly BRecordBody[];
    /** Changes the votes of a body before anything else runs (a test's edit). */
    editVotes?: (bodyKey: string, votes: BMemberVote[]) => BMemberVote[];
  },
): WorldBuild {
  const known = knownPeople(world);
  const bodies = opts.bodies ?? world.bodies;
  const members: BRecordBodyMember[] = [];
  const memberVotes: BMemberVote[] = [];
  const staged = new Map<string, Omit<BodyBuild, 'result'>>();
  for (const body of bodies) {
    const rollCalls = world.rollCalls.filter((row) => row.body_key === body.source_key);
    const rollKeys = new Set(rollCalls.map((row) => row.source_key));
    const sourceVotes = world.votes.filter((vote) => rollKeys.has(vote.roll_call_key));
    const votes = opts.editVotes?.(body.source_key, sourceVotes) ?? sourceVotes;
    const applied = applyPriorOfficeLinks({
      bodyKey: body.source_key,
      links: linksForBody(links, body.source_key),
      votes: votes.map((vote) => ({
        roll_call_key: vote.roll_call_key,
        person_key: vote.person_key,
        option: vote.option,
      })),
      rollCallDates: new Map(rollCalls.map((row) => [row.source_key, row.vote_date] as const)),
      service: world.service
        .filter((row) => row.body_key === body.source_key)
        .map((row) => ({
          personKey: row.person_key,
          firstDay: row.first_day,
          lastDay: row.last_day,
        })),
      known,
    });
    const kept = applied.votes.filter((vote) => known.has(vote.person_key));
    const built = buildBodyMembersCounted({
      body: { key: body.source_key, windowFrom: body.window_from ?? '2023-01-09' },
      chamberRollCalls: rollCalls.map((row) => ({
        key: row.source_key,
        date: row.vote_date,
        hasMemberVotes: true,
      })),
      votes: kept.map((vote) => ({
        rollCallKey: vote.roll_call_key,
        personKey: vote.person_key,
        option: vote.option,
      })),
      service: applied.service,
      current: new Map(
        world.officeholders
          .filter((holder) => holder.body_key === body.source_key)
          .map((holder) => [holder.person_key, holder.office_key] as const),
      ),
      priorOffice: applied.windows,
    });
    members.push(...built.members);
    memberVotes.push(
      ...kept.map((vote) =>
        BMemberVoteSchema.parse({
          source_key: memberVoteKey({
            rollCallKey: vote.roll_call_key,
            personKey: vote.person_key,
          }),
          roll_call_key: vote.roll_call_key,
          person_key: vote.person_key,
          option: vote.option,
        }),
      ),
    );
    staged.set(body.source_key, {
      applied,
      members: built.members,
      priorOfficeCurrent: built.counts.prior_office_current,
    });
  }
  const rows = {
    families: world.families,
    versions: world.versions,
    labels: world.labels,
    rollCalls: world.rollCalls,
    memberVotes,
    members,
    measures: world.measures,
    sponsors: [],
  };
  const byBody = new Map<string, BodyBuild>();
  const claims: BPositionClaim[] = [];
  for (const body of bodies) {
    const part = staged.get(body.source_key);
    if (part === undefined) continue;
    const result = buildVoteClaims(body, rows, {
      mode: opts.mode,
      fairnessSigned: opts.fairnessSigned,
    });
    byBody.set(body.source_key, { ...part, result });
    claims.push(...result.claims);
  }
  return { byBody, members, claims };
}
