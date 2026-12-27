/*!
 * Copyright 2020 Google LLC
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

import { App } from '../app';
import { FirebaseApp } from '../app/firebase-app';
import {
  HttpRequestConfig, HttpClient, RequestResponseError, AuthorizedHttpClient, ExponentialBackoffPoller
} from '../utils/api-request';
import { FirebaseError, toHttpResponse } from '../utils/error';
import * as utils from '../utils/index';
import * as validator from '../utils/validator';
import { FirebaseMachineLearningError, MachineLearningErrorCode } from './error';

/**
 * Firebase ML Model input objects
 *
 * @deprecated Firebase ML is deprecated and will be shut down on June 15, 2027.
 * To host custom models, you must migrate to another solution. You can use Cloud Storage for
 * Firebase as an alternative for hosting custom models. For more info, see
 * https://firebase.google.com/docs/ml/migrate-to-cloud-storage
 */
export interface ModelOptionsBase {
  displayName?: string;
  tags?: string[];
}

/**
 * @deprecated Firebase ML is deprecated and will be shut down on June 15, 2027.
 * To host custom models, you must migrate to another solution. You can use Cloud Storage for
 * Firebase as an alternative for hosting custom models. For more info, see
 * https://firebase.google.com/docs/ml/migrate-to-cloud-storage
 */
export interface GcsTfliteModelOptions extends ModelOptionsBase {
  tfliteModel: {
    gcsTfliteUri: string;
  };
}

/**
 * @deprecated Firebase ML is deprecated and will be shut down on June 15, 2027.
 * To host custom models, you must migrate to another solution. You can use Cloud Storage for
 * Firebase as an alternative for hosting custom models. For more info, see
 * https://firebase.google.com/docs/ml/migrate-to-cloud-storage
 */
export type ModelOptions = ModelOptionsBase | GcsTfliteModelOptions;

/**
 * Interface representing options for listing Models.
 *
 * @deprecated Firebase ML is deprecated and will be shut down on June 15, 2027.
 * To host custom models, you must migrate to another solution. You can use Cloud Storage for
 * Firebase as an alternative for hosting custom models. For more info, see
 * https://firebase.google.com/docs/ml/migrate-to-cloud-storage
 */
export interface ListModelsOptions {
  /**
   * An expression that specifies how to filter the results.
   *
   * Examples:
   *
   * ```
   * display_name = your_model
   * display_name : experimental_*
   * tags: face_detector AND tags: experimental
   * state.published = true
   * ```
   *
   * See https://firebase.google.com/docs/ml/manage-hosted-models#list_your_projects_models
   */
  filter?: string;

  /** The number of results to return in each page. */
  pageSize?: number;

  /** A token that specifies the result page to return. */
  pageToken?: string;
}

const ML_V1BETA2_API = 'https://firebaseml.googleapis.com/v1beta2';
const FIREBASE_VERSION_HEADER = {
  'X-Firebase-Client': `fire-admin-node/${utils.getSdkVersion()}`,
};

// Operation polling defaults
const POLL_DEFAULT_MAX_TIME_MILLISECONDS = 120000;  // Maximum overall 2 minutes
const POLL_BASE_WAIT_TIME_MILLISECONDS = 3000;  // Start with 3 second delay
const POLL_MAX_WAIT_TIME_MILLISECONDS = 30000;  // Maximum 30 second delay

export interface StatusErrorResponse {
    readonly code: number;
    readonly message: string;
}


export type ModelUpdateOptions = ModelOptions & { state?: { published?: boolean }};

export function isGcsTfliteModelOptions(options: ModelOptions): options is GcsTfliteModelOptions {
  const gcsUri = (options as GcsTfliteModelOptions)?.tfliteModel?.gcsTfliteUri;
  return typeof gcsUri !== 'undefined'
}

export interface ModelContent {
  readonly displayName?: string;
  readonly tags?: string[];
  readonly state?: {
    readonly validationError?: StatusErrorResponse;
    readonly published?: boolean;
  };
  readonly tfliteModel?: {
    readonly gcsTfliteUri?: string;

    readonly sizeBytes: number;
  };
}

