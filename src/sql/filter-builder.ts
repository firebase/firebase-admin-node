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

import type { TransformBuilder } from './transform-builder';

/**
 * PostgREST filter operators accepted by {@link FilterBuilder.filter} and {@link FilterBuilder.not}.
 *
 * @public
 */
export type FilterOperator =
  | 'eq'
  | 'neq'
  | 'gt'
  | 'gte'
  | 'lt'
  | 'lte'
  | 'like'
  | 'ilike'
  | 'is'
  | 'isdistinct'
  | 'in'
  | 'cs'
  | 'cd'
  | 'sl'
  | 'sr'
  | 'nxl'
  | 'nxr'
  | 'adj'
  | 'ov'
  | 'fts'
  | 'plfts'
  | 'phfts'
  | 'wfts'
  | 'match'
  | 'imatch';

/**
 * Options for {@link FilterBuilder.or}.
 *
 * @public
 */
export interface FilterOrOptions {
  /**
   * Embedded relation name to apply the `OR` filter to.
   * @deprecated Use `referencedTable` instead.
   */
  foreignTable?: string | undefined;
  /** Embedded relation name to apply the `OR` filter to. */
  referencedTable?: string | undefined;
}

/**
 * Full-text search parser type for {@link FilterBuilder.textSearch}.
 *
 * @public
 */
export type FilterTextSearchType = 'plain' | 'phrase' | 'websearch';

/**
 * Options for {@link FilterBuilder.textSearch}.
 *
 * @public
 */
export interface FilterTextSearchOptions {
  /** PostgreSQL text search configuration name (for example, `'english'`). */
  config?: string | undefined;
  /** Full-text search query parsing mode. */
  type?: FilterTextSearchType | undefined;
}

/**
 * Narrows a column `Col` of result type `T` to `NonNullable` after `.not(col, 'is', null)`.
 *
 * @public
 */
export type NarrowResultColumn<T, Col extends string> =
  T extends Array<infer Item>
    ? Item extends object
      ? Col extends keyof Item
        ? Array<{
            [K in keyof Item]: K extends Col ? NonNullable<Item[K]> : Item[K];
          }>
        : T
      : T
    : T extends object
      ? Col extends keyof T
        ? {
            [K in keyof T]: K extends Col ? NonNullable<T[K]> : T[K];
          }
        : T
      : T;

/**
 * Row-filtering builder interface returned by table operations and {@link FirebaseSql.rpc}.
 *
 * @public
 */
export interface FilterBuilder<
  T,
  Method = unknown,
  ThrowOnError extends boolean = false
