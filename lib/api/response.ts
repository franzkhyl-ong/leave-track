import { NextResponse } from 'next/server';
import { ERROR_STATUS, type ErrorCode } from '@/lib/api/errors';

/**
 * Standard API envelope. Edge/proxy-safe: no logger or Node-only imports here.
 */
export interface ApiSuccess<T> {
  success: true;
  data: T;
}

export interface ApiFailure {
  success: false;
  error: { code: ErrorCode; message: string };
}

export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;

export function ok<T>(data: T, init?: ResponseInit): NextResponse<ApiSuccess<T>> {
  return NextResponse.json({ success: true, data }, init);
}

export function fail(
  code: ErrorCode,
  message: string,
  init?: Omit<ResponseInit, 'status'>,
): NextResponse<ApiFailure> {
  return NextResponse.json(
    { success: false, error: { code, message } },
    { ...init, status: ERROR_STATUS[code] },
  );
}
