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

import type { MapPostgrestError } from './context-internal';
import { Code, FirebaseSqlError, FirebaseSqlErrorCategory } from './error';

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === null || proto === Object.prototype;
}

function normalizeNonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function normalizeDetails(details: unknown): string | undefined {
  const stringDetails = normalizeNonEmptyString(details);
  if (stringDetails !== undefined) {
    return stringDetails;
  }
  if (typeof details === 'object' && details !== null) {
    return JSON.stringify(details);
  }
  return undefined;
}

function normalizeHint(hint: unknown): string | undefined {
  return normalizeNonEmptyString(hint);
}

function mapPlatformStatusToCode(status: number, rpcStatus?: unknown): string {
  if (typeof rpcStatus === 'string') {
    const trimmed = rpcStatus.trim();
    if (trimmed.length > 0) {
      return trimmed.toLowerCase().replace(/_/g, '-');
    }
  }
  switch (status) {
  case 400:
    return Code.INVALID_ARGUMENT;
  case 401:
    return Code.UNAUTHENTICATED;
  case 403:
    return Code.PERMISSION_DENIED;
  case 404:
    return Code.NOT_FOUND;
  case 429:
    return Code.RESOURCE_EXHAUSTED;
  case 500:
    return Code.INTERNAL;
  case 501:
    return Code.UNIMPLEMENTED;
  case 503:
    return Code.UNAVAILABLE;
  case 504:
    return Code.DEADLINE_EXCEEDED;
  default:
    return Code.OTHER;
  }
}

/**
 * Maps low-level transport and PostgREST HTTP failures into canonical `FirebaseSqlError` instances.
 *
 * @internal
 */
export const mapPostgrestFailureToFirebaseSqlError: MapPostgrestError = (
  rawError,
  status,
  statusText,
  metadata
) => {
  if (rawError instanceof FirebaseSqlError) {
    return rawError;
  }

  const normalizedStatus = status > 0 ? status : undefined;
  const httpResponse = metadata?.httpResponse;
  const cause = metadata?.cause ?? (rawError instanceof Error ? rawError : undefined);

  if (status === 0) {
    const message =
      isPlainRecord(rawError) &&
      typeof rawError.message === 'string' &&
      rawError.message.length > 0
        ? rawError.message
        : rawError instanceof Error && rawError.message.length > 0
          ? rawError.message
          : typeof rawError === 'string' && rawError.length > 0
            ? rawError
            : 'Network request failed.';
    const details = isPlainRecord(rawError)
      ? normalizeDetails(rawError.details)
      : rawError instanceof Error
        ? normalizeDetails(rawError.stack)
        : undefined;
    const hint = isPlainRecord(rawError)
      ? normalizeHint(rawError.hint)
      : undefined;
    return new FirebaseSqlError({
      code: Code.OTHER,
      message,
      category: FirebaseSqlErrorCategory.SQL_CLIENT,
      details,
      hint,
      cause,
    });
  }

  const envelopeCandidate =
    Array.isArray(rawError) && rawError.length === 1 ? rawError[0] : rawError;

  // Google OnePlatform / ESF pre-adapter rejections wrap errors under a top-level
  // `error` envelope (`{ error: { code, message, status, details } }` or single-element
  // array `[{ error: { ... } }]`), which @supabase/postgrest-js leaves nested via raw JSON.parse.
  if (
    isPlainRecord(envelopeCandidate) &&
    isPlainRecord(envelopeCandidate.error)
  ) {
    const inner = envelopeCandidate.error;
    const code = mapPlatformStatusToCode(status, inner.status);
    const message =
      typeof inner.message === 'string' && inner.message.length > 0
        ? inner.message
        : statusText || `HTTP Error ${status}`;
    return new FirebaseSqlError({
      code,
      message,
      category: FirebaseSqlErrorCategory.SQL_PLATFORM,
      details: normalizeDetails(inner.details),
      hint: normalizeHint(inner.hint),
      status: normalizedStatus,
      httpResponse,
      cause,
    });
  }

  if (
    isPlainRecord(rawError) &&
    typeof rawError.error === 'string' &&
    rawError.error.length > 0
  ) {
    const message =
      typeof rawError.error_description === 'string' &&
      rawError.error_description.length > 0
        ? rawError.error_description
        : typeof rawError.message === 'string' && rawError.message.length > 0
          ? rawError.message
          : rawError.error;
    return new FirebaseSqlError({
      code: mapPlatformStatusToCode(status, rawError.status),
      message,
      category: FirebaseSqlErrorCategory.SQL_PLATFORM,
      details: normalizeDetails(rawError.details),
      hint: normalizeHint(rawError.hint),
      status: normalizedStatus,
      httpResponse,
      cause,
    });
  }

  if (
    isPlainRecord(rawError) &&
    typeof rawError.code === 'string' &&
    rawError.code.length > 0 &&
    typeof rawError.status !== 'string'
  ) {
    const message =
      typeof rawError.message === 'string' && rawError.message.length > 0
        ? rawError.message
        : statusText || rawError.code;
    return new FirebaseSqlError({
      code: rawError.code,
      message,
      category: FirebaseSqlErrorCategory.SQL_POSTGREST,
      details: normalizeDetails(rawError.details),
      hint: normalizeHint(rawError.hint),
      status: normalizedStatus,
      httpResponse,
      cause,
    });
  }

  const fallbackMessage =
    isPlainRecord(rawError) &&
    typeof rawError.message === 'string' &&
    rawError.message.length > 0
      ? rawError.message
      : typeof rawError === 'string' && rawError.length > 0
        ? rawError
        : statusText || `HTTP Error ${status}`;
  const fallbackDetails = isPlainRecord(rawError)
    ? normalizeDetails(rawError.details)
    : Array.isArray(rawError)
      ? normalizeDetails(rawError)
      : undefined;
  const fallbackHint = isPlainRecord(rawError)
    ? normalizeHint(rawError.hint)
    : undefined;

  return new FirebaseSqlError({
    code: mapPlatformStatusToCode(
      status,
      isPlainRecord(rawError) ? rawError.status : undefined
    ),
    message: fallbackMessage,
    category: FirebaseSqlErrorCategory.SQL_PLATFORM,
    details: fallbackDetails,
    hint: fallbackHint,
    status: normalizedStatus,
    httpResponse,
    cause,
  });
};
