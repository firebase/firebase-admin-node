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

import type { HttpResponse } from '../utils/error';
import type { HttpClient } from '../utils/api-request';
import type { FirebaseSqlError } from './error';

/** @internal */
export interface BuilderExecutionTracker {
  clientError: FirebaseSqlError | null;
  lastHttpResponse: HttpResponse | null;
  lastCause: Error | null;
}

/** @internal */
export interface FirebaseSqlResources {
  readonly httpClient: HttpClient;
  readonly placeholderBaseUrl: string;
  readonly resolveRestUrl: () => Promise<string>;
}

/** @internal */
export interface FirebaseSqlContext {
  resources: FirebaseSqlResources | null;
  readonly abortSignal: AbortSignal;
}

/** @internal */
export type CreateBuilderFetch = (
  context: Readonly<FirebaseSqlContext>,
  tracker: BuilderExecutionTracker
) => typeof fetch;

/** @internal */
export interface MapPostgrestErrorMetadata {
  readonly httpResponse?: HttpResponse | undefined;
  readonly cause?: Error | undefined;
}

/** @internal */
export type MapPostgrestError = (
  rawError: unknown,
  status: number,
  statusText: string,
  metadata?: MapPostgrestErrorMetadata
) => FirebaseSqlError;
