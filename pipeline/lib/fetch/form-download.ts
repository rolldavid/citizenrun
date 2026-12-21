// A headed Chromium tab can expose its small internal HTML viewer as the "body" of
// a 200 application/pdf. Tell the local renderer to save that same response. This
// listener sends no request and never handles redirects, challenges or error pages.
import type { Page } from 'playwright';

type Header = { name: string; value: string };
export function hasPdfMime(headers: Header[] | undefined): boolean {
  const types = headers?.filter((h) => h.name.toLowerCase() === 'content-type');
  return types?.length === 1 && /^application\/pdf(?:\s*;|$)/i.test(types[0]?.value.trim() ?? '');
}

export function inlineFormHeaders(
  status: number | undefined,
  headers: Header[] | undefined,
): Header[] | null {
  if (status !== 200 || !headers) return null;
  if (!hasPdfMime(headers)) return null;
  const dispositions = headers.filter((h) => h.name.toLowerCase() === 'content-disposition');
  if (dispositions.some((h) => !/^inline(?:\s*;|$)/i.test(h.value.trim()))) return null;
  return [
    ...headers.filter((h) => h.name.toLowerCase() !== 'content-disposition'),
    { name: 'Content-Disposition', value: 'attachment' },
  ];
}

/** The ordinary browser request gate and capped download reader still apply. */
export async function saveInlineForm(
  page: Page,
  observe?: (url: string, status: number | undefined, pdf: boolean) => void,
) {
  const session = await page.context().newCDPSession(page);
  session.on('Fetch.requestPaused', (event) => {
    observe?.(event.request.url, event.responseStatusCode, hasPdfMime(event.responseHeaders));
    const requestId = event.requestId;
    const headers = inlineFormHeaders(event.responseStatusCode, event.responseHeaders);
    const resume = () => session.send('Fetch.continueRequest', { requestId });
    const handling =
      headers === null
        ? resume()
        : session
            .send('Fetch.continueResponse', {
              requestId,
              responseCode: 200,
              // HTTP/2 may have no reason phrase. DevTools rejects the empty
              // string even for a valid 200 and otherwise returns a viewer shell.
              responsePhrase: 'OK',
              responseHeaders: headers,
            })
            .catch(resume);
    // The page may have been closed by an abort, timeout or shutdown.
    void handling.catch(() => undefined);
  });
  await session.send('Fetch.enable', {
    patterns: [{ resourceType: 'Document', requestStage: 'Response' }],
  });
  return async () => {
    await session.detach().catch(() => undefined);
  };
}
