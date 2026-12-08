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

import type { FirebaseSqlError } from './error';

/**
 * Shared HTTP response metadata present on both {@link OperationSuccess} and {@link OperationFailure}.
 *
 * @public
 */
export interface OperationResultBase {
  /**
   * HTTP status code returned by the server (e.g. `200`, `201`, `204`, `400`, `404`),
   * or `0` on client/network errors.
   */
  status: number;
  /** HTTP reason phrase for {@link OperationResultBase.status} (e.g. `'OK'`), or `''` on client/network errors. */
  statusText: string;
}

/**
 * Successful execution result returned when awaiting a Firebase SQL builder.
 *
 * @public
 */
export interface OperationSuccess<T> extends OperationResultBase {
  /** Discriminant indicating the operation succeeded. */
  success: true;
  /** Always `null` on success. */
  error: null;
  /** Deserialized response payload. */
  data: T;
  /** Total matching row count when requested with `{ count: 'exact' | 'planned' | 'estimated' }`, or `null`. */
  count: number | null;
}

/**
 * Failed execution result returned when awaiting a Firebase SQL builder without {@link Builder.throwOnError}.
 *
 * @public
 */
export interface OperationFailure extends OperationResultBase {
  /** Discriminant indicating the operation failed. */
  success: false;
  /** Structured {@link FirebaseSqlError} describing the failure. */
  error: FirebaseSqlError;
  /** Always `null` on failure. */
  data: null;
  /** Always `null` on failure. */
  count: null;
}

/**
 * Discriminated union returned when awaiting any Firebase SQL builder in default (non-throwing) mode.
 *
 * @public
 */
export type OperationResult<T> = OperationSuccess<T> | OperationFailure;

/**
 * Flattens an intersection or mapped object type into a single object type for cleaner IDE display.
 *
 * @public
 */
export type Simplify<T> = T extends object ? { [K in keyof T]: T[K] } : T;

/**
 * Evaluates to `true` when `T` is a non-array object type, and `false` otherwise.
 *
 * @public
 */
export type IsPlainObject<T> = T extends unknown[]
  ? false
  : T extends object
    ? true
    : false;

/**
 * Evaluates to `true` when `T` includes `null` (excluding `unknown`).
 *
 * @public
 */
export type ContainsNull<T> = unknown extends T
  ? false
  : null extends T
    ? true
    : false;

/**
 * Extracts explicit (non-index-signature) keys from an object type `T`.
 *
 * @public
 */
export type ExplicitKeys<T> = {
  [K in keyof T]: string extends K ? never : K;
}[keyof T];

/**
 * Compile-time sentinel type representing a malformed `select()` projection string error.
 *
 * @public
 */
export type SelectQueryError<Message extends string> = {
  error: true;
} & Message;

/**
 * Recursively merges explicit keys of `New` over `Row`.
 *
 * @public
 */
export type MergeExplicit<New, Row> = {
  [K in ExplicitKeys<New> | ExplicitKeys<Row>]: K extends keyof New
    ? K extends keyof Row
      ? Row[K] extends SelectQueryError<string>
        ? New[K]
        : New[K] extends unknown[]
          ? Row[K] extends unknown[]
            ? Array<
                Simplify<
                  MergeDeep<
                    NonNullable<New[K][number]>,
                    NonNullable<Row[K][number]>
                  >
                >
              >
            : New[K]
          : IsPlainObject<NonNullable<New[K]>> extends true
            ? IsPlainObject<NonNullable<Row[K]>> extends true
              ? ContainsNull<New[K]> extends true
                ? Simplify<MergeDeep<NonNullable<New[K]>, NonNullable<Row[K]>>> | null
                : Simplify<MergeDeep<New[K], NonNullable<Row[K]>>>
              : New[K]
            : New[K]
      : New[K]
    : K extends keyof Row
      ? Row[K]
      : never;
};

/**
 * Deeply merges `New` into `Row` while preserving string index signatures on `Row`.
 *
 * @public
 */
