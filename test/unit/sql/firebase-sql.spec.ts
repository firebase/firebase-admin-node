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

import * as chai from 'chai';
import 'chai/register-should';
import * as nock from 'nock';
import * as sinon from 'sinon';
import sinonChai from 'sinon-chai';
import chaiAsPromised from 'chai-as-promised';

import * as mocks from '../../resources/mocks';
import { App, deleteApp, initializeApp } from '../../../src/app/index';
import { FirebaseApp } from '../../../src/app/firebase-app';
import * as utils from '../../../src/utils/index';
import {
  Code,
  FirebaseSql,
  FirebaseSqlError,
  FirebaseSqlErrorCategory,
  getSql,
  ServiceConfig,
  terminate,
} from '../../../src/sql/index';

chai.should();
chai.use(sinonChai);
chai.use(chaiAsPromised);

const expect = chai.expect;

describe('FirebaseSql', () => {
  const baseConfig: ServiceConfig = {
    serviceId: 'todo-service',
    location: 'us-central1',
  };

  let mockApp: FirebaseApp;
  let mockCredentialApp: FirebaseApp;
  let savedEmulatorHost: string | undefined;
  let savedGcpProject: string | undefined;
  let savedGcloudProject: string | undefined;

  beforeEach(() => {
    savedEmulatorHost = process.env.FIREBASE_SQL_EMULATOR_HOST;
    savedGcpProject = process.env.GOOGLE_CLOUD_PROJECT;
    savedGcloudProject = process.env.GCLOUD_PROJECT;
    delete process.env.FIREBASE_SQL_EMULATOR_HOST;
    delete process.env.GOOGLE_CLOUD_PROJECT;
    delete process.env.GCLOUD_PROJECT;
    mockApp = mocks.app() as FirebaseApp;
    mockCredentialApp = mocks.mockCredentialApp() as FirebaseApp;
  });

  afterEach(() => {
    sinon.restore();
    nock.cleanAll();
    if (savedEmulatorHost === undefined) {
      delete process.env.FIREBASE_SQL_EMULATOR_HOST;
    } else {
      process.env.FIREBASE_SQL_EMULATOR_HOST = savedEmulatorHost;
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

  describe('getSql()', () => {
    it('should throw app/no-app when default app does not exist', () => {
      expect(() => getSql(baseConfig)).to.throw('The default Firebase app does not exist.');
    });

    it('should return a FirebaseSql instance for the default app', async () => {
      const defaultApp = initializeApp(mocks.appOptions);
      try {
        const sql = getSql(baseConfig);
        expect(sql).to.be.instanceOf(FirebaseSql);
        expect(sql.app).to.equal(defaultApp);
        expect(sql.schemaName).to.be.undefined;
        expect(sql.isMutable).to.be.true;
      } finally {
        await deleteApp(defaultApp);
      }
    });

    it('should throw FirebaseSqlError(invalid-argument) for invalid app argument', () => {
      expect(() => getSql(baseConfig, null as unknown as App))
        .to.throw(FirebaseSqlError)
        .and.have.property('code', Code.INVALID_ARGUMENT);
      expect(() => getSql(baseConfig, {} as unknown as App))
        .to.throw(FirebaseSqlError)
        .and.have.property('code', Code.INVALID_ARGUMENT);
    });

    it('should throw app/app-deleted when app has been deleted', async () => {
      const app = initializeApp(mocks.appOptions, 'sql-deleted-app');
      await deleteApp(app);
      expect(() => getSql(baseConfig, app)).to.throw('has already been deleted');
    });

    it('should validate serviceConfig on every call', () => {
      expect(() => getSql({ serviceId: '', location: 'us-central1' }, mockApp))
        .to.throw(FirebaseSqlError)
        .and.have.property('code', Code.INVALID_ARGUMENT);
      expect(() => getSql({ serviceId: 'svc', location: '' }, mockApp))
        .to.throw(FirebaseSqlError)
        .and.have.property('code', Code.INVALID_ARGUMENT);
    });

    it('should cache instances per (app, serviceId, location, schemaName, emulatorHost)', () => {
      const sql1 = getSql(baseConfig, mockApp);
      const sql2 = getSql({ ...baseConfig }, mockApp);
      expect(sql1).to.equal(sql2);

      const diffSchema = getSql({ ...baseConfig, schemaName: 'analytics' }, mockApp);
      expect(diffSchema).to.not.equal(sql1);
      expect(diffSchema.schemaName).to.equal('analytics');

      const diffService = getSql({ serviceId: 'other', location: 'us-central1' }, mockApp);
      expect(diffService).to.not.equal(sql1);

      const otherApp = mocks.app() as FirebaseApp;
      const diffApp = getSql(baseConfig, otherApp);
      expect(diffApp).to.not.equal(sql1);

      process.env.FIREBASE_SQL_EMULATOR_HOST = '127.0.0.1:9399';
      const emulatorSql = getSql(baseConfig, mockApp);
      expect(emulatorSql).to.not.equal(sql1);
    });
  });

  describe('getRestUrl()', () => {
    it('should resolve production URL from app credentials', async () => {
      const sql = getSql(baseConfig, mockApp);
      const url = await sql.getRestUrl();
      expect(url).to.equal(
        'https://firebasedataconnect.googleapis.com/v1/projects/project_id/' +
        'locations/us-central1/services/todo-service/postgrest'
      );
    });

    it('should percent-encode projectId, location, and serviceId', async () => {
      sinon.stub(utils, 'findProjectId').resolves('my project/1');
      const sql = getSql({ serviceId: 'svc/1?a', location: 'us central' }, mockCredentialApp);
      const url = await sql.getRestUrl();
      expect(url).to.equal(
        'https://firebasedataconnect.googleapis.com/v1/projects/my%20project%2F1/' +
        'locations/us%20central/services/svc%2F1%3Fa/postgrest'
      );
    });

    it('should resolve emulator URL when FIREBASE_SQL_EMULATOR_HOST is set', async () => {
      process.env.FIREBASE_SQL_EMULATOR_HOST = 'localhost:9399';
      const sql = getSql(baseConfig, mockApp);
      const url = await sql.getRestUrl();
      expect(url).to.equal(
        'http://localhost:9399/v1/projects/project_id/' +
        'locations/us-central1/services/todo-service/postgrest'
      );
    });

    it('should lazily resolve projectId via findProjectId() and cache on success', async () => {
      const findStub = sinon.stub(utils, 'findProjectId').resolves('adc-discovered-project');
      const sql = getSql(baseConfig, mockCredentialApp);

      // No I/O triggered before getRestUrl() or query execution.
      expect(findStub).to.not.have.been.called;

      const [url1, url2] = await Promise.all([sql.getRestUrl(), sql.getRestUrl()]);
      expect(url1).to.equal(
        'https://firebasedataconnect.googleapis.com/v1/projects/adc-discovered-project/' +
        'locations/us-central1/services/todo-service/postgrest'
      );
      expect(url2).to.equal(url1);
      expect(findStub).to.have.been.calledOnce;

      // Subsequent call uses cached projectId.
      const url3 = await sql.getRestUrl();
      expect(url3).to.equal(url1);
      expect(findStub).to.have.been.calledOnce;
    });

    it('should reject with invalid-argument when projectId cannot be found and allow retry', async () => {
      const findStub = sinon.stub(utils, 'findProjectId');
      findStub.onFirstCall().resolves(null);
      findStub.onSecondCall().resolves('recovered-project');

      const sql = getSql(baseConfig, mockCredentialApp);
      await sql.getRestUrl().should.eventually.be.rejectedWith(FirebaseSqlError)
        .and.satisfy((err: FirebaseSqlError) =>
          err.code === Code.INVALID_ARGUMENT &&
          err.category === FirebaseSqlErrorCategory.SQL_CLIENT
        );

      const url = await sql.getRestUrl();
      expect(url).to.include('/projects/recovered-project/');
      expect(findStub).to.have.been.calledTwice;
    });

    it('should still resolve after terminate(sql) while app is alive', async () => {
      const sql = getSql(baseConfig, mockApp);
      await terminate(sql);
      const url = await sql.getRestUrl();
      expect(url).to.equal(
        'https://firebasedataconnect.googleapis.com/v1/projects/project_id/' +
        'locations/us-central1/services/todo-service/postgrest'
      );
    });
  });

  describe('isMutable, setHeaders(), and terminate()', () => {
    it('should accept Record, tuple array, and Headers forms and lock after first from()/rpc()', () => {
      const sql = getSql(baseConfig, mockApp);
      expect(sql.isMutable).to.be.true;

      sql.setHeaders({ 'X-Custom': '1' });
      sql.setHeaders([['X-Custom', '2']]);
      sql.setHeaders(new Headers({ 'X-Custom': '3' }));
      expect(sql.isMutable).to.be.true;

      // Throwing validation error does not mutate isMutable.
      expect(() => sql.from('')).to.throw(FirebaseSqlError)
        .and.have.property('code', Code.INVALID_ARGUMENT);
      expect(sql.isMutable).to.be.true;

      sql.from('todos');
      expect(sql.isMutable).to.be.false;

      expect(() => sql.setHeaders({ 'X-After': 'nope' }))
        .to.throw(FirebaseSqlError)
        .and.have.property('code', Code.ALREADY_INITIALIZED);
    });

    it('should validate header syntax and reserved headers before lifecycle checks', async () => {
      const sql = getSql(baseConfig, mockApp);
      await terminate(sql);

      // Invalid header syntax throws TypeError even after terminate().
      expect(() => sql.setHeaders({ 'bad header name': 'v' })).to.throw(TypeError);

      // Reserved header throws Code.RESERVED_HEADER even after terminate().
      expect(() => sql.setHeaders({ Authorization: 'Bearer x' }))
        .to.throw(FirebaseSqlError)
        .and.have.property('code', Code.RESERVED_HEADER);

      // Valid custom header throws Code.TERMINATED after terminate().
      expect(() => sql.setHeaders({ 'X-Custom': 'v' }))
        .to.throw(FirebaseSqlError)
        .and.have.property('code', Code.TERMINATED);
    });

    it('should reject blank and dot-segment names in from() and rpc()', () => {
      const sql = getSql(baseConfig, mockApp);

      for (const badName of ['', '   ', '.', '..']) {
        expect(() => sql.from(badName)).to.throw(FirebaseSqlError)
          .and.have.property('code', Code.INVALID_ARGUMENT);
        expect(() => sql.rpc(badName)).to.throw(FirebaseSqlError)
          .and.have.property('code', Code.INVALID_ARGUMENT);
      }
      expect(sql.isMutable).to.be.true;
    });

    it('should evict instance on terminate(), be idempotent, and not evict newer instances', async () => {
      const sql1 = getSql(baseConfig, mockApp);
      sql1.from('todos');
      await terminate(sql1);

      expect(sql1.isMutable).to.be.false;
      expect(() => sql1.from('todos')).to.throw(FirebaseSqlError)
        .and.have.property('code', Code.TERMINATED);
      expect(() => sql1.rpc('my_fn')).to.throw(FirebaseSqlError)
        .and.have.property('code', Code.TERMINATED);

      const sql2 = getSql(baseConfig, mockApp);
      expect(sql2).to.not.equal(sql1);
      expect(sql2.isMutable).to.be.true;

      // Calling terminate(sql1) again must NOT evict sql2.
      await terminate(sql1);
      expect(getSql(baseConfig, mockApp)).to.equal(sql2);
    });

    it('should terminate all cached instances when deleteApp(app) is called', async () => {
      const app = initializeApp(mocks.appOptions, 'sql-lifecycle-app');
      const sqlDefault = getSql(baseConfig, app);
      const sqlAnalytics = getSql({ ...baseConfig, schemaName: 'analytics' }, app);
      sqlDefault.from('todos');

      await deleteApp(app);

      expect(sqlDefault.isMutable).to.be.false;
      expect(sqlAnalytics.isMutable).to.be.false;
      expect(() => sqlDefault.from('todos')).to.throw(FirebaseSqlError)
        .and.have.property('code', Code.TERMINATED);
      expect(() => sqlAnalytics.from('todos')).to.throw(FirebaseSqlError)
        .and.have.property('code', Code.TERMINATED);
    });

    it('should abort in-flight requests with Code.TERMINATED on terminate()', async () => {
      sinon.stub(mockApp.INTERNAL, 'getToken').resolves({
        accessToken: 'mock-access-token',
        expirationTime: Date.now() + 3600_000,
      });

      const scope = nock('https://firebasedataconnect.googleapis.com')
        .get('/v1/projects/project_id/locations/us-central1/services/todo-service/postgrest/todos')
        .query({ select: '*' })
        .delay(2000)
        .reply(200, []);

      const sql = getSql(baseConfig, mockApp);
      const pending = sql.from('todos').select();
      setTimeout(() => {
        void terminate(sql);
      }, 20);

      const result = await pending;
      expect(result.success).to.be.false;
      if (!result.success) {
        expect(result.error.code).to.equal(Code.TERMINATED);
        expect(result.error.category).to.equal(FirebaseSqlErrorCategory.SQL_CLIENT);
        expect(result.status).to.equal(0);
      }
      scope.persist(false);
    });
  });
});
