import { subscribeLinkFor } from './subscribe-link';
import type { CalendarModule } from './types';

// PM-calendar on the web (D-172): no one-tap events; the declaration's calendar file through the browser's
// download, and the feed link handed to the calendar app or copied. Nothing is stored and nothing is logged;
// the feed link carries the calendar token.

function downloadDeclarationFile(declarationId: string): 'started' {
  // Same origin, so the session cookie authorizes E-CAL-01; the empty download attribute keeps the server's file name.
  const anchor = document.createElement('a');
  anchor.href = '/v1/declarations/' + encodeURIComponent(declarationId) + '/calendar.ics';
  anchor.setAttribute('download', '');
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  return 'started';
}

async function openSubscribeLink(link: string): Promise<'opened' | 'copied' | 'failed'> {
  try {
    if (link.startsWith('webcal://')) {
      window.location.href = link;
      return 'opened';
    }
    if (link.startsWith('https://')) {
      await navigator.clipboard.writeText(link);
      return 'copied';
    }
    return 'failed';
  } catch {
    return 'failed';
  }
}

export const calendar: CalendarModule = {
  oneTapSupported: false,
  updatesSupported: false,
  getPermission: () => Promise.resolve('unsupported'),
  requestPermission: () => Promise.resolve('unsupported'),
  addEvents: () => Promise.resolve({ kind: 'unsupported' }),
  removeDeclarationEvents: () => Promise.resolve('unsupported'),
  runsWithDates: () => Promise.resolve([]),
  finishRemovals: () => Promise.resolve(),
  downloadDeclarationFile,
  subscribeLink: (feed) => subscribeLinkFor('web', feed, navigator.userAgent),
  openSubscribeLink,
};

export type * from './types';