export type MergeDeep<New, Row> = Simplify<
  MergeExplicit<New, Row> &
    // eslint-disable-next-line @typescript-eslint/no-empty-object-type
    (string extends keyof Row ? { [K: string]: Row[string] } : {})
>;

/**
 * Computes the merged result type for {@link Builder.overrideTypes}.
 *
 * @public
 */
export type MergePartialResult<NewResult, Result, Options> = Options extends {
  merge: true;
}
  ? unknown extends Result
    ? NewResult
    : Result extends unknown[]
      ? NewResult extends unknown[]
        ? Array<Simplify<MergeDeep<NewResult[number], Result[number]>>>
        : never
      : Simplify<MergeDeep<NewResult, Result>>
  : NewResult;

/**
 * Validates that `NewResult` matches the array/object cardinality of `T`.
 *
 * @public
 */
export type IsValidResultOverride<T, NewResult, ErrorResult, ErrorNewResult> =
  unknown extends T
    ? true
    : T extends unknown[]
      ? NewResult extends unknown[]
        ? true
        : ErrorResult
      : NewResult extends unknown[]
        ? ErrorNewResult
        : true;

/**
 * Validates array/single-object cardinality when narrowing result types with
 * {@link Builder.returns} or {@link Builder.overrideTypes}.
 *
 * @public
 */
export type CheckMatchingArrayTypes<T, NewResult> =
  T extends SelectQueryError<string>
    ? NewResult
    : IsValidResultOverride<
          T,
          NewResult,
          {
            // eslint-disable-next-line max-len
            Error: 'Type mismatch: Cannot cast array result to a single object. Use .returns<Array<YourType>> or .overrideTypes<Array<YourType>> for array results or .single() to convert the result to a single object';
          },
          {
            // eslint-disable-next-line max-len
            Error: 'Type mismatch: Cannot cast single object to array type. Remove Array wrapper from return type or make sure you are not using .single() up in the calling chain';
          }
        > extends infer ValidationResult
      ? ValidationResult extends true
        ? ContainsNull<T> extends true
          ? NewResult | null
          : NewResult
        : ValidationResult
      : never;

/**
 * Base awaitable builder interface for Firebase SQL operations.
 *
 * @public
 */
export interface Builder<T, ThrowOnError extends boolean = false>
  extends PromiseLike<
    ThrowOnError extends true ? OperationSuccess<T> : OperationResult<T>
  > {
  /**
   * Configures this builder to reject with {@link FirebaseSqlError} on failure instead of
   * returning {@link OperationFailure}.
   */
  throwOnError(): Builder<T, true>;

  /**
   * Strips `null`-valued properties from returned JSON objects via PostgREST `nulls=stripped`.
   */
  stripNulls(): this;

  /**
   * Sets an HTTP header for this single request, overriding client-wide headers.
   * Rejects protected/reserved headers with {@link FirebaseSqlError} (`'reserved-header'`).
   */
  setHeader(name: string, value: string): this;

  /**
   * Enables or disables automatic transient-failure retries for this request.
   */
  retry(enabled: boolean): this;

  /**
   * Assigns a full static TypeScript result type `NewResult` to `data` without runtime overhead.
   */
  returns<NewResult>(): Builder<
    CheckMatchingArrayTypes<T, NewResult>,
    ThrowOnError
  >;

  /**
   * Partially merges or replaces the static TypeScript result type `T` with `NewResult`.
   */
  overrideTypes<
    NewResult,
    Options extends { merge?: boolean | undefined } = { merge: true }
  >(): Builder<
    IsValidResultOverride<T, NewResult, false, false> extends true
      ? ContainsNull<T> extends true
        ? MergePartialResult<NewResult, NonNullable<T>, Options> | null
        : MergePartialResult<NewResult, T, Options>
      : CheckMatchingArrayTypes<T, NewResult>,
    ThrowOnError
  >;
}
