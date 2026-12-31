// The interface icons the server draws in a first view, on the app's 24-unit grid. They are
// the app's own drawings: `scripts/server-icons.test.ts` holds the two together.
import { size } from '@citizenrun/shared';

export const SERVER_ICONS = {
  back: 'M14.500 5l-7 7 7 7',
  search: 'M11 4.500a6.500 6.500 0 1 0 0 13 6.500 6.500 0 0 0 0-13zM16 16l4 4',
  sort: 'M7 5v14M7 19l-3-3M7 19l3-3M17 19V5M17 5l-3 3M17 5l3 3',
  filter:
    'M4 8h8.500M17.500 8H20M4 16h2.500M11.500 16H20M15 5.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5zM9 13.500a2.500 2.500 0 1 0 0 5 2.500 2.500 0 0 0 0-5z',
  pin: 'M12 21s-6.500-5.600-6.500-11a6.500 6.500 0 0 1 13 0c0 5.400-6.500 11-6.500 11zM12 7.800a2.200 2.200 0 1 0 0 4.400 2.200 2.200 0 0 0 0-4.400z',
  near: 'M19.500 4.500 4.500 10.600l6.200 2.700 2.700 6.200z',
  grid: 'M5.75 4H8.75A1.75 1.75 0 0 1 10.5 5.75V8.75A1.75 1.75 0 0 1 8.75 10.5H5.75A1.75 1.75 0 0 1 4 8.75V5.75A1.75 1.75 0 0 1 5.75 4ZM15.25 4H18.25A1.75 1.75 0 0 1 20 5.75V8.75A1.75 1.75 0 0 1 18.25 10.5H15.25A1.75 1.75 0 0 1 13.5 8.75V5.75A1.75 1.75 0 0 1 15.25 4ZM5.75 13.5H8.75A1.75 1.75 0 0 1 10.5 15.25V18.25A1.75 1.75 0 0 1 8.75 20H5.75A1.75 1.75 0 0 1 4 18.25V15.25A1.75 1.75 0 0 1 5.75 13.5ZM15.25 13.5H18.25A1.75 1.75 0 0 1 20 15.25V18.25A1.75 1.75 0 0 1 18.25 20H15.25A1.75 1.75 0 0 1 13.5 18.25V15.25A1.75 1.75 0 0 1 15.25 13.5Z',
  map: 'M9 5 4.500 6.700v12.300L9 17.300l6 1.700 4.500-1.700V5L15 6.700zM9 5v12.300M15 6.700V19',
  check: 'M5 12.500 9.500 17 19 7.500',
  info: 'M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17zM12 11v5.500M12 7.500v.010',
  warning: 'M12 4.500 20.500 19h-17zM12 10v4.500M12 16.800v.010',
  tag: 'M4.500 6.500a2 2 0 0 1 2-2h5.200l7.800 7.800-6.900 6.900-8.100-7.800zM8.500 8.500v.010',
  heart:
    'M12 20.200c-4.400-3.200-7.800-6.300-7.800-10A4.400 4.400 0 0 1 12 7.400a4.400 4.400 0 0 1 7.800 2.800c0 3.700-3.400 6.800-7.800 10z',
  close: 'M6 6l12 12M18 6 6 18',
  arrow: 'M5 12h14M13 6l6 6-6 6',
  chevronDown: 'M5 9.500l7 7 7-7',
  chevronRight: 'M9.500 5l7 7-7 7',
  share:
    'M12 14.500V4M8 7.500 12 4l4 3.500M5 12.500V17a2.500 2.500 0 0 0 2.500 2.500h9A2.500 2.500 0 0 0 19 17v-4.500',
  calendar:
    'M6.5 5.5H17.5A2.5 2.5 0 0 1 20 8V17.5A2.5 2.5 0 0 1 17.5 20H6.5A2.5 2.5 0 0 1 4 17.5V8A2.5 2.5 0 0 1 6.5 5.5ZM4 10h16M8 3.500v4M16 3.500v4',
  explore:
    'M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17zM15.400 8.600l-1.900 4.900-4.900 1.900 1.900-4.900z',
  exploreFilled:
    'M12 3.500a8.500 8.500 0 1 0 0 17 8.500 8.500 0 0 0 0-17zM16 8l-2.300 5.700L8 16l2.300-5.700z',
  campaigns: 'M8.500 4h7a2 2 0 0 1 2 2v14L12 16.200 6.500 20V6a2 2 0 0 1 2-2z',
  campaignsFilled: 'M8.500 4h7a2 2 0 0 1 2 2v14L12 16.200 6.500 20V6a2 2 0 0 1 2-2z',
  chats:
    'M12 4.500c4.800 0 8.500 3.200 8.500 7.250S16.800 19 12 19c-1.200 0-2.350-.200-3.400-.570L4 19.800l1.300-3.900c-1.150-1.150-1.800-2.600-1.800-4.150 0-4.050 3.700-7.250 8.500-7.250zM8.500 10.300h7M8.500 13.500h4.500',
  chatsFilled:
    'M12 4.500c4.800 0 8.500 3.200 8.500 7.250S16.800 19 12 19c-1.200 0-2.350-.200-3.400-.570L4 19.800l1.300-3.900c-1.150-1.150-1.800-2.600-1.800-4.150 0-4.050 3.700-7.250 8.500-7.250zM7.700 8.350h8.600v3.500H7.700zM7.700 12.050h5.800v3.500H7.700z',
  edit: 'M4.500 19.500h3.800L19 8.800 15.200 5 4.500 15.700zM13.200 7l3.800 3.800',
  activity:
    'M6.500 16.500V11a5.500 5.500 0 0 1 11 0v5.500l1.500 2H5zM10 20.800a2.200 2.200 0 0 0 4 0',
  key: 'M14.500 4a5.500 5.500 0 1 0 3.800 9.500M9.500 12.500 4.500 17.500V20h2.500l1-1v-1.500h1.500l1.500-1.500',
  profile:
    'M12 4a3.750 3.750 0 1 0 0 7.500A3.750 3.750 0 0 0 12 4zM4.800 20a7.200 7.200 0 0 1 14.400 0',
} as const;

export type ServerIcon = keyof typeof SERVER_ICONS;

/** The icons of the place a person is at, which are filled. */
const FILLED: ReadonlySet<ServerIcon> = new Set([
  'exploreFilled',
  'campaignsFilled',
  'chatsFilled',
]);

/** One icon in the color of the text around it, as the app draws it. */
export function serverIcon(name: ServerIcon, px: number): string {
  const side = String(px);
  const fill = FILLED.has(name) ? 'currentColor' : 'none';
  return (
    `<svg width="${side}" height="${side}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">` +
    `<path d="${SERVER_ICONS[name]}" fill="${fill}" fill-rule="evenodd" stroke="currentColor" stroke-width="${String(size.iconStroke)}" stroke-linecap="round" stroke-linejoin="round"/></svg>`
  );
}
