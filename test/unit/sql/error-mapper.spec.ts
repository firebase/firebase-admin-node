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

import { expect } from 'chai';

import { HttpResponse } from '../../../src/utils/error';
import { Code, FirebaseSqlError, FirebaseSqlErrorCategory } from '../../../src/sql/error';
import { mapPostgrestFailureToFirebaseSqlError } from '../../../src/sql/error-mapper-internal';

describe('mapPostgrestFailureToFirebaseSqlError()', () => {
  it('should return an existing FirebaseSqlError unchanged', () => {
    const existing = new FirebaseSqlError({
      code: Code.TERMINATED,
      message: 'Already terminated',
      category: FirebaseSqlErrorCategory.SQL_CLIENT,
    });
    expect(mapPostgrestFailureToFirebaseSqlError(existing, 0, '')).to.equal(existing);
  });

  it('should map status 0 network failures to Code.OTHER under sql-client with cause', () => {
    const cause = new Error('ECONNREFUSED');
    const err = mapPostgrestFailureToFirebaseSqlError(
      { message: 'FetchError: ECONNREFUSED', details: 'stack info', hint: 'check network' },
      0,
      '',
      { cause }
    );

    expect(err.code).to.equal(Code.OTHER);
    expect(err.category).to.equal(FirebaseSqlErrorCategory.SQL_CLIENT);
    expect(err.message).to.equal('FetchError: ECONNREFUSED');
    expect(err.details).to.equal('stack info');
    expect(err.hint).to.equal('check network');
    expect(err.status).to.be.undefined;
    expect(err.cause).to.equal(cause);
    expect(err.httpResponse).to.be.undefined;
  });

  it('should map Google OnePlatform error envelopes to kebab-case sql-platform codes', () => {
    const cases: Array<{ status: number; rpcStatus: string; expected: string }> = [
      { status: 400, rpcStatus: 'INVALID_ARGUMENT', expected: Code.INVALID_ARGUMENT },
      { status: 401, rpcStatus: 'UNAUTHENTICATED', expected: Code.UNAUTHENTICATED },
      { status: 403, rpcStatus: 'PERMISSION_DENIED', expected: Code.PERMISSION_DENIED },
      { status: 404, rpcStatus: 'NOT_FOUND', expected: Code.NOT_FOUND },
      { status: 429, rpcStatus: 'RESOURCE_EXHAUSTED', expected: Code.RESOURCE_EXHAUSTED },
      { status: 400, rpcStatus: 'FAILED_PRECONDITION', expected: Code.FAILED_PRECONDITION },
      { status: 501, rpcStatus: 'UNIMPLEMENTED', expected: Code.UNIMPLEMENTED },
      { status: 500, rpcStatus: 'INTERNAL', expected: Code.INTERNAL },
      { status: 503, rpcStatus: 'UNAVAILABLE', expected: Code.UNAVAILABLE },
      { status: 504, rpcStatus: 'DEADLINE_EXCEEDED', expected: Code.DEADLINE_EXCEEDED },
      { status: 409, rpcStatus: 'ABORTED', expected: 'aborted' },
    ];

    for (const c of cases) {
      const httpResponse: HttpResponse = { status: c.status, headers: {}, data: {} };
      const err = mapPostgrestFailureToFirebaseSqlError(
        {
          error: {
            code: c.status,
            message: `Error ${c.rpcStatus}`,
            status: c.rpcStatus,
            details: [{ '@type': 'type.googleapis.com/google.rpc.ErrorInfo' }],
          },
        },
        c.status,
        'Error',
        { httpResponse }
      );

      expect(err.code).to.equal(c.expected);
      expect(err.category).to.equal(FirebaseSqlErrorCategory.SQL_PLATFORM);
      expect(err.message).to.equal(`Error ${c.rpcStatus}`);
      expect(err.status).to.equal(c.status);
      expect(err.details).to.equal('[{"@type":"type.googleapis.com/google.rpc.ErrorInfo"}]');
      expect(err.httpResponse).to.equal(httpResponse);
    }
  });

  it('should unwrap single-element array Google OnePlatform error envelopes', () => {
    const err = mapPostgrestFailureToFirebaseSqlError(
      [{ error: { code: 403, message: 'IAM denied', status: 'PERMISSION_DENIED' } }],
      403,
      'Forbidden'
    );

    expect(err.code).to.equal(Code.PERMISSION_DENIED);
    expect(err.category).to.equal(FirebaseSqlErrorCategory.SQL_PLATFORM);
    expect(err.message).to.equal('IAM denied');
    expect(err.status).to.equal(403);
  });

  it('should fall back to HTTP status codes on sql-platform errors without rpc status', () => {
    const httpCases: Array<[number, string]> = [
      [400, Code.INVALID_ARGUMENT],
      [401, Code.UNAUTHENTICATED],
      [403, Code.PERMISSION_DENIED],
      [404, Code.NOT_FOUND],
      [429, Code.RESOURCE_EXHAUSTED],
      [500, Code.INTERNAL],
      [501, Code.UNIMPLEMENTED],
      [502, Code.OTHER],
      [503, Code.UNAVAILABLE],
      [504, Code.DEADLINE_EXCEEDED],
    ];

    for (const [status, expectedCode] of httpCases) {
      const err = mapPostgrestFailureToFirebaseSqlError(
        { message: `HTTP ${status}` },
        status,
        'StatusText'
      );
      expect(err.code).to.equal(expectedCode);
      expect(err.category).to.equal(FirebaseSqlErrorCategory.SQL_PLATFORM);
      expect(err.status).to.equal(status);
    }
  });

  it('should map OAuth-style error payloads to sql-platform', () => {
    const err = mapPostgrestFailureToFirebaseSqlError(
      { error: 'invalid_token', error_description: 'Token expired' },
      401,
      'Unauthorized'
    );

    expect(err.code).to.equal(Code.UNAUTHENTICATED);
    expect(err.category).to.equal(FirebaseSqlErrorCategory.SQL_PLATFORM);
    expect(err.message).to.equal('Token expired');
  });

  it('should preserve raw PostgREST and PostgreSQL codes under sql-postgrest', () => {
    const httpResponse: HttpResponse = { status: 409, headers: {}, data: {} };
    const err = mapPostgrestFailureToFirebaseSqlError(
      {
        code: '23505',
        message: 'duplicate key value',
        details: 'Key (slug)=(foo) already exists.',
        hint: 'Use a unique slug.',
      },
      409,
      'Conflict',
      { httpResponse }
    );

    expect(err.code).to.equal('23505');
    expect(err.category).to.equal(FirebaseSqlErrorCategory.SQL_POSTGREST);
    expect(err.message).to.equal('duplicate key value');
    expect(err.details).to.equal('Key (slug)=(foo) already exists.');
    expect(err.hint).to.equal('Use a unique slug.');
    expect(err.status).to.equal(409);
    expect(err.httpResponse).to.equal(httpResponse);
  });

  it('should stringify structured details on PostgREST errors (e.g. PGRST201)', () => {
    const err = mapPostgrestFailureToFirebaseSqlError(
      {
        code: 'PGRST201',
        message: 'Could not embed because more than one relationship was found',
        details: [{ relationship: 'fk_a' }, { relationship: 'fk_b' }],
        hint: 'Try changing the embed hint.',
      },
      300,
      'Multiple Choices'
    );

    expect(err.code).to.equal('PGRST201');
    expect(err.category).to.equal(FirebaseSqlErrorCategory.SQL_POSTGREST);
    expect(err.details).to.equal('[{"relationship":"fk_a"},{"relationship":"fk_b"}]');
  });
});
