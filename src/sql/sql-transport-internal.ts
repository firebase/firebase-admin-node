/*!
 * @license
 * Copyright 2026 Google LLC
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *   http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 */

import type { FirebaseApp } from '../app/firebase-app';
import {
  AuthorizedHttpClient,
  type HttpMethod,
  type HttpRequestConfig,
  type RequestResponse,
  RequestResponseError,
} from '../utils/api-request';
import { toHttpResponse } from '../utils/error';
import type {
  BuilderExecutionTracker,
  CreateBuilderFetch,
  FirebaseSqlContext,
} from './context-internal';
import { Code, FirebaseSqlError, FirebaseSqlErrorCategory } from './error';
import { resolveRequestHeaders } from './headers-internal';

const NULL_BODY_STATUSES = new Set([101, 204, 205, 304]);

/**
 * Admin HTTP client for Firebase SQL. Disables Admin's method-agnostic default retry loop so
 * `@supabase/postgrest-js` owns GET/HEAD-only retries, and uses the fake `'owner'` token when
 * targeting `FIREBASE_SQL_EMULATOR_HOST`.
 *
 * @internal
 */
export class SqlHttpClient extends AuthorizedHttpClient {
  private readonly emulatorHost?: string;

  constructor(app: FirebaseApp, emulatorHost?: string) {
    super(app, null);
    this.emulatorHost = emulatorHost;
  }

  protected override getToken(): Promise<string> {
    if (this.emulatorHost) {
      return Promise.resolve('owner');
    }
    return super.getToken();
  }
}

/**
 * Normalizes an AbortSignal abort reason or thrown error into a standard AbortError,
 * preserving any existing FirebaseSqlError, AbortError, or TimeoutError.
 *
 * @internal
 */
export function toAbortError(signal: AbortSignal, thrown?: unknown): Error {
  const reason: unknown = thrown !== undefined ? thrown : signal.reason;
  if (
    reason instanceof Error &&
    (reason.name === 'AbortError' ||
      reason.name === 'TimeoutError' ||
      reason instanceof FirebaseSqlError)
  ) {
    return reason;
  }
  const message =
    reason instanceof Error
      ? reason.message
      : typeof reason === 'string'
        ? reason
        : 'This operation was aborted';
  const error = new Error(message);
  error.name = 'AbortError';
  return error;
}

/**
 * Composes two AbortSignals into a single effective AbortSignal.
 *
 * @internal
 */
export function composeSignals(
  signal1: AbortSignal | undefined,
  signal2: AbortSignal | undefined
): { signal: AbortSignal | undefined; cleanup: () => void } {
  if (!signal1) {
    return { signal: signal2, cleanup: () => {} };
  }
  if (!signal2) {
    return { signal: signal1, cleanup: () => {} };
  }
  if (signal1.aborted) {
    return { signal: signal1, cleanup: () => {} };
  }
  if (signal2.aborted) {
    return { signal: signal2, cleanup: () => {} };
  }

  if (typeof AbortSignal.any === 'function') {
    return {
      signal: AbortSignal.any([signal1, signal2]),
      cleanup: () => {},
    };
  }

  const controller = new AbortController();
  const onAbort1 = (): void => controller.abort(signal1.reason);
  const onAbort2 = (): void => controller.abort(signal2.reason);
  signal1.addEventListener('abort', onAbort1, { once: true });
  signal2.addEventListener('abort', onAbort2, { once: true });

  const cleanup = (): void => {
    signal1.removeEventListener('abort', onAbort1);
    signal2.removeEventListener('abort', onAbort2);
  };
  return { signal: controller.signal, cleanup };
}

function toFetchResponse(resp: RequestResponse, method: string): Response {
  const headers = new Headers();
  if (resp.headers && typeof resp.headers === 'object') {
    for (const [key, value] of Object.entries(resp.headers)) {
      if (Array.isArray(value)) {
        for (const item of value) {
          headers.append(key, String(item));
        }
      } else if (value !== undefined) {
        headers.set(key, String(value));
      }
    }
  }

  const isNullBody = method === 'HEAD' || NULL_BODY_STATUSES.has(resp.status);
  const body = isNullBody ? null : (resp.text ?? '');
  return new Response(body, {
    status: resp.status,
    statusText: resp.statusText ?? '',
    headers,
  });
}

function toRequestBody(body: RequestInit['body'], method: string): string | Buffer | undefined {
  if (method === 'GET' || method === 'HEAD' || body === undefined || body === null) {
    return undefined;
  }
  if (typeof body === 'string') {
    return body;
  }
  if (Buffer.isBuffer(body)) {
    return body;
  }
  if (body instanceof Uint8Array) {
    return Buffer.from(body);
  }
  if (body instanceof ArrayBuffer) {
    return Buffer.from(body);
  }
  return String(body);
}

/**
 * Fetch-compatible bridge that routes `@supabase/postgrest-js` HTTP requests through Admin's
 * `AuthorizedHttpClient` so `AppOptions.httpAgent`, credentials, and quota headers apply.
 *
 * @internal
 */
export class FirebaseSqlTransport {
  private readonly context: Readonly<FirebaseSqlContext>;

  constructor(context: Readonly<FirebaseSqlContext>) {
    this.context = context;
  }

