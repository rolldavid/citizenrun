import type { Rule } from 'eslint';
import { child, children, field, nameOf, report, staticKey, text, unwrap } from '../ast.ts';
import type { AstNode, Listener } from '../ast.ts';
import { TEST_GLOBS, matchesAny, repoRelative } from '../paths.ts';

const ROSTER_DIR = 'pipeline/sources/state-local-rosters/';
const COMPARISON_OPS: ReadonlySet<string> = new Set(['<', '<=', '>', '>=']);

const TERM_END_NAMES: ReadonlySet<string> = new Set([
  'termEnd',
  'term_end',
  'termEndYear',
  'activeThrough',
]);

const READ_DAY_NAMES: ReadonlySet<string> = new Set([
  'readOn',
  'today',
  'day',
  'readMonth',
  'currentYear',
  'currentMonth',
  'todayYear',
]);

/**
 * Roster modules exempt from the direct termEnd-vs-read-day ban:
 * - `types.ts`: defines the shared one-year reader floor helper.
 * - Party committee readers and party-affiliation checks: governed by party-committee rules.
 * - Period/schedule window helpers: compute active collection periods rather than dropping rows.
 * - Preference/fallback, statutory zero-hold, and multi-year election-winner aggregators.
 */
export const EXEMPT_ROSTER_FILES: ReadonlySet<string> = new Set([
  'types.ts',
  // Party committee readers and affiliation checks
  'la-party-committees.ts',
  'official-affiliation.ts',
  'oh-committee.ts',
  'oh-committee-batch4.ts',
  'oh-committee-batch5.ts',
  'oh-committee-parser.ts',
  'oh-committee-save.ts',
  'oh-party-batch7.ts',
  'oh-party-batch8.ts',
  'oh-party-batch9.ts',
  'oh-party-batch14.ts',
  // Period/schedule window helpers
  'ca-county.ts',
  'ct-towns.ts',
  'il-register.ts',
  'la-parishes.ts',
  'sc-conservation.ts',
  'va-sheriffs.ts',
  'wv-officers.ts',
  // Preference/fallback, statutory handover/zero-hold, and election-winner aggregators
  'ar-county-unopposed-notices.ts',
  'az-mohave-school-boards.ts',
  'ca-la-county-elections.ts',
  'co-district-sites.ts',
  'fl-voter-focus.ts',
  'il-county-boards.ts',
  'ks-even-year-cities.ts',
  'la-judges.ts',
  'la-ldaa-attorneys.ts',
  'la-mayors.ts',
  'la-officials.ts',
  'mn-pension-boards.ts',
  'mn-town-results.ts',
  'mo-edcounsel-school-boards.ts',
  'new-england-town-reports.ts',
  'nj-fire-districts.ts',
  'nv-conservation-reports.ts',
  'nyc-council-terms.ts',
  'officer-sites.ts',
  'sd-vacancy-notices.ts',
  'vt-town-meetings-2026.ts',
]);

function collectNames(node: AstNode | null, out: Set<string>): void {
  const current = unwrap(node);
  if (current === null) return;
  if (current.type === 'Identifier') {
    const name = nameOf(current);
    if (name !== null) out.add(name);
    return;
  }
  if (current.type === 'MemberExpression') {
    const prop = child(current, 'property');
    if (prop !== null) {
      const key = staticKey(prop, field(current, 'computed') === true);
      if (key !== null) out.add(key);
    }
    collectNames(child(current, 'object'), out);
    return;
  }
  if (current.type === 'CallExpression') {
    collectNames(child(current, 'callee'), out);
    for (const arg of children(current, 'arguments')) {
      collectNames(arg, out);
    }
    return;
  }
  if (current.type === 'TemplateLiteral') {
    for (const expr of children(current, 'expressions')) {
      collectNames(expr, out);
    }
    return;
  }
  if (current.type === 'LogicalExpression' || current.type === 'BinaryExpression') {
    collectNames(child(current, 'left'), out);
    collectNames(child(current, 'right'), out);
  }
}

function referencesAny(node: AstNode | null, targets: ReadonlySet<string>): boolean {
  const names = new Set<string>();
  collectNames(node, names);
  for (const name of names) {
    if (targets.has(name)) return true;
  }
  return false;
}

/**
 * Roster readers must not drop rows by comparing `termEnd` directly against the read day.
 * Use `isTermEndBeyondReaderFloor(termEnd, readOn)` so stage 9 decides past-term holds.
 */
export const noReaderTermEndDrop: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Roster readers must not drop rows by comparing termEnd directly against the read day.',
    },
    schema: [],
    messages: {
      directComparison:
        'Do not compare termEnd directly against the read day in a roster reader; use isTermEndBeyondReaderFloor(termEnd, readOn) so stage 9 decides past-term holds.',
    },
  },
  create(context) {
    const rel = repoRelative(context.filename);
    if (!rel.startsWith(ROSTER_DIR) || matchesAny(rel, TEST_GLOBS)) {
      return {};
    }
    const base = rel.slice(ROSTER_DIR.length);
    if (base.includes('/') || EXEMPT_ROSTER_FILES.has(base)) {
      return {};
    }

    const listener: Listener = {
      BinaryExpression(node: AstNode) {
        const op = text(node, 'operator');
        if (op === null || !COMPARISON_OPS.has(op)) return;
        const left = child(node, 'left');
        const right = child(node, 'right');
        const termOnLeft =
          referencesAny(left, TERM_END_NAMES) && referencesAny(right, READ_DAY_NAMES);
        const termOnRight =
          referencesAny(right, TERM_END_NAMES) && referencesAny(left, READ_DAY_NAMES);
        if (termOnLeft || termOnRight) {
          report(context, node, 'directComparison');
        }
      },
    };
    return listener;
  },
};
