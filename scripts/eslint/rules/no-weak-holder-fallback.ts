import type { Rule } from 'eslint';
import { child, children, nameOf, report, text, unwrap } from '../ast.ts';
import type { AstNode, Listener } from '../ast.ts';
import { TEST_GLOBS, matchesAny, repoRelative } from '../paths.ts';

const PIPELINE_PREFIX = 'pipeline/';

function containsCall(node: AstNode | null, calleeName: string): boolean {
  const current = unwrap(node);
  if (current === null) return false;
  if (current.type === 'CallExpression') {
    const callee = unwrap(child(current, 'callee'));
    if (callee !== null && nameOf(callee) === calleeName) return true;
    for (const arg of children(current, 'arguments')) {
      if (containsCall(arg, calleeName)) return true;
    }
    return false;
  }
  if (current.type === 'LogicalExpression' || current.type === 'BinaryExpression') {
    return (
      containsCall(child(current, 'left'), calleeName) ||
      containsCall(child(current, 'right'), calleeName)
    );
  }
  if (current.type === 'UnaryExpression') {
    return containsCall(child(current, 'argument'), calleeName);
  }
  return false;
}

/**
 * Forbids bypassing `cleanHolder` with `?? holderName(...)` or `|| holderName(...)` across
 * pipeline source files. Callers that want month/street names accepted after a strict check must
 * call `cleanHolderWithNameFallback` (or inspect `checkHolder`), which stops on office/page/status
 * refusals instead of falling back blindly.
 */
export const noWeakHolderFallback: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Forbid falling back from cleanHolder to holderName without checking the refusal reason.',
    },
    schema: [],
    messages: {
      weakFallback:
        'Do not pair cleanHolder(...) with holderName(...) via ?? or ||. Use cleanHolderWithNameFallback(...) or inspect checkHolder(...) so office, status, and page words are never accepted on fallback.',
    },
  },
  create(context) {
    const rel = repoRelative(context.filename);
    if (!rel.startsWith(PIPELINE_PREFIX) || matchesAny(rel, TEST_GLOBS)) {
      return {};
    }

    const listener: Listener = {
      LogicalExpression(node: AstNode) {
        const op = text(node, 'operator');
        if (op !== '??' && op !== '||') return;
        const left = child(node, 'left');
        const right = child(node, 'right');
        const pairForward = containsCall(left, 'cleanHolder') && containsCall(right, 'holderName');
        const pairReverse = containsCall(left, 'holderName') && containsCall(right, 'cleanHolder');
        if (pairForward || pairReverse) {
          report(context, node, 'weakFallback');
        }
      },
    };
    return listener;
  },
};
