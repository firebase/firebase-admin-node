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

import { PostgrestClient } from '@supabase/postgrest-js';

import { App, getApp } from '../app';
import { FirebaseApp } from '../app/firebase-app';
import * as utils from '../utils/index';
import * as validator from '../utils/validator';
import type { FirebaseSqlContext } from './context-internal';
import { Code, FirebaseSqlError, FirebaseSqlErrorCategory } from './error';
import { mapPostgrestFailureToFirebaseSqlError } from './error-mapper-internal';
import type { FilterBuilder } from './filter-builder';
import { FilterBuilderImpl } from './filter-builder-impl-internal';
import { validateHeaders } from './headers-internal';
import type { QueryBuilder, QueryCountStrategy } from './query-builder';
import { QueryBuilderImpl } from './query-builder-impl-internal';
import { ServiceConfig, validateServiceConfig } from './service-config';
import { createBuilderFetch, SqlHttpClient } from './sql-transport-internal';
import type {
  UntypedClientOptions,
  UntypedDatabase,
  UntypedSchema,
} from './untyped-schema-internal';
import {
  getEmulatorHost,
  PLACEHOLDER_PROJECT_ID,
  resolvePostgrestUrl,
} from './url-internal';

/**
 * Options for calling a PostgreSQL function via {@link FirebaseSql.rpc}.
 *
 * @public
 */
export interface FirebaseSqlRpcOptions {
  /** When `true`, sends a `HEAD` request returning only headers/count (`data` is `null`). Wins over `get`. */
  head?: boolean | undefined;
  /** When `true`, sends a `GET` request with parameters in the URL (read-only functions). */
  get?: boolean | undefined;
  /** Row-count strategy to request from PostgREST. */
  count?: QueryCountStrategy | undefined;
}

type FirebaseSqlState =
  | FirebaseSqlStateMutable
  | FirebaseSqlStateImmutable
  | FirebaseSqlStateTerminated;

interface FirebaseSqlStateMutable {
  name: 'mutable';
  headers: Headers;
}

interface FirebaseSqlStateImmutable {
  name: 'immutable';
  abortController: AbortController;
  postgrestClient: PostgrestClient<
    UntypedDatabase,
    UntypedClientOptions,
    string,
    UntypedSchema
  >;
  context: FirebaseSqlContext;
}

interface FirebaseSqlStateTerminated {
  name: 'terminated';
}

/**
 * Internal per-App container that caches `FirebaseSql` instances and tears them down on `deleteApp()`.
 *
 * @internal
 */
export class SqlService {
  private readonly appInternal: FirebaseApp;
  private readonly instances: Map<string, FirebaseSql> = new Map();

  constructor(app: FirebaseApp) {
    this.appInternal = app;
  }

  getSql(serviceConfig: ServiceConfig): FirebaseSql {
    const validatedConfig = validateServiceConfig(serviceConfig);
    const emulatorHost = getEmulatorHost();
    const instanceId = getInstanceIdentifier(validatedConfig, emulatorHost);

    const existing = this.instances.get(instanceId);
    if (existing !== undefined) {
      return existing;
    }

    const instance = new FirebaseSql({
      app: this.appInternal,
      serviceConfig: validatedConfig,
      emulatorHost,
      onDelete: () => this.removeInstance(instanceId, instance),
    });
    this.instances.set(instanceId, instance);
    return instance;
  }

  private removeInstance(instanceId: string, instance: FirebaseSql): void {
    if (this.instances.get(instanceId) === instance) {
      this.instances.delete(instanceId);
    }
  }

  /**
   * Called by `FirebaseApp.delete()` when the associated app is deleted.
   */
  public delete(): Promise<void> {
    const instancesToDelete = Array.from(this.instances.values());
    this.instances.clear();
    return Promise.all(instancesToDelete.map((instance) => instance.deleteInternal())).then(() => undefined);
  }

  get app(): App {
    return this.appInternal;
  }
}

/**
 * Firebase SQL Admin client bound to an {@link App} and {@link ServiceConfig}.
 *
 * @public
 */
export class FirebaseSql {
  /**
   * The Admin {@link App} this client is bound to.
   */
  public readonly app: App;

  /**
   * The configured PostgreSQL schema name, or `undefined` to use the server's default schema.
   */
  public readonly schemaName: string | undefined;

