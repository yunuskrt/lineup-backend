import { Inject, Injectable, Logger } from '@nestjs/common';
import { AuthService } from '@thallesp/nestjs-better-auth';
import { isAPIError } from 'better-auth/api';
import { ApiException, SERVER_ERROR_MESSAGE } from '@/common/api-exception.js';
import type { Auth } from '@/auth/auth.factory.js';
import { effectiveTier, storedTier } from '@/auth/tier.js';
import { ENV } from '@/config/config.module.js';
import type { Env } from '@/config/env.schema.js';
import type {
  Session,
  SignInRequest,
  SignUpRequest,
  UpgradeGuestRequest,
  User,
} from '@/contract/auth.js';
import { reportError } from '@/observability/reporter.js';
import { PrismaService } from '@/prisma/prisma.service.js';

export const HANDLE_TAKEN = 'That handle is taken.';
export const EMAIL_TAKEN = 'That email is already registered.';
export const BAD_CREDENTIALS = 'Email or password is incorrect.';
export const NO_SESSION = 'Sign in or continue as a guest first.';
export const ALREADY_REGISTERED = 'This account is already registered.';
export const SIGN_OUT_FIRST = 'Sign out first.';
const INVALID = 'The request was not valid.';

const EMAIL_IN_USE = new Set([
  'USER_ALREADY_EXISTS',
  'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL',
]);

// Better Auth's bearer plugin names it so
export const AUTH_TOKEN_HEADER = 'set-auth-token';

// The Set-Cookie lines and bearer token to forward
export type WithCookies<T> = {
  data: T;
  cookies: string[];
  authToken: string | null;
};
type Issued = Omit<WithCookies<never>, 'data'>;

const NOTHING_ISSUED: Issued = { cookies: [], authToken: null };

// The cookie for the web, the token for mobile
export function issued(headers: Headers): Issued {
  return {
    cookies: headers.getSetCookie(),
    authToken: headers.get(AUTH_TOKEN_HEADER),
  };
}

type AuthUser = {
  id: string;
  handle: string;
  isAnonymous?: boolean | null;
  emailVerified?: boolean | null;
  tier?: unknown;
};

export function toContractUser(user: AuthUser, proEnabled: boolean): User {
  // All resolved here, never read from a request
  const isGuest = user.isAnonymous === true;
  return {
    id: user.id,
    handle: user.handle,
    isGuest,
    emailVerified: !isGuest && user.emailVerified === true,
    tier: effectiveTier(storedTier(user.tier), proEnabled),
  };
}

// The guest plugin types its user loosely
export function asAuthUser(
  user: { id: string } & Record<string, unknown>,
): AuthUser {
  if (typeof user.handle !== 'string') {
    throw new Error('Better Auth returned a user without a handle');
  }
  return {
    id: user.id,
    handle: user.handle,
    isAnonymous: user.isAnonymous === true,
    emailVerified: user.emailVerified === true,
    tier: user.tier,
  };
}

// Codes only: Better Auth's text never leaves
export function fromBetterAuth(error: unknown, logger: Logger): unknown {
  if (!isAPIError(error)) return error;

  const code = error.body?.code ?? String(error.status);
  if (EMAIL_IN_USE.has(code)) {
    return new ApiException('invalid_input', EMAIL_TAKEN);
  }
  if (code === 'INVALID_EMAIL_OR_PASSWORD') {
    return new ApiException('unauthorized', BAD_CREDENTIALS);
  }
  if (error.statusCode === 400) {
    return new ApiException('invalid_input', INVALID);
  }
  logger.error(`Better Auth refused with ${code}`);
  reportError('Auth', error, { code });
  return new ApiException('server_error', SERVER_ERROR_MESSAGE);
}

@Injectable()
export class AuthFlowService {
  private readonly logger = new Logger('Auth');

