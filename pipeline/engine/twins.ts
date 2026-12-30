// A dispatch cannot pretend to be a timer, so every condition on the event of a workflow the switch
// covers has a twin: it holds as well when the valve starts the workflow for a timer that was missed
// (the input `catch_up` names the timer). This file writes the twins, takes them away again for the
// readers that want the plain file, and checks that a caught-up run does what the timer does.
import { parse } from 'yaml';
import { evaluate, fill } from './expression.ts';
import type { Context, Value } from './expression.ts';
import { readWorkflow } from './workflows.ts';

export const TWINS_COMMAND = 'pnpm run engine:twins';

const EVENT = 'github.event_name';
const TIMER = 'github.event.schedule';
const WAS = 'inputs.catch_up';

const escape = (text: string): string => text.replace(/[.|()!${}&?*+^[\]\\]/g, '\\$&');

type Twin = {
  readonly plain: RegExp;
  readonly write: (cron: string) => string;
  readonly written: RegExp;
  readonly strip: (cron: string) => string;
};

/** A pair of a plain text and its twin; `CRON` stands for the quoted cron. */
function twin(plain: string, written: string): Twin {
  const pattern = (text: string): RegExp =>
    new RegExp(escape(text).replaceAll('CRON', "('[^']*')").replaceAll(/ +/g, '\\s*'), 'g');
  // The second cron repeats the first.
  const parts = pattern(written).source.split("('[^']*')");
  const again =
    parts.length === 3 ? `${parts[0] ?? ''}('[^']*')${parts[1] ?? ''}\\1${parts[2] ?? ''}` : null;
  return {
    plain: pattern(plain),
    write: (cron) => written.replaceAll('CRON', cron),
    written: again === null ? pattern(written) : new RegExp(again, 'g'),
    strip: (cron) => plain.replaceAll('CRON', cron),
  };
}

const TWINS: readonly Twin[] = [
  twin(`${TIMER} == CRON`, `(${TIMER} == CRON || ${WAS} == CRON)`),
  twin(`${TIMER} != CRON`, `(${TIMER} != CRON && ${WAS} != CRON)`),
  twin(`${EVENT} == 'workflow_dispatch'`, `(${EVENT} == 'workflow_dispatch' && !${WAS})`),
  twin(`${EVENT} != 'workflow_dispatch'`, `(${EVENT} != 'workflow_dispatch' || ${WAS})`),
  twin(`${EVENT} == 'schedule'`, `(${EVENT} == 'schedule' || ${WAS})`),
  twin(`${EVENT} != 'schedule'`, `(${EVENT} != 'schedule' && !${WAS})`),
  twin(`\${{ ${EVENT} }}`, `\${{ ${WAS} && 'schedule' || ${EVENT} }}`),
  twin(`\${{ ${TIMER} }}`, `\${{ ${WAS} || ${TIMER} }}`),
];

const INPUT_LINES = [
  '      catch_up:',
  '        description: Leave empty. The engine valve names the timer that was missed',
  "        default: ''",
  '      missed_since:',
  '        description: Leave empty. The engine valve says since when it was missed',
  "        default: ''",
];
const ENV_LINE = '  MISSED_SINCE: ${{ inputs.missed_since }}';

const isComment = (line: string): boolean => line.trimStart().startsWith('#');
/** The group of a caught-up run follows from its inputs alone, and other readers know its form. */
const isLeft = (line: string): boolean => isComment(line) || /^\s*group:/.test(line);

function stripLines(text: string): string {
  return text
    .split('\n')
    .map((line) =>
      isLeft(line)
        ? line
        : TWINS.reduce(
            (now, { written, strip }) =>
              now.replace(written, (_, cron: unknown) =>
                strip(typeof cron === 'string' ? cron : ''),
              ),
            line,
          ),
    )
    .join('\n');
}

/** The workflow as it was before the twins, its two inputs and its variable were written. */
export function withoutTwins(text: string): string {
  return stripLines(text)
    .replace(`${INPUT_LINES.join('\n')}\n`, '')
    .replace(`env:\n${ENV_LINE}\n\n`, '')
    .replace(`${ENV_LINE}\n`, '')
    .replace(/^( {2}workflow_dispatch:)\n {4}inputs:\n(?! {6})/m, '$1\n');
}

