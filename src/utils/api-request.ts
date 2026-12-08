/*!
 * @license
 * Copyright 2017 Google LLC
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

import { FirebaseApp } from '../app/firebase-app';
import { toHttpResponse } from './error';
import { AppErrorCode, FirebaseAppError } from '../app/error';
import * as validator from './validator';

import http = require('http');
import https = require('https');
import http2 = require('http2');
import { EventEmitter } from 'events';
import { Readable } from 'stream';
import * as zlibmod from 'zlib';
import { ApplicationDefaultCredential } from '../app/credential-internal';
import { getMetricsHeader } from '../utils/index';

/** Http method type definition. */
export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'DELETE' | 'PATCH' | 'HEAD';
/** API request callback function type definition. */
export type ApiRequestCallback = (data: any) => void;
/** API response callback function type definition. */
export type ApiResponseCallback = (response: RequestResponse) => void;

/**
 * Base configuration for constructing a new request.
 */
export interface BaseRequestConfig {
  method: HttpMethod;
  /** Target URL of the request. Should be a well-formed URL including protocol, hostname, port and path. */
  url: string;
  headers?: { [key: string]: string; };
  data?: string | object | Buffer | null;
  /** Connect and read timeout (in milliseconds) for the outgoing request. */
  timeout?: number;
  /** Optional AbortSignal to cancel the outgoing request. */
  signal?: AbortSignal;
}

/**
 * Configuration for constructing a new HTTP request.
 */
export interface HttpRequestConfig extends BaseRequestConfig {
  httpAgent?: http.Agent;
}

/**
 * Configuration for constructing a new HTTP/2 request.
 */
export interface Http2RequestConfig extends BaseRequestConfig {
  http2SessionHandler: Http2SessionHandler;
}

type RequestConfig = HttpRequestConfig | Http2RequestConfig;

/**
 * Represents an HTTP or HTTP/2 response received from a remote server.
 */
export interface RequestResponse {
  readonly status: number;
  readonly statusText?: string;
  readonly headers: any;
  /** Response data as a raw string. */
  readonly text?: string;
  /** Response data as a parsed JSON object. */
  readonly data?: any;
  /** For multipart responses, the payloads of individual parts. */
  readonly multipart?: Buffer[];
  /** Optional request config used to send this request. */
  readonly config?: any;
  /**
   * Indicates if the response content is JSON-formatted or not. If true, data field can be used
   * to retrieve the content as a parsed JSON object.
   */
  isJson(): boolean;
}

interface BaseLowLevelResponse {
  status: number;
  statusText?: string;
  data?: string;
  multipart?: Buffer[];
}

interface LowLevelHttpResponse extends BaseLowLevelResponse {
  headers: http.IncomingHttpHeaders;
  request: http.ClientRequest | null;
  config: HttpRequestConfig;
}

type IncomingHttp2Headers = http2.IncomingHttpHeaders & http2.IncomingHttpStatusHeader;

interface LowLevelHttp2Response extends BaseLowLevelResponse {
  headers: IncomingHttp2Headers;
  request: http2.ClientHttp2Stream | null;
  config: Http2RequestConfig;
}

type LowLevelResponse = LowLevelHttpResponse | LowLevelHttp2Response;

interface BaseLowLevelError extends Error {
  code?: string;
}

interface LowLevelHttpError extends BaseLowLevelError {
  config: HttpRequestConfig;
  request?: http.ClientRequest;
  response?: LowLevelHttpResponse;
}

interface LowLevelHttp2Error extends BaseLowLevelError {
  config: Http2RequestConfig;
  request?: http2.ClientHttp2Stream;
  response?: LowLevelHttp2Response;
}

type LowLevelError = LowLevelHttpError | LowLevelHttp2Error;

class DefaultRequestResponse implements RequestResponse {

  public readonly status: number;
  public readonly statusText?: string;
  public readonly headers: any;
  public readonly text?: string;
  public readonly config?: RequestConfig;

  private readonly parsedData: any;
  private readonly parseError: Error;

  /**
   * Constructs a new `RequestResponse` from the given `LowLevelResponse`.
   */
  constructor(resp: LowLevelResponse) {
    this.status = resp.status;
    this.statusText = resp.statusText;
    this.headers = resp.headers;
    this.text = resp.data;
    this.config = resp.config;
    try {
      if (!resp.data) {
        throw new FirebaseAppError({ code: AppErrorCode.INTERNAL_ERROR, message: 'HTTP response missing data.' });
      }
      this.parsedData = JSON.parse(resp.data);
    } catch (err) {
      this.parsedData = undefined;
      this.parseError = err;
    }
  }

  get data(): any {
    if (this.isJson()) {
      return this.parsedData;
    }
    throw new FirebaseAppError({
      code: AppErrorCode.UNABLE_TO_PARSE_RESPONSE,
      message: 'Error while parsing response data',
      cause: this.parseError as Error,
      httpResponse: toHttpResponse(this)
    });
  }

  public isJson(): boolean {
    return typeof this.parsedData !== 'undefined';
  }
}

/**
 * Represents a multipart HTTP or HTTP/2 response. Parts that constitute the response body can be accessed
 * via the multipart getter. Getters for text and data throw errors.
 */
class MultipartRequestResponse implements RequestResponse {

  public readonly status: number;
  public readonly statusText?: string;
  public readonly headers: any;
  public readonly multipart?: Buffer[];
  public readonly config?: any;

  constructor(resp: LowLevelResponse) {
    this.status = resp.status;
    this.statusText = resp.statusText;
    this.headers = resp.headers;
    this.multipart = resp.multipart;
    this.config = resp.config;
  }

  get text(): string {
    throw new FirebaseAppError({
      code: AppErrorCode.UNABLE_TO_PARSE_RESPONSE,
      message: 'Unable to parse multipart payload as text'
    });
  }