  private readonly firebaseApp: FirebaseApp;
  private readonly serviceConfig: ServiceConfig;
  private readonly emulatorHost: string | undefined;
  private readonly onDelete: () => void;
  private state: FirebaseSqlState;
  private cachedProjectId: string | undefined;
  private inFlightProjectId: Promise<string> | undefined;

  /**
   * Should only be called internally by {@link getSql}.
   * @internal
   */
  constructor(parameters: {
    app: FirebaseApp;
    serviceConfig: ServiceConfig;
    emulatorHost?: string;
    onDelete: () => void;
  }) {
    this.app = parameters.app;
    this.firebaseApp = parameters.app;
    this.serviceConfig = parameters.serviceConfig;
    this.schemaName = parameters.serviceConfig.schemaName;
    this.emulatorHost = parameters.emulatorHost;
    this.onDelete = parameters.onDelete;
    this.state = {
      name: 'mutable',
      headers: new Headers(),
    };
  }

  /**
   * Whether {@link FirebaseSql.setHeaders} can still modify this client (`true` until the first
   * call to {@link FirebaseSql.from} or {@link FirebaseSql.rpc}, or until terminated via
   * {@link terminate} or `deleteApp()`).
   */
  public get isMutable(): boolean {
    return this.state.name === 'mutable';
  }

  /**
   * Resolves and returns the PostgREST base URL for this client.
   *
   * @remarks
   * Resolves the project ID lazily via the Admin app options, credentials, environment, or GCP
   * metadata service, and caches the resolved project ID on success. Remains callable after
   * {@link terminate} while the bound {@link App} has not been deleted.
   *
   * @returns A Promise that resolves to the PostgREST base URL string.
   * @throws {@link FirebaseSqlError} (`'invalid-argument'`, category `'sql-client'`) if the project
   *   ID cannot be determined.
   */
  public getRestUrl(): Promise<string> {
    return this.resolveProjectId().then((projectId) =>
      resolvePostgrestUrl(this.serviceConfig, projectId, this.emulatorHost)
    );
  }

  /**
   * Sets custom HTTP headers included on every outgoing request from this client, replacing any
   * headers from earlier calls. Must be called while {@link FirebaseSql.isMutable} is `true`.
   *
   * @param headers - Custom headers as a plain object, `[name, value]` tuple array, or `Headers`.
   * @throws `TypeError` if `headers` is malformed or contains invalid HTTP header names/values.
   * @throws {@link FirebaseSqlError} (`'reserved-header'`) if any header name is reserved.
   * @throws {@link FirebaseSqlError} (`'already-initialized'`) if `isMutable` is `false`.
   * @throws {@link FirebaseSqlError} (`'terminated'`) if this client has been terminated.
   */
  public setHeaders(
    headers: Record<string, string> | [string, string][] | Headers
  ): void {
    const headersCopy = new Headers(headers);
    validateHeaders(headersCopy);

    if (this.state.name === 'immutable') {
      throw new FirebaseSqlError({
        code: Code.ALREADY_INITIALIZED,
        message:
          'The Firebase SQL client is no longer mutable; ' +
          'therefore, the headers may not be changed.',
        category: FirebaseSqlErrorCategory.SQL_CLIENT,
      });
    }
    if (this.state.name === 'terminated') {
      throw new FirebaseSqlError({
        code: Code.TERMINATED,
        message:
          'The Firebase SQL client has been terminated; ' +
          'therefore, the headers may not be changed.',
        category: FirebaseSqlErrorCategory.SQL_CLIENT,
      });
    }

    this.state.headers = headersCopy;
  }

  /**
   * Creates a reusable {@link QueryBuilder} scoped to a PostgreSQL table, view, or materialized view.
   *
   * @param table - Non-empty PostgreSQL table or view name.
   * @returns A {@link QueryBuilder} for starting SQL operations on `table`.
   * @throws {@link FirebaseSqlError} (`'terminated'`) if this client has been terminated.
   * @throws {@link FirebaseSqlError} (`'invalid-argument'`) if `table` is blank, `'.'`, or `'..'`.
   */
  public from(table: string): QueryBuilder {
    this.assertNotTerminated();
    const encodedTable = this.encodeTableName(table);
    const { context, postgrestClient } = this.ensureImmutableStateOrThrow();
    const postgrestQueryBuilder = postgrestClient.from(encodedTable);
    return new QueryBuilderImpl(
      postgrestQueryBuilder,
      context,
      createBuilderFetch,
      mapPostgrestFailureToFirebaseSqlError
    );
  }

