import {
  readBlocksAmong,
  readReaderTies,
  readRoomExcerpts,
  roomEyes,
  visibleToEyes,
} from '@citizenrun/db';
import type { ReaderTies, RoomEyes, ShownRoomMessage, StoredRoomExcerpt } from '@citizenrun/db';
import type {
  ChatAttachment,
  OfficeSummary,
  PersonSummary,
  RoomMessageView,
  RoomReply,
  SharedItem,
  UserSummary,
} from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { attachmentViews } from './attachments.ts';
import { civicReadContextOf, loadOfficeSummaries, loadPersonSummaries } from '../civic/loaders.ts';
import { loadUserSummaries } from '../users/user-summary.ts';

// Messages of a room as their readers see them. Everything that is the same for all is read once, for
// nobody in particular; what is the reader's own (blocks, the floor, whom they follow) is read for all
// of them together and put on in memory. A fixed number of statements for any page and any number of readers.

export type RoomViewer = {
  viewerId: string;
  kind: 'group' | 'discussion';
  role: 'owner' | 'admin' | 'member';
  /** Nothing at or below this place exists for the reader. */
  floor: number;
};

/** The rows one reader was found to see. */
export type RowsOfViewer = { viewer: RoomViewer; rows: readonly ShownRoomMessage[] };

/** What the messages show, for nobody in particular. */
type Common = {
  answered: ReadonlyMap<string, StoredRoomExcerpt>;
  people: ReadonlyMap<string, UserSummary>;
  shared: ReadonlyMap<string, SharedItem>;
  attachments: ReadonlyMap<string, ChatAttachment>;
};

const unique = (ids: readonly (string | null)[]): string[] => [
  ...new Set(ids.filter((id) => id !== null)),
];

/**
 * The records shared in the messages. A room shows everybody the same figures of an office, those of a
 * visitor without issues of their own; the reader's own follow and bookmark are put on later.
 */
async function loadShared(
  deps: Deps,
  rows: readonly ShownRoomMessage[],
  now: Date,
): Promise<ReadonlyMap<string, SharedItem>> {
  const ctx = civicReadContextOf(deps);
  const idsOf = (type: 'office' | 'person'): string[] =>
    unique(rows.map((row) => (row.sharedType === type ? row.sharedId : null)));
  const [officeIds, personIds] = [idsOf('office'), idsOf('person')];
  const items = new Map<string, SharedItem>();
  if (officeIds.length > 0) {
    const offices = await loadOfficeSummaries(deps.db, {
      ids: officeIds,
      viewerId: null,
      now,
      ctx,
    });
    for (const id of officeIds) {
      items.set(id, { type: 'office', office: offices.get(id) ?? null });
    }
  }
  if (personIds.length > 0) {
    const people = await loadPersonSummaries(deps.db, { ids: personIds, viewerId: null, now, ctx });
    for (const id of personIds) {
      items.set(id, { type: 'person', person: people.get(id) ?? null });
    }
  }
  return items;
}

async function loadCommon(
  deps: Deps,
  rows: readonly ShownRoomMessage[],
  now: Date,
): Promise<Common> {
  const answered = await readRoomExcerpts(deps.db, unique(rows.map((row) => row.replyToId)));
  const people = await loadUserSummaries(
    deps.db,
    null,
    unique([...rows, ...answered.values()].map(({ senderId }) => senderId)),
    { media: civicReadContextOf(deps).media, now },
  );
  return {
    answered,
    people,
    shared: await loadShared(deps, rows, now),
    attachments: await attachmentViews(
      deps,
      'room',
      rows.flatMap((row) => (row.removed ? [] : [row.id])),
    ),
  };
}

const personFor = (person: PersonSummary, ties: ReaderTies): PersonSummary => ({
  ...person,
  viewer: { following: ties.follows.has(`person:${person.id}`) },
});

function officeFor(office: OfficeSummary, ties: ReaderTies): OfficeSummary {
  const { id, featuredOfficeholder } = office;
  const declarationId = ties.declarations.get(id) ?? null;
  return {
    ...office,
    featuredOfficeholder:
      featuredOfficeholder === null ? null : personFor(featuredOfficeholder, ties),
    viewer: {
      following: ties.follows.has(`office:${id}`),
      bookmarked: ties.bookmarks.has(id),
      running: declarationId !== null,
      declarationId,
    },
  };
}

