// The files of a `records-intake` run, all under `--out`: `intake.json` for every state of the run
// and, per state, a readable summary and the CSV tables a state package works from. Files are
// overwritten on each run; nothing is written anywhere else.
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { toCsv } from './audit-worksheets.ts';
import type { AliasRow } from './intake-aliases.ts';
import type {
  IntakeStateResult,
  MemberCensusRow,
  MotionGroupRow,
  SampleRow,
} from './intake-census.ts';
import { IntakeReportSchema } from './intake-schemas.ts';
import type { IntakeChamber, IntakeReport, IntakeState } from './intake-schemas.ts';

/** The link rate below which a chamber is flagged (PIPE-records-openstates "Gates"). */
const LOW_LINK_RATE = 0.9;
const MD_MOTIONS = 30;

const share = (value: number | null): string => (value === null ? '' : value.toFixed(4));
const flag = (value: boolean | null): string => (value === null ? '' : value ? 'true' : 'false');

/** A markdown table cell: `|` escaped, line breaks as spaces. */
function cell(value: string | number | null): string {
  if (value === null) return '';
  return String(value).replace(/\r?\n/g, ' ').replace(/\|/g, '\\|');
}

function table(
  header: readonly string[],
  rows: readonly (readonly (string | number | null)[])[],
): string {
  return [
    `| ${header.map(cell).join(' | ')} |`,
    `| ${header.map(() => '---').join(' | ')} |`,
    ...rows.map((row) => `| ${row.map(cell).join(' | ')} |`),
  ].join('\n');
}

function chamberFigures(chambers: readonly IntakeChamber[]): string {
  const rows: [string, (c: IntakeChamber) => string | number | null][] = [
    ['registered', (c) => flag(c.registered)],
    ['rule file', (c) => (c.rule_file ? (c.rule_file_version ?? 'yes') : 'no')],
    ['window from', (c) => c.window_from],
    ['newest vote date', (c) => c.newest_vote_date],
    ['vote events', (c) => c.vote_events.total],
    ['before the window', (c) => c.vote_events.before_window],
    ['in the window', (c) => c.vote_events.in_window],
    ['with member votes', (c) => c.vote_events.with_member_votes],
    ['tally only', (c) => c.vote_events.tally_only],
    ['no counts', (c) => c.vote_events.no_counts],
    ['contested', (c) => c.contest.contested],
    ['lopsided', (c) => c.contest.lopsided],
    ['unanimous', (c) => c.contest.unanimous],
    ['contested unknown', (c) => c.contested_unknown],
    ['unknown share', (c) => share(c.unknown_share)],
    ['member-vote rows', (c) => c.member_votes.rows],
    ['linked by id', (c) => c.member_votes.linked_ids],
    ['linked by alias', (c) => c.member_votes.linked_aliases],
    ['artefact rows', (c) => c.member_votes.artefact_rows],
    ['unlinked rows', (c) => c.member_votes.unlinked_rows],
    ['link rate', (c) => share(c.member_votes.link_rate)],
    ['link rate with aliases', (c) => share(c.member_votes.link_rate_with_aliases)],
    ['members', (c) => c.members.count],
    ['serving', (c) => c.members.serving],
    ['complete serving', (c) => c.members.complete_serving],
    ['more than half', (c) => flag(c.members.more_than_half)],
    ['complete serving with aliases', (c) => c.members.with_aliases?.complete_serving ?? null],
    ['more than half with aliases', (c) => flag(c.members.with_aliases?.more_than_half ?? null)],
    ['bills with a contested floor vote', (c) => c.bills.with_contested_floor_vote],
    ['with an abstract', (c) => c.bills.with_abstract],
    ['with a dated version', (c) => c.bills.with_dated_version],
  ];
  return table(
    ['figure', ...chambers.map((c) => c.body)],
    rows.map(([name, get]) => [name, ...chambers.map(get)]),
  );
}