export interface ModelResponse extends ModelContent {
  readonly name: string;
  readonly createTime: string;
  readonly updateTime: string;
  readonly etag: string;
  readonly modelHash?: string;
  readonly activeOperations?: OperationResponse[];
}

export interface ListModelsResponse {
  readonly models?: ModelResponse[];
  readonly nextPageToken?: string;
}

export interface OperationResponse {
  readonly name?: string;
  readonly metadata?: {[key: string]: any};
  readonly done: boolean;
  readonly error?: StatusErrorResponse;
  readonly response?: ModelResponse;
}


/**
 * Class that facilitates sending requests to the Firebase ML backend API.
 *
 * @internal
 */
export class MachineLearningApiClient {

  private readonly httpClient: HttpClient;
  private projectIdPrefix?: string;

  constructor(private readonly app: App) {
    if (!validator.isNonNullObject(app) || !('options' in app)) {
      throw new FirebaseMachineLearningError({
        code: 'invalid-argument',
        message: 'First argument passed to admin.machineLearning() must be a valid '
          + 'Firebase app instance.'
      });
    }

    this.httpClient = new AuthorizedHttpClient(app as FirebaseApp);
  }

  public createModel(model: ModelOptions): Promise<OperationResponse> {
    if (!validator.isNonNullObject(model) ||
        !validator.isNonEmptyString(model.displayName)) {
      const err = new FirebaseMachineLearningError({ code: 'invalid-argument', message: 'Invalid model content.' });
      return Promise.reject(err);
    }
    return this.getProjectUrl()
      .then((url) => {
        const request: HttpRequestConfig = {
          method: 'POST',
          url: `${url}/models`,
          data: model,
        };
        return this.sendRequest<OperationResponse>(request);
      });
  }

  public updateModel(modelId: string, model: ModelUpdateOptions, updateMask: string[]): Promise<OperationResponse> {
    if (!validator.isNonEmptyString(modelId) ||
        !validator.isNonNullObject(model) ||
        !validator.isNonEmptyArray(updateMask)) {
      const err = new FirebaseMachineLearningError({
        code: 'invalid-argument',
        message: 'Invalid model or mask content.',
      });
      return Promise.reject(err);
    }
    if (!validator.isSafeUrlSegment(modelId)) {
      const err = new FirebaseMachineLearningError({
        code: 'invalid-argument',
        message: 'Model ID contains invalid characters.',
      });
      return Promise.reject(err);
    }
    return this.getProjectUrl()
      .then((url) => {
        const request: HttpRequestConfig = {
          method: 'PATCH',
          url: `${url}/models/${encodeURIComponent(modelId)}?updateMask=${updateMask.join()}`,
          data: model,
        };
        return this.sendRequest<OperationResponse>(request);
      });
  }

  public getModel(modelId: string): Promise<ModelResponse> {
    return Promise.resolve()
      .then(() => {
        return this.getModelName(modelId);
      })
      .then((modelName) => {
        return this.getResourceWithShortName<ModelResponse>(modelName);
      });
  }

  public getOperation(operationName: string): Promise<OperationResponse> {
    return Promise.resolve()
      .then(() => {
        const parts = typeof operationName === 'string' ? operationName.split('/') : [];
        if (parts.length !== 4 ||
            parts[0] !== 'projects' ||
            parts[2] !== 'operations' ||
            !validator.isSafeUrlSegment(parts[1]) ||
            !validator.isSafeUrlSegment(parts[3])) {
          throw new FirebaseMachineLearningError({
            code: 'invalid-argument',
            message: 'Operation name must be of the form projects/<project>/operations/<id>.',
          });
        }
        return this.getResourceWithFullName<OperationResponse>(operationName);
      });
  }

