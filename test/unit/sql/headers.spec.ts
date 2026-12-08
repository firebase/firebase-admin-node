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

import * as utils from '../../../src/utils/index';
import { Code, FirebaseSqlError, FirebaseSqlErrorCategory } from '../../../src/sql/error';
import {
  resolveRequestHeaders,
  validateHeaderName,
  validateHeaders,
} from '../../../src/sql/headers-internal';

describe('Firebase SQL Headers', () => {
  const reservedHeaders = [
    'Authorization',
    'authorization',
    '  AUTHORIZATION  ',
    'X-Firebase-Auth-Impersonate',
    'x-goog-user-project',
    'X-Goog-User-Project',
    'x-goog-api-client',
    'x-client-version',
    'x-firebase-gmpid',
    'x-firebase-auth-token',
    'x-firebase-appcheck',
    'x-firebase-sqlconnect-affinity',
    'x-goog-request-params',
    'x-firebase-client',
    'x-firebase-client-log-type',
    'Accept-Profile',
    'Content-Profile',
    'X-Retry-Count',
    'Prefer',
    'Accept',
    'Content-Type',
    'Range',
    'Range-Unit',
  ];

  describe('validateHeaderName()', () => {
    reservedHeaders.forEach((headerName) => {
      it(`should reject reserved header "${headerName}" with Code.RESERVED_HEADER`, () => {
        expect(() => validateHeaderName(headerName)).to.throw(FirebaseSqlError)
          .and.satisfy((err: FirebaseSqlError) =>
            err.code === Code.RESERVED_HEADER &&
            err.category === FirebaseSqlErrorCategory.SQL_CLIENT
          );
      });
    });

    it('should allow non-reserved custom headers', () => {
      expect(validateHeaderName('X-Request-Source')).to.equal('X-Request-Source');
      expect(validateHeaderName('x-trace-id')).to.equal('x-trace-id');
    });

    it('should coerce stateful header objects once to prevent bypass', () => {
      let calls = 0;
      const trickyName = {
        toString: () => {
          calls += 1;
          return calls === 1 ? 'x-safe-header' : 'authorization';
        },
      } as unknown as string;

      expect(validateHeaderName(trickyName)).to.equal('x-safe-header');
      expect(calls).to.equal(1);
    });
  });

  describe('validateHeaders()', () => {
    it('should reject Headers containing any reserved key', () => {
      const headers = new Headers({
        'x-custom': 'ok',
        'x-goog-user-project': 'other-project',
      });
      expect(() => validateHeaders(headers)).to.throw(FirebaseSqlError)
        .and.have.property('code', Code.RESERVED_HEADER);
    });

    it('should accept Headers with only custom keys', () => {
      const headers = new Headers({ 'x-request-source': 'nightly-job' });
      expect(() => validateHeaders(headers)).to.not.throw();
    });
  });

  describe('resolveRequestHeaders()', () => {
    it('should attach Admin telemetry headers and strip forbidden and client-only headers', () => {
      const resolved = resolveRequestHeaders({
        headers: {
          'Authorization': 'Bearer spoofed',
          'X-Firebase-Auth-Impersonate': 'uid_123',
          'x-goog-user-project': 'spoofed-project',
          'x-firebase-gmpid': '1:123:web:abc',
          'x-firebase-auth-token': 'user-token',
          'x-firebase-appcheck': 'app-check-token',
          'x-firebase-client': 'spoofed-client',
          'x-firebase-sqlconnect-affinity': 'spoofed-affinity',
          'x-goog-request-params': 'spoofed-params',
          'x-goog-api-client': 'spoofed-api-client',
          'x-client-version': 'spoofed-version',
          'Prefer': 'return=representation',
          'Accept': 'application/json',
          'Content-Type': 'application/json',
          'Accept-Profile': 'analytics',
          'X-Custom-Header': 'hello',
        },
      });

      expect(resolved['x-goog-api-client']).to.equal(utils.getMetricsHeader());
      expect(resolved['x-client-version']).to.equal(`Node/Admin/${utils.getSdkVersion()}`);
      expect(resolved['prefer']).to.equal('return=representation');
      expect(resolved['accept']).to.equal('application/json');
      expect(resolved['content-type']).to.equal('application/json');
      expect(resolved['accept-profile']).to.equal('analytics');
      expect(resolved['x-custom-header']).to.equal('hello');

      expect(resolved).to.not.have.property('authorization');
      expect(resolved).to.not.have.property('x-firebase-auth-impersonate');
      expect(resolved).to.not.have.property('x-goog-user-project');
      expect(resolved).to.not.have.property('x-firebase-gmpid');
      expect(resolved).to.not.have.property('x-firebase-auth-token');
      expect(resolved).to.not.have.property('x-firebase-appcheck');
      expect(resolved).to.not.have.property('x-firebase-client');
      expect(resolved).to.not.have.property('x-firebase-sqlconnect-affinity');
      expect(resolved).to.not.have.property('x-goog-request-params');
    });
  });
});
