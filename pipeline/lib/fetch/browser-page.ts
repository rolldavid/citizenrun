// Both callers use a page in the policy-gated browser context. Form postbacks
// are restricted to the displayed origin and may never follow a redirect.
import type { Page } from 'playwright';
/** A request made from inside the page, through the page's own routes (D-1005 item 1). */
export type PageFetchRequest = {
  readonly url: string;
  readonly method: 'GET' | 'HEAD' | 'POST';
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string | null;
  readonly maxBytes: number;
};

/** The answer to a page request; `body` is null when it was longer than `maxBytes`. */
export type PageFetchAnswer = {
  readonly status: number;
  readonly url: string;
  readonly contentType: string | null;
  readonly body: Uint8Array | null;
};

export async function fetchFromPage(
  page: Page,
  req: PageFetchRequest & { postBackTimeout?: number },
): Promise<PageFetchAnswer> {
  const answer = await page.evaluate(async (r: PageFetchRequest & { postBackTimeout?: number }) => {
    const response = await fetch(r.url, {
      method: r.method,
      headers: r.headers,
      ...(r.body === null ? {} : { body: r.body }),
      credentials: 'include',
      ...(r.postBackTimeout
        ? { signal: AbortSignal.timeout(r.postBackTimeout), redirect: 'error' as const }
        : {}),
    });
    const parts: Uint8Array[] = [];
    let total = 0;
    let over = false;
    const reader: ReadableStreamDefaultReader<Uint8Array> | null =
      response.body === null ? null : response.body.getReader();
    while (reader !== null) {
      const read = await reader.read();
      if (read.done) {
        break;
      }
      const chunk: Uint8Array = read.value;
      total += chunk.byteLength;
      if (total > r.maxBytes) {
        over = true;
        await reader.cancel();
        break;
      }
      parts.push(chunk);
    }
    let binary = '';
    for (const part of parts) {
      for (let at = 0; at < part.length; at += 0x8000) {
        binary += String.fromCharCode(...part.subarray(at, at + 0x8000));
      }
    }
    return {
      status: response.status,
      url: response.url,
      contentType: response.headers.get('content-type'),
      base64: over ? null : btoa(binary),
    };
  }, req);
  return {
    status: answer.status,
    url: answer.url,
    contentType: answer.contentType,
    body: answer.base64 === null ? null : new Uint8Array(Buffer.from(answer.base64, 'base64')),
  };
}
