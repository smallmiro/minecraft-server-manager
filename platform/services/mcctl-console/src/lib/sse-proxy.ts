/**
 * Shared helpers for the SSE proxy routes: tie the upstream mcctl-api
 * connection to the lifetime of the client request.
 */

import type { NextRequest } from 'next/server';

/**
 * Link the client request to an upstream AbortController, so that a client
 * disconnect closes the mcctl-api connection (which in turn stops e.g. the
 * server side `docker logs -f`).
 */
export function linkAbort(request: NextRequest): AbortController {
  const upstream = new AbortController();
  if (request.signal.aborted) {
    upstream.abort();
  } else {
    request.signal.addEventListener('abort', () => upstream.abort(), { once: true });
  }
  return upstream;
}

/**
 * Re-stream the upstream SSE body to the client. Cancelling the returned
 * stream (client went away) cancels the upstream reader and aborts the fetch.
 */
export function createProxyStream(response: Response, upstream: AbortController): ReadableStream<Uint8Array> {
  const reader = response.body?.getReader();
  let cancelled = false;

  return new ReadableStream({
    async start(controller) {
      if (!reader) {
        controller.close();
        return;
      }

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (cancelled) return;

          if (done) {
            controller.close();
            break;
          }

          // Forward the bytes as-is; SSE frames need no re-encoding
          controller.enqueue(value);
        }
      } catch (error) {
        if (cancelled || upstream.signal.aborted) return;
        console.error('SSE stream error:', error);
        controller.error(error);
      }
    },
    async cancel() {
      cancelled = true;
      upstream.abort();
      try {
        await reader?.cancel();
      } catch {
        // upstream already gone
      }
    },
  });
}

/**
 * Status for a request whose client already left (never seen by the client).
 * 499 is nginx's "client closed request".
 */
export const CLIENT_CLOSED_STATUS = 499;
