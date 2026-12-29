import type { Rule } from 'eslint';
import {
  child,
  children,
  field,
  isAstNode,
  keyOf,
  memberName,
  nameOf,
  parentOf,
  report,
  stringValue,
  text,
  unwrap,
} from '../ast.ts';
import type { AstNode, Listener } from '../ast.ts';

type Table =
  | 'messages'
  | 'conversations'
  | 'reports'
  | 'roomMessages'
  | 'rooms'
  | 'roomInvitations'
  | 'chatAttachments';

/** The guarded column of each table, as its TypeScript property. */
const GUARDED_PROPERTY: Readonly<Record<Table, string>> = {
  messages: 'body',
  conversations: 'lastPreview',
  reports: 'context',
  roomMessages: 'body',
  rooms: 'name',
  roomInvitations: 'groupName',
  chatAttachments: 'name',
};

/** The guarded column of each table in SQL text, where the name of the column alone does not tell. */
const GUARDED_SQL: readonly { table: Table; name: string; column: RegExp }[] = [
  { table: 'messages', name: 'messages', column: /\bbody\b/i },
  { table: 'reports', name: 'reports', column: /\bcontext\b/i },
  { table: 'roomMessages', name: 'room_messages', column: /\bbody\b/i },
  { table: 'rooms', name: 'rooms', column: /\bname\b/i },
  { table: 'chatAttachments', name: 'chat_attachments', column: /\bname\b/i },
];

/** Tables whose whole row holds the text; a report's row is read as a whole. */
const TEXT_TABLES = new Set<Table | null>([
  'messages',
  'conversations',
  'roomMessages',
  'rooms',
  'roomInvitations',
  'chatAttachments',
]);

const TABLES = new Set<string>(Object.keys(GUARDED_PROPERTY));
const MODULE_PATHS = [
  '/packages/db/src/message-body.ts',
  '/packages/db/src/room-body.ts',
  '/packages/db/src/room-body-review.ts',
  '/packages/db/src/room-body-end.ts',
  // Rows for tests alone.
  '/packages/db/src/testing/factories/rooms.ts',
];
const TEST_FILE = /\.(test|int\.test|media\.test)\.tsx?$/;
const WRITE_CALLS = new Set(['values', 'set', 'onConflictDoUpdate']);
const SELECT_CALLS = new Set(['select', 'selectDistinct']);
const READ_CALLS = new Set(['from', 'innerJoin', 'leftJoin', 'rightJoin', 'fullJoin']);
const CHANGE_CALLS = new Set(['insert', 'update', 'delete']);

function isTable(name: string | null): name is Table {
  return name !== null && TABLES.has(name);
}

function isObject(value: unknown): value is object {
  return typeof value === 'object' && value !== null;
}

/** The callee's property name when `node` is a call of a member (`x.name(...)`), else null. */
function calledMember(node: AstNode | null): string | null {
  if (node?.type !== 'CallExpression') {
    return null;
  }
  const callee = unwrap(child(node, 'callee'));
  return callee === null ? null : memberName(callee);
}

function firstArgument(call: AstNode): AstNode | null {
  return unwrap(children(call, 'arguments')[0] ?? null);
}

/** The static text of a string literal or a template literal, its parts joined with a space. */
function staticText(node: AstNode | null): string | null {
  if (node === null) {
    return null;
  }
  if (node.type === 'TemplateLiteral') {
    return children(node, 'quasis')
      .map((quasi) => {
        const value = field(quasi, 'value');
        const raw = isObject(value) ? field(value, 'raw') : null;
        return typeof raw === 'string' ? raw : '';
      })
      .join(' ');
  }
  return node.type === 'Literal' ? stringValue(node) : null;
}

/**
 * INV-44 (D-488, D-606): `messages.body`, `conversations.last_preview` and `reports.context` are read
 * and written only in packages/db/src/message-body.ts, and the text of rooms, their messages,
 * invitations and attachments only there and in packages/db/src/room-body.ts with its two parts for the
 * platform's review and for the end of a text. Test files are skipped; every other file,
 * the testing helpers and factories among them, is checked.
 */
