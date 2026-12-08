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

import { Code, FirebaseSqlError, FirebaseSqlErrorCategory } from '../../../src/sql/error';
import { ServiceConfig, validateServiceConfig } from '../../../src/sql/service-config';

describe('validateServiceConfig()', () => {
  it('should reject missing or non-object configs', () => {
    for (const invalid of [undefined, null, '', 123] as unknown as ServiceConfig[]) {
      expect(() => validateServiceConfig(invalid)).to.throw(FirebaseSqlError)
        .and.satisfy((err: FirebaseSqlError) =>
          err.code === Code.INVALID_ARGUMENT &&
          err.category === FirebaseSqlErrorCategory.SQL_CLIENT
        );
    }
  });

  it('should reject missing or empty serviceId', () => {
    expect(() => validateServiceConfig({ serviceId: '', location: 'us-central1' }))
      .to.throw(FirebaseSqlError)
      .and.have.property('code', Code.INVALID_ARGUMENT);
    expect(() => validateServiceConfig({ location: 'us-central1' } as ServiceConfig))
      .to.throw(FirebaseSqlError)
      .and.have.property('code', Code.INVALID_ARGUMENT);
  });

  it('should reject missing or empty location', () => {
    expect(() => validateServiceConfig({ serviceId: 'my-service', location: '' }))
      .to.throw(FirebaseSqlError)
      .and.have.property('code', Code.INVALID_ARGUMENT);
    expect(() => validateServiceConfig({ serviceId: 'my-service' } as ServiceConfig))
      .to.throw(FirebaseSqlError)
      .and.have.property('code', Code.INVALID_ARGUMENT);
  });

  it('should return a frozen shallow copy of valid ServiceConfig', () => {
    const input: ServiceConfig = {
      serviceId: 'my-service',
      location: 'us-central1',
      schemaName: 'analytics',
    };
    const validated = validateServiceConfig(input);
    expect(validated).to.not.equal(input);
    expect(Object.isFrozen(validated)).to.be.true;
    expect(validated).to.deep.equal({
      serviceId: 'my-service',
      location: 'us-central1',
      schemaName: 'analytics',
    });

    input.serviceId = 'mutated';
    expect(validated.serviceId).to.equal('my-service');
  });
});