function withInputs(text: string, file: string): string {
  const lines = text.split('\n');
  const at = lines.findIndex((line) => /^ {2}workflow_dispatch:\s*(#.*)?$/.test(line));
  if (at < 0) {
    throw new Error(`${file}: write "workflow_dispatch:" on its own line under "on:" first`);
  }
  if (lines[at + 1] !== '    inputs:') {
    lines.splice(at + 1, 0, '    inputs:', ...INPUT_LINES);
    return lines.join('\n');
  }
  let end = at + 2;
  while (/^ {6}/.test(lines[end] ?? '')) {
    end += 1;
  }
  lines.splice(end, 0, ...INPUT_LINES);
  return lines.join('\n');
}

function withVariable(text: string): string {
  return /^env:$/m.test(text)
    ? text.replace(/^env:$/m, `env:\n${ENV_LINE}`)
    : text.replace(/^jobs:$/m, `env:\n${ENV_LINE}\n\njobs:`);
}

/** The workflow with every twin, the two inputs and the variable; a second time changes nothing. */
export function withTwins(text: string, file = 'the workflow'): string {
  const twinned = withoutTwins(text)
    .split('\n')
    .map((line) =>
      isLeft(line)
        ? line
        : TWINS.reduce(
            (now, { plain, write }) =>
              now.replace(plain, (_, cron: unknown) => write(typeof cron === 'string' ? cron : '')),
            line,
          ),
    )
    .join('\n');
  return withVariable(withInputs(twinned, file));
}

// ----------------------------------------------------------------------------------------- Checks

/** The start of a window that is always the same length: a longer gap would fall out of it. */
const FIXED_WINDOWS: readonly RegExp[] = [
  /\bdate\b[^|;&)]*(?:-d|--date)\s*['"]?(?:yesterday|[^'")]*\bago\b)/,
  /--(?:since|since-days|days|hours)[ =]"?\d/,
  /\bdate -u \+%[uaAdeHkj]/,
];

type YamlMap = Record<string, unknown>;
const isMap = (value: unknown): value is YamlMap =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

type InputSpec = { readonly name: string; readonly value: Value; readonly required: boolean };

function inputsOf(workflow: YamlMap): InputSpec[] {
  const on = isMap(workflow.on) ? workflow.on : {};
  const dispatch = isMap(on.workflow_dispatch) ? on.workflow_dispatch : {};
  const inputs = isMap(dispatch.inputs) ? dispatch.inputs : {};
  return Object.entries(inputs).map(([name, spec]) => {
    const said = isMap(spec) ? spec : {};
    const given = said.default;
    const value: Value =
      typeof given === 'string' || typeof given === 'boolean' || typeof given === 'number'
        ? given
        : said.type === 'boolean'
          ? false
          : said.type === 'choice' && Array.isArray(said.options)
            ? String(said.options[0] ?? '')
            : '';
    return { name, value, required: said.required === true && given === undefined };
  });
}

function contextOf(known: ReadonlyMap<string, Value>): Context {
  return {
    lookup: (name) =>
      known.get(name) ?? (known.has(name) || name.startsWith('inputs.') ? null : undefined),
  };
}

/**
 * What differs between the run of a timer and the caught-up one, and what else would go wrong. A
 * job or a step that runs in neither is not looked at.
 */
export function catchUpProblems(file: string, text: string): string[] {
  const problems: string[] = [];
  const found = readWorkflow(file, text, problems);
  const workflow: unknown = parse(text);
  if (found === null || !isMap(workflow)) {
    return problems;
  }
  if (withTwins(text, file) !== text) {
    problems.push(`${file}: a condition on the event has no twin. Run ${TWINS_COMMAND}`);
    return problems;
  }
  const inputs = inputsOf(workflow);
  for (const { name, required } of inputs) {
    if (required) {
      problems.push(`${file}: the input ${name} needs a default, so that the valve can start it`);
    }
  }
  const once = new Set<string>();
  for (const { cron, catchUp } of found.timers) {
    if (catchUp === 'none') {
      continue;
    }
    const scheduled = contextOf(
      new Map<string, Value>([
        [EVENT, 'schedule'],
        [TIMER, cron],
      ]),
    );
    const caughtUp = contextOf(
      new Map<string, Value>([
        [EVENT, 'workflow_dispatch'],
        [TIMER, null],
        ...inputs.map(({ name, value }) => [`inputs.${name}`, value] as const),
        [WAS, cron],
      ]),
    );
    const walk = (value: unknown, path: string): void => {
      if (typeof value === 'string') {
        if (value === '${{ inputs.missed_since }}' || !value.includes('${{')) {
          return;
        }
        const [now, then] = [fill(value, scheduled), fill(value, caughtUp)];
        // A switch that is not set: a script asks whether it is 'true'.
        const unset = now === '' && then === 'false';
        if (now !== then && !unset) {
          once.add(`${file}: ${path} is "${now}" for the timer and "${then}" when it is caught up`);
        }
      } else if (Array.isArray(value)) {
        value.forEach((item, index) => {
          walk(item, `${path}[${String(index)}]`);
        });
      } else if (isMap(value)) {
        if (typeof value.if === 'string' || typeof value.if === 'boolean') {
          const condition = String(value.if).replace(/^\s*\$\{\{(.*)\}\}\s*$/s, '$1');
          const [now, then] = [scheduled, caughtUp].map((context) =>
            JSON.stringify(evaluate(condition, context, true)),
          );
          if (now !== then) {
            once.add(`${file}: ${path} runs on another condition when it is caught up`);
          }
          if (now === '{"value":false}' && then === now) {
            return;
          }
        }
        for (const [key, item] of Object.entries(value)) {
          if (key !== 'if') {
            walk(item, path === '' ? key : `${path}.${key}`);
          }
        }
      }
    };
    walk(Object.fromEntries(Object.entries(workflow).filter(([key]) => key !== 'on')), '');
  }
  problems.push(...once);
  if (found.timers.some(({ catchUp }) => catchUp !== 'none')) {
    problems.push(...fixedWindows(file, text));
  }
  return problems;
}

/** The commands that look back a fixed time and do not ask since when the timer was missed. */
function fixedWindows(file: string, text: string): string[] {
  return text.split('\n').flatMap((line, index) => {
    const fixed =
      !isComment(line) &&
      !/look-back|MISSED_SINCE|engine: fixed/.test(line) &&
      FIXED_WINDOWS.some((pattern) => pattern.test(line));
    return fixed
      ? [
          `${file}:${String(index + 1)}: this looks back a fixed time or asks what day it is. ` +
            'Ask pipeline/engine/look-back.ts, or write "# engine: fixed" at the end of the line when a longer gap does not matter',
        ]
      : [];
  });
}