  get data(): any {
    throw new FirebaseAppError({
      code: AppErrorCode.UNABLE_TO_PARSE_RESPONSE,
      message: 'Unable to parse multipart payload as JSON'
    });
  }

  public isJson(): boolean {
    return false;
  }
}

export class RequestResponseError extends Error {
  constructor(public readonly response: RequestResponse) {
    super(`Server responded with status ${response.status}.`);
    // Set the prototype so that instanceof checks will work correctly.
    // See: https://github.com/Microsoft/TypeScript/issues/13965
    Object.setPrototypeOf(this, RequestResponseError.prototype);
  }
}

/**
 * Specifies how failing HTTP and HTTP/2 requests should be retried.
 */
export interface RetryConfig {
  /** Maximum number of times to retry a given request. */
  maxRetries: number;

  /** Response status codes that should be retried. */
  statusCodes?: number[];

  /** Low-level I/O error codes that should be retried. */
  ioErrorCodes?: string[];

  /**
   * The multiplier for exponential back off. The retry delay is calculated in seconds using the formula
   * `(2^n) * backOffFactor`, where n is the number of retries performed so far. When the `backOffFactor` is set
   * to 0, retries are not delayed. When the `backOffFactor` is 1, retry duration is doubled each iteration.
   */
  backOffFactor?: number;

  /** Maximum duration to wait before initiating a retry. */
  maxDelayInMillis: number;
}

/**
 * Default retry configuration for HTTP and HTTP/2 requests. Retries up to 4 times on connection reset and timeout
 * errors as well as 503 errors. Exposed as a function to ensure that every `RequestClient` gets its own `RetryConfig`
 * instance.
 */
export function defaultRetryConfig(): RetryConfig {
  return {
    maxRetries: 4,
    statusCodes: [503],
    ioErrorCodes: ['ECONNRESET', 'ETIMEDOUT'],
    backOffFactor: 0.5,
    maxDelayInMillis: 60 * 1000,
  };
}

/**
 * Ensures that the given `RetryConfig` object is valid.
 *
 * @param retry - The configuration to be validated.
 */
function validateRetryConfig(retry: RetryConfig): void {
  if (!validator.isNumber(retry.maxRetries) || retry.maxRetries < 0) {
    throw new FirebaseAppError({
      code: AppErrorCode.INVALID_ARGUMENT,
      message: 'maxRetries must be a non-negative integer'
    });
  }

  if (typeof retry.backOffFactor !== 'undefined') {
    if (!validator.isNumber(retry.backOffFactor) || retry.backOffFactor < 0) {
      throw new FirebaseAppError({
        code: AppErrorCode.INVALID_ARGUMENT,
        message: 'backOffFactor must be a non-negative number'
      });
    }
  }

  if (!validator.isNumber(retry.maxDelayInMillis) || retry.maxDelayInMillis < 0) {
    throw new FirebaseAppError({
      code: AppErrorCode.INVALID_ARGUMENT,
      message: 'maxDelayInMillis must be a non-negative integer'
    });
  }

  if (typeof retry.statusCodes !== 'undefined' && !validator.isArray(retry.statusCodes)) {
    throw new FirebaseAppError({ code: AppErrorCode.INVALID_ARGUMENT, message: 'statusCodes must be an array' });
  }

  if (typeof retry.ioErrorCodes !== 'undefined' && !validator.isArray(retry.ioErrorCodes)) {
    throw new FirebaseAppError({ code: AppErrorCode.INVALID_ARGUMENT, message: 'ioErrorCodes must be an array' });
  }
}

export class RequestClient {
  protected readonly retry: RetryConfig;

  constructor(retry: RetryConfig | null = defaultRetryConfig()) {
    if (retry) {
      this.retry = retry;
      validateRetryConfig(this.retry);
    }
  }

  protected createRequestResponse(resp: LowLevelResponse): RequestResponse {
    if (resp.multipart) {
      return new MultipartRequestResponse(resp);
    }
    return new DefaultRequestResponse(resp);
  }

  protected waitForRetry(delayMillis: number, signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      return Promise.reject(toAbortError(signal));
    }
    if (delayMillis > 0) {
      return new Promise((resolve, reject) => {
        const onAbort = (): void => {
          clearTimeout(timer);
          reject(toAbortError(signal!));
        };
        const timer = setTimeout(() => {
          signal?.removeEventListener('abort', onAbort);
          resolve();
        }, delayMillis);
        signal?.addEventListener('abort', onAbort, { once: true });
      });
    }
    return Promise.resolve();
  }

  /**
   * Checks if a failed request is eligible for a retry, and if so returns the duration to wait before initiating
   * the retry.
   *
   * @param retryAttempts - Number of retries completed up to now.
   * @param err - The last encountered error.
   * @returns A 2-tuple where the 1st element is the duration to wait before another retry, and the
   *     2nd element is a boolean indicating whether the request is eligible for a retry or not.
   */
  protected getRetryDelayMillis(retryAttempts: number, err: LowLevelError): [number, boolean] {
    if (!this.isRetryEligible(retryAttempts, err)) {
      return [0, false];
    }

    const response = err.response;
    if (response && response.headers['retry-after']) {
      const delayMillis = this.parseRetryAfterIntoMillis(response.headers['retry-after']);
      if (delayMillis > 0) {
        return [delayMillis, true];
      }
    }

    return [this.backOffDelayMillis(retryAttempts), true];
  }

  protected isRetryEligible(retryAttempts: number, err: LowLevelError): boolean {
    if (!this.retry) {
      return false;
    }

    if (retryAttempts >= this.retry.maxRetries) {
      return false;
    }

    if (err.response) {
      const statusCodes = this.retry.statusCodes || [];
      return statusCodes.indexOf(err.response.status) !== -1;
    }

    if (err.code) {
      const retryCodes = this.retry.ioErrorCodes || [];
      return retryCodes.indexOf(err.code) !== -1;
    }

    return false;
  }

  /**???
   * Parses the Retry-After header as a milliseconds value. Return value is negative if the Retry-After header
   * contains an expired timestamp or otherwise malformed.
   */
  protected parseRetryAfterIntoMillis(retryAfter: string): number {
    const delaySeconds: number = parseInt(retryAfter, 10);
    if (!isNaN(delaySeconds)) {
      return delaySeconds * 1000;
    }

    const date = new Date(retryAfter);
    if (!isNaN(date.getTime())) {
      return date.getTime() - Date.now();
    }
    return -1;
  }

  protected backOffDelayMillis(retryAttempts: number): number {
    if (retryAttempts === 0) {
      return 0;
    }

    if (!this.retry) {
      throw new FirebaseAppError({ code: AppErrorCode.INTERNAL_ERROR, message: 'Expected this.retry to exist.' });
    }

    const backOffFactor = this.retry.backOffFactor || 0;
    const delayInSeconds = (2 ** retryAttempts) * backOffFactor;
    return Math.min(delayInSeconds * 1000, this.retry.maxDelayInMillis);
  }
}