  /**
   * Creates a lazy {@link FilterBuilder} that invokes a PostgreSQL stored function (`RPC`).
   *
   * @param fn - Non-empty PostgreSQL function name.
   * @param params - Optional named function arguments object.
   * @param options - Optional HTTP verb and count configuration.
   * @returns A lazy {@link FilterBuilder} for the RPC invocation.
   * @throws {@link FirebaseSqlError} (`'terminated'`) if this client has been terminated.
   * @throws {@link FirebaseSqlError} (`'invalid-argument'`) if `fn` is blank, `'.'`, or `'..'`.
   */
  public rpc<
    Args extends object & {
      readonly [K in keyof Args]: unknown;
    } & {
      readonly [Symbol.iterator]?: never;
    } = Record<string, unknown>
  >(
    fn: string,
    params?: Args | undefined,
    options?: Readonly<FirebaseSqlRpcOptions> | undefined
  ): FilterBuilder<unknown, 'RPC'> {
    this.assertNotTerminated();
    const encodedFn = this.encodeFunctionName(fn);
    const { context, postgrestClient } = this.ensureImmutableStateOrThrow();
    const postgrestFilterBuilder = postgrestClient.rpc(
      encodedFn,
      params as Record<string, unknown> | undefined,
      options
    );
    return new FilterBuilderImpl<unknown, 'RPC'>(
      postgrestFilterBuilder,
      context,
      createBuilderFetch,
      mapPostgrestFailureToFirebaseSqlError
    );
  }

  /**
   * Terminates this instance, aborts in-flight requests, and removes it from the app's cache.
   * @internal
   */
  public deleteInternal(): Promise<void> {
    if (this.state.name === 'terminated') {
      return Promise.resolve();
    }
    if (this.state.name === 'mutable') {
      this.state = { name: 'terminated' };
      this.onDelete();
      return Promise.resolve();
    }

    const { context, abortController } = this.state;
    this.state = { name: 'terminated' };
    context.resources = null;

    abortController.abort(
      new FirebaseSqlError({
        code: Code.TERMINATED,
        message: 'The Firebase SQL client has been terminated.',
        category: FirebaseSqlErrorCategory.SQL_CLIENT,
      })
    );
    this.onDelete();
    return Promise.resolve();
  }

  private resolveProjectId(): Promise<string> {
    if (this.cachedProjectId !== undefined) {
      return Promise.resolve(this.cachedProjectId);
    }
    if (this.inFlightProjectId !== undefined) {
      return this.inFlightProjectId;
    }

    const pending = Promise.resolve()
      .then(() => utils.findProjectId(this.app))
      .then((projectId) => {
        if (!validator.isNonEmptyString(projectId)) {
          throw new FirebaseSqlError({
            code: Code.INVALID_ARGUMENT,
            message:
              'Failed to determine project ID. Initialize the SDK with service account ' +
              'credentials or set project ID as an app option. Alternatively, set the ' +
              'GOOGLE_CLOUD_PROJECT environment variable.',
            category: FirebaseSqlErrorCategory.SQL_CLIENT,
          });
        }
        this.cachedProjectId = projectId;
        return projectId;
      })
      .finally(() => {
        if (this.inFlightProjectId === pending) {
          this.inFlightProjectId = undefined;
        }
      });

    this.inFlightProjectId = pending;
    return pending;
  }

  private assertNotTerminated(): void {
    if (this.state.name === 'terminated') {
      this.throwTerminatedError();
    }
  }

  private throwTerminatedError(): never {
    throw new FirebaseSqlError({
      code: Code.TERMINATED,
      message: 'The Firebase SQL client has been terminated.',
      category: FirebaseSqlErrorCategory.SQL_CLIENT,
    });
  }

