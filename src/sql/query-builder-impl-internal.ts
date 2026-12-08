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

import type { PostgrestQueryBuilder } from '@supabase/postgrest-js';

import type {
  CreateBuilderFetch,
  FirebaseSqlContext,
  MapPostgrestError,
} from './context-internal';
import type {
  UntypedClientOptions,
  UntypedSchema,
  UntypedTable,
} from './untyped-schema-internal';
import type { FilterBuilder } from './filter-builder';
import type {
  NonIterable,
  QueryBuilder,
  QueryDeleteOptions,
  QueryInsertOptions,
  QuerySelectOptions,
  QueryUpdateOptions,
  QueryUpsertOptions,
} from './query-builder';
import {
  type AnyPostgrestFilterBuilder,
  FilterBuilderImpl,
} from './filter-builder-impl-internal';

/** @internal */
export class QueryBuilderImpl implements QueryBuilder {
  private readonly delegate: PostgrestQueryBuilder<
    UntypedClientOptions,
    UntypedSchema,
    UntypedTable
  >;
  private readonly context: Readonly<FirebaseSqlContext>;
  private readonly createFetch: CreateBuilderFetch;
  private readonly mapError: MapPostgrestError;

  constructor(
    delegate: PostgrestQueryBuilder<
      UntypedClientOptions,
      UntypedSchema,
      UntypedTable
    >,
    context: Readonly<FirebaseSqlContext>,
    createFetch: CreateBuilderFetch,
    mapError: MapPostgrestError
  ) {
    this.delegate = delegate;
    this.context = context;
    this.createFetch = createFetch;
    this.mapError = mapError;
  }

  private wrap<T, Method>(
    delegate: AnyPostgrestFilterBuilder
  ): FilterBuilder<T, Method> {
    return new FilterBuilderImpl<T, Method>(
      delegate,
      this.context,
      this.createFetch,
      this.mapError
    );
  }

  select(
    columns?: string | undefined,
    options?: Readonly<QuerySelectOptions> | undefined
  ): FilterBuilder<Array<Record<string, unknown>>, 'GET'> {
    return this.wrap(this.delegate.select(columns, options));
  }

  insert<
    Row extends NonIterable<
      object & {
        readonly [K in keyof Row]: unknown;
      }
    > = Record<string, unknown>
  >(
    values: Row | readonly Row[],
    options?: Readonly<QueryInsertOptions> | undefined
  ): FilterBuilder<null, 'POST'> {
    return this.wrap(
      this.delegate.insert(
        values as Record<string, unknown> | Array<Record<string, unknown>>,
        options
      )
    );
  }

  upsert<
    Row extends NonIterable<
      object & {
        readonly [K in keyof Row]: unknown;
      }
    > = Record<string, unknown>
  >(
    values: Row | readonly Row[],
    options?: Readonly<QueryUpsertOptions> | undefined
  ): FilterBuilder<null, 'POST'> {
    return this.wrap(
      this.delegate.upsert(
        values as Record<string, unknown> | Array<Record<string, unknown>>,
        options
      )
    );
  }

  update<
    Row extends NonIterable<
      object & {
        readonly [K in keyof Row]: unknown;
      }
    > = Record<string, unknown>
  >(
    values: Row,
    options?: Readonly<QueryUpdateOptions> | undefined
  ): FilterBuilder<null, 'PATCH'> {
    return this.wrap(
      this.delegate.update(values as Record<string, unknown>, options)
    );
  }

  delete(
    options?: Readonly<QueryDeleteOptions> | undefined
  ): FilterBuilder<null, 'DELETE'> {
    return this.wrap(this.delegate.delete(options));
  }
}