export class HttpClient extends RequestClient {

  constructor(retry?: RetryConfig | null) {
    super(retry);
  }

  /**
   * Sends an HTTP request to a remote server. If the server responds with a successful response (2xx), the returned
   * promise resolves with an `RequestResponse`. If the server responds with an error (3xx, 4xx, 5xx), the promise
   * rejects with an `RequestResponseError`. In case of all other errors, the promise rejects with a `FirebaseAppError`.
   * If a request fails due to a low-level network error, the client transparently retries the request once before
   * rejecting the promise.
   *
   * If the request data is specified as an object, it will be serialized into a JSON string. The application/json
   * content-type header will also be automatically set in this case. For all other payload types, the content-type
   * header should be explicitly set by the caller. To send a JSON leaf value (e.g. "foo", 5), parse it into JSON,
   * and pass as a string or a Buffer along with the appropriate content-type header.
   *
   * @param config - HTTP request to be sent.
   * @returns A promise that resolves with the response details.
   */
  public send(config: HttpRequestConfig): Promise<RequestResponse> {
    return this.sendWithRetry(config);
  }

  /**
   * Sends an HTTP request. In the event of an error, retries the HTTP request according to the
   * `RetryConfig` set on the `HttpClient`.
   *
   * @param config - HTTP request to be sent.
   * @param retryAttempts - Number of retries performed up to now.
   * @returns A promise that resolves with the response details.
   */
  private sendWithRetry(config: HttpRequestConfig, retryAttempts = 0): Promise<RequestResponse> {
    return AsyncHttpCall.invoke(config)
      .then((resp) => {
        return this.createRequestResponse(resp);
      })
      .catch((err: LowLevelError) => {
        if (isAbortError(err)) {
          throw err;
        }
        const [delayMillis, canRetry] = this.getRetryDelayMillis(retryAttempts, err);
        if (canRetry && this.retry && delayMillis <= this.retry.maxDelayInMillis) {
          return this.waitForRetry(delayMillis, config.signal).then(() => {
            if (config.signal?.aborted) {
              throw toAbortError(config.signal);
            }
            return this.sendWithRetry(config, retryAttempts + 1);
          });
        }

        if (err.response) {
          throw new RequestResponseError(this.createRequestResponse(err.response));
        }

        if (err.code === 'ETIMEDOUT') {
          throw new FirebaseAppError({
            code: AppErrorCode.NETWORK_TIMEOUT,
            message: `Error while making request: ${err.message}.`,
            cause: err
          });
        }
        throw new FirebaseAppError({
          code: AppErrorCode.NETWORK_ERROR,
          message: `Error while making request: ${err.message}. Error code: ${err.code}`,
          cause: err
        });
      });
  }
}

export class Http2Client extends RequestClient {

  constructor(retry: RetryConfig | null = defaultRetryConfig()) {
    super(retry);
  }

  /**
   * Sends an HTTP/2 request to a remote server. If the server responds with a successful response (2xx), the returned
   * promise resolves with an `RequestResponse`. If the server responds with an error (3xx, 4xx, 5xx), the promise
   * rejects with an `RequestResponseError`. In case of all other errors, the promise rejects with a `FirebaseAppError`.
   * If a request fails due to a low-level network error, the client transparently retries the request once before
   * rejecting the promise.
   *
   * If the request data is specified as an object, it will be serialized into a JSON string. The application/json
   * content-type header will also be automatically set in this case. For all other payload types, the content-type
   * header should be explicitly set by the caller. To send a JSON leaf value (e.g. "foo", 5), parse it into JSON,
   * and pass as a string or a Buffer along with the appropriate content-type header.
   *
   * @param config - HTTP/2 request to be sent.
   * @returns A promise that resolves with the response details.
   */
  public send(config: Http2RequestConfig): Promise<RequestResponse> {
    return this.sendWithRetry(config);
  }

  /**
   * Sends an HTTP/2 request. In the event of an error, retries the HTTP/2 request according to the
   * `RetryConfig` set on the `Http2Client`.
   *
   * @param config - HTTP/2 request to be sent.
   * @param retryAttempts - Number of retries performed up to now.
   * @returns A promise that resolves with the response details.
   */
  private sendWithRetry(config: Http2RequestConfig, retryAttempts = 0): Promise<RequestResponse> {
    return AsyncHttp2Call.invoke(config)
      .then((resp) => {
        return this.createRequestResponse(resp);
      })
      .catch((err: LowLevelError) => {
        const [delayMillis, canRetry] = this.getRetryDelayMillis(retryAttempts, err);
        if (canRetry && this.retry && delayMillis <= this.retry.maxDelayInMillis) {
          return this.waitForRetry(delayMillis).then(() => {
            return this.sendWithRetry(config, retryAttempts + 1);
          });
        }

        if (err.response) {
          throw new RequestResponseError(this.createRequestResponse(err.response));
        }

        if (err.code === 'ETIMEDOUT') {
          throw new FirebaseAppError({
            code: AppErrorCode.NETWORK_TIMEOUT,
            message: `Error while making request: ${err.message}.`,
            cause: err
          });
        }
        throw new FirebaseAppError({
          code: AppErrorCode.NETWORK_ERROR,
          message: `Error while making request: ${err.message}. Error code: ${err.code}`,
          cause: err
        });
      });
  }
}