  constructor(
    private readonly betterAuth: AuthService<Auth>,
    private readonly prisma: PrismaService,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // Where the verification link sends the player
  private get verifiedCallback(): string {
    return `${this.env.WEB_APP_URL}/profile`;
  }

  // Forwards the cookie a refresh or expiry sets
  async getSession(headers: Headers): Promise<WithCookies<Session | null>> {
    try {
      const result = await this.betterAuth.api.getSession({
        headers,
        returnHeaders: true,
      });
      const found = result.response;
      return {
        data: found ? { user: this.toUser(found.user) } : null,
        ...issued(result.headers),
      };
    } catch (error) {
      // Deleted mid-refresh: the caller is signed out
      if (isAPIError(error) && error.statusCode === 401) {
        return { data: null, ...NOTHING_ISSUED };
      }
      throw fromBetterAuth(error, this.logger);
    }
  }

  async signUp(
    { email, password, handle }: SignUpRequest,
    headers: Headers,
  ): Promise<WithCookies<Session>> {
    await this.assertHandleFree(handle);
    try {
      const result = await this.betterAuth.api.signUpEmail({
        body: {
          email,
          password,
          handle,
          name: handle,
          callbackURL: this.verifiedCallback,
        },
        headers,
        returnHeaders: true,
      });
      return this.withCookies(result);
    } catch (error) {
      // Lost a race for the handle after the check
      await this.assertHandleFree(handle);
      throw fromBetterAuth(error, this.logger);
    }
  }

  async signIn(
    { email, password }: SignInRequest,
    headers: Headers,
  ): Promise<WithCookies<Session>> {
    try {
      const result = await this.betterAuth.api.signInEmail({
        body: { email, password },
        headers,
        returnHeaders: true,
      });
      return this.withCookies(result);
    } catch (error) {
      throw fromBetterAuth(error, this.logger);
    }
  }

  // Succeeds with or without a session
  async signOut(headers: Headers): Promise<WithCookies<null>> {
    try {
      const result = await this.betterAuth.api.signOut({
        headers,
        returnHeaders: true,
      });
      return { data: null, ...issued(result.headers) };
    } catch (error) {
      throw fromBetterAuth(error, this.logger);
    }
  }

  // False too for a user with no password
  async isPasswordOf(userId: string, password: string): Promise<boolean> {
    const account = await this.prisma.account.findFirst({
      where: { userId, providerId: 'credential' },
      select: { password: true },
    });
    if (!account?.password) return false;
    const { password: hasher } = await this.betterAuth.instance.$context;
    return hasher.verify({ hash: account.password, password });
  }

  // Already a guest: the same identity comes back
  async continueAsGuest(headers: Headers): Promise<WithCookies<Session>> {
    const { data: current, ...forward } = await this.getSession(headers);
    if (current?.user.isGuest) return { data: current, ...forward };
    if (current) throw new ApiException('forbidden', SIGN_OUT_FIRST);
    try {
      return await this.signInAnonymous(headers);
    } catch (error) {
      if (isAPIError(error)) throw fromBetterAuth(error, this.logger);
      // A generated handle collided; one more try
      return this.signInAnonymous(headers).catch((retry: unknown) => {
        throw fromBetterAuth(retry, this.logger);
      });
    }
  }

  // In place: the user id, and its history, stay
  async upgradeGuest(
    { email, password, handle }: UpgradeGuestRequest,
    headers: Headers,
  ): Promise<WithCookies<Session>> {
    const guest = await this.requireGuest(headers);
    const address = email.toLowerCase();
    await this.assertHandleFree(handle);
    await this.assertEmailFree(address);
    const { password: hasher } = await this.betterAuth.instance.$context;
    const hash = await hasher.hash(password);
    try {
      await this.promote(guest.id, { email: address, handle, hash });
    } catch (error) {
      if (error instanceof ApiException) throw error;
      // Lost a race for the handle or the email
      await this.assertHandleFree(handle);
      await this.assertEmailFree(address);
      throw error;
    }
    const session = await this.reissueSession(
      guest.id,
      address,
      password,
      headers,
    );
    await this.sendVerification(address);
    return session;
  }

  // Upgrade done; a failed send can't undo it
  private async sendVerification(email: string): Promise<void> {
    try {
      await this.betterAuth.api.sendVerificationEmail({
        body: { email, callbackURL: this.verifiedCallback },
      });
    } catch (error) {
      const code = isAPIError(error) ? error.body?.code : undefined;
      this.logger.error(`Verification mail not sent: ${code ?? 'error'}`);
      reportError('Mail', error, { code });
    }
  }

  private async signInAnonymous(
    headers: Headers,
  ): Promise<WithCookies<Session>> {
    const { headers: issued, response } =
      await this.betterAuth.api.signInAnonymous({
        headers,
        returnHeaders: true,
      });
    return this.withCookies({
      headers: issued,
      response: { user: asAuthUser(response.user) },
    });
  }

  private async requireGuest(headers: Headers): Promise<{ id: string }> {
    let found;
    try {
      found = await this.betterAuth.api.getSession({
        headers,
        query: { disableRefresh: true },
      });
    } catch (error) {
      throw fromBetterAuth(error, this.logger);
    }
    if (!found) throw new ApiException('unauthorized', NO_SESSION);
    if (found.user.isAnonymous !== true) {
      throw new ApiException('forbidden', ALREADY_REGISTERED);
    }
    return found.user;
  }

  private async promote(
    userId: string,
    { email, handle, hash }: { email: string; handle: string; hash: string },
  ): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      const [row] = await tx.$queryRaw<{ is_anonymous: boolean }[]>`
        SELECT is_anonymous FROM users WHERE id = ${userId}::uuid FOR UPDATE`;
      // A parallel request upgraded it first
      if (!row?.is_anonymous) {
        throw new ApiException('forbidden', ALREADY_REGISTERED);
      }
      await tx.user.update({
        where: { id: userId },
        data: {
          email,
          handle,
          name: handle,
          isAnonymous: false,
          emailVerified: false,
        },
      });
      await tx.account.create({
        data: {
          userId,
          accountId: userId,
          providerId: 'credential',
          password: hash,
        },
      });
    });
  }

  // A fresh token; the guest's old one stops working
  private async reissueSession(
    userId: string,
    email: string,
    password: string,
    headers: Headers,
  ): Promise<WithCookies<Session>> {
    try {
      const result = await this.betterAuth.api.signInEmail({
        body: { email, password },
        headers,
        returnHeaders: true,
      });
      await this.prisma.session.deleteMany({
        where: { userId, token: { not: result.response.token } },
      });
      return this.withCookies(result);
    } catch (error) {
      throw fromBetterAuth(error, this.logger);
    }
  }

  private async assertEmailFree(email: string): Promise<void> {
    const taken = await this.prisma.user.findUnique({
      where: { email },
      select: { id: true },
    });
    if (taken) throw new ApiException('invalid_input', EMAIL_TAKEN);
  }

  private async isHandleTaken(handle: string): Promise<boolean> {
    const rows = await this.prisma.$queryRaw<unknown[]>`
      SELECT 1 FROM users WHERE lower(handle) = lower(${handle}) LIMIT 1`;
    return rows.length > 0;
  }

  private async assertHandleFree(handle: string): Promise<void> {
    if (await this.isHandleTaken(handle)) {
      throw new ApiException('invalid_input', HANDLE_TAKEN);
    }
  }

  private toUser(user: AuthUser): User {
    return toContractUser(user, this.env.PRO_ENABLED);
  }

  private withCookies(result: {
    headers: Headers;
    response: { user: AuthUser };
  }): WithCookies<Session> {
    return {
      data: { user: this.toUser(result.response.user) },
      ...issued(result.headers),
    };
  }
}