  private ensureImmutableStateOrThrow(): FirebaseSqlStateImmutable {
    if (this.state.name === 'terminated') {
      this.throwTerminatedError();
    }
    if (this.state.name === 'immutable') {
      return this.state;
    }

    const { headers } = this.state;
    const placeholderBaseUrl = resolvePostgrestUrl(
      this.serviceConfig,
      PLACEHOLDER_PROJECT_ID,
      this.emulatorHost
    );

    const postgrestClient = new PostgrestClient<
      UntypedDatabase,
      UntypedClientOptions,
      string,
      UntypedSchema
    >(placeholderBaseUrl, {
      headers,
      schema: this.schemaName,
    });

    const abortController = new AbortController();
    const httpClient = new SqlHttpClient(this.firebaseApp, this.emulatorHost);
    const context: FirebaseSqlContext = {
      resources: {
        httpClient,
        placeholderBaseUrl,
        resolveRestUrl: () => this.getRestUrl(),
      },
      abortSignal: abortController.signal,
    };

    this.state = {
      name: 'immutable',
      abortController,
      postgrestClient,
      context,
    };
    return this.state;
  }

  private encodePathSegment(segment: string): string {
    if (segment === '.' || segment === '..') {
      throw new FirebaseSqlError({
        code: Code.INVALID_ARGUMENT,
        message: `Invalid resource name "${segment}".`,
        category: FirebaseSqlErrorCategory.SQL_CLIENT,
      });
    }
    if (typeof segment !== 'string' || segment.length === 0) {
      return segment;
    }
    return encodeURIComponent(segment);
  }

  private encodeTableName(table: string): string {
    if (!table || typeof table !== 'string' || table.trim() === '') {
      throw new FirebaseSqlError({
        code: Code.INVALID_ARGUMENT,
        message: 'Invalid relation name: relation must be a non-empty string.',
        category: FirebaseSqlErrorCategory.SQL_CLIENT,
      });
    }
    return this.encodePathSegment(table);
  }

  private encodeFunctionName(fn: string): string {
    if (!fn || typeof fn !== 'string' || fn.trim() === '') {
      throw new FirebaseSqlError({
        code: Code.INVALID_ARGUMENT,
        message: 'Invalid function name: function name must be a non-empty string.',
        category: FirebaseSqlErrorCategory.SQL_CLIENT,
      });
    }
    return this.encodePathSegment(fn);
  }
}

/**
 * Returns the {@link FirebaseSql} client instance for the given service configuration and
 * optional Admin {@link App} (defaults to the default app).
 *
 * @param serviceConfig - Service connection configuration (`serviceId`, `location`, optional `schemaName`).
 * @param app - Optional Admin {@link App}; defaults to `getApp()` when omitted.
 * @returns The cached or newly created {@link FirebaseSql} client instance.
 * @throws {@link FirebaseSqlError} (`'invalid-argument'`) if `serviceConfig` or `app` is invalid.
 *
 * @public
 */
export function getSql(serviceConfig: ServiceConfig, app?: App): FirebaseSql {
  if (typeof app === 'undefined') {
    app = getApp();
  } else if (!validator.isNonNullObject(app) || !('options' in app)) {
    throw new FirebaseSqlError({
      code: Code.INVALID_ARGUMENT,
      message: 'Second argument passed to getSql() must be a valid Firebase app instance.',
      category: FirebaseSqlErrorCategory.SQL_CLIENT,
    });
  }

  const firebaseApp: FirebaseApp = app as FirebaseApp;
  const sqlService = firebaseApp.getOrInitService('sql', (a) => new SqlService(a));
  return sqlService.getSql(serviceConfig);
}

/**
 * Terminates a {@link FirebaseSql} client, aborts any in-flight HTTP requests, and removes
 * the instance from its {@link App} cache so a subsequent {@link getSql} call creates a fresh
 * mutable instance.
 *
 * @param sql - The {@link FirebaseSql} client instance to terminate.
 * @returns A Promise that resolves once termination is complete.
 *
 * @public
 */
export function terminate(sql: FirebaseSql): Promise<void> {
  return sql.deleteInternal();
}

function getInstanceIdentifier(
  serviceConfig: ServiceConfig,
  emulatorHost?: string
): string {
  return JSON.stringify({
    serviceId: serviceConfig.serviceId,
    location: serviceConfig.location,
    schemaName: serviceConfig.schemaName,
    emulatorHost: emulatorHost || undefined,
  });
}