/**
 * Parses a full HTTP or HTTP/2 response message containing both a header and a body.
 *
 * @param response - The HTTP or HTTP/2 response to be parsed.
 * @param config - The request configuration that resulted in the HTTP or HTTP/2 response.
 * @returns An object containing the response's parsed status, headers and the body.
 */
export function parseHttpResponse(
  response: string | Buffer, config: RequestConfig): RequestResponse {

  const responseText: string = validator.isBuffer(response) ?
    response.toString('utf-8') : response as string;
  const endOfHeaderPos: number = responseText.indexOf('\r\n\r\n');
  const headerLines: string[] = responseText.substring(0, endOfHeaderPos).split('\r\n');

  const statusLine: string = headerLines[0];
  const status: string = statusLine.trim().split(/\s/)[1];

  const headers: { [key: string]: string; } = {};
  headerLines.slice(1).forEach((line) => {
    const colonPos = line.indexOf(':');
    const name = line.substring(0, colonPos).trim().toLowerCase();
    const value = line.substring(colonPos + 1).trim();
    headers[name] = value;
  });

  let data = responseText.substring(endOfHeaderPos + 4);
  if (data.endsWith('\n')) {
    data = data.slice(0, -1);
  }
  if (data.endsWith('\r')) {
    data = data.slice(0, -1);
  }

  const lowLevelResponse: LowLevelResponse = {
    status: parseInt(status, 10),
    headers,
    data,
    config,
    request: null,
  };
  if (!validator.isNumber(lowLevelResponse.status)) {
    throw new FirebaseAppError({ code: AppErrorCode.INTERNAL_ERROR, message: 'Malformed HTTP status line.' });
  }
  return new DefaultRequestResponse(lowLevelResponse);
}

/**
 * A helper class for common functionality needed to send requests over the wire.
 * It also wraps the callback API of the Node.js standard library in a more flexible Promise API.
 */
class AsyncRequestCall {
  protected resolve: (_: any) => void;
  protected reject: (_: any) => void;
  protected options: https.RequestOptions;
  protected entity: Buffer | undefined;
  protected promise: Promise<LowLevelResponse>;

  constructor(private readonly configImpl: HttpRequestConfigImpl | Http2RequestConfigImpl) { }

  /**
   * Extracts multipart boundary from the HTTP header. The content-type header of a multipart
   * response has the form 'multipart/subtype; boundary=string'.
   *
   * If the content-type header does not exist, or does not start with
   * 'multipart/', then null will be returned.
   */
  protected getMultipartBoundary(headers: http.IncomingHttpHeaders): string | null {
    const contentType = headers['content-type'];
    if (!contentType || !contentType.startsWith('multipart/')) {
      return null;
    }

    const segments: string[] = contentType.split(';');
    const emptyObject: { [key: string]: string; } = {};
    const headerParams = segments.slice(1)
      .map((segment) => segment.trim().split('='))
      .reduce((curr, params) => {
        // Parse key=value pairs in the content-type header into properties of an object.
        if (params.length === 2) {
          const keyValuePair: { [key: string]: string; } = {};
          keyValuePair[params[0]] = params[1];
          return Object.assign(curr, keyValuePair);
        }
        return curr;
      }, emptyObject);

    return headerParams.boundary;
  }

  protected handleMultipartResponse(
    response: LowLevelResponse, respStream: Readable, boundary: string): void {

    const busboy = require('@fastify/busboy');
    const multipartParser = new busboy.Dicer({ boundary });
    const responseBuffer: Buffer[] = [];
    multipartParser.on('part', (part: any) => {
      const tempBuffers: Buffer[] = [];

      part.on('data', (partData: Buffer) => {
        tempBuffers.push(partData);
      });

      part.on('end', () => {
        responseBuffer.push(Buffer.concat(tempBuffers));
      });
    });

    multipartParser.on('finish', () => {
      response.data = undefined;
      response.multipart = responseBuffer;
      this.finalizeResponse(response);
    });

    respStream.pipe(multipartParser);
  }

  protected handleRegularResponse(response: LowLevelResponse, respStream: Readable): void {
    const responseBuffer: Buffer[] = [];
    respStream.on('data', (chunk: Buffer) => {
      responseBuffer.push(chunk);
    });

    respStream.on('error', (err) => {
      const req = response.request;
      if (req && req.destroyed) {
        return;
      }
      this.enhanceAndReject(err, null, req);
    });

    respStream.on('end', () => {
      response.data = Buffer.concat(responseBuffer).toString();
      this.finalizeResponse(response);
    });
  }

  /**
   * Finalizes the current request call in-flight by either resolving or rejecting the associated
   * promise. In the event of an error, adds additional useful information to the returned error.
   */
  protected finalizeResponse(response: LowLevelResponse): void {
    if (response.status >= 200 && response.status < 300) {
      this.resolve(response);
    } else {
      this.rejectWithError(
        'Request failed with status code ' + response.status,
        null,
        response.request,
        response,
      );
    }
  }

  /**
   * Creates a new error from the given message, and enhances it with other information available.
   * Then the promise associated with this request call is rejected with the resulting error.
   */
  protected rejectWithError(
    message: string,
    code?: string | null,
    request?: http.ClientRequest | http2.ClientHttp2Stream | null,
    response?: LowLevelResponse): void {

    const error = new Error(message);
    this.enhanceAndReject(error, code, request, response);
  }