export const messageBodyModule: Rule.RuleModule = {
  meta: {
    type: 'problem',
    docs: {
      description:
        'Rejects any reference to the text of messages, rooms, invitations, attachments and reports outside the two body modules.',
    },
    schema: [],
    messages: {
      outsideModule:
        'Message text columns are read and written only in packages/db/src/message-body.ts and room-body.ts (INV-44); call a function of theirs instead.',
    },
  },
  create(context) {
    const normalised = context.filename.replace(/\\/g, '/');
    const path = normalised.startsWith('/') ? normalised : `/${normalised}`;
    if (MODULE_PATHS.some((module) => path.endsWith(module)) || TEST_FILE.test(path)) {
      return {};
    }
    const inDbPackage = path.includes('/packages/db/');
    const inSchema = path.includes('/packages/db/src/schema/');
    const sourceCode = context.sourceCode;
    const tableCache = new Map<object, Table | 'namespace' | null>();

    // The variable an identifier refers to, found through the scope chain.
    function variableOf(identifier: AstNode): object | null {
      const name = nameOf(identifier);
      const getScope = field(sourceCode, 'getScope');
      if (name === null || typeof getScope !== 'function') {
        return null;
      }
      let scope: unknown = Reflect.apply(getScope, sourceCode, [identifier]);
      while (isObject(scope)) {
        const set = field(scope, 'set');
        if (set instanceof Map) {
          const variable: unknown = set.get(name);
          if (isObject(variable)) {
            return variable;
          }
        }
        scope = field(scope, 'upper');
      }
      return null;
    }

    function fromDbModule(source: string | null): boolean {
      if (source === null) {
        return false;
      }
      return (
        source === '@citizenrun/db' ||
        source.startsWith('@citizenrun/db/') ||
        (inDbPackage && source.startsWith('.'))
      );
    }

    // What a variable is bound to: a guarded table, a namespace import of the db modules, or neither.
    function bindingOf(variable: object): Table | 'namespace' | null {
      if (tableCache.has(variable)) {
        return tableCache.get(variable) ?? null;
      }
      // Marks the variable while it resolves, so a self-reference ends.
      tableCache.set(variable, null);
      const result = resolveBinding(variable);
      tableCache.set(variable, result);
      return result;
    }

    function resolveBinding(variable: object): Table | 'namespace' | null {
      const defs = field(variable, 'defs');
      if (!Array.isArray(defs)) {
        return null;
      }
      for (const def of defs) {
        if (!isObject(def)) {
          continue;
        }
        const node = field(def, 'node');
        const parent = field(def, 'parent');
        if (field(def, 'type') === 'ImportBinding' && isAstNode(node) && isAstNode(parent)) {
          if (!fromDbModule(stringValue(child(parent, 'source')))) {
            continue;
          }
          if (node.type === 'ImportNamespaceSpecifier') {
            return 'namespace';
          }
          if (node.type === 'ImportSpecifier') {
            const imported = child(node, 'imported');
            const name = nameOf(imported) ?? stringValue(imported);
            if (isTable(name)) {
              return name;
            }
          }
          continue;
        }
        if (field(def, 'type') === 'Variable' && isAstNode(node)) {
          const init = unwrap(child(node, 'init'));
          if (init?.type !== 'CallExpression') {
            continue;
          }
          const callee = unwrap(child(init, 'callee'));
          const calleeName = nameOf(callee) ?? (callee === null ? null : memberName(callee));
          if (calleeName === 'alias') {
            const aliased = tableOf(firstArgument(init));
            if (aliased !== null) {
              return aliased;
            }
          }
          if (
            calleeName === 'pgTable' &&
            inSchema &&
            isAstNode(parent) &&
            text(parent, 'kind') === 'const' &&
            isTopLevel(parent)
          ) {
            const name = stringValue(firstArgument(init));
            if (isTable(name)) {
              return name;
            }
          }
        }
      }
      return null;
    }

    // The guarded table an expression is: a bound identifier, or a member of a namespace import.
    function tableOf(node: AstNode | null): Table | null {
      const expression = unwrap(node);
      if (expression === null) {
        return null;
      }
      if (expression.type === 'Identifier') {
        const variable = variableOf(expression);
        const binding = variable === null ? null : bindingOf(variable);
        return binding === 'namespace' ? null : binding;
      }
      if (expression.type === 'MemberExpression') {
        const object = unwrap(child(expression, 'object'));
        const name = memberName(expression);
        if (object?.type === 'Identifier' && isTable(name)) {
          const variable = variableOf(object);
          if (variable !== null && bindingOf(variable) === 'namespace') {
            return name;
          }
        }
      }
      return null;
    }

    // True when the expression is a guarded table of `table` or a member of one (`messages.id`).
    function mentions(node: AstNode | null, table: Table): boolean {
      const expression = unwrap(node);
      if (expression === null) {
        return false;
      }
      if (tableOf(expression) === table) {
        return true;
      }
      return (
        expression.type === 'MemberExpression' && tableOf(child(expression, 'object')) === table
      );
    }

    // The table a call chain starts with: walks down `callee.object` to `.insert(t)`, `.update(t)`
    // or `.delete(t)`.
    function chainTarget(call: AstNode, names: ReadonlySet<string>): Table | null {
      const callee = unwrap(child(call, 'callee'));
      let current = callee === null ? null : unwrap(child(callee, 'object'));
      while (current?.type === 'CallExpression') {
        const member = calledMember(current);
        if (member !== null && names.has(member)) {
          return tableOf(firstArgument(current));
        }
        const inner = unwrap(child(current, 'callee'));
        current = inner?.type === 'MemberExpression' ? unwrap(child(inner, 'object')) : null;
      }
      return null;
    }

    // Reports each property of an object literal named for the guarded property of `table`.
    function checkWrittenObject(node: AstNode | null, table: Table): void {
      const object = unwrap(node);
      if (object?.type === 'ArrayExpression') {
        for (const element of children(object, 'elements')) {
          checkWrittenObject(element, table);
        }
        return;
      }
      if (object?.type !== 'ObjectExpression') {
        return;
      }
      for (const property of children(object, 'properties')) {
        if (property.type === 'Property' && keyOf(property) === GUARDED_PROPERTY[table]) {
          report(context, property, 'outsideModule');
        }
      }
    }

    // True when a chain that `node` begins reads messages or conversations through a from or a join.
    function chainReadsGuarded(node: AstNode): boolean {
      let current = node;
      for (;;) {
        const parent = parentOf(current);
        if (parent === null) {
          return false;
        }
        if (parent.type === 'MemberExpression' && child(parent, 'object') === current) {
          current = parent;
          continue;
        }
        if (parent.type === 'CallExpression' && child(parent, 'callee') === current) {
          const member = calledMember(parent);
          if (member !== null && READ_CALLS.has(member)) {
            const table = tableOf(firstArgument(parent));
            if (TEXT_TABLES.has(table)) {
              return true;
            }
          }
          current = parent;
          continue;
        }
        if (parent.type === 'ChainExpression' || parent.type === 'TSNonNullExpression') {
          current = parent;
          continue;
        }
        return false;
      }
    }

    function checkSqlText(node: AstNode, template: AstNode | null): void {
      const source = staticText(template);
      if (source === null || template === null) {
        return;
      }
      const expressions =
        template.type === 'TemplateLiteral' ? children(template, 'expressions') : [];
      const guarded = GUARDED_SQL.some(
        ({ table, name, column }) =>
          column.test(source) &&
          (new RegExp(`\\b${name}\\b`, 'i').test(source) ||
            expressions.some((expression) => mentions(expression, table))),
      );
      if (/\b(?:last_preview|group_name)\b/i.test(source) || guarded) {
        report(context, node, 'outsideModule');
      }
    }

    // True when the `sql` tag is the one imported from drizzle-orm.
    function isDrizzleSql(tag: AstNode | null): boolean {
      if (tag?.type !== 'Identifier' || nameOf(tag) !== 'sql') {
        return false;
      }
      const variable = variableOf(tag);
      const defs = variable === null ? null : field(variable, 'defs');
      if (!Array.isArray(defs)) {
        return false;
      }
      return defs.some((def) => {
        if (!isObject(def) || field(def, 'type') !== 'ImportBinding') {
          return false;
        }
        const parent = field(def, 'parent');
        return isAstNode(parent) && stringValue(child(parent, 'source')) === 'drizzle-orm';
      });
    }

    const listener: Listener = {
      MemberExpression(node: AstNode) {
        const table = tableOf(child(node, 'object'));
        if (table !== null && memberName(node) === GUARDED_PROPERTY[table]) {
          report(context, node, 'outsideModule');
        }
      },
      ObjectPattern(node: AstNode) {
        const parent = parentOf(node);
        let source: AstNode | null = null;
        if (parent?.type === 'VariableDeclarator' && child(parent, 'id') === node) {
          source = child(parent, 'init');
        } else if (parent?.type === 'AssignmentExpression' && child(parent, 'left') === node) {
          source = child(parent, 'right');
        }
        const table = tableOf(source);
        if (table === null) {
          return;
        }
        for (const property of children(node, 'properties')) {
          if (property.type === 'Property' && keyOf(property) === GUARDED_PROPERTY[table]) {
            report(context, property, 'outsideModule');
          }
        }
      },
      CallExpression(node: AstNode) {
        const member = calledMember(node);
        const args = children(node, 'arguments');
        if (member !== null && WRITE_CALLS.has(member)) {
          const table = chainTarget(node, new Set(['insert', 'update']));
          if (table === null) {
            return;
          }
          if (member === 'onConflictDoUpdate') {
            const options = firstArgument(node);
            if (options?.type === 'ObjectExpression') {
              for (const property of children(options, 'properties')) {
                if (property.type === 'Property' && keyOf(property) === 'set') {
                  checkWrittenObject(child(property, 'value'), table);
                }
              }
            }
            return;
          }
          checkWrittenObject(firstArgument(node), table);
          return;
        }
        if (
          member !== null &&
          ((SELECT_CALLS.has(member) && args.length === 0) ||
            (member === 'selectDistinctOn' && args.length <= 1))
        ) {
          if (chainReadsGuarded(node)) {
            report(context, node, 'outsideModule');
          }
          return;
        }
        if (member === 'returning' && args.length === 0) {
          const table = chainTarget(node, CHANGE_CALLS);
          if (TEXT_TABLES.has(table)) {
            report(context, node, 'outsideModule');
          }
          return;
        }
        const callee = unwrap(child(node, 'callee'));
        if (nameOf(callee) === 'getTableColumns') {
          const table = tableOf(args[0] ?? null);
          if (TEXT_TABLES.has(table)) {
            report(context, node, 'outsideModule');
          }
          return;
        }
        if (callee?.type === 'MemberExpression' && member === 'raw') {
          if (nameOf(unwrap(child(callee, 'object'))) === 'sql') {
            const argument = firstArgument(node);
            checkSqlText(argument ?? node, argument);
          }
          return;
        }
        if (member === 'query') {
          const argument = firstArgument(node);
          if (argument?.type === 'Literal' || argument?.type === 'TemplateLiteral') {
            checkSqlText(argument, argument);
          }
        }
      },
      TaggedTemplateExpression(node: AstNode) {
        if (isDrizzleSql(unwrap(child(node, 'tag')))) {
          checkSqlText(node, child(node, 'quasi'));
        }
      },
    };
    return listener;
  },
};

// True when a variable declaration is a statement of the module (exported or not).
function isTopLevel(declaration: AstNode): boolean {
  const parent = parentOf(declaration);
  if (parent?.type === 'Program') {
    return true;
  }
  return parent?.type === 'ExportNamedDeclaration' && parentOf(parent)?.type === 'Program';
}
