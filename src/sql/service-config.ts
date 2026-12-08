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

import { Code, FirebaseSqlError, FirebaseSqlErrorCategory } from './error';

/**
 * Connection and routing configuration for a {@link FirebaseSql} service client instance
 * initialized via {@link getSql}.
 *
 * @public
 */
export interface ServiceConfig {
  /**
   * Non-empty Firebase SQL service identifier within the Firebase project.
   */
  serviceId: string;

  /**
   * Non-empty Google Cloud region hosting the Firebase SQL service (for example, `'us-central1'`).
   */
  location: string;

  /**
   * Target PostgreSQL schema exposed by PostgREST (for example, `'analytics'`).
   *
   * @remarks
   * Defaults to `undefined`. When specified, sends `Accept-Profile: <schemaName>` on `GET` and
   * `HEAD` requests and `Content-Profile: <schemaName>` on `POST`, `PATCH`, and `DELETE`
   * mutations. Omitting `schemaName` omits profile headers so PostgREST uses the server's default
   * schema.
   */
  schemaName?: string | undefined;
}

/**
 * Creates a frozen shallow copy of `serviceConfig` and validates required fields
 * (`serviceId`, `location`).
 *
 * @internal
 */
export function validateServiceConfig(serviceConfig: ServiceConfig): ServiceConfig {
  if (!serviceConfig || typeof serviceConfig !== 'object') {
    throw new FirebaseSqlError({
      code: Code.INVALID_ARGUMENT,
      message: 'ServiceConfig must be provided.',
      category: FirebaseSqlErrorCategory.SQL_CLIENT,
    });
  }

  const copy: ServiceConfig = Object.freeze(Object.assign({}, serviceConfig));

  if (!copy.serviceId || typeof copy.serviceId !== 'string') {
    throw new FirebaseSqlError({
      code: Code.INVALID_ARGUMENT,
      message: 'serviceId is required.',
      category: FirebaseSqlErrorCategory.SQL_CLIENT,
    });
  }
  if (!copy.location || typeof copy.location !== 'string') {
    throw new FirebaseSqlError({
      code: Code.INVALID_ARGUMENT,
      message: 'location is required.',
      category: FirebaseSqlErrorCategory.SQL_CLIENT,
    });
  }

  return copy;
}
