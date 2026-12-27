import type { Response } from 'express';
import {
  AUTH_TOKEN_HEADER,
  type WithCookies,
} from '@/auth/auth-flow.service.js';

// Forwards the cookie and token; returns the data
export function sendCookies<T>(
  res: Response,
  { data, cookies, authToken }: WithCookies<T>,
): T {
  if (cookies.length > 0) res.append('Set-Cookie', cookies);
  if (authToken) res.setHeader(AUTH_TOKEN_HEADER, authToken);
  return data;
}