  protected enhanceAndReject(
    error: any,
    code?: string | null,
    request?: http.ClientRequest | http2.ClientHttp2Stream | null,
    response?: LowLevelResponse): void {

    this.reject(this.enhanceError(error, code, request, response));
  }

  /**
   * Enhances the given error by adding more information to it. Specifically, the request config,
   * the underlying request and response will be attached to the error.
   */
  protected enhanceError(
    error: any,
    code?: string | null,
    request?: http.ClientRequest | http2.ClientHttp2Stream | null,
    response?: LowLevelResponse): LowLevelError {

    error.config = this.configImpl;
    if (code) {
      error.code = code;
    }
    error.request = request;
    error.response = response;
    return error;
  }
}

/**
 * A helper class for sending HTTP requests over the wire. This is a wrapper around the standard
 * http and https packages of Node.js, providing content processing, timeouts and error handling.
 * It also wraps the callback API of the Node.js standard library in a more flexible Promise API.
 */
class AsyncHttpCall extends AsyncRequestCall {
  private readonly httpConfigImpl: HttpRequestConfigImpl;
  private aborted = false;
  private abortCleanup?: () => void;

  /**
   * Sends an HTTP request based on the provided configuration.
   */
  public static invoke(config: HttpRequestConfig): Promise<LowLevelResponse> {
    return new AsyncHttpCall(config).promise;
  }

  private constructor(config: HttpRequestConfig) {
    const httpConfigImpl = new HttpRequestConfigImpl(config);
    super(httpConfigImpl);
    try {
      this.httpConfigImpl = httpConfigImpl;
      this.options = this.httpConfigImpl.buildRequestOptions();
      if (!validator.isNonNullObject(this.options.headers)) {
        this.options.headers = {};
      }
      this.entity = this.httpConfigImpl.buildEntity(this.options.headers as http.OutgoingHttpHeaders);
      this.promise = new Promise((resolve, reject) => {
        this.resolve = (value) => {
          this.cleanupAbort();
          resolve(value);
        };
        this.reject = (error) => {
          this.cleanupAbort();
          reject(error);
        };
        this.execute();
      });
    } catch (err) {
      this.promise = Promise.reject(this.enhanceError(err, null));
    }
  }

  private cleanupAbort(): void {
    if (this.abortCleanup) {
      this.abortCleanup();
      this.abortCleanup = undefined;
    }
  }

  private execute(): void {
    const signal = this.httpConfigImpl.signal;
    if (signal?.aborted) {
      this.aborted = true;
      this.reject(toAbortError(signal));
      return;
    }

    const transport: any = this.options.protocol === 'https:' ? https : http;
    const req: http.ClientRequest = transport.request(this.options, (res: http.IncomingMessage) => {
      this.handleResponse(res, req);
    });

    if (signal) {
      const onAbort = (): void => {
        this.aborted = true;
        req.destroy();
        this.reject(toAbortError(signal));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      this.abortCleanup = () => {
        signal.removeEventListener('abort', onAbort);
      };
    }

    // Handle errors
    req.on('error', (err) => {
      if (req.aborted || this.aborted) {
        return;
      }
      this.enhanceAndReject(err, null, req);
    });

    const timeout: number | undefined = this.httpConfigImpl.timeout;
    const timeoutCallback: () => void = () => {
      req.destroy();
      this.rejectWithError(`timeout of ${timeout}ms exceeded`, 'ETIMEDOUT', req);
    };
    if (timeout) {
      // Listen to timeouts and throw an error.
      req.setTimeout(timeout, timeoutCallback);
    }

    // Send the request
    req.end(this.entity);
  }

  private handleResponse(res: http.IncomingMessage, req: http.ClientRequest): void {
    if (req.aborted || this.aborted) {
      return;
    }

    if (!res.statusCode) {
      throw new FirebaseAppError({
        code: AppErrorCode.INTERNAL_ERROR,
        message: 'Expected a statusCode on the response from a ClientRequest'
      });
    }

    const response: LowLevelResponse = {
      status: res.statusCode,
      statusText: res.statusMessage ?? http.STATUS_CODES[res.statusCode] ?? '',
      headers: res.headers,
      request: req,
      data: undefined,
      config: this.httpConfigImpl,
    };
    const boundary = this.getMultipartBoundary(res.headers);
    const respStream: Readable = this.uncompressResponse(res);

    if (boundary) {
      this.handleMultipartResponse(response, respStream, boundary);
    } else {
      this.handleRegularResponse(response, respStream);
    }
  }

  private uncompressResponse(res: http.IncomingMessage): Readable {
    // Uncompress the response body transparently if required.
    let respStream: Readable = res;
    const encodings = ['gzip', 'compress', 'deflate'];
    if (res.headers['content-encoding'] && encodings.indexOf(res.headers['content-encoding']) !== -1) {
      // Add the unzipper to the body stream processing pipeline.
      const zlib: typeof zlibmod = require('zlib');
      respStream = respStream.pipe(zlib.createUnzip());
      // Remove the content-encoding in order to not confuse downstream operations.
      delete res.headers['content-encoding'];
    }
    return respStream;
  }
}

class AsyncHttp2Call extends AsyncRequestCall {
  private readonly http2ConfigImpl: Http2RequestConfigImpl;

  /**
   * Sends an HTTP2 request based on the provided configuration.
   */
  public static invoke(config: Http2RequestConfig): Promise<LowLevelResponse> {
    return new AsyncHttp2Call(config).promise;
  }

  private constructor(config: Http2RequestConfig) {
    const http2ConfigImpl = new Http2RequestConfigImpl(config);
    super(http2ConfigImpl);
    try {
      this.http2ConfigImpl = http2ConfigImpl;
      this.options = this.http2ConfigImpl.buildRequestOptions();
      if (!validator.isNonNullObject(this.options.headers)) {
        this.options.headers = {};
      }
      this.entity = this.http2ConfigImpl.buildEntity(this.options.headers as http.OutgoingHttpHeaders);
      this.promise = new Promise((resolve, reject) => {
        this.resolve = resolve;
        this.reject = reject;
        this.execute();
      });
    } catch (err) {
      this.promise = Promise.reject(this.enhanceError(err, null));
    }
  }

