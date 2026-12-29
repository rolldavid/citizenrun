import { selectRoomExcerpts } from '@citizenrun/db';
import type { ShownRoomMessage } from '@citizenrun/db';
import type { RoomMessageView, RoomReply, SharedItem, UserSummary } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import { attachmentViews } from './attachments.ts';
import { civicReadContextOf, loadOfficeSummaries, loadPersonSummaries } from '../civic/loaders.ts';
import { loadUserSummaries } from '../users/user-summary.ts';

// Messages of a room as their reader sees them. A fixed number of statements for any page.

type Reader = {
  viewerId: string;
  kind: 'group' | 'discussion';
  role: 'owner' | 'admin' | 'member';
  /** Nothing at or below this place exists for the reader. */
  floor: number;
  now: Date;
};

type SharedMap = ReadonlyMap<string, SharedItem>;

async function loadShared(
  deps: Deps,
  reader: Reader,
  rows: readonly ShownRoomMessage[],
): Promise<SharedMap> {
  const { viewerId, now } = reader;
  const ctx = civicReadContextOf(deps);
  const idsOf = (type: 'office' | 'person'): string[] => [
    ...new Set(
      rows.flatMap((row) =>
        row.sharedType === type && row.sharedId !== null ? [row.sharedId] : [],
      ),
    ),
  ];
  const [officeIds, personIds] = [idsOf('office'), idsOf('person')];
  const items = new Map<string, SharedItem>();
  if (officeIds.length > 0) {
    const offices = await loadOfficeSummaries(deps.db, { ids: officeIds, viewerId, now, ctx });
    for (const id of officeIds) {
      items.set(id, { type: 'office', office: offices.get(id) ?? null });
    }
  }
  if (personIds.length > 0) {
    const people = await loadPersonSummaries(deps.db, { ids: personIds, viewerId, now, ctx });
    for (const id of personIds) {
      items.set(id, { type: 'person', person: people.get(id) ?? null });
    }
  }
  return items;
}

/** The view of each row, in the rows' order. */
export async function buildRoomMessageViews(
  deps: Deps,
  reader: Reader,
  rows: readonly ShownRoomMessage[],
): Promise<RoomMessageView[]> {
  if (rows.length === 0) {
    return [];
  }
  const { viewerId, floor, now } = reader;
  const answered = await selectRoomExcerpts(
    deps.db,
    viewerId,
    [...new Set(rows.flatMap((row) => (row.replyToId === null ? [] : [row.replyToId])))].map(
      (id) => ({ id, floor }),
    ),
  );
  const people = await loadUserSummaries(
    deps.db,
    viewerId,
    [...rows, ...answered.values()].flatMap(({ senderId }) =>
      senderId === null ? [] : [senderId],
    ),
    { media: civicReadContextOf(deps).media, now },
  );
  const shared = await loadShared(deps, reader, rows);
  const attachments = await attachmentViews(
    deps,
    'room',
    rows.flatMap((row) => (row.removed ? [] : [row.id])),
  );
  const authorOf = (id: string | null): UserSummary | null =>
    id === null ? null : (people.get(id) ?? null);
  const replyOf = (messageId: string): RoomReply => {
    const excerpt = answered.get(messageId);
    return {
      messageId,
      position: excerpt?.position ?? null,
      author: authorOf(excerpt?.senderId ?? null),
      text: excerpt?.text ?? null,
      attachment: excerpt?.attachment ?? null,
    };
  };
  const runsGroup = reader.kind === 'group' && reader.role !== 'member';
  return rows.map((row) => ({
    id: row.id,
    position: row.position,
    sendKey: row.sendKey,
    author: authorOf(row.senderId),
    own: row.own,
    sentAt: row.at,
    status: row.removed ? 'removed' : row.status,
    body: row.body,
    replyTo: row.replyToId === null ? null : replyOf(row.replyToId),
    attachment: attachments.get(row.id) ?? null,
    shared: row.sharedId === null ? null : (shared.get(row.sharedId) ?? null),
    canRemove: !row.removed && (row.own || runsGroup),
  }));
}
