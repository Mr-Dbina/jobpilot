import type { ApiResponse } from '@jobpilot/shared';

export class AppError extends Error {
  statusCode: number;
  code: string;

  constructor(statusCode: number, code: string, message: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export const ok = <T>(data: T): ApiResponse<T> => ({
  success: true,
  data,
  error: null,
});
