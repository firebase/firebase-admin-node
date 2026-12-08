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

import type { PostgrestFilterBuilder } from '@supabase/postgrest-js';

import type {
  BuilderExecutionTracker,
  CreateBuilderFetch,
  FirebaseSqlContext,
  MapPostgrestError,
} from './context-internal';
import { Code, FirebaseSqlError, FirebaseSqlErrorCategory } from './error';
import type { UntypedClientOptions, UntypedSchema } from './untyped-schema-internal';
import { validateHeaderName } from './headers-internal';
import type {
  Builder,
  CheckMatchingArrayTypes,
  ContainsNull,
  IsValidResultOverride,
  MergePartialResult,
  OperationFailure,
  OperationResult,
  OperationSuccess,
} from './builder';
import type {
  FilterBuilder,
  FilterOperator,
  FilterOrOptions,
  FilterTextSearchOptions,
  NarrowResultColumn,
} from './filter-builder';
import type {
  InvalidMethodError,
  TransformBuilder,
  TransformExplainOptions,
  TransformLimitOptions,
  TransformOrderOptions,
  TransformRangeOptions,
} from './transform-builder';

/** @internal */
export type AnyPostgrestFilterBuilder =
  | PostgrestFilterBuilder<any, any, any, any, any>
  | PostgrestFilterBuilder<
      UntypedClientOptions,
      UntypedSchema,
      never,
      any,
      any,
      any,
      any,
      any
    >;

