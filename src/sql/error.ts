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

import { FirebaseError, HttpResponse } from '../utils/error';

/**
 * Canonical client and platform error codes emitted by Firebase SQL operations.
 *
 * @remarks
 * {@link FirebaseSqlError.code} is typed as `string` because errors with
 * `category === 'sql-postgrest'` preserve raw PostgreSQL SQLSTATE codes (such as `'23505'`)
 * and PostgREST `PGRST*` codes (such as `'PGRST116'`). Client (`'sql-client'`) and
 * non-PostgREST (`'sql-platform'`) errors emit values from `FirebaseSqlErrorCode`
 * (see runtime constants in {@link (Code:variable) | Code}).
 *
 * @public
 */
export type FirebaseSqlErrorCode =
  | 'other'
  | 'already-initialized'
  | 'terminated'
  | 'not-supported'
  | 'invalid-argument'
  | 'reserved-header'
  | 'unauthenticated'
  | 'permission-denied'
  | 'not-found'
  | 'resource-exhausted'
  | 'failed-precondition'
  | 'unimplemented'
  | 'internal'
  | 'unavailable'
  | 'deadline-exceeded';

/**
 * Alias for {@link FirebaseSqlErrorCode}.
 *
 * @public
 */
export type Code = FirebaseSqlErrorCode;

/**
 * Frozen map of canonical client and platform error code constants.
 *
 * @public
 */
// eslint-disable-next-line @typescript-eslint/naming-convention
export const Code = Object.freeze({
  OTHER: 'other' as const satisfies FirebaseSqlErrorCode,
  ALREADY_INITIALIZED: 'already-initialized' as const satisfies FirebaseSqlErrorCode,
  TERMINATED: 'terminated' as const satisfies FirebaseSqlErrorCode,
  NOT_SUPPORTED: 'not-supported' as const satisfies FirebaseSqlErrorCode,
  INVALID_ARGUMENT: 'invalid-argument' as const satisfies FirebaseSqlErrorCode,
  RESERVED_HEADER: 'reserved-header' as const satisfies FirebaseSqlErrorCode,
  UNAUTHENTICATED: 'unauthenticated' as const satisfies FirebaseSqlErrorCode,
  PERMISSION_DENIED: 'permission-denied' as const satisfies FirebaseSqlErrorCode,
  NOT_FOUND: 'not-found' as const satisfies FirebaseSqlErrorCode,
  RESOURCE_EXHAUSTED: 'resource-exhausted' as const satisfies FirebaseSqlErrorCode,
  FAILED_PRECONDITION: 'failed-precondition' as const satisfies FirebaseSqlErrorCode,
  UNIMPLEMENTED: 'unimplemented' as const satisfies FirebaseSqlErrorCode,
  INTERNAL: 'internal' as const satisfies FirebaseSqlErrorCode,
  UNAVAILABLE: 'unavailable' as const satisfies FirebaseSqlErrorCode,
  DEADLINE_EXCEEDED: 'deadline-exceeded' as const satisfies FirebaseSqlErrorCode,
});

/**
 * Origin tier discriminator identifying which layer produced a {@link FirebaseSqlError}.
 *
 * @public
 */
export type FirebaseSqlErrorCategory =
  | 'sql-postgrest'
  | 'sql-platform'
  | 'sql-client';

/**
 * Frozen map of {@link (FirebaseSqlErrorCategory:type) | FirebaseSqlErrorCategory} constants for
 * discriminating error origin tiers.
 *
 * @public
 */
// eslint-disable-next-line @typescript-eslint/naming-convention
export const FirebaseSqlErrorCategory = Object.freeze({
  SQL_POSTGREST: 'sql-postgrest' as const satisfies FirebaseSqlErrorCategory,
  SQL_PLATFORM: 'sql-platform' as const satisfies FirebaseSqlErrorCategory,
  SQL_CLIENT: 'sql-client' as const satisfies FirebaseSqlErrorCategory,
});

/**
 * Input fields accepted by the {@link FirebaseSqlError} constructor.
 *
 * @public
 */