  public listModels(options: ListModelsOptions = {}): Promise<ListModelsResponse> {
    if (!validator.isNonNullObject(options)) {
      const err = new FirebaseMachineLearningError({ code: 'invalid-argument', message: 'Invalid ListModelsOptions' });
      return Promise.reject(err);
    }
    if (typeof options.filter !== 'undefined' && !validator.isNonEmptyString(options.filter)) {
      const err = new FirebaseMachineLearningError({ code: 'invalid-argument', message: 'Invalid list filter.' });
      return Promise.reject(err);
    }
    if (typeof options.pageSize !== 'undefined') {
      if (!validator.isNumber(options.pageSize)) {
        const err = new FirebaseMachineLearningError({ code: 'invalid-argument', message: 'Invalid page size.' });
        return Promise.reject(err);
      }
      if (options.pageSize < 1 || options.pageSize > 100) {
        const err = new FirebaseMachineLearningError({
          code: 'invalid-argument',
          message: 'Page size must be between 1 and 100.'
        });
        return Promise.reject(err);
      }
    }
    if (typeof options.pageToken !== 'undefined' && !validator.isNonEmptyString(options.pageToken)) {
      const err = new FirebaseMachineLearningError({
        code: 'invalid-argument',
        message: 'Next page token must be a non-empty string.'
      });
      return Promise.reject(err);
    }
    return this.getProjectUrl()
      .then((url) => {
        const request: HttpRequestConfig = {
          method: 'GET',
          url: `${url}/models`,
          data: options,
        };
        return this.sendRequest<ListModelsResponse>(request);
      });
  }

  public deleteModel(modelId: string): Promise<void> {
    return this.getProjectUrl()
      .then((url) => {
        const modelName = this.getModelName(modelId);
        const request: HttpRequestConfig = {
          method: 'DELETE',
          url: `${url}/${modelName}`,
        };
        return this.sendRequest<void>(request);
      });
  }

  /**
   * Handles a Long Running Operation coming back from the server.
   *
   * @param op - The operation to handle
   * @param options - The options for polling
   */
  public handleOperation(
    op: OperationResponse,
    options?: {
      wait?: boolean;
      maxTimeMillis?: number;
      baseWaitMillis?: number;
      maxWaitMillis?: number;
    }):
    Promise<ModelResponse> {
    if (op.done) {
      if (op.response) {
        return Promise.resolve(op.response);
      } else if (op.error) {
        const err = FirebaseMachineLearningError.fromOperationError(
          op.error.code, op.error.message);
        return Promise.reject(err);
      }

      // Done operations must have either a response or an error.
      throw new FirebaseMachineLearningError({
        code: 'invalid-server-response',
        message: 'Invalid operation response.'
      });
    }

    // Operation is not done
    if (options?.wait) {
      return this.pollOperationWithExponentialBackoff(op.name!, options);
    }

    const metadata = op.metadata || {};
    const metadataType: string = metadata['@type'] || '';
    if (!metadataType.includes('ModelOperationMetadata')) {
      throw new FirebaseMachineLearningError({
        code: 'invalid-server-response',
        message: `Unknown Metadata type: ${JSON.stringify(metadata)}`
      });
    }

    return this.getModel(extractModelId(metadata.name));
  }

  // baseWaitMillis and maxWaitMillis should only ever be modified by unit tests to run faster.
  private pollOperationWithExponentialBackoff(
    opName: string,
    options?: {
      maxTimeMillis?: number;
      baseWaitMillis?: number;
      maxWaitMillis?: number;
    }): Promise<ModelResponse> {

    const maxTimeMilliseconds = options?.maxTimeMillis ?? POLL_DEFAULT_MAX_TIME_MILLISECONDS;
    const baseWaitMillis = options?.baseWaitMillis ?? POLL_BASE_WAIT_TIME_MILLISECONDS;
    const maxWaitMillis = options?.maxWaitMillis ?? POLL_MAX_WAIT_TIME_MILLISECONDS;

    const poller = new ExponentialBackoffPoller<ModelResponse>(
      baseWaitMillis,
      maxWaitMillis,
      maxTimeMilliseconds);

    return poller.poll(() => {
      return this.getOperation(opName)
        .then((responseData: {[key: string]: any}) => {
          if (!responseData.done) {
            return null;
          }
          if (responseData.error) {
            const err = FirebaseMachineLearningError.fromOperationError(
              responseData.error.code, responseData.error.message);
            throw err;
          }
          return responseData.response;
        });
    });
  }

