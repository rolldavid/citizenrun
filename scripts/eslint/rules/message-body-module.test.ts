import { describe, expect, it } from 'vitest';
import { citizenrun } from '../index.ts';
import { ruleTester, testable } from '../rule-tester.ts';
import { messageBodyModule } from './message-body-module.ts';

const SERVICE = 'apps/api/src/services/messages/read.ts';
const IMPORTS =
  "import { conversations, messages, reports } from '@citizenrun/db';\nimport { alias } from 'drizzle-orm/pg-core';\nimport { eq, getTableColumns, sql } from 'drizzle-orm';\ndeclare const db: any;\ndeclare const client: any;\ndeclare const id: string;\ndeclare const row: any;\ndeclare const conversationId: string;\ndeclare const senderId: string;\n";

type Case = { filename: string; code: string };
type InvalidCase = Case & {
  errors: {
    messageId: 'outsideModule';
    line: number;
    column: number;
    endLine: number;
    endColumn: number;
  }[];
};

/** Stands for the whole tagged template of a case: the report is at the template. */
const TEMPLATE = '<template>';

/** The position of the first `snippet` in `code`, as the tester counts lines and columns. */
function at(
  code: string,
  snippet: string,
): { line: number; column: number; endLine: number; endColumn: number } {
  const start = code.indexOf(snippet);
  if (start < 0) {
    throw new Error(`no ${snippet} in the case`);
  }
  const position = (offset: number): { line: number; column: number } => {
    const before = code.slice(0, offset).split('\n');
    return { line: before.length, column: (before.at(-1)?.length ?? 0) + 1 };
  };
  const from = position(start);
  const to = position(start + snippet.length);
  return { line: from.line, column: from.column, endLine: to.line, endColumn: to.column };
}