function warnings(state: IntakeState): string[] {
  const out: string[] = [];
  for (const c of state.chambers) {
    if (c.contested_unknown > 0) {
      out.push(`${c.body}: ${String(c.contested_unknown)} contested roll calls are unknown`);
    }
    if (c.member_votes.link_rate !== null && c.member_votes.link_rate < LOW_LINK_RATE) {
      out.push(
        `${c.body}: the link rate ${share(c.member_votes.link_rate)} is below ${String(LOW_LINK_RATE)}`,
      );
    }
    if (!c.members.more_than_half) {
      out.push(`${c.body}: no more than half of the serving members are complete`);
    }
  }
  for (const session of state.sessions) {
    if (session.gap) out.push(`session ${session.identifier}: bills and no vote event`);
  }
  if (state.other_org_vote_events > 0) {
    out.push(`${String(state.other_org_vote_events)} vote events on another organization`);
  }
  return out;
}

function summary(state: IntakeState, result: IntakeStateResult): string {
  const keys = state.chambers.map((c) => c.body);
  const parts = [
    `# ${state.state} intake`,
    '',
    `Jurisdiction: ${state.jurisdiction}`,
    '',
    '## Chambers',
    '',
    chamberFigures(state.chambers),
    '',
    '## Sessions',
    '',
    table(
      [
        'identifier',
        'name',
        'start',
        'end',
        'bills',
        ...keys.flatMap((k) => [k, `${k} with member votes`]),
        'gap',
      ],
      state.sessions.map((s) => [
        s.identifier,
        s.name,
        s.start_date,
        s.end_date,
        s.bills,
        ...keys.flatMap((k) => [s.vote_events[k] ?? 0, s.with_member_votes[k] ?? 0]),
        flag(s.gap),
      ]),
    ),
    '',
    `First session start in 2023: ${state.first_2023_session_start ?? 'none'}`,
    '',
    `Session begun in 2022 with 2023 votes: ${state.session_begun_in_2022_with_2023_votes ?? 'none'}`,
  ];
  for (const key of keys) {
    parts.push(
      '',
      `## Motion groups, ${key} (top ${String(MD_MOTIONS)})`,
      '',
      table(
        [
          'events',
          'contested',
          'lopsided',
          'unanimous',
          'kind',
          'rule',
          'motion text',
          'procedure',
          'measure type',
        ],
        (result.motions.get(key) ?? [])
          .slice(0, MD_MOTIONS)
          .map((g) => [
            g.events,
            g.contested,
            g.lopsided,
            g.unanimous,
            g.kind,
            g.ruleId,
            g.motionText,
            g.procedure,
            g.measureType,
          ]),
      ),
    );
  }
  const list = warnings(state);
  parts.push(
    '',
    '## Warnings',
    '',
    ...(list.length === 0 ? ['None.'] : list.map((w) => `- ${w}`)),
    '',
  );
  return parts.join('\n');
}

function sessionsCsv(state: IntakeState): Uint8Array {
  const keys = state.chambers.map((c) => c.body);
  return toCsv(
    [
      'identifier',
      'name',
      'start_date',
      'end_date',
      'bills',
      ...keys.flatMap((k) => [`vote_events_${k}`, `with_member_votes_${k}`]),
      'gap',
    ],
    state.sessions.map((s) => [
      s.identifier,
      s.name,
      s.start_date,
      s.end_date,
      s.bills,
      ...keys.flatMap((k) => [s.vote_events[k] ?? 0, s.with_member_votes[k] ?? 0]),
      flag(s.gap),
    ]),
  );
}

function motionsCsv(rows: readonly MotionGroupRow[]): Uint8Array {
  return toCsv(
    [
      'motion_text',
      'procedure',
      'measure_type',
      'events',
      'contested',
      'lopsided',
      'unanimous',
      'with_member_votes',
      'kind',
      'rule_id',
      'open_states_passage',
      'vote_ids',
    ],
    rows.map((g) => [
      g.motionText,
      g.procedure,
      g.measureType,
      g.events,
      g.contested,
      g.lopsided,
      g.unanimous,
      g.withMemberVotes,
      g.kind,
      g.ruleId,
      flag(g.openStatesPassage),
      g.voteIds.join(' '),
    ]),
  );
}