export interface FirebaseSqlErrorInfo {
  /** PostgREST/PostgreSQL wire code (`'sql-postgrest'`) or {@link FirebaseSqlErrorCode}. */
  code: string;
  /** Human-readable error message. */
  message: string;
  /** Origin tier (`'sql-postgrest'`, `'sql-platform'`, or `'sql-client'`). */
  category: string;
  /** Optional diagnostic detail string. */
  details?: string | undefined;
  /** Optional actionable remediation hint. */
  hint?: string | undefined;
  /** HTTP status code when an HTTP response was received. */
  status?: number | undefined;
  /** Optional underlying error cause (Admin-specific). */
  cause?: Error | undefined;
  /** Optional raw HTTP response associated with this error (Admin-specific). */
  httpResponse?: HttpResponse | undefined;
}

/**
 * Plain JSON-serializable object returned by {@link FirebaseSqlError.toJSON}.
 *
 * @public
 */
export interface SerializedFirebaseSqlError {
  /**
   * Error class name (`'FirebaseSqlError'`).
   * @internal
   */
  name: string;
  /** PostgREST/PostgreSQL wire code (`'sql-postgrest'`) or {@link FirebaseSqlErrorCode}. */
  code: string;
  /** Human-readable error message. */
  message: string;
  /** Origin tier (`'sql-postgrest'`, `'sql-platform'`, or `'sql-client'`). */
  category: string;
  /** Optional diagnostic detail string. */
  details?: string | undefined;
  /** Optional actionable remediation hint. */
  hint?: string | undefined;
  /** HTTP status code when an HTTP response was received. */
  status?: number | undefined;
}

/**
 * Structured error class returned in {@link OperationFailure.error} or thrown synchronously /
 * via {@link Builder.throwOnError}. Extends the Admin `FirebaseError`.
 *
 * @public
 */
export class FirebaseSqlError extends FirebaseError {
  /**
   * Error class name (`'FirebaseSqlError'`).
   * @internal
   */
  readonly name: string = 'FirebaseSqlError';
  /** PostgREST/PostgreSQL wire code (`'23505'`, `'PGRST116'`, etc.) or {@link FirebaseSqlErrorCode}. */
  readonly code: string;
  /** Origin tier (`'sql-postgrest'`, `'sql-platform'`, or `'sql-client'`). */
  readonly category: string;
  /** Optional diagnostic explanation. */
  readonly details?: string | undefined;
  /** Optional actionable remediation hint. */
  readonly hint?: string | undefined;
  /** HTTP status code when an HTTP response was received. */
  readonly status?: number | undefined;

  /**
   * Constructs a new `FirebaseSqlError` instance from named fields.
   *
   * @param info - The error details.
   */
  constructor(info: FirebaseSqlErrorInfo) {
    super({
      code: info.code,
      message: info.message,
      cause: info.cause,
      httpResponse: info.httpResponse,
    });
    this.code = info.code;
    this.category = info.category;
    this.details = info.details;
    this.hint = info.hint;
    this.status = info.status;

    Object.setPrototypeOf(this, FirebaseSqlError.prototype);
  }

  /**
   * Serializes this error into a plain JSON-compatible object omitting `undefined` optional
   * fields as well as server-only `httpResponse` and `cause` metadata.
   *
   * @returns Plain {@link SerializedFirebaseSqlError} snapshot suitable for structured logging.
   */
  public override toJSON(): SerializedFirebaseSqlError {
    const serialized: SerializedFirebaseSqlError = {
      name: this.name,
      code: this.code,
      message: this.message,
      category: this.category,
    };
    if (this.details !== undefined) {
      serialized.details = this.details;
    }
    if (this.hint !== undefined) {
      serialized.hint = this.hint;
    }
    if (this.status !== undefined) {
      serialized.status = this.status;
    }
    return serialized;
  }

  /** @internal */
  public override toString(): string {
    const detailsText = this.details ? ` (details: ${this.details})` : '';
    const hintText = this.hint ? ` (hint: ${this.hint})` : '';
    return `${this.name}[code=${this.code}]: ${this.message}${detailsText}${hintText}`.trim();
  }
}
