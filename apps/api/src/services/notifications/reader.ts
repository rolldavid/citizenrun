import { OLDER_APP } from '@citizenrun/db';
import type { NoticeReader } from '@citizenrun/db';
import { CHATS_CLIENT_MIN, clientHasChats } from '@citizenrun/shared';
import type { Deps } from '../../deps.ts';
import type { ClientValue } from '../../middleware/client-version.ts';

/** Which notices the app that asks can draw, by the version it names; one that names none is older. */
export function noticeReaderOf(
  deps: Pick<Deps, 'chatsClientMin'>,
  client: ClientValue | null,
): NoticeReader {
  if (client === null) {
    return OLDER_APP;
  }
  const version = client.version === null ? null : client.version.join('.');
  return {
    hasChats: clientHasChats(client.platform, version, deps.chatsClientMin ?? CHATS_CLIENT_MIN),
  };
}
