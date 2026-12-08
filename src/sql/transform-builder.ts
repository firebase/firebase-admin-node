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

import type { Builder, CheckMatchingArrayTypes } from './builder';
import type { FilterBuilder } from './filter-builder';

/**
 * Options for {@link TransformBuilder.order}.
 *
 * @public
 */
export interface TransformOrderOptions {
  /** Sort ascending when `true` (default), descending when `false`. */
  ascending?: boolean | undefined;
  /** Place `NULL` values first when `true`, last when `false`. */
  nullsFirst?: boolean | undefined;
  /**
   * Embedded relation name to order.
   * @deprecated Use `referencedTable` instead.
   */
  foreignTable?: string | undefined;
  /** Embedded relation name to order. */
  referencedTable?: string | undefined;
}

/**
 * Options for {@link TransformBuilder.limit}.
 *
 * @public
 */
export interface TransformLimitOptions {
  /**
   * Embedded relation name to limit.
   * @deprecated Use `referencedTable` instead.
   */
  foreignTable?: string | undefined;
  /** Embedded relation name to limit. */
  referencedTable?: string | undefined;
}

/**
 * Options for {@link TransformBuilder.range}.
 *
 * @public
 */
export interface TransformRangeOptions {
  /**
   * Embedded relation name to slice.
   * @deprecated Use `referencedTable` instead.
   */
  foreignTable?: string | undefined;
  /** Embedded relation name to slice. */
  referencedTable?: string | undefined;
}

/**
 * Output format for {@link TransformBuilder.explain}.
 *
 * @public
 */
export type TransformExplainFormat = 'json' | 'text';

/**
 * Options for {@link TransformBuilder.explain}.
 *
 * @public
 */
export interface TransformExplainOptions {
  /** Include actual execution timings (`EXPLAIN ANALYZE`). */
  analyze?: boolean | undefined;
  /** Include verbose plan details. */
  verbose?: boolean | undefined;
  /** Include configuration parameter settings. */
  settings?: boolean | undefined;
  /** Include buffer usage statistics. */
  buffers?: boolean | undefined;
  /** Include WAL usage statistics. */
  wal?: boolean | undefined;
  /** Plan output format (`'text'` or `'json'`). */
  format?: TransformExplainFormat | undefined;
}

/**
 * Compile-time error type returned when a method is called on an unsupported HTTP verb.
 *
 * @public
 */
export interface InvalidMethodError<S extends string> {
  Error: S;
}

/**
 * Result-shaping, pagination, cardinality, and execution modifier builder interface.
 *
 * @public
 */
export interface TransformBuilder<
  Result,
  Method = unknown,
  ThrowOnError extends boolean = false
> extends Builder<Result, ThrowOnError> {
  /** Requests returning affected rows after a mutation or narrows columns on an RPC call. */
  select(
    columns?: string | undefined
  ): FilterBuilder<
    Method extends 'RPC'
      ? unknown extends Result
        ? Result
        : Result extends readonly unknown[]
          ? Array<Record<string, unknown>>
          : Record<string, unknown>
      : Array<Record<string, unknown>>,
    Method,
    ThrowOnError
  >;

  /** Orders returned rows by `column`. */
  order(
    column: string,
    options?: Readonly<TransformOrderOptions> | undefined
  ): this;

  /** Limits the number of returned rows. */
  limit(
    rows: number,
    options?: Readonly<TransformLimitOptions> | undefined
  ): this;

  /** Limits returned rows to the inclusive zero-based range `[from, to]`. */
  range(
    from: number,
    to: number,
    options?: Readonly<TransformRangeOptions> | undefined
  ): this;

  /** Associates an `AbortSignal` to cancel this request. */
  abortSignal(signal: AbortSignal): this;

  /** Expects exactly one row and returns it as an object (fails with `PGRST116` otherwise). */
  single<
    ResultOne = unknown extends Result
      ? Record<string, unknown>
      : Result extends ReadonlyArray<infer R>
        ? R
        : never
  >(): Builder<ResultOne, ThrowOnError>;

  /** Expects zero or one row and returns `ResultOne | null` (fails with `PGRST116` on 2+ rows). */
  maybeSingle<
    ResultOne = unknown extends Result
      ? Record<string, unknown>
      : Result extends ReadonlyArray<infer R>
        ? R
        : never
  >(): Builder<ResultOne | null, ThrowOnError>;

  /** Requests the response formatted as a CSV string. */
  csv(): Builder<string, ThrowOnError>;

  /** Requests the response formatted as GeoJSON. */
  geojson(): Builder<Record<string, unknown>, ThrowOnError>;

  /** Requests the PostgreSQL `EXPLAIN` plan for this query. */
  explain(
    options?: Readonly<TransformExplainOptions> | undefined
  ):
    | Builder<Array<Record<string, unknown>>, ThrowOnError>
    | Builder<string, ThrowOnError>;

  /** Sets `Prefer: max-affected=<rows>` on `update()`, `delete()`, or `rpc()` operations. */
  maxAffected(
    rows: number
  ): Method extends 'PATCH' | 'DELETE' | 'RPC'
    ? this
    : InvalidMethodError<'maxAffected method only available on update or delete'>;

  /** Assigns a full static TypeScript result type while preserving `TransformBuilder` methods. */
  returns<NewResult>(): TransformBuilder<
    CheckMatchingArrayTypes<Result, NewResult>,
    Method,
    ThrowOnError
  >;

  /** Configures this builder to reject with {@link FirebaseSqlError} on failure. */
  throwOnError(): TransformBuilder<Result, Method, true>;
}