  private execute(): void {
    const req = this.http2ConfigImpl.http2SessionHandler.session.request({
      ':method': this.options.method,
      ':scheme': this.options.protocol!,
      ':path': this.options.path!,
      ...this.options.headers
    });

    req.on('response', (headers: IncomingHttp2Headers) => {
      this.handleHttp2Response(headers, req);
    });

    // Handle errors
    req.on('error', (err: any) => {
      if (req.aborted) {
        return;
      }
      this.enhanceAndReject(err, null, req);
    });

    const timeout: number | undefined = this.http2ConfigImpl.timeout;
    const timeoutCallback: () => void = () => {
      req.destroy();
      this.rejectWithError(`timeout of ${timeout}ms exceeded`, 'ETIMEDOUT', req);
    };

    if (timeout) {
      // Listen to timeouts and throw an error.
      req.setTimeout(timeout, timeoutCallback);
    }

    req.end(this.entity);
  }

  private handleHttp2Response(headers: IncomingHttp2Headers, stream: http2.ClientHttp2Stream): void {
    if (stream.aborted) {
      return;
    }

    if (!headers[':status']) {
      throw new FirebaseAppError({
        code: AppErrorCode.INTERNAL_ERROR,
        message: 'Expected a statusCode on the response from a ClientRequest'
      });
    }

    const response: LowLevelHttp2Response = {
      status: headers[':status'],
      headers: headers,
      request: stream,
      data: undefined,
      config: this.http2ConfigImpl,
    };

    const boundary = this.getMultipartBoundary(headers);
    const respStream: Readable = this.uncompressResponse(headers, stream);

    if (boundary) {
      this.handleMultipartResponse(response, respStream, boundary);
    } else {
      this.handleRegularResponse(response, respStream);
    }
  }

  private uncompressResponse(headers: IncomingHttp2Headers, stream: http2.ClientHttp2Stream): Readable {
    // Uncompress the response body transparently if required.
    let respStream: Readable = stream;
    const encodings = ['gzip', 'compress', 'deflate'];
    if (headers['content-encoding'] && encodings.indexOf(headers['content-encoding']) !== -1) {
      // Add the unzipper to the body stream processing pipeline.
      const zlib: typeof zlibmod = require('zlib');
      respStream = respStream.pipe(zlib.createUnzip());
      // Remove the content-encoding in order to not confuse downstream operations.
      delete headers['content-encoding'];
    }
    return respStream;
  }
}

/**
 * An adapter class with common functionality needed to extract options and entity data from a `RequestConfig`.
 */
class BaseRequestConfigImpl implements BaseRequestConfig {

  constructor(protected readonly config: RequestConfig) {
    this.config = config;
  }

  get method(): HttpMethod {
    return this.config.method;
  }

  get url(): string {
    return this.config.url;
  }

  get headers(): { [key: string]: string; } | undefined {
    return this.config.headers;
  }

  get data(): string | object | Buffer | undefined | null {
    return this.config.data;
  }

  get timeout(): number | undefined {
    return this.config.timeout;
  }

  get signal(): AbortSignal | undefined {
    return this.config.signal;
  }

  public buildEntity(headers: http.OutgoingHttpHeaders): Buffer | undefined {
    let data: Buffer | undefined;
    if (!this.hasEntity() || !this.isEntityEnclosingRequest()) {
      return data;
    }
    if (validator.isBuffer(this.data)) {
      data = this.data as Buffer;
    } else if (validator.isObject(this.data)) {
      data = Buffer.from(JSON.stringify(this.data), 'utf-8');
      if (typeof headers['content-type'] === 'undefined') {
        headers['content-type'] = 'application/json;charset=utf-8';
      }
    } else if (validator.isString(this.data)) {
      data = Buffer.from(this.data as string, 'utf-8');
    } else {
      throw new Error('Request data must be a string, a Buffer or a json serializable object');
    }
    // Add Content-Length header if data exists.
    headers['Content-Length'] = data.length.toString();
    return data;
  }

  protected buildUrl(): URL {
    const fullUrl: string = this.urlWithProtocol();
    const parsedUrl = new URL(fullUrl);
    if (!this.hasEntity() || this.isEntityEnclosingRequest()) {
      return parsedUrl;
    }
    if (!validator.isObject(this.data)) {
      throw new Error(`${this.method} requests cannot have a body`);
    }
    // Append data to query string.
    const dataObj = this.data as {[key: string]: string};
    for (const key in dataObj) {
      if (Object.prototype.hasOwnProperty.call(dataObj, key)) {
        parsedUrl.searchParams.append(key, dataObj[key]);
      }
    }
    return parsedUrl;
  }

  protected urlWithProtocol(): string {
    const fullUrl: string = this.url;
    if (fullUrl.startsWith('http://') || fullUrl.startsWith('https://')) {
      return fullUrl;
    }
    return `https://${fullUrl}`;
  }

  protected hasEntity(): boolean {
    return !!this.data;
  }

  protected isEntityEnclosingRequest(): boolean {
    // GET and HEAD requests do not support entity (body) in request.
    return this.method !== 'GET' && this.method !== 'HEAD';
  }
}

/**
 * An adapter class for extracting options and entity data from an `HttpRequestConfig`.
 */
class HttpRequestConfigImpl extends BaseRequestConfigImpl implements HttpRequestConfig {

  constructor(private readonly httpConfig: HttpRequestConfig) {
    super(httpConfig);
  }

  get httpAgent(): http.Agent | undefined {
    return this.httpConfig.httpAgent;
  }