/** @internal */
export class FilterBuilderImpl<T, Method = unknown>
implements FilterBuilder<T, Method, false> {
  private readonly delegate: AnyPostgrestFilterBuilder;
  private readonly context: Readonly<FirebaseSqlContext>;
  private readonly createFetch: CreateBuilderFetch;
  private readonly mapError: MapPostgrestError;
  private shouldThrowOnError = false;

  constructor(
    delegate: AnyPostgrestFilterBuilder,
    context: Readonly<FirebaseSqlContext>,
    createFetch: CreateBuilderFetch,
    mapError: MapPostgrestError
  ) {
    this.delegate = delegate;
    this.context = context;
    this.createFetch = createFetch;
    this.mapError = mapError;
  }

  throwOnError(): FilterBuilder<T, Method, true> {
    this.shouldThrowOnError = true;
    return this as unknown as FilterBuilder<T, Method, true>;
  }

  stripNulls(): this {
    void this.delegate.stripNulls();
    return this;
  }

  setHeader(name: string, value: string): this {
    const headerName = validateHeaderName(name);
    void this.delegate.setHeader(headerName, value);
    return this;
  }

  retry(enabled: boolean): this {
    void this.delegate.retry(enabled);
    return this;
  }

  returns<NewResult>(): TransformBuilder<
    CheckMatchingArrayTypes<T, NewResult>,
    Method,
    false
    > {
    void this.delegate.returns();
    return this as unknown as TransformBuilder<
      CheckMatchingArrayTypes<T, NewResult>,
      Method,
      false
    >;
  }

  overrideTypes<
    NewResult,
    Options extends {
      merge?: boolean | undefined;
    } = {
      merge: true;
    }
  >(): Builder<
    IsValidResultOverride<T, NewResult, false, false> extends true
      ? ContainsNull<T> extends true
        ? MergePartialResult<NewResult, NonNullable<T>, Options> | null
        : MergePartialResult<NewResult, T, Options>
      : CheckMatchingArrayTypes<T, NewResult>,
    false
    > {
    void this.delegate.overrideTypes();
    return this as unknown as Builder<
      IsValidResultOverride<T, NewResult, false, false> extends true
        ? ContainsNull<T> extends true
          ? MergePartialResult<NewResult, NonNullable<T>, Options> | null
          : MergePartialResult<NewResult, T, Options>
        : CheckMatchingArrayTypes<T, NewResult>,
      false
    >;
  }

  select(
    columns?: string | undefined
  ): FilterBuilder<
    Method extends 'RPC'
      ? unknown extends T
        ? T
        : T extends readonly unknown[]
          ? Array<Record<string, unknown>>
          : Record<string, unknown>
      : Array<Record<string, unknown>>,
    Method,
    false
    > {
    void this.delegate.select(columns);
    return this as unknown as FilterBuilder<
      Method extends 'RPC'
        ? unknown extends T
          ? T
          : T extends readonly unknown[]
            ? Array<Record<string, unknown>>
            : Record<string, unknown>
        : Array<Record<string, unknown>>,
      Method,
      false
    >;
  }

  order(
    column: string,
    options?: Readonly<TransformOrderOptions> | undefined
  ): this {
    void this.delegate.order(column, options);
    return this;
  }

  limit(
    rows: number,
    options?: Readonly<TransformLimitOptions> | undefined
  ): this {
    void this.delegate.limit(rows, options);
    return this;
  }

  range(
    from: number,
    to: number,
    options?: Readonly<TransformRangeOptions> | undefined
  ): this {
    void this.delegate.range(from, to, options);
    return this;
  }

  abortSignal(signal: AbortSignal): this {
    void this.delegate.abortSignal(signal);
    return this;
  }

  single<
    ResultOne = unknown extends T
      ? Record<string, unknown>
      : T extends ReadonlyArray<infer R>
        ? R
        : never
  >(): Builder<ResultOne, false> {
    void this.delegate.single();
    return this as unknown as Builder<ResultOne, false>;
  }

  maybeSingle<
    ResultOne = unknown extends T
      ? Record<string, unknown>
      : T extends ReadonlyArray<infer R>
        ? R
        : never
  >(): Builder<ResultOne | null, false> {
    void this.delegate.maybeSingle();
    return this as unknown as Builder<ResultOne | null, false>;
  }

  csv(): Builder<string, false> {
    void this.delegate.csv();
    return this as unknown as Builder<string, false>;
  }

  geojson(): Builder<Record<string, unknown>, false> {
    void this.delegate.geojson();
    return this as unknown as Builder<Record<string, unknown>, false>;
  }

  explain(
    options?: Readonly<TransformExplainOptions> | undefined
  ): Builder<Array<Record<string, unknown>>, false> | Builder<string, false> {
    void this.delegate.explain(options);
    return this as unknown as
      | Builder<Array<Record<string, unknown>>, false>
      | Builder<string, false>;
  }

  maxAffected(
    rows: number
  ): Method extends 'PATCH' | 'DELETE' | 'RPC'
    ? this
    : InvalidMethodError<'maxAffected method only available on update or delete'> {
    void this.delegate.maxAffected(rows);
    return this as unknown as Method extends 'PATCH' | 'DELETE' | 'RPC'
      ? this
      : InvalidMethodError<'maxAffected method only available on update or delete'>;
  }

  eq(column: string, value: NonNullable<unknown>): this {
    void this.delegate.eq(column, value);
    return this;
  }

  neq(column: string, value: unknown): this {
    void this.delegate.neq(column, value);
    return this;
  }

  gt(column: string, value: unknown): this {
    void this.delegate.gt(column, value);
    return this;
  }

  gte(column: string, value: unknown): this {
    void this.delegate.gte(column, value);
    return this;
  }

  lt(column: string, value: unknown): this {
    void this.delegate.lt(column, value);
    return this;
  }

  lte(column: string, value: unknown): this {
    void this.delegate.lte(column, value);
    return this;
  }

  like(column: string, pattern: string): this {
    void this.delegate.like(column, pattern);
    return this;
  }

  likeAllOf(column: string, patterns: readonly string[]): this {
    void this.delegate.likeAllOf(column, patterns);
    return this;
  }

  likeAnyOf(column: string, patterns: readonly string[]): this {
    void this.delegate.likeAnyOf(column, patterns);
    return this;
  }

  ilike(column: string, pattern: string): this {
    void this.delegate.ilike(column, pattern);
    return this;
  }

  ilikeAllOf(column: string, patterns: readonly string[]): this {
    void this.delegate.ilikeAllOf(column, patterns);
    return this;
  }

  ilikeAnyOf(column: string, patterns: readonly string[]): this {
    void this.delegate.ilikeAnyOf(column, patterns);
    return this;
  }

  regexMatch(column: string, pattern: string): this {
    void this.delegate.regexMatch(column, pattern);
    return this;
  }

  regexIMatch(column: string, pattern: string): this {
    void this.delegate.regexIMatch(column, pattern);
    return this;
  }

  is(column: string, value: boolean | null): this {
    void this.delegate.is(column, value);
    return this;
  }

  isDistinct(column: string, value: unknown): this {
    void this.delegate.isDistinct(column, value);
    return this;
  }

  in(column: string, values: readonly unknown[]): this {
    void this.delegate.in(column, values);
    return this;
  }

  notIn(column: string, values: readonly unknown[]): this {
    void this.delegate.notIn(column, values);
    return this;
  }

  contains<
    Value extends object & {
      readonly [K in keyof Value]: unknown;
    } & {
      readonly [Symbol.iterator]?: never;
    } = Record<string, unknown>
  >(column: string, value: string | readonly unknown[] | Value): this {
    void this.delegate.contains(
      column,
      value as string | readonly unknown[] | Record<string, unknown>
    );
    return this;
  }

  containedBy<
    Value extends object & {
      readonly [K in keyof Value]: unknown;
    } & {
      readonly [Symbol.iterator]?: never;
    } = Record<string, unknown>
  >(column: string, value: string | readonly unknown[] | Value): this {
    void this.delegate.containedBy(
      column,
      value as string | readonly unknown[] | Record<string, unknown>
    );
    return this;
  }

  rangeGt(column: string, range: string): this {
    void this.delegate.rangeGt(column, range);
    return this;
  }

  rangeGte(column: string, range: string): this {
    void this.delegate.rangeGte(column, range);
    return this;
  }

  rangeLt(column: string, range: string): this {
    void this.delegate.rangeLt(column, range);
    return this;
  }

  rangeLte(column: string, range: string): this {
    void this.delegate.rangeLte(column, range);
    return this;
  }

  rangeAdjacent(column: string, range: string): this {
    void this.delegate.rangeAdjacent(column, range);
    return this;
  }

  overlaps(column: string, value: string | readonly unknown[]): this {
    void this.delegate.overlaps(column, value);
    return this;
  }

  textSearch(
    column: string,
    query: string,
    options?: Readonly<FilterTextSearchOptions> | undefined
  ): this {
    void this.delegate.textSearch(column, query, options);
    return this;
  }

  match<
    Query extends object & {
      readonly [K in keyof Query]: unknown;
    } & {
      readonly [Symbol.iterator]?: never;
    } = Record<string, unknown>
  >(query: Query): this {
    void this.delegate.match(query as Record<string, unknown>);
    return this;
  }

  not<ColumnName extends string>(
    column: ColumnName,
    operator: 'is',
    value: null
  ): FilterBuilder<NarrowResultColumn<T, ColumnName>, Method, false> & this;
  not(
    column: string,
    operator: FilterOperator | (string & {}),
    value: unknown
  ): this;
  not<ColumnName extends string>(
    column: ColumnName,
    operator: FilterOperator | (string & {}),
    value: unknown
  ):
    | (FilterBuilder<NarrowResultColumn<T, ColumnName>, Method, false> & this)
    | this {
    void this.delegate.not(column, operator, value);
    return this as unknown as FilterBuilder<
      NarrowResultColumn<T, ColumnName>,
      Method,
      false
    > &
      this;
  }

  or(filters: string, options?: Readonly<FilterOrOptions> | undefined): this {
    void this.delegate.or(filters, options);
    return this;
  }

  filter(
    column: string,
    operator: `${'' | 'not.'}${FilterOperator}` | (string & {}),
    value: unknown
  ): this {
    void this.delegate.filter(column, operator, value);
    return this;
  }

  then<TResult1 = OperationResult<T>, TResult2 = never>(
    onfulfilled?:
      | ((value: OperationResult<T>) => TResult1 | PromiseLike<TResult1>)
      | null
      | undefined,
    onrejected?:
      | ((reason: unknown) => TResult2 | PromiseLike<TResult2>)
      | null
      | undefined
  ): PromiseLike<TResult1 | TResult2> {
    const result = this.execute();
    return onfulfilled || onrejected
      ? result.then(onfulfilled, onrejected)
      : (result as PromiseLike<TResult1 | TResult2>);
  }

  private fail(
    error: FirebaseSqlError,
    status: number,
    statusText: string
  ): OperationResult<T> {
    if (this.shouldThrowOnError) {
      throw error;
    }
    const failure: OperationFailure = {
      success: false,
      error,
      data: null,
      count: null,
      status,
      statusText,
    };
    return failure;
  }

  private execute(): PromiseLike<OperationResult<T>> {
    const tracker: BuilderExecutionTracker = {
      clientError: null,
      lastHttpResponse: null,
      lastCause: null,
    };
    Reflect.set(
      this.delegate,
      'fetch',
      this.createFetch(this.context, tracker)
    );
    try {
      return this.delegate.then((raw) => {
        if (this.context.resources === null) {
          return this.fail(
            new FirebaseSqlError({
              code: Code.TERMINATED,
              message: 'FirebaseSql instance has been terminated.',
              category: FirebaseSqlErrorCategory.SQL_CLIENT,
            }),
            0,
            ''
          );
        }

        if (tracker.clientError !== null) {
          return this.fail(tracker.clientError, 0, '');
        }

        if (
          !raw.success ||
          raw.error !== null ||
          raw.status < 200 ||
          raw.status >= 300
        ) {
          return this.fail(
            this.mapError(raw.error, raw.status, raw.statusText, {
              httpResponse: raw.status > 0 ? (tracker.lastHttpResponse ?? undefined) : undefined,
              cause: raw.status === 0 ? (tracker.lastCause ?? undefined) : undefined,
            }),
            raw.status,
            raw.statusText
          );
        }

        const success: OperationSuccess<T> = {
          success: true,
          error: null,
          data: raw.data as T,
          count: raw.count,
          status: raw.status,
          statusText: raw.statusText,
        };
        return success;
      });
    } finally {
      Reflect.set(this.delegate, 'fetch', undefined);
    }
  }
}
