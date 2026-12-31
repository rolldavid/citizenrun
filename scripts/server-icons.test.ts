import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { SERVER_ICONS, serverIcon } from '../apps/api/src/web/public-pages/explore-icons.ts';
import type { ServerIcon } from '../apps/api/src/web/public-pages/explore-icons.ts';
import { repoRoot } from './lib/repo-root.ts';

// The server draws a first view with the app's own icons, so none changes as the app starts.

const ICONS = join(repoRoot(), 'apps/mobile/src/ui/icons');

const FILE: Record<ServerIcon, string> = {
  back: 'back',
  search: 'search',
  sort: 'sort',
  filter: 'filter',
  pin: 'pin',
  near: 'near',
  grid: 'grid',
  map: 'map',
  check: 'check',
  info: 'info',
  warning: 'warning',
  tag: 'tag',
  heart: 'heart',
  close: 'close',
  arrow: 'arrow',
  chevronDown: 'chevron-down',
  chevronRight: 'chevron-right',
  share: 'share',
  calendar: 'calendar',
  explore: 'explore',
  exploreFilled: 'explore-filled',
  campaigns: 'bookmark',
  campaignsFilled: 'bookmark-filled',
  chats: 'chats',
  chatsFilled: 'chats-filled',
  edit: 'edit',
  activity: 'activity',
  key: 'key',
  profile: 'profile',
};

describe("the server's icons", () => {
  it.each(Object.entries(FILE))('%s is the drawing of the app', (name, file) => {
    const source = readFileSync(join(ICONS, `${file}.tsx`), 'utf8');
    const drawn = /\bd:\s*'([^']+)'/.exec(source)?.[1];
    expect(drawn).toBeDefined();
    expect(SERVER_ICONS[name as ServerIcon]).toBe(drawn);
    const filled = source.includes('filled: true');
    expect(serverIcon(name as ServerIcon, 24).includes('fill="currentColor"')).toBe(filled);
  });
});