  public buildRequestOptions(): https.RequestOptions {
    const parsed = this.buildUrl();
    const protocol = parsed.protocol;
    let port: string = parsed.port;
    if (!port) {
      const isHttps = protocol === 'https:';
      port = isHttps ? '443' : '80';
    }

    return {
      protocol,
      hostname: parsed.hostname,
      port,
      path: `${parsed.pathname}${parsed.search}`,
      method: this.method,
      agent: this.httpAgent,
      headers: Object.assign({}, this.headers),
    };
  }
}

/**
 * An adapter class for extracting options and entity data from an `Http2RequestConfig`.
 */
class Http2RequestConfigImpl extends BaseRequestConfigImpl implements Http2RequestConfig {

  constructor(private readonly http2Config: Http2RequestConfig) {
    super(http2Config);
  }

  get http2SessionHandler(): Http2SessionHandler {
    return this.http2Config.http2SessionHandler;
  }

  public buildRequestOptions(): https.RequestOptions {
    const parsed = this.buildUrl();
    // TODO(b/401051826)
    const protocol = parsed.protocol;

    return {
      protocol,
      path: `${parsed.pathname}${parsed.search}`,
      method: this.method,
      headers: Object.assign({}, this.headers),
    };
  }
}

function hasHeaderCaseInsensitive(headers: { [key: string]: string }, targetLower: string): boolean {
  return Object.keys(headers).some((key) => key.toLowerCase() === targetLower);
}

function toAbortError(signal: AbortSignal): Error {
  const reason: unknown = signal.reason;
  if (reason instanceof Error && (reason.name === 'AbortError' || reason.name === 'TimeoutError')) {
    return reason;
  }
  const message = reason instanceof Error
    ? reason.message
    : typeof reason === 'string'
      ? reason
      : 'This operation was aborted';
  const error = new Error(message);
  error.name = 'AbortError';
  (error as BaseLowLevelError).code = 'ABORT_ERR';
  return error;
}

function isAbortError(err: unknown): boolean {
  if (!(err instanceof Error)) {
    return false;
  }
  return err.name === 'AbortError'
    || err.name === 'TimeoutError'
    || (err as BaseLowLevelError).code === 'ABORT_ERR';
}

export class AuthorizedHttpClient extends HttpClient {

  constructor(private readonly app: FirebaseApp, retry?: RetryConfig | null) {
    super(retry);
  }

  public send(request: HttpRequestConfig): Promise<RequestResponse> {
    return this.getToken().then((token) => {
      const requestCopy = Object.assign({}, request);
      requestCopy.headers = Object.assign({}, request.headers);
      const authHeader = 'Authorization';
      requestCopy.headers[authHeader] = `Bearer ${token}`;

      let quotaProjectId: string | undefined;
      if (this.app.options.credential instanceof ApplicationDefaultCredential) {
        quotaProjectId = this.app.options.credential.getQuotaProjectId();
      }
      quotaProjectId = process.env.GOOGLE_CLOUD_QUOTA_PROJECT || quotaProjectId;
      if (!hasHeaderCaseInsensitive(requestCopy.headers, 'x-goog-user-project')
        && validator.isNonEmptyString(quotaProjectId)) {
        requestCopy.headers['x-goog-user-project'] = quotaProjectId;
      }

      if (!requestCopy.httpAgent && this.app.options.httpAgent) {
        requestCopy.httpAgent = this.app.options.httpAgent;
      }

      if (!hasHeaderCaseInsensitive(requestCopy.headers, 'x-goog-api-client')) {
        requestCopy.headers['X-Goog-Api-Client'] = getMetricsHeader();
      }

      return super.send(requestCopy);
    });
  }

  protected getToken(): Promise<string> {
    return this.app.INTERNAL.getToken()
      .then((accessTokenObj) => accessTokenObj.accessToken);
  }
}

export class AuthorizedHttp2Client extends Http2Client {

  constructor(private readonly app: FirebaseApp) {
    super();
  }

  public send(request: Http2RequestConfig): Promise<RequestResponse> {
    return this.getToken().then((token) => {
      const requestCopy = Object.assign({}, request);
      requestCopy.headers = Object.assign({}, request.headers);
      const authHeader = 'Authorization';
      requestCopy.headers[authHeader] = `Bearer ${token}`;

      let quotaProjectId: string | undefined;
      if (this.app.options.credential instanceof ApplicationDefaultCredential) {
        quotaProjectId = this.app.options.credential.getQuotaProjectId();
      }
      quotaProjectId = process.env.GOOGLE_CLOUD_QUOTA_PROJECT || quotaProjectId;
      if (!requestCopy.headers['x-goog-user-project'] && validator.isNonEmptyString(quotaProjectId)) {
        requestCopy.headers['x-goog-user-project'] = quotaProjectId;
      }

      if (!requestCopy.headers['X-Goog-Api-Client']) {
        requestCopy.headers['X-Goog-Api-Client'] = getMetricsHeader();
      }

      return super.send(requestCopy);
    });
  }

  protected getToken(): Promise<string> {
    return this.app.INTERNAL.getToken()
      .then((accessTokenObj) => accessTokenObj.accessToken);
  }
}

/**
 * Class that defines all the settings for the backend API endpoint.
 *
 * @param endpoint - The Firebase Auth backend endpoint.
 * @param httpMethod - The HTTP method for that endpoint.
 * @constructor
 */
export class ApiSettings {
  private requestValidator: ApiRequestCallback;
  private responseValidator: ApiResponseCallback;

  constructor(private endpoint: string, private httpMethod: HttpMethod = 'POST') {
    this.setRequestValidator(null)
      .setResponseValidator(null);
  }

  /** @returns The backend API endpoint. */
  public getEndpoint(): string {
    return this.endpoint;
  }

  /** @returns The request HTTP method. */
  public getHttpMethod(): HttpMethod {
    return this.httpMethod;
  }