function sharedFor(item: SharedItem, ties: ReaderTies): SharedItem {
  if (item.type === 'office') {
    return { ...item, office: item.office === null ? null : officeFor(item.office, ties) };
  }
  if (item.type === 'person') {
    return { ...item, person: item.person === null ? null : personFor(item.person, ties) };
  }
  return item;
}

/** Who and what the ties of the readers are asked for. */
function tiesWanted(common: Common, viewers: readonly string[]) {
  const alone = viewers.length === 1 ? viewers[0] : undefined;
  const items = [...common.shared.values()];
  const offices = items.flatMap((item) =>
    item.type === 'office' && item.office !== null ? [item.office] : [],
  );
  return {
    // Nobody follows themselves.
    users: [...common.people.keys()].filter((id) => id !== alone),
    people: unique([
      ...items.map((item) => (item.type === 'person' ? (item.person?.id ?? null) : null)),
      ...offices.map((office) => office.featuredOfficeholder?.id ?? null),
    ]),
    offices: offices.map(({ id }) => id),
  };
}

function viewOf(
  row: ShownRoomMessage,
  viewer: RoomViewer,
  common: Common,
  eyes: RoomEyes,
  ties: ReaderTies,
): RoomMessageView {
  const authorOf = (id: string | null): UserSummary | null => {
    const person = id === null ? undefined : common.people.get(id);
    return person === undefined
      ? null
      : {
          ...person,
          viewer: {
            following: person.id !== viewer.viewerId && ties.follows.has(`user:${person.id}`),
          },
        };
  };
  const replyOf = (messageId: string): RoomReply => {
    const found = common.answered.get(messageId);
    const excerpt = found !== undefined && visibleToEyes(found, eyes) ? found : undefined;
    return {
      messageId,
      position: excerpt?.position ?? null,
      author: authorOf(excerpt?.senderId ?? null),
      text: excerpt?.text ?? null,
      attachment: excerpt?.attachment ?? null,
    };
  };
  const shared = row.sharedId === null ? undefined : common.shared.get(row.sharedId);
  const runsGroup = viewer.kind === 'group' && viewer.role !== 'member';
  return {
    id: row.id,
    position: row.position,
    sendKey: row.sendKey,
    author: authorOf(row.senderId),
    own: row.own,
    sentAt: row.at,
    status: row.removed ? 'removed' : row.status,
    body: row.body,
    replyTo: row.replyToId === null ? null : replyOf(row.replyToId),
    attachment: common.attachments.get(row.id) ?? null,
    shared: shared === undefined ? null : sharedFor(shared, ties),
    canRemove: !row.removed && (row.own || runsGroup),
  };
}

/** The view of each reader's rows, in the readers' order and the rows'. */
export async function buildViewsOfReaders(
  deps: Deps,
  of: readonly RowsOfViewer[],
  now: Date,
): Promise<RoomMessageView[][]> {
  const rows = new Map(of.flatMap((one) => one.rows.map((row) => [row.id, row] as const)));
  if (rows.size === 0) {
    return of.map(() => []);
  }
  // A row stands here with its sender whoever sees it; only `own` and the send key differ by reader.
  const common = await loadCommon(deps, [...rows.values()], now);
  const viewers = unique(of.flatMap((one) => (one.rows.length === 0 ? [] : [one.viewer.viewerId])));
  const blocks = await readBlocksAmong(
    deps.db,
    viewers,
    unique([...common.answered.values()].map(({ senderId }) => senderId)),
  );
  const ties = await readReaderTies(deps.db, viewers, tiesWanted(common, viewers));
  return of.map(({ viewer, rows: own }) => {
    const eyes = roomEyes(viewer.viewerId, viewer.floor, blocks);
    return own.map((row) => viewOf(row, viewer, common, eyes, ties.of(viewer.viewerId)));
  });
}

/** The view of each row of one reader, in the rows' order. */
export async function buildRoomMessageViews(
  deps: Deps,
  reader: RoomViewer & { now: Date },
  rows: readonly ShownRoomMessage[],
): Promise<RoomMessageView[]> {
  const [views] = await buildViewsOfReaders(deps, [{ viewer: reader, rows }], reader.now);
  return views ?? [];
}