  async invokePostgrestOperation(
    input: string | URL | Request,
    init?: RequestInit,
    tracker?: BuilderExecutionTracker
  ): Promise<Response> {
    if (this.context.resources === null) {
      throw new FirebaseSqlError({
        code: Code.TERMINATED,
        message: 'The Firebase SQL client has been terminated.',
        category: FirebaseSqlErrorCategory.SQL_CLIENT,
      });
    }

    const resources = this.context.resources;
    const terminationSignal = this.context.abortSignal;

    if (terminationSignal.aborted) {
      throw toAbortError(terminationSignal);
    }

    const isRequest = typeof Request !== 'undefined' && input instanceof Request;
    const rawUrl =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.toString()
          : input.url;

    const inputSignal =
      init?.signal !== undefined
        ? (init.signal ?? undefined)
        : isRequest
          ? input.signal
          : undefined;

    const { signal: effectiveSignal, cleanup } = composeSignals(
      inputSignal,
      terminationSignal
    );

    try {
      if (effectiveSignal?.aborted) {
        throw toAbortError(effectiveSignal);
      }

      const realBaseUrl = await resources.resolveRestUrl();

      if (this.context.resources === null) {
        throw new FirebaseSqlError({
          code: Code.TERMINATED,
          message: 'The Firebase SQL client has been terminated.',
          category: FirebaseSqlErrorCategory.SQL_CLIENT,
        });
      }
      if (effectiveSignal?.aborted) {
        throw toAbortError(effectiveSignal);
      }

      const targetUrl = rawUrl.startsWith(resources.placeholderBaseUrl)
        ? `${realBaseUrl}${rawUrl.slice(resources.placeholderBaseUrl.length)}`
        : rawUrl;

      let mergedHeaders: RequestInit['headers'] = init?.headers;
      if (isRequest) {
        if (init?.headers === undefined) {
          mergedHeaders = input.headers;
        } else {
          const combined = new Headers(input.headers);
          new Headers(init.headers).forEach((value, key) => {
            combined.set(key, value);
          });
          mergedHeaders = combined;
        }
      }

      const method = (init?.method ?? (isRequest ? input.method : 'GET')).toUpperCase();
      const headers = resolveRequestHeaders({ headers: mergedHeaders });
      const data = toRequestBody(init?.body, method);

      const requestConfig: HttpRequestConfig = {
        method: method as HttpMethod,
        url: targetUrl,
        headers,
        data,
        signal: effectiveSignal,
      };

      try {
        const reqResp = await resources.httpClient.send(requestConfig);
        if (this.context.resources === null) {
          throw new FirebaseSqlError({
            code: Code.TERMINATED,
            message: 'The Firebase SQL client has been terminated.',
            category: FirebaseSqlErrorCategory.SQL_CLIENT,
          });
        }
        if (tracker) {
          tracker.lastHttpResponse = toHttpResponse(reqResp);
          tracker.lastCause = null;
        }
        return toFetchResponse(reqResp, method);
      } catch (err) {
        if (this.context.resources === null) {
          throw new FirebaseSqlError({
            code: Code.TERMINATED,
            message: 'The Firebase SQL client has been terminated.',
            category: FirebaseSqlErrorCategory.SQL_CLIENT,
          });
        }
        if (err instanceof RequestResponseError) {
          if (tracker) {
            tracker.lastHttpResponse = toHttpResponse(err.response);
            tracker.lastCause = null;
          }
          return toFetchResponse(err.response, method);
        }
        if (effectiveSignal?.aborted) {
          const abortErr = toAbortError(effectiveSignal, err);
          if (tracker) {
            tracker.lastHttpResponse = null;
            tracker.lastCause = abortErr;
          }
          throw abortErr;
        }
        const causeError = err instanceof Error ? err : new Error(String(err));
        if (tracker) {
          tracker.lastHttpResponse = null;
          tracker.lastCause = causeError;
        }
        throw causeError;
      }
    } finally {
      cleanup();
    }
  }

  /**
   * Returns a standard `fetch` implementation bound to this transport instance, tracking
   * `FirebaseSqlError` instances on `tracker.clientError` and throwing `AbortError` to
   * immediately short-circuit PostgREST retries.
   */
  toFetch(tracker?: BuilderExecutionTracker): typeof fetch {
    return async (
      input: string | URL | Request,
      init?: RequestInit
    ): Promise<Response> => {
      try {
        return await this.invokePostgrestOperation(input, init, tracker);
      } catch (err) {
        const errorToTrack =
          this.context.resources === null
            ? new FirebaseSqlError({
              code: Code.TERMINATED,
              message: 'The Firebase SQL client has been terminated.',
              category: FirebaseSqlErrorCategory.SQL_CLIENT,
            })
            : err instanceof FirebaseSqlError
              ? err
              : null;

        if (tracker && errorToTrack) {
          tracker.clientError = errorToTrack;
          const abortError = new Error(errorToTrack.message);
          abortError.name = 'AbortError';
          throw abortError;
        }
        throw err;
      }
    };
  }
}

/** @internal */
export const createBuilderFetch: CreateBuilderFetch = (context, tracker) => {
  const transport = new FirebaseSqlTransport(context);
  return transport.toFetch(tracker);
};
