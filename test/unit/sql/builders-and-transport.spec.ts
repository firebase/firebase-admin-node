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

'use strict';

import * as http from 'http';
import * as https from 'https';
import * as chai from 'chai';
import 'chai/register-should';
import * as nock from 'nock';
import * as sinon from 'sinon';
import sinonChai from 'sinon-chai';
import chaiAsPromised from 'chai-as-promised';

import * as mocks from '../../resources/mocks';
import { FirebaseApp } from '../../../src/app/firebase-app';
import { FirebaseError } from '../../../src/utils/error';
import * as utils from '../../../src/utils/index';
import {
  Code,
  FirebaseSqlError,
  FirebaseSqlErrorCategory,
  getSql,
  ServiceConfig,
} from '../../../src/sql/index';

chai.should();
chai.use(sinonChai);
chai.use(chaiAsPromised);

const expect = chai.expect;

const PROD_ORIGIN = 'https://firebasedataconnect.googleapis.com';
const BASE_PATH = '/v1/projects/project_id/locations/us-central1/services/todo-service/postgrest';

describe('Firebase SQL Builders and Transport Bridge', () => {
  const baseConfig: ServiceConfig = {
    serviceId: 'todo-service',
    location: 'us-central1',
  };

  let mockApp: FirebaseApp;
  let mockCredentialApp: FirebaseApp;
  let getTokenStub: sinon.SinonStub;
  let savedEmulatorHost: string | undefined;
  let savedQuotaProject: string | undefined;
  let savedGcpProject: string | undefined;
  let savedGcloudProject: string | undefined;

  beforeEach(() => {
    savedEmulatorHost = process.env.FIREBASE_SQL_EMULATOR_HOST;
    savedQuotaProject = process.env.GOOGLE_CLOUD_QUOTA_PROJECT;
    savedGcpProject = process.env.GOOGLE_CLOUD_PROJECT;
    savedGcloudProject = process.env.GCLOUD_PROJECT;
    delete process.env.FIREBASE_SQL_EMULATOR_HOST;
    delete process.env.GOOGLE_CLOUD_QUOTA_PROJECT;
    delete process.env.GOOGLE_CLOUD_PROJECT;
    delete process.env.GCLOUD_PROJECT;

    mockApp = mocks.app() as FirebaseApp;
    mockCredentialApp = mocks.mockCredentialApp() as FirebaseApp;
    getTokenStub = sinon.stub(mockApp.INTERNAL, 'getToken').resolves({
      accessToken: 'admin-oauth-token',
      expirationTime: Date.now() + 3600_000,
    });
  });

  afterEach(() => {
    sinon.restore();
    nock.cleanAll();
    if (savedEmulatorHost === undefined) {
      delete process.env.FIREBASE_SQL_EMULATOR_HOST;
    } else {
      process.env.FIREBASE_SQL_EMULATOR_HOST = savedEmulatorHost;
    }
    if (savedQuotaProject === undefined) {
      delete process.env.GOOGLE_CLOUD_QUOTA_PROJECT;
    } else {
      process.env.GOOGLE_CLOUD_QUOTA_PROJECT = savedQuotaProject;
    }
    if (savedGcpProject === undefined) {
      delete process.env.GOOGLE_CLOUD_PROJECT;
    } else {
      process.env.GOOGLE_CLOUD_PROJECT = savedGcpProject;
    }
    if (savedGcloudProject === undefined) {
      delete process.env.GCLOUD_PROJECT;
    } else {
      process.env.GCLOUD_PROJECT = savedGcloudProject;
    }
  });

  describe('wire headers, credentials, proxy, and emulator', () => {
    it('should send Authorization, Admin telemetry headers, custom headers, and per-request overrides', async () => {
      process.env.GOOGLE_CLOUD_QUOTA_PROJECT = 'quota-proj';
      let capturedHeaders: Record<string, string | string[] | undefined> = {};

      const scope = nock(PROD_ORIGIN)
        .get(`${BASE_PATH}/todos`)
        .query({ select: 'id,title', completed: 'eq.false' })
        .reply(function () {
          capturedHeaders = this.req.headers;
          return [200, [{ id: 1, title: 'Ship SQL' }], { 'content-type': 'application/json' }];
        });

      const sql = getSql(baseConfig, mockApp);
      sql.setHeaders({
        'X-Request-Source': 'nightly-job',
        'X-Override-Me': 'from-client',
      });

      const res = await sql
        .from('todos')
        .select('id,title')
        .eq('completed', false)
        .setHeader('X-Override-Me', 'from-query')
        .returns<Array<{ id: number; title: string }>>();

      scope.done();
      expect(res.success).to.be.true;
      if (res.success) {
        expect(res.data).to.deep.equal([{ id: 1, title: 'Ship SQL' }]);
        expect(res.status).to.equal(200);
        expect(res.statusText).to.equal('OK');
        expect(res.error).to.be.null;
      }

      expect(capturedHeaders['authorization']).to.equal('Bearer admin-oauth-token');
      expect(capturedHeaders['x-goog-api-client']).to.equal(utils.getMetricsHeader());
      expect(capturedHeaders['x-client-version']).to.equal(`Node/Admin/${utils.getSdkVersion()}`);
      expect(capturedHeaders['x-goog-user-project']).to.equal('quota-proj');
      expect(capturedHeaders['x-request-source']).to.equal('nightly-job');
      expect(capturedHeaders['x-override-me']).to.equal('from-query');
      expect(capturedHeaders).to.not.have.property('x-firebase-gmpid');
      expect(capturedHeaders).to.not.have.property('x-firebase-auth-token');
      expect(capturedHeaders).to.not.have.property('x-firebase-appcheck');
    });

    it('should reject reserved headers in Builder.setHeader() including x-goog-user-project', () => {
      const sql = getSql(baseConfig, mockApp);
      const builder = sql.from('todos').select();
      expect(() => builder.setHeader('Authorization', 'Bearer bad'))
        .to.throw(FirebaseSqlError)
        .and.have.property('code', Code.RESERVED_HEADER);
      expect(() => builder.setHeader('x-goog-user-project', 'other'))
        .to.throw(FirebaseSqlError)
        .and.have.property('code', Code.RESERVED_HEADER);
      expect(() => builder.setHeader('Accept-Profile', 'other'))
        .to.throw(FirebaseSqlError)
        .and.have.property('code', Code.RESERVED_HEADER);
    });

    it('should use emulator host and fake owner token when FIREBASE_SQL_EMULATOR_HOST is set', async () => {
      process.env.FIREBASE_SQL_EMULATOR_HOST = '127.0.0.1:9399';
      let capturedAuth: string | string[] | undefined;

      const scope = nock('http://127.0.0.1:9399')
        .get(`${BASE_PATH}/todos`)
        .query({ select: '*' })
        .reply(function () {
          capturedAuth = this.req.headers['authorization'];
          return [200, [{ id: 42 }], { 'content-type': 'application/json' }];
        });

      const sql = getSql(baseConfig, mockApp);
      const res = await sql.from('todos').select('*');
      scope.done();

      expect(res.success).to.be.true;
      expect(capturedAuth).to.equal('Bearer owner');
      expect(getTokenStub).to.not.have.been.called;
    });

    it('should forward AppOptions.httpAgent to Node https.request', async () => {
      const agent = new https.Agent();
      const proxyApp = mocks.appWithOptions({
        ...mocks.appOptions,
        httpAgent: agent,
      }) as FirebaseApp;
      sinon.stub(proxyApp.INTERNAL, 'getToken').resolves({
        accessToken: 'proxy-token',
        expirationTime: Date.now() + 3600_000,
      });

      const requestSpy = sinon.spy(https, 'request');
      const scope = nock(PROD_ORIGIN)
        .get(`${BASE_PATH}/todos`)
        .query({ select: '*' })
        .reply(200, [], { 'content-type': 'application/json' });

      const sql = getSql(baseConfig, proxyApp);
      const res = await sql.from('todos').select('*');
      scope.done();

      expect(res.success).to.be.true;
      expect(requestSpy).to.have.been.calledOnce;
      const requestOptions = requestSpy.firstCall.args[0] as http.RequestOptions;
      expect(requestOptions.agent).to.equal(agent);
    });

    it('should send Accept-Profile for reads and Content-Profile for writes when schemaName is set', async () => {
      let readHeaders: Record<string, string | string[] | undefined> = {};
      let writeHeaders: Record<string, string | string[] | undefined> = {};

      const readScope = nock(PROD_ORIGIN)
        .get(`${BASE_PATH}/events`)
        .query({ select: '*' })
        .reply(function () {
          readHeaders = this.req.headers;
          return [200, [], { 'content-type': 'application/json' }];
        });

      const writeScope = nock(PROD_ORIGIN)
        .post(`${BASE_PATH}/events`, { title: 'Launch' })
        .reply(function () {
          writeHeaders = this.req.headers;
          return [201, '', {}];
        });

      const sql = getSql({ ...baseConfig, schemaName: 'analytics' }, mockApp);
      const readRes = await sql.from('events').select('*');
      const writeRes = await sql.from('events').insert({ title: 'Launch' });

      readScope.done();
      writeScope.done();
      expect(readRes.success).to.be.true;
      expect(writeRes.success).to.be.true;
      expect(readHeaders['accept-profile']).to.equal('analytics');
      expect(writeHeaders['content-profile']).to.equal('analytics');
    });
  });

  describe('SQL verbs, filters, transforms, and RPC', () => {
    it('should omit rollback() from the builder surface', () => {
      const sql = getSql(baseConfig, mockApp);
      const builder = sql.from('todos').insert({ title: 'test' });
      expect('rollback' in builder).to.be.false;
    });

    it('should handle insert (201/204), update, upsert, delete, and HEAD count queries', async () => {
      const sql = getSql(baseConfig, mockApp);

      const insertScope = nock(PROD_ORIGIN)
        .post(`${BASE_PATH}/todos`, { title: 'New' })
        .reply(204);
      const insertRes = await sql.from('todos').insert({ title: 'New' });
      insertScope.done();
      expect(insertRes.success).to.be.true;
      if (insertRes.success) {
        expect(insertRes.data).to.be.null;
        expect(insertRes.status).to.equal(204);
      }

      const upsertScope = nock(PROD_ORIGIN)
        .post(`${BASE_PATH}/todos`, { id: 1, title: 'Updated' })
        .query({ on_conflict: 'id', select: 'id,title' })
        .reply(201, { id: 1, title: 'Updated' }, { 'content-type': 'application/json' });
      const upsertRes = await sql
        .from('todos')
        .upsert({ id: 1, title: 'Updated' }, { onConflict: 'id' })
        .select('id,title')
        .single<{ id: number; title: string }>();
      upsertScope.done();
      expect(upsertRes.success).to.be.true;
      if (upsertRes.success) {
        expect(upsertRes.data).to.deep.equal({ id: 1, title: 'Updated' });
      }

      const updateScope = nock(PROD_ORIGIN)
        .patch(`${BASE_PATH}/todos`, { completed: true })
        .query({ id: 'eq.1' })
        .matchHeader('prefer', /max-affected=1/)
        .reply(204);
      const updateRes = await sql.from('todos').update({ completed: true }).eq('id', 1).maxAffected(1);
      updateScope.done();
      expect(updateRes.success).to.be.true;

      const deleteScope = nock(PROD_ORIGIN)
        .delete(`${BASE_PATH}/todos`)
        .query({ id: 'eq.1' })
        .reply(204);
      const deleteRes = await sql.from('todos').delete().eq('id', 1);
      deleteScope.done();
      expect(deleteRes.success).to.be.true;

      const headScope = nock(PROD_ORIGIN)
        .head(`${BASE_PATH}/todos`)
        .query({ select: '*' })
        .reply(200, undefined, { 'content-range': '0-0/17' });
      const headRes = await sql.from('todos').select('*', { head: true, count: 'exact' });
      headScope.done();
      expect(headRes.success).to.be.true;
      if (headRes.success) {
        expect(headRes.data).to.be.null;
        expect(headRes.count).to.equal(17);
      }
    });

    it('should support PostgREST filters, transforms, csv, and rpc (POST and GET)', async () => {
      const sql = getSql(baseConfig, mockApp);

      const queryScope = nock(PROD_ORIGIN)
        .get(`${BASE_PATH}/events`)
        .query((q) =>
          q.status === 'neq.archived' &&
          q.price === 'gte.10' &&
          q.city === 'ilike.%NYC%' &&
          q.order === 'created_at.desc' &&
          q.limit === '5'
        )
        .reply(200, 'id,title\n1,Conf', { 'content-type': 'text/csv' });

      const csvRes = await sql
        .from('events')
        .select('id,title')
        .neq('status', 'archived')
        .gte('price', 10)
        .ilike('city', '%NYC%')
        .order('created_at', { ascending: false })
        .limit(5)
        .csv();
      queryScope.done();
      expect(csvRes.success).to.be.true;
      if (csvRes.success) {
        expect(csvRes.data).to.equal('id,title\n1,Conf');
      }

      const rpcPostScope = nock(PROD_ORIGIN)
        .post(`${BASE_PATH}/rpc/count_open_todos`, { owner_id: 'u_1' })
        .reply(200, '5', { 'content-type': 'application/json' });
      const rpcPostRes = await sql.rpc('count_open_todos', { owner_id: 'u_1' }).returns<number>();
      rpcPostScope.done();
      expect(rpcPostRes.success).to.be.true;
      if (rpcPostRes.success) {
        expect(rpcPostRes.data).to.equal(5);
      }

      const rpcGetScope = nock(PROD_ORIGIN)
        .get(`${BASE_PATH}/rpc/count_open_todos`)
        .query({ owner_id: 'u_1' })
        .reply(200, '5', { 'content-type': 'application/json' });
      const rpcGetRes = await sql
        .rpc('count_open_todos', { owner_id: 'u_1' }, { get: true })
        .returns<number>();
      rpcGetScope.done();
      expect(rpcGetRes.success).to.be.true;
    });

    it('should percent-encode special characters in table and RPC names', async () => {
      const sql = getSql(baseConfig, mockApp);

      const tableScope = nock(PROD_ORIGIN)
        .get(`${BASE_PATH}/my%2Ftable%3Fx`)
        .query({ select: '*' })
        .reply(200, [], { 'content-type': 'application/json' });
      const tableRes = await sql.from('my/table?x').select('*');
      tableScope.done();
      expect(tableRes.success).to.be.true;

      const rpcScope = nock(PROD_ORIGIN)
        .post(`${BASE_PATH}/rpc/my%2Ffn%231`, {})
        .reply(204);
      const rpcRes = await sql.rpc('my/fn#1');
      rpcScope.done();
      expect(rpcRes.success).to.be.true;
    });
  });

  describe('error handling, retries, abortSignal, and lazy projectId failure', () => {
    it('should map PostgREST errors with httpResponse and throw with throwOnError()', async () => {
      const sql = getSql(baseConfig, mockApp);
      const pgBody = {
        code: '23505',
        message: 'duplicate key value violates unique constraint',
        details: 'Key (email)=(a@example.com) already exists.',
        hint: null,
      };

      const scope1 = nock(PROD_ORIGIN)
        .post(`${BASE_PATH}/users`, { email: 'a@example.com' })
        .reply(409, pgBody, { 'content-type': 'application/json' });

      const res = await sql.from('users').insert({ email: 'a@example.com' });
      scope1.done();
      expect(res.success).to.be.false;
      if (!res.success) {
        expect(res.status).to.equal(409);
        expect(res.error).to.be.instanceOf(FirebaseSqlError);
        expect(res.error).to.be.instanceOf(FirebaseError);
        expect(res.error.code).to.equal('23505');
        expect(res.error.category).to.equal(FirebaseSqlErrorCategory.SQL_POSTGREST);
        expect(res.error.httpResponse?.status).to.equal(409);
        expect(res.error.toJSON()).to.not.have.property('httpResponse');
      }

      const scope2 = nock(PROD_ORIGIN)
        .post(`${BASE_PATH}/users`, { email: 'a@example.com' })
        .reply(409, pgBody, { 'content-type': 'application/json' });

      await sql
        .from('users')
        .insert({ email: 'a@example.com' })
        .throwOnError()
        .should.eventually.be.rejectedWith(FirebaseSqlError)
        .and.satisfy((err: FirebaseSqlError) =>
          err instanceof FirebaseError && err.code === '23505'
        );
      scope2.done();
    });

    it('should map platform 401/403 errors without force-refreshing or retrying on 401', async () => {
      const sql = getSql(baseConfig, mockApp);
      const scope401 = nock(PROD_ORIGIN)
        .get(`${BASE_PATH}/todos`)
        .query({ select: '*' })
        .reply(401, {
          error: { code: 401, message: 'Invalid credentials', status: 'UNAUTHENTICATED' },
        }, { 'content-type': 'application/json' });

      const res401 = await sql.from('todos').select('*');
      scope401.done();
      expect(res401.success).to.be.false;
      if (!res401.success) {
        expect(res401.error.code).to.equal(Code.UNAUTHENTICATED);
        expect(res401.error.category).to.equal(FirebaseSqlErrorCategory.SQL_PLATFORM);
        expect(res401.error.httpResponse?.status).to.equal(401);
      }
      // Decision 8: No 401 force-refresh retry.
      expect(getTokenStub).to.have.been.calledOnce;
      expect(getTokenStub.firstCall.args).to.deep.equal([]);
    });

    it('should retry GET on 503 via postgrest-js, but never retry POST on 503 or GET with retry(false)', async () => {
      const sql = getSql(baseConfig, mockApp);

      // POST on 503 must NOT retry (Admin HttpClient retries are disabled).
      const postScope = nock(PROD_ORIGIN)
        .post(`${BASE_PATH}/todos`, { title: 'once' })
        .reply(503, {
          error: { code: 503, message: 'Unavailable', status: 'UNAVAILABLE' },
        }, { 'content-type': 'application/json' });

      const postRes = await sql.from('todos').insert({ title: 'once' });
      postScope.done();
      expect(postRes.success).to.be.false;
      if (!postRes.success) {
        expect(postRes.error.code).to.equal(Code.UNAVAILABLE);
        expect(postRes.status).to.equal(503);
      }

      // GET with retry(false) must NOT retry on 503.
      const noRetryScope = nock(PROD_ORIGIN)
        .get(`${BASE_PATH}/todos`)
        .query({ select: '*' })
        .reply(503, {
          error: { code: 503, message: 'Unavailable', status: 'UNAVAILABLE' },
        }, { 'content-type': 'application/json' });

      const noRetryRes = await sql.from('todos').select('*').retry(false);
      noRetryScope.done();
      expect(noRetryRes.success).to.be.false;

      // GET with retries enabled retries on 503 using Retry-After: 0 and sends X-Retry-Count.
      const retryScope1 = nock(PROD_ORIGIN)
        .get(`${BASE_PATH}/todos`)
        .query({ select: '*' })
        .reply(503, 'temp unavailable', { 'retry-after': '0' });
      const retryScope2 = nock(PROD_ORIGIN)
        .get(`${BASE_PATH}/todos`)
        .query({ select: '*' })
        .matchHeader('x-retry-count', '1')
        .reply(200, [{ id: 1 }], { 'content-type': 'application/json' });

      const retryRes = await sql.from('todos').select('*');
      retryScope1.done();
      retryScope2.done();
      expect(retryRes.success).to.be.true;
      if (retryRes.success) {
        expect(retryRes.data).to.deep.equal([{ id: 1 }]);
      }
    });

    it('should return OperationFailure with Code.OTHER and cause on network failure', async () => {
      const sql = getSql(baseConfig, mockApp);
      const scope = nock(PROD_ORIGIN)
        .post(`${BASE_PATH}/todos`, { title: 'fail' })
        .replyWithError(new Error('socket hang up'));

      const res = await sql.from('todos').insert({ title: 'fail' });
      scope.done();
      expect(res.success).to.be.false;
      if (!res.success) {
        expect(res.status).to.equal(0);
        expect(res.error.code).to.equal(Code.OTHER);
        expect(res.error.category).to.equal(FirebaseSqlErrorCategory.SQL_CLIENT);
        expect(res.error.cause).to.be.instanceOf(Error);
      }
    });

    it('should return OperationFailure when abortSignal cancels an in-flight request', async () => {
      const sql = getSql(baseConfig, mockApp);
      const scope = nock(PROD_ORIGIN)
        .get(`${BASE_PATH}/todos`)
        .query({ select: '*' })
        .delay(2000)
        .reply(200, []);

      const controller = new AbortController();
      const pending = sql.from('todos').select('*').abortSignal(controller.signal);
      setTimeout(() => controller.abort(), 20);

      const res = await pending;
      expect(res.success).to.be.false;
      if (!res.success) {
        expect(res.status).to.equal(0);
        expect(res.error.code).to.equal(Code.OTHER);
        expect(res.error.category).to.equal(FirebaseSqlErrorCategory.SQL_CLIENT);
        expect(res.error.cause).to.be.instanceOf(Error);
      }
      scope.persist(false);
    });

    it('should return OperationFailure and throw with throwOnError when lazy findProjectId returns null', async () => {
      sinon.stub(utils, 'findProjectId').resolves(null);
      const sql = getSql(baseConfig, mockCredentialApp);

      const res = await sql.from('todos').select('*');
      expect(res.success).to.be.false;
      if (!res.success) {
        expect(res.status).to.equal(0);
        expect(res.error.code).to.equal(Code.INVALID_ARGUMENT);
        expect(res.error.category).to.equal(FirebaseSqlErrorCategory.SQL_CLIENT);
      }

      await sql
        .from('todos')
        .select('*')
        .throwOnError()
        .should.eventually.be.rejectedWith(FirebaseSqlError)
        .and.have.property('code', Code.INVALID_ARGUMENT);
    });
  });
});