> extends TransformBuilder<T, Method, ThrowOnError> {
  /** Matches rows where `column` equals `value`. */
  eq(column: string, value: NonNullable<unknown>): this;
  /** Matches rows where `column` does not equal `value`. */
  neq(column: string, value: unknown): this;
  /** Matches rows where `column` is greater than `value`. */
  gt(column: string, value: unknown): this;
  /** Matches rows where `column` is greater than or equal to `value`. */
  gte(column: string, value: unknown): this;
  /** Matches rows where `column` is less than `value`. */
  lt(column: string, value: unknown): this;
  /** Matches rows where `column` is less than or equal to `value`. */
  lte(column: string, value: unknown): this;
  /** Matches rows where `column` matches `pattern` (case-sensitive `LIKE`). */
  like(column: string, pattern: string): this;
  /** Matches rows where `column` matches all `patterns` (case-sensitive `LIKE ALL`). */
  likeAllOf(column: string, patterns: readonly string[]): this;
  /** Matches rows where `column` matches any of `patterns` (case-sensitive `LIKE ANY`). */
  likeAnyOf(column: string, patterns: readonly string[]): this;
  /** Matches rows where `column` matches `pattern` (case-insensitive `ILIKE`). */
  ilike(column: string, pattern: string): this;
  /** Matches rows where `column` matches all `patterns` (case-insensitive `ILIKE ALL`). */
  ilikeAllOf(column: string, patterns: readonly string[]): this;
  /** Matches rows where `column` matches any of `patterns` (case-insensitive `ILIKE ANY`). */
  ilikeAnyOf(column: string, patterns: readonly string[]): this;
  /** Matches rows where `column` matches POSIX regular expression `pattern` (case-sensitive). */
  regexMatch(column: string, pattern: string): this;
  /** Matches rows where `column` matches POSIX regular expression `pattern` (case-insensitive). */
  regexIMatch(column: string, pattern: string): this;
  /** Matches rows where `column` `IS` `true`, `false`, or `null`. */
  is(column: string, value: boolean | null): this;
  /** Matches rows where `column` `IS DISTINCT FROM` `value`. */
  isDistinct(column: string, value: unknown): this;
  /** Matches rows where `column` is in `values`. */
  in(column: string, values: readonly unknown[]): this;
  /** Matches rows where `column` is not in `values`. */
  notIn(column: string, values: readonly unknown[]): this;
  /** Matches rows where array, range, or JSONB `column` contains `value`. */
  contains<
    Value extends object & {
      readonly [K in keyof Value]: unknown;
    } & {
      readonly [Symbol.iterator]?: never;
    } = Record<string, unknown>
  >(column: string, value: string | readonly unknown[] | Value): this;
  /** Matches rows where array, range, or JSONB `column` is contained by `value`. */
  containedBy<
    Value extends object & {
      readonly [K in keyof Value]: unknown;
    } & {
      readonly [Symbol.iterator]?: never;
    } = Record<string, unknown>
  >(column: string, value: string | readonly unknown[] | Value): this;
  /** Matches rows where range `column` is strictly right of `range`. */
  rangeGt(column: string, range: string): this;
  /** Matches rows where range `column` does not extend to the left of `range`. */
  rangeGte(column: string, range: string): this;
  /** Matches rows where range `column` is strictly left of `range`. */
  rangeLt(column: string, range: string): this;
  /** Matches rows where range `column` does not extend to the right of `range`. */
  rangeLte(column: string, range: string): this;
  /** Matches rows where range `column` is adjacent to `range`. */
  rangeAdjacent(column: string, range: string): this;
  /** Matches rows where array or range `column` overlaps `value`. */
  overlaps(column: string, value: string | readonly unknown[]): this;
  /** Matches rows using PostgreSQL full-text search on `column`. */
  textSearch(
    column: string,
    query: string,
    options?: Readonly<FilterTextSearchOptions> | undefined
  ): this;
  /** Matches rows where every key/value pair in `query` equals the corresponding column. */
  match<
    Query extends object & {
      readonly [K in keyof Query]: unknown;
    } & {
      readonly [Symbol.iterator]?: never;
    } = Record<string, unknown>
  >(query: Query): this;
  /** Negates `operator` against `column` and `value`, narrowing `NonNullable` for `'is', null`. */
  not<ColumnName extends string>(
    column: ColumnName,
    operator: 'is',
    value: null
  ): FilterBuilder<NarrowResultColumn<T, ColumnName>, Method, ThrowOnError> &
    this;
  /** Negates `operator` against `column` and `value`. */
  not(
    column: string,
    operator: FilterOperator | (string & {}),
    value: unknown
  ): this;
  /** Matches rows satisfying at least one filter in the PostgREST `OR` expression `filters`. */
  or(filters: string, options?: Readonly<FilterOrOptions> | undefined): this;
  /** Applies an arbitrary PostgREST `operator` filter to `column`. */
  filter(
    column: string,
    operator: `${'' | 'not.'}${FilterOperator}` | (string & {}),
    value: unknown
  ): this;
  /** Configures this builder to reject with {@link FirebaseSqlError} on failure. */
  throwOnError(): FilterBuilder<T, Method, true>;
}
