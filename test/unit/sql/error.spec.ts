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

import { FirebaseError, HttpResponse } from '../../../src/utils/error';
import {
  Code,
  FirebaseSqlError,
  FirebaseSqlErrorCategory,
} from '../../../src/sql/index';

describe('FirebaseSqlError', () => {
  it('should extend Admin FirebaseError and Error', () => {
    const err = new FirebaseSqlError({
      code: '23505',
      message: 'duplicate key value violates unique constraint',
      category: FirebaseSqlErrorCategory.SQL_POSTGREST,
      details: 'Key (email)=(a@example.com) already exists.',
      hint: 'Use a unique email.',
      status: 409,
    });

    expect(err).to.be.instanceOf(Error);
    expect(err).to.be.instanceOf(FirebaseError);
    expect(err).to.be.instanceOf(FirebaseSqlError);
    expect(err.name).to.equal('FirebaseSqlError');
    expect(err.code).to.equal('23505');
    expect(err.message).to.equal('duplicate key value violates unique constraint');
    expect(err.category).to.equal('sql-postgrest');
    expect(err.details).to.equal('Key (email)=(a@example.com) already exists.');
    expect(err.hint).to.equal('Use a unique email.');
    expect(err.status).to.equal(409);
  });

  it('should support hasCode() with exact unprefixed codes', () => {
    const err = new FirebaseSqlError({
      code: Code.RESERVED_HEADER,
      message: 'Cannot set protected header Authorization.',
      category: FirebaseSqlErrorCategory.SQL_CLIENT,
    });

    expect(err.hasCode('reserved-header')).to.be.true;
    expect(err.hasCode('sql/reserved-header')).to.be.false;
    expect(err.hasCode('invalid-argument')).to.be.false;
  });

  it('should preserve Admin cause and httpResponse without leaking them in toJSON()', () => {
    const cause = new Error('socket hang up');
    const httpResponse: HttpResponse = {
      status: 500,
      headers: { 'content-type': 'application/json' },
      data: { error: { message: 'boom' } },
    };

    const err = new FirebaseSqlError({
      code: Code.INTERNAL,
      message: 'Internal error',
      category: FirebaseSqlErrorCategory.SQL_PLATFORM,
      details: 'detail text',
      hint: 'retry later',
      status: 500,
      cause,
      httpResponse,
    });

    expect(err.cause).to.equal(cause);
    expect(err.httpResponse).to.equal(httpResponse);

    const json = err.toJSON();
    expect(json).to.deep.equal({
      name: 'FirebaseSqlError',
      code: 'internal',
      message: 'Internal error',
      category: 'sql-platform',
      details: 'detail text',
      hint: 'retry later',
      status: 500,
    });
    expect(json).to.not.have.property('cause');
    expect(json).to.not.have.property('httpResponse');
  });

  it('should omit undefined optional fields in toJSON()', () => {
    const err = new FirebaseSqlError({
      code: Code.TERMINATED,
      message: 'Client terminated.',
      category: FirebaseSqlErrorCategory.SQL_CLIENT,
    });

    expect(err.toJSON()).to.deep.equal({
      name: 'FirebaseSqlError',
      code: 'terminated',
      message: 'Client terminated.',
      category: 'sql-client',
    });
  });

  it('should format toString() with optional details and hint', () => {
    const minimal = new FirebaseSqlError({
      code: Code.OTHER,
      message: 'Failed',
      category: FirebaseSqlErrorCategory.SQL_CLIENT,
    });
    expect(minimal.toString()).to.equal('FirebaseSqlError[code=other]: Failed');

    const full = new FirebaseSqlError({
      code: '23505',
      message: 'Duplicate',
      category: FirebaseSqlErrorCategory.SQL_POSTGREST,
      details: 'Key exists',
      hint: 'Pick another',
    });
    expect(full.toString()).to.equal(
      'FirebaseSqlError[code=23505]: Duplicate (details: Key exists) (hint: Pick another)'
    );
  });

  it('should freeze Code and FirebaseSqlErrorCategory with expected cedar values', () => {
    expect(Object.isFrozen(Code)).to.be.true;
    expect(Object.isFrozen(FirebaseSqlErrorCategory)).to.be.true;

    expect(Code).to.deep.equal({
      OTHER: 'other',
      ALREADY_INITIALIZED: 'already-initialized',
      TERMINATED: 'terminated',
      NOT_SUPPORTED: 'not-supported',
      INVALID_ARGUMENT: 'invalid-argument',
      RESERVED_HEADER: 'reserved-header',
      UNAUTHENTICATED: 'unauthenticated',
      PERMISSION_DENIED: 'permission-denied',
      NOT_FOUND: 'not-found',
      RESOURCE_EXHAUSTED: 'resource-exhausted',
      FAILED_PRECONDITION: 'failed-precondition',
      UNIMPLEMENTED: 'unimplemented',
      INTERNAL: 'internal',
      UNAVAILABLE: 'unavailable',
      DEADLINE_EXCEEDED: 'deadline-exceeded',
    });

    expect(Code).to.not.have.property('PARTIAL_ERROR');
    expect(Code).to.not.have.property('NOT_INITIALIZED');
    expect(Code).to.not.have.property('UNAUTHORIZED');

    expect(FirebaseSqlErrorCategory).to.deep.equal({
      SQL_POSTGREST: 'sql-postgrest',
      SQL_PLATFORM: 'sql-platform',
      SQL_CLIENT: 'sql-client',
    });
  });
});
