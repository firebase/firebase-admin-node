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

import type { FilterBuilder } from './filter-builder';

/**
 * Row-count estimation strategy passed in the PostgREST `Prefer: count=...` header.
 *
 * @public
 */
export type QueryCountStrategy =
  | 'exact'
  | 'planned'
  | 'estimated'
  | (string & {});

/**
 * Options for {@link QueryBuilder.select}.
 *
 * @public
 */
export interface QuerySelectOptions {
  /** When `true`, sends a `HEAD` request returning only headers/count (`data` is `null`). */
  head?: boolean | undefined;
  /** Row-count strategy to request from PostgREST. */
  count?: QueryCountStrategy | undefined;
}

/**
 * Options for {@link QueryBuilder.insert}.
 *
 * @public
 */
export interface QueryInsertOptions {
  /** Row-count strategy to request from PostgREST. */
  count?: QueryCountStrategy | undefined;
  /** When `false`, sets `Prefer: missing=default` so omitted columns use database defaults. */
  defaultToNull?: boolean | undefined;
}

/**
 * Options for {@link QueryBuilder.upsert}.
 *
 * @public
 */
export interface QueryUpsertOptions {
  /** Comma-separated conflict target column(s) for `ON CONFLICT`. */
  onConflict?: string | undefined;
  /** When `true`, ignores conflicting rows instead of merging them. */
  ignoreDuplicates?: boolean | undefined;
  /** Row-count strategy to request from PostgREST. */
  count?: QueryCountStrategy | undefined;
  /** When `false`, sets `Prefer: missing=default` so omitted columns use database defaults. */
  defaultToNull?: boolean | undefined;
}

/**
 * Options for {@link QueryBuilder.update}.
 *
 * @public
 */
export interface QueryUpdateOptions {
  /** Row-count strategy to request from PostgREST. */
  count?: QueryCountStrategy | undefined;
}

/**
 * Options for {@link QueryBuilder.delete}.
 *
 * @public
 */
export interface QueryDeleteOptions {
  /** Row-count strategy to request from PostgREST. */
  count?: QueryCountStrategy | undefined;
}

/**
 * Type constraint disallowing iterable values (such as arrays, Sets, or Maps) where a plain
 * row record is expected.
 *
 * @public
 */
export type NonIterable<T> = T & {
  readonly [Symbol.iterator]?: never;
};

/**
 * Table-scoped SQL verb selector returned by {@link FirebaseSql.from}.
 *
 * @public
 */
export interface QueryBuilder {
  /** Starts a `SELECT` query (or `HEAD` count query when `options.head` is `true`). */
  select(
    columns?: string | undefined,
    options?: Readonly<QuerySelectOptions> | undefined
  ): FilterBuilder<Array<Record<string, unknown>>, 'GET'>;

  /** Starts an `INSERT` mutation for one or more rows. */
  insert<
    Row extends NonIterable<
      object & {
        readonly [K in keyof Row]: unknown;
      }
    > = Record<string, unknown>
  >(
    values: Row | readonly Row[],
    options?: Readonly<QueryInsertOptions> | undefined
  ): FilterBuilder<null, 'POST'>;

  /** Starts an `UPSERT` (`INSERT ... ON CONFLICT`) mutation for one or more rows. */
  upsert<
    Row extends NonIterable<
      object & {
        readonly [K in keyof Row]: unknown;
      }
    > = Record<string, unknown>
  >(
    values: Row | readonly Row[],
    options?: Readonly<QueryUpsertOptions> | undefined
  ): FilterBuilder<null, 'POST'>;

  /** Starts an `UPDATE` mutation. Chain filter methods to target specific rows. */
  update<
    Row extends NonIterable<
      object & {
        readonly [K in keyof Row]: unknown;
      }
    > = Record<string, unknown>
  >(
    values: Row,
    options?: Readonly<QueryUpdateOptions> | undefined
  ): FilterBuilder<null, 'PATCH'>;

  /** Starts a `DELETE` mutation. Chain filter methods to target specific rows. */
  delete(
    options?: Readonly<QueryDeleteOptions> | undefined
  ): FilterBuilder<null, 'DELETE'>;
}