  /**
   * @param requestValidator - The request validator.
   * @returns The current API settings instance.
   */
  public setRequestValidator(requestValidator: ApiRequestCallback | null): ApiSettings {
    const nullFunction: ApiRequestCallback = () => undefined;
    this.requestValidator = requestValidator || nullFunction;
    return this;
  }

  /** @returns The request validator. */
  public getRequestValidator(): ApiRequestCallback {
    return this.requestValidator;
  }

  /**
   * @param responseValidator - The response validator.
   * @returns The current API settings instance.
   */
  public setResponseValidator(responseValidator: ApiResponseCallback | null): ApiSettings {
    const nullFunction: ApiResponseCallback = () => undefined;
    this.responseValidator = responseValidator || nullFunction;
    return this;
  }

  /** @returns The response validator. */
  public getResponseValidator(): ApiResponseCallback {
    return this.responseValidator;
  }
}

/**
 * Class used for polling an endpoint with exponential backoff.
 *
 * Example usage:
 * ```
 * const poller = new ExponentialBackoffPoller();
 * poller
 *     .poll(() => {
 *       return myRequestToPoll()
 *           .then((responseData: any) => {
 *             if (!isValid(responseData)) {
 *               // Continue polling.
 *               return null;
 *             }
 *
 *             // Polling complete. Resolve promise with final response data.
 *             return responseData;
 *           });
 *     })
 *     .then((responseData: any) => {
 *       console.log(`Final response: ${responseData}`);
 *     });
 * ```
 */
export class ExponentialBackoffPoller<T> extends EventEmitter {
  private numTries = 0;
  private completed = false;

  private masterTimer: NodeJS.Timeout;
  private repollTimer: NodeJS.Timeout;

  private pollCallback?: () => Promise<T>;
  private resolve: (result: T) => void;
  private reject: (err: object) => void;

  constructor(
    private readonly initialPollingDelayMillis: number = 1000,
    private readonly maxPollingDelayMillis: number = 10000,
    private readonly masterTimeoutMillis: number = 60000) {
    super();
  }

  /**
   * Poll the provided callback with exponential backoff.
   *
   * @param callback - The callback to be called for each poll. If the
   *     callback resolves to a falsey value, polling will continue. Otherwise, the truthy
   *     resolution will be used to resolve the promise returned by this method.
   * @returns A Promise which resolves to the truthy value returned by the provided
   *     callback when polling is complete.
   */
  public poll(callback: () => Promise<T>): Promise<T> {
    if (this.pollCallback) {
      throw new Error('poll() can only be called once per instance of ExponentialBackoffPoller');
    }

    this.pollCallback = callback;
    this.on('poll', this.repoll);

    this.masterTimer = setTimeout(() => {
      if (this.completed) {
        return;
      }

      this.markCompleted();
      this.reject(new Error('ExponentialBackoffPoller deadline exceeded - Master timeout reached'));
    }, this.masterTimeoutMillis);

    return new Promise<T>((resolve, reject) => {
      this.resolve = resolve;
      this.reject = reject;
      this.repoll();
    });
  }

  private repoll(): void {
    this.pollCallback!()
      .then((result) => {
        if (this.completed) {
          return;
        }

        if (!result) {
          this.repollTimer =
            setTimeout(() => this.emit('poll'), this.getPollingDelayMillis());
          this.numTries++;
          return;
        }

        this.markCompleted();
        this.resolve(result);
      })
      .catch((err) => {
        if (this.completed) {
          return;
        }

        this.markCompleted();
        this.reject(err);
      });
  }

  private getPollingDelayMillis(): number {
    const increasedPollingDelay = Math.pow(2, this.numTries) * this.initialPollingDelayMillis;
    return Math.min(increasedPollingDelay, this.maxPollingDelayMillis);
  }

  private markCompleted(): void {
    this.completed = true;
    if (this.masterTimer) {
      clearTimeout(this.masterTimer);
    }
    if (this.repollTimer) {
      clearTimeout(this.repollTimer);
    }
  }
}

export class Http2SessionHandler {

  private http2Session: http2.ClientHttp2Session;
  private sessionErrors: Error[] = [];

  constructor(url: string) {
    this.createSession(url);
  }

  public createSession(url: string): http2.ClientHttp2Session {
    if (!this.http2Session || this.isCurrentSessionClosed) {
      this.sessionErrors = [];
      const opts: http2.SecureClientSessionOptions = {
        // Set local max concurrent stream limit to respect backend limit
        peerMaxConcurrentStreams: 100,
        ALPNProtocols: ['h2']
      };
      this.http2Session = http2.connect(url, opts);

      this.http2Session.on('goaway', (errorCode, _, opaqueData) => {
        const error = new FirebaseAppError({
          code: AppErrorCode.NETWORK_ERROR,
          message: `Error while making requests: GOAWAY - ${opaqueData?.toString()}, Error code: ${errorCode}`
        });
        this.sessionErrors.push(error);
      });

      this.http2Session.on('error', (error: any) => {
        const codePart = error?.code ? `${error.code} - ` : '';
        let errorMessage: string;
        if ((error instanceof AggregateError || error?.name === 'AggregateError') && Array.isArray(error.errors)) {
          errorMessage = `Session error while making requests: ${codePart}${error.name}: ` +
            `[${error.errors.map((e: any) => e.message).join(', ')}]`;
        } else {
          errorMessage = `Session error while making requests: ${codePart}${error?.message || 'Unknown error'}`;
        }
        const appError = new FirebaseAppError({
          code: AppErrorCode.NETWORK_ERROR,
          message: errorMessage,
          cause: error,
        });
        this.sessionErrors.push(appError);
      });
    }
    return this.http2Session;
  }

  public getErrors(): Error[] {
    return this.sessionErrors;
  }

  get session(): http2.ClientHttp2Session {
    return this.http2Session;
  }

  get isCurrentSessionClosed(): boolean {
    return !!this.http2Session?.closed;
  }

  public close(): void {
    this.http2Session?.close();
  }
}