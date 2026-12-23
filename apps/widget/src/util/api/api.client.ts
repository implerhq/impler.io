import axios, { AxiosInstance, ResponseType } from 'axios';
import { ACCESS_KEY_NAME } from '@impler/shared';
import { ERROR_MESSAGES } from '@config';

export interface IParamObject {
  [key: string]: string | string[] | number | boolean | undefined;
}

export interface IErrorObject {
  error: string;
  message: string;
  statusCode: number;
}

export class HttpClient {
  private axiosClient: AxiosInstance;

  constructor(private backendUrl: string) {
    this.axiosClient = axios.create({
      baseURL: backendUrl + '/v1',
    });
  }

  setAuthorizationToken(token: string) {
    this.axiosClient.defaults.headers.common[ACCESS_KEY_NAME] = token;
  }

  disposeAuthorizationToken() {
    delete this.axiosClient.defaults.headers.common[ACCESS_KEY_NAME];
  }

  async get(url: string, params?: IParamObject) {
    return this.callWrapper(this.axiosClient.get.bind(this, url, { params }));
  }

  async post(url: string, body = {}, headers: Record<string, string | number> = {}, responseType?: ResponseType) {
    return this.callWrapper(this.axiosClient.post.bind(this, url, body, { headers, responseType }));
  }

  async put(url: string, body = {}) {
    return this.callWrapper(this.axiosClient.put.bind(this, url, body));
  }

  async patch(url: string, body = {}) {
    return this.callWrapper(this.axiosClient.patch.bind(this, url, body));
  }

  async delete(url: string) {
    return this.callWrapper(this.axiosClient.delete.bind(this, url));
  }

  private callWrapper(axiosCall: any) {
    return new Promise(async (resolve, reject) => {
      try {
        const response = await axiosCall();

        resolve(response.data);
      } catch (error: any) {
        // always reject a clean { statusCode, error, message } object
        if (error?.response) {
          const data = error.response.data && typeof error.response.data === 'object' ? error.response.data : {};
          let message = ERROR_MESSAGES.GENERIC;
          if (Array.isArray(data.message)) message = data.message.join(', ') || ERROR_MESSAGES.GENERIC;
          else if (typeof data.message === 'string' && data.message) message = data.message;

          return reject({
            ...data,
            statusCode: data.statusCode ?? error.response.status ?? null,
            error: typeof data.error === 'string' && data.error ? data.error : ERROR_MESSAGES.TITLE,
            message,
          } as IErrorObject);
        } else if (error?.request) {
          return reject({ statusCode: null, error: ERROR_MESSAGES.TITLE, message: ERROR_MESSAGES.NETWORK });
        } else {
          return reject({ statusCode: null, error: ERROR_MESSAGES.TITLE, message: ERROR_MESSAGES.GENERIC });
        }
      }
    });
  }
}