  /**
   * Gets the specified resource from the ML API. Resource names must be the short names without project
   * ID prefix (e.g. `models/123456789`).
   *
   * @param {string} name Short name of the resource to get. e.g. 'models/12345'
   * @returns {Promise<T>} A promise that fulfills with the resource.
   */
  private getResourceWithShortName<T>(name: string): Promise<T> {
    return this.getProjectUrl()
      .then((url) => {
        const request: HttpRequestConfig = {
          method: 'GET',
          url: `${url}/${name}`,
        };
        return this.sendRequest<T>(request);
      });
  }

  /**
   * Gets the specified resource from the ML API. Resource names must be the full names including project
   * number prefix.
   * @param fullName - Full resource name of the resource to get. e.g. projects/123465/operations/987654
   * @returns {Promise<T>} A promise that fulfulls with the resource.
   */
  private getResourceWithFullName<T>(fullName: string): Promise<T> {
    const request: HttpRequestConfig = {
      method: 'GET',
      url: `${ML_V1BETA2_API}/${fullName}`
    };
    return this.sendRequest<T>(request);
  }

  private sendRequest<T>(request: HttpRequestConfig): Promise<T> {
    request.headers = FIREBASE_VERSION_HEADER;
    return this.httpClient.send(request)
      .then((resp) => {
        return resp.data as T;
      })
      .catch((err) => {
        throw this.toFirebaseError(err);
      });
  }

  private toFirebaseError(err: RequestResponseError): FirebaseError {
    if (err instanceof FirebaseError) {
      return err;
    }

    const response = err.response;
    if (!response.isJson()) {
      return new FirebaseMachineLearningError({
        code: 'unknown-error',
        message: `Unexpected response with status: ${response.status} and body: ${response.text}`,
        httpResponse: toHttpResponse(response),
        cause: err
      });
    }

    const error: Error = (response.data as ErrorResponse).error || {};
    let code: MachineLearningErrorCode = 'unknown-error';
    if (error.status && error.status in ERROR_CODE_MAPPING) {
      code = ERROR_CODE_MAPPING[error.status];
    }
    const message = error.message || 'Unknown server error';
    return new FirebaseMachineLearningError({
      code,
      message,
      httpResponse: toHttpResponse(response),
      cause: err
    });
  }

  private getProjectUrl(): Promise<string> {
    return this.getProjectIdPrefix()
      .then((projectIdPrefix) => {
        return `${ML_V1BETA2_API}/${projectIdPrefix}`;
      });
  }

  private getProjectIdPrefix(): Promise<string> {
    if (this.projectIdPrefix) {
      return Promise.resolve(this.projectIdPrefix);
    }

    return utils.findProjectId(this.app)
      .then((projectId) => {
        if (!validator.isNonEmptyString(projectId)) {
          throw new FirebaseMachineLearningError({
            code: 'invalid-argument',
            message: 'Failed to determine project ID. Initialize the SDK with service account credentials, or '
              + 'set project ID as an app option. Alternatively, set the GOOGLE_CLOUD_PROJECT '
              + 'environment variable.'
          });
        }

        this.projectIdPrefix = `projects/${projectId}`;
        return this.projectIdPrefix;
      });
  }

  private getModelName(modelId: string): string {
    if (!validator.isNonEmptyString(modelId)) {
      throw new FirebaseMachineLearningError({
        code: 'invalid-argument',
        message: 'Model ID must be a non-empty string.'
      });
    }

    if (!validator.isSafeUrlSegment(modelId)) {
      throw new FirebaseMachineLearningError({
        code: 'invalid-argument',
        message: 'Model ID contains invalid characters.'
      });
    }

    return `models/${modelId}`;
  }
}

interface ErrorResponse {
  error?: Error;
}

interface Error {
  code?: number;
  message?: string;
  status?: string;
}

const ERROR_CODE_MAPPING: {[key: string]: MachineLearningErrorCode} = {
  INVALID_ARGUMENT: 'invalid-argument',
  NOT_FOUND: 'not-found',
  RESOURCE_EXHAUSTED: 'resource-exhausted',
  UNAUTHENTICATED: 'authentication-error',
  UNKNOWN: 'unknown-error',
};

function extractModelId(resourceName: string): string {
  return resourceName.split('/').pop()!;
}
