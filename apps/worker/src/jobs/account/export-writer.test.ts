import type { FileHandle } from 'node:fs/promises';
import { ExportFileSchema, resolveNotificationSettings } from '@citizenrun/shared';
import type { ExportFile } from '@citizenrun/shared';
import { describe, expect, it } from 'vitest';
import { ExportFileWriter } from './export-writer.ts';

const ID = '0195d2c4-0000-7000-8000-000000000001';
const AT = '2027-03-05T23:30:00.000Z';

function sample(over: Partial<ExportFile> = {}): ExportFile {
  return {
    formatVersion: 1,
    generatedAt: AT,
    account: {
      id: ID,
      handle: 'fixture',
      name: 'Fixture \u00e9 \u6f22\u5b57 \ud83d\uddf3',
      bio: 'a "quoted"\nline \\',
      link: null,
      avatarUrl: null,
      email: null,
      locale: 'en',
      status: 'active',
      dmPolicy: 'everyone',
      tagPolicy: 'everyone',
      personalize: true,
      acceptsHelp: true,
      notificationSettings: resolveNotificationSettings({}),
      locationPrecision: null,
      createdAt: AT,
      onboardedAt: null,
      age: null,
    },
    signInMethods: [],
    consents: [],
    issues: [],
    districts: [],
    follows: [],
    bookmarks: [],
    declarations: [],
    posts: [],
    comments: [],
    likes: [],
    blocks: [],
    reportsFiled: [],
    fieldReportsFiled: [],
    copyrightStrikes: [],
    feedHides: [],
    affinities: [],
    conversations: [],
    claims: [],
    claimedPerson: null,
    helpOffersMade: [],
    recordReportsFiled: [],
    repliesWritten: [],
    rooms: [],
    roomMessages: [],
    ...over,
  };
}

/** Writes `file` as the export does: the lists named here element by element, the rest whole. */
async function written(file: ExportFile): Promise<{ text: string; pieces: number[] }> {
  const pieces: Buffer[] = [];
  const handle = {
    appendFile: (bytes: Buffer): Promise<void> => {
      pieces.push(bytes);
      return Promise.resolve();
    },
  };
  const out = new ExportFileWriter(handle as unknown as FileHandle); // the one method it uses
  for (const section of Object.keys(ExportFileSchema.shape) as (keyof ExportFile)[]) {
    if (section === 'comments') {
      await out.list(section, async (add) => {
        for (const comment of file.comments) {
          await add(comment);
        }
      });
    } else if (section === 'conversations') {
      await out.conversations(async (add) => {
        for (const conversation of file.conversations) {
          for (const message of conversation.messages) {
            await add(conversation, message);
          }
        }
      });
    } else {
      await out.section(section, file[section]);
    }
  }
  const size = await out.end();
  const all = Buffer.concat(pieces);
  expect(size).toBe(all.length);
  return { text: all.toString('utf8'), pieces: pieces.map((piece) => piece.length) };
}

const comment = (body: string): ExportFile['comments'][number] => ({
  id: ID,
  postId: ID,
  body,
  status: 'live',
  createdAt: AT,
});

const message = (body: string | null): ExportFile['conversations'][number]['messages'][number] => ({
  id: ID,
  fromMe: true,
  body,
  hasPhoto: false,
  attachment: null,
  sharedType: null,
  sharedId: null,
  createdAt: AT,
});

describe('ExportFileWriter', () => {
  it('writes an empty history as JSON.stringify would', async () => {
    const file = sample();
    expect((await written(file)).text).toBe(JSON.stringify(ExportFileSchema.parse(file)));
  });

  it('writes lists and conversations as JSON.stringify would', async () => {
    const other = ID.replace('1', '2');
    const file = sample({
      comments: [
        comment('one'),
        comment('\u6f22\u5b57 \ud83d\uddf3'),
        comment('a lone \ud83d half'),
      ],
      conversations: [
        { id: ID, otherHandle: 'a.friend', messages: [message('first'), message(null)] },
        { id: other, otherHandle: null, messages: [message('"]},{"')] },
      ],
    });
    expect((await written(file)).text).toBe(JSON.stringify(ExportFileSchema.parse(file)));
  });

  it('hands a long list over in pieces that do not grow with it', async () => {
    const body = '\u6f22'.repeat(500);
    const file = sample({ comments: Array.from({ length: 2_000 }, () => comment(body)) });
    const { text, pieces } = await written(file);
    expect(text).toBe(JSON.stringify(ExportFileSchema.parse(file)));
    expect(pieces.length).toBeGreaterThan(10);
    expect(Math.max(...pieces)).toBeLessThan(4 * 64 * 1024);
  });

  it('refuses a value the schema refuses, a section out of order and a file that lacks one', async () => {
    await expect(
      written(sample({ comments: [{ ...comment('x'), id: 'no id' }] })),
    ).rejects.toThrow();
    const handle = { appendFile: () => Promise.resolve() } as unknown as FileHandle;
    const out = new ExportFileWriter(handle);
    await expect(out.section('generatedAt', AT)).rejects.toThrow('out of order');
    await out.section('formatVersion', 1);
    await expect(out.end()).rejects.toThrow('lacks a section');
  });
});