function membersCsv(rows: readonly MemberCensusRow[]): Uint8Array {
  return toCsv(
    [
      'person',
      'name',
      'first_day',
      'last_day',
      'basis',
      'roll_calls_in_service',
      'roll_calls_linked',
      'complete',
      'serving',
      'roll_calls_in_service_with_aliases',
      'roll_calls_linked_with_aliases',
      'complete_with_aliases',
    ],
    rows.map((m) => [
      m.person,
      m.name,
      m.firstDay,
      m.lastDay,
      m.basis,
      m.counts?.rollCallsInService ?? null,
      m.counts?.rollCallsLinked ?? null,
      flag(m.counts?.complete ?? null),
      flag(m.serving),
      m.withAliases?.rollCallsInService ?? null,
      m.withAliases?.rollCallsLinked ?? null,
      flag(m.withAliases?.complete ?? null),
    ]),
  );
}

function unlinkedCsv(rows: readonly AliasRow[]): Uint8Array {
  return toCsv(
    ['voter_name', 'rows', 'first_date', 'last_date', 'outcome', 'candidates', 'examples'],
    rows.map((row) => [
      row.sourceName,
      row.rows,
      row.firstDate,
      row.lastDate,
      row.outcome,
      row.candidates
        .map((c) => `${c.person} (${c.basis.join('+')}, ${String(c.sourceLinkedRows)})`)
        .join('; '),
      row.examples
        .map((e) => [e.voteId, e.date, ...(e.sourceUrl === null ? [] : [e.sourceUrl])].join(' '))
        .join('; '),
    ]),
  );
}

function samplesCsv(rows: readonly SampleRow[]): Uint8Array {
  return toCsv(
    [
      'set',
      'kind',
      'contest',
      'vote_id',
      'date',
      'motion_text',
      'yes',
      'no',
      'bill',
      'measure',
      'source_url',
    ],
    rows.map((s) => [
      s.set,
      s.kind,
      s.contest,
      s.voteId,
      s.date,
      s.motionText,
      s.yes,
      s.no,
      s.bill,
      s.measure,
      s.sourceUrl,
    ]),
  );
}

/** The relative paths `writeIntakeOutputs` writes for a report, in order. */
export function intakeOutputPaths(report: IntakeReport): string[] {
  const out = ['intake.json'];
  for (const state of report.states) {
    const st = state.state.toLowerCase();
    out.push(`${st}/intake.md`, `${st}/sessions.csv`, `${st}/hosts.csv`);
    for (const c of state.chambers) {
      for (const name of ['motions', 'members', 'unlinked', 'samples']) {
        out.push(`${st}/${name}-${c.body}.csv`);
      }
    }
  }
  return out;
}

/** Writes `intake.json` (validated) and every state's files under `out`. */
export async function writeIntakeOutputs(
  out: string,
  report: IntakeReport,
  results: readonly IntakeStateResult[],
): Promise<void> {
  const checked = IntakeReportSchema.parse(report);
  await mkdir(out, { recursive: true });
  await writeFile(join(out, 'intake.json'), `${JSON.stringify(checked, null, 2)}\n`);
  for (const result of results) {
    const state = result.report;
    const dir = join(out, state.state.toLowerCase());
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, 'intake.md'), summary(state, result));
    await writeFile(join(dir, 'sessions.csv'), sessionsCsv(state));
    await writeFile(
      join(dir, 'hosts.csv'),
      toCsv(
        ['source', 'host', 'count', 'first_url'],
        result.hosts.map((h) => [h.source, h.host, h.count, h.firstUrl]),
      ),
    );
    for (const c of state.chambers) {
      await writeFile(
        join(dir, `motions-${c.body}.csv`),
        motionsCsv(result.motions.get(c.body) ?? []),
      );
      await writeFile(
        join(dir, `members-${c.body}.csv`),
        membersCsv(result.members.get(c.body) ?? []),
      );
      await writeFile(
        join(dir, `unlinked-${c.body}.csv`),
        unlinkedCsv(result.unlinked.get(c.body) ?? []),
      );
      await writeFile(
        join(dir, `samples-${c.body}.csv`),
        samplesCsv(result.samples.get(c.body) ?? []),
      );
    }
  }
}
