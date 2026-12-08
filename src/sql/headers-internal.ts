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

import * as utils from '../utils/index';
import { Code, FirebaseSqlError, FirebaseSqlErrorCategory } from './error';

/**
 * Header input forms accepted by {@link FirebaseSql.setHeaders}.
 *
 * @internal
 */
export type SqlHeadersInit = Record<string, string> | [string, string][] | Headers;

/**
 * Lowercased HTTP header keys used by transport for authorization, telemetry, etc.
 * @internal
 */
export type FirebaseHeaders = Lowercase<
  | 'x-goog-api-client'
  | 'x-client-version'
  | 'x-firebase-gmpid'
  | 'x-firebase-auth-token'
  | 'x-firebase-appcheck'
>;

/**
 * Lowercased HTTP header keys used by transport for authorization, telemetry, etc.
 * @internal
 */
// eslint-disable-next-line @typescript-eslint/naming-convention
export const FirebaseHeaders = Object.freeze({
  GOOG_API_CLIENT: 'x-goog-api-client' as const satisfies FirebaseHeaders,
  CLIENT_VERSION: 'x-client-version' as const satisfies FirebaseHeaders,
  FIREBASE_GMPID: 'x-firebase-gmpid' as const satisfies FirebaseHeaders,
  FIREBASE_AUTH_TOKEN: 'x-firebase-auth-token' as const satisfies FirebaseHeaders,
  FIREBASE_APPCHECK: 'x-firebase-appcheck' as const satisfies FirebaseHeaders,
});

/**
 * Lowercased HTTP header keys forbidden on the wire for user-supplied headers.
 * Stripped in `resolveRequestHeaders()` and rejected in `setHeaders()` / `setHeader()`.
 */
const FORBIDDEN_HEADERS = [
  'x-firebase-sqlconnect-affinity',
  'x-goog-request-params',
  'x-firebase-client',
  'x-firebase-client-log-type',
  'authorization',
  'x-firebase-auth-impersonate',
  'x-goog-user-project',
] as const;

/**
 * Lowercased PostgREST-managed HTTP header keys reserved for internal SDK use.
 * Rejected in `setHeaders()` / `setHeader()`, but NOT stripped in `resolveRequestHeaders()`
 * because `@supabase/postgrest-js` attaches them before invoking transport `fetch`.
 */
const POSTGREST_RESERVED_HEADERS = [
  'accept-profile',
  'content-profile',
  'x-retry-count',
  'prefer',
  'accept',
  'content-type',
  'range',
  'range-unit',
] as const;

/** @internal */
export const LOWERCASE_DISALLOWED_HEADER_KEYS: ReadonlySet<string> = new Set<string>([
  ...Object.values(FirebaseHeaders),
  ...FORBIDDEN_HEADERS,
  ...POSTGREST_RESERVED_HEADERS,
]);

/**
 * Validates that the given header name is not a protected header key (case-insensitive).
 * @throws `FirebaseSqlError` with `Code.RESERVED_HEADER` and `FirebaseSqlErrorCategory.SQL_CLIENT`.
 * @internal
 */
export function validateHeaderName(name: string): string {
  const headerName = String(name);
  if (LOWERCASE_DISALLOWED_HEADER_KEYS.has(headerName.trim().toLowerCase())) {
    throw new FirebaseSqlError({
      code: Code.RESERVED_HEADER,
      message: `Cannot set protected header ${headerName}.`,
      category: FirebaseSqlErrorCategory.SQL_CLIENT,
    });
  }
  return headerName;
}

/**
 * Validates that the given headers do not contain any protected header keys (case-insensitive).
 * @internal
 */
export function validateHeaders(headers: Headers): void {
  headers.forEach((_, key) => {
    validateHeaderName(key);
  });
}

/**
 * Merges headers from any valid `SqlHeadersInit` source into a target `Headers` instance.
 * @internal
 */
export function mergeHeadersInit(
  target: Headers,
  source?: SqlHeadersInit
): Headers {
  if (source) {
    new Headers(source).forEach((value, key) => {
      target.set(key, value);
    });
  }
  return target;
}

/**
 * Resolves and normalizes wire-level request headers from request init options and Admin telemetry.
 * `Authorization` and `x-goog-user-project` are stripped here and attached by `AuthorizedHttpClient`.
 * @internal
 */
export function resolveRequestHeaders(init?: RequestInit): Record<string, string> {
  const headers = new Headers();

  mergeHeadersInit(headers, init?.headers as SqlHeadersInit | undefined);

  for (const key of FORBIDDEN_HEADERS) {
    headers.delete(key);
  }
  headers.delete(FirebaseHeaders.FIREBASE_GMPID);
  headers.delete(FirebaseHeaders.FIREBASE_AUTH_TOKEN);
  headers.delete(FirebaseHeaders.FIREBASE_APPCHECK);

  // Admin telemetry headers per go/firebasesql:sdk:headers.
  headers.set(FirebaseHeaders.GOOG_API_CLIENT, utils.getMetricsHeader());
  headers.set(FirebaseHeaders.CLIENT_VERSION, `Node/Admin/${utils.getSdkVersion()}`);

  const headersRecord: Record<string, string> = {};
  headers.forEach((value, key) => {
    headersRecord[key] = value;
  });
  return headersRecord;
}