/** A case with one report, at the node whose source is `snippet`. */
function invalid(filename: string, code: string, snippet: string): InvalidCase {
  const target = snippet === TEMPLATE ? (/sql`[^`]*`/.exec(code)?.[0] ?? snippet) : snippet;
  return { filename, code, errors: [{ messageId: 'outsideModule', ...at(code, target) }] };
}

function service(code: string): Case;
function service(code: string, snippet: string): InvalidCase;
function service(code: string, snippet?: string): Case | InvalidCase {
  const full = `${IMPORTS}${code}`;
  return snippet === undefined
    ? { filename: SERVICE, code: full }
    : invalid(SERVICE, full, snippet);
}

ruleTester().run('message-body-module', testable(messageBodyModule), {
  valid: [
    // 1. The module itself.
    {
      filename: 'packages/db/src/message-body.ts',
      code: `import { sql } from 'drizzle-orm';\nimport { messages } from './schema/messages.ts';\ndeclare const db: any;\nexport const a = sql\`select m.body from messages m\`;\nexport const b = db.select({ b: messages.body }).from(messages);`,
    },
    // 2. Columns other than the body.
    service(
      'db.select({ id: messages.id, status: messages.status, mediaKey: messages.mediaKey }).from(messages);',
    ),
    // 3. A request field named body.
    service('export function f(input: { body: string }) { return input.body; }'),
    // 4. SQL text over messages that names no body.
    service(
      "sql`select count(*) from ${messages} where sender_id = ${id} and status in ('hidden', 'blocked')`;",
    ),
    // 5. Report columns other than the context, and context_cleared_at in SQL text.
    service(
      'db.select({ id: reports.id, status: reports.status }).from(reports);\nsql`update reports set reporter_addr_hash = null, context_cleared_at = now()`;',
    ),
    // 6. A local named messages is not the table.
    {
      filename: SERVICE,
      code: 'declare const db: unknown;\ndeclare const args: unknown;\ndeclare function selectThreadPage(db: unknown, args: unknown): Promise<{ body: string | null }[]>;\nexport async function f() {\n  const messages = await selectThreadPage(db, args);\n  return messages[0]?.body;\n}',
    },
    // 7. Declaring the column in the schema is not a read.
    {
      filename: 'packages/db/src/schema/messages.ts',
      code: "import { sql } from 'drizzle-orm';\nimport { index, pgTable, text, timestamp } from 'drizzle-orm/pg-core';\nexport const messages = pgTable('messages', { body: text('body'), mediaKey: text('media_key'), deletedAt: timestamp('deleted_at') }, (t) => [index('messages_purge').on(t.deletedAt).where(sql`${t.deletedAt} is not null and (${t.body} is not null or ${t.mediaKey} is not null)`)]);",
    },
    // 8. A whole-row read of another table, and another conversations column.
    service(
      "import { posts } from '@citizenrun/db';\ndb.select().from(posts);\nexport const last = conversations.lastMessageId;",
    ),
    // 9. Implicit reads of reports are not reported.
    service('db.select().from(reports);\ndb.insert(reports).values(row).returning();'),
    // 10. A test file.
    {
      filename: 'apps/api/src/services/messages/read.int.test.ts',
      code: `${IMPORTS}db.select({ b: messages.body }).from(messages);`,
    },
    // 11. Body in SQL text that does not name messages.
    service('sql`select body from comments where id = ${id}`;'),
    // 12. The module of the rooms' text, and what the others read of rooms.
    {
      filename: 'packages/db/src/room-body.ts',
      code: "import { sql } from 'drizzle-orm';\nexport const a = sql`select r.name, m.body from rooms r join room_messages m on m.room_id = r.id`;",
    },
    {
      filename: 'packages/db/src/room-body-review.ts',
      code: "import { sql } from 'drizzle-orm';\nexport const a = sql`select m.body from room_messages m`;",
    },
    {
      filename: 'packages/db/src/room-body-end.ts',
      code: "import { sql } from 'drizzle-orm';\nexport const a = sql`select m.body from room_messages m`;",
    },
    service(
      "import { roomMessages, rooms } from '@citizenrun/db';\ndb.select({ id: rooms.id, state: rooms.state }).from(rooms);\nsql`select status from room_messages where room_id = ${id}`;",
    ),
    // 13. Another table's name.
    service('sql`select name from people where id = ${id}`;'),
  ],
  invalid: [
    // 1.
    service('db.select({ b: messages.body }).from(messages);', 'messages.body'),
    // 2.
    service(
      'db.update(conversations).set({ lastPreview: null }).where(eq(conversations.id, id));',
      'lastPreview: null',
    ),
    // 3.
    service(
      "db.insert(messages).values({ id, conversationId, senderId, body: 'x', status: 'sent' });",
      "body: 'x'",
    ),
    // 4.
    service('sql`select m.body from messages m where m.id = ${id}`;', TEMPLATE),
    // 5.
    service('sql`update ${reports} set context = null where id = ${id}`;', TEMPLATE),
    // 6.
    service('sql`select last_preview from conversations`;', TEMPLATE),
    // 7.
    service('db.select().from(messages).where(eq(messages.id, id));', 'db.select()'),
    // 8.
    service('db.select().from(conversations);', 'db.select()'),
    // 9.
    service(
      'db.insert(messages).values(row).returning();',
      'db.insert(messages).values(row).returning()',
    ),
    // 10.
    service("const m = alias(messages, 'm');\ndb.select({ b: m.body }).from(m);", 'm.body'),
    // 11.
    invalid(
      SERVICE,
      "import * as schema from '@citizenrun/db';\nexport const c = schema.reports.context;",
      'schema.reports.context',
    ),
    // 12.
    service('const { lastPreview } = conversations;', 'lastPreview'),
    // 13.
    service(
      "client.query('select body from messages where id = $1', [id]);",
      "'select body from messages where id = $1'",
    ),
    // 14.
    service("export const b = messages['body'];", "messages['body']"),
    // 15.
    service('getTableColumns(messages);', 'getTableColumns(messages)'),
    // 16.
    service('db.update(reports).set({ context: null });', 'context: null'),
    // 17. Only the exact module file is skipped.
    invalid(
      'packages/db/src/message-body-helpers.ts',
      "import { messages } from './schema/messages.ts';\nexport const b = messages.body;",
      'messages.body',
    ),
    // 18. Testing folders are checked.
    invalid(
      'packages/db/src/testing/factories/messages.ts',
      "import { conversations } from '../../schema/messages.ts';\ndeclare const db: any;\ndb.update(conversations).set({ lastPreview: 'x' });",
      "lastPreview: 'x'",
    ),
    // 19. The text of the rooms.
    ...(
      [
        [
          "import { roomMessages } from '@citizenrun/db';\ndb.select({ b: roomMessages.body }).from(roomMessages);",
          'roomMessages.body',
        ],
        [
          "import { rooms } from '@citizenrun/db';\ndb.update(rooms).set({ name: null });",
          'name: null',
        ],
        ["import { rooms } from '@citizenrun/db';\ndb.select().from(rooms);", 'db.select()'],
        [
          "import { roomInvitations } from '@citizenrun/db';\nexport const n = roomInvitations.groupName;",
          'roomInvitations.groupName',
        ],
        [
          "import { chatAttachments } from '@citizenrun/db';\nexport const n = chatAttachments.name;",
          'chatAttachments.name',
        ],
        ['sql`select m.body from room_messages m where m.id = ${id}`;', TEMPLATE],
        ['sql`select r.name from rooms r where r.id = ${id}`;', TEMPLATE],
        ['sql`select group_name from room_invitations`;', TEMPLATE],
        ['sql`select a.name from chat_attachments a`;', TEMPLATE],
      ] as const
    ).map(([code, snippet]) => service(code, snippet)),
  ],
});

describe('configs', () => {
  it('turns the rule on for every file and leaves it on in tests', () => {
    expect(citizenrun.configs.all['citizenrun/message-body-module']).toBe('error');
    expect(Object.hasOwn(citizenrun.configs.tests, 'citizenrun/message-body-module')).toBe(false);
  });
});
