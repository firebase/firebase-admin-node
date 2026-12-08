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

import type { ServiceConfig } from './service-config';

/** @internal */
export const PROD_HOST = 'firebasedataconnect.googleapis.com';

/** @internal */
export const PLACEHOLDER_PROJECT_ID = '__firebase_sql_project_id__';

/** @internal */
export function getEmulatorHost(): string | undefined {
  return process.env.FIREBASE_SQL_EMULATOR_HOST;
}

/** @internal */
export function isUsingEmulator(emulatorHost?: string): boolean {
  return !!(emulatorHost ?? getEmulatorHost());
}

/**
 * Builds the resolved PostgREST endpoint URL for a given SQL service configuration.
 * Assumes `serviceConfig` has been validated.
 *
 * @internal
 */
export function resolvePostgrestUrl(
  serviceConfig: ServiceConfig,
  projectId: string,
  emulatorHost?: string
): string {
  const encodedProjectId = encodeURIComponent(projectId);
  const encodedLocation = encodeURIComponent(serviceConfig.location);
  const encodedServiceId = encodeURIComponent(serviceConfig.serviceId);
  const path =
    `/v1/projects/${encodedProjectId}/locations/${encodedLocation}` +
    `/services/${encodedServiceId}/postgrest`;

  if (emulatorHost) {
    return `http://${emulatorHost}${path}`;
  }
  return `https://${PROD_HOST}${path}`;
}
