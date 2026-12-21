import { generateKeyPairSync, randomBytes, sign } from 'node:crypto';
import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { Hono } from 'hono';
import { ownerLinkPolicy } from './owner-link-policy.js';
import { expect, onTestFinished, vi } from 'vitest';

export type Provider = 'google' | 'github';
export const providers: Provider[] = ['google', 'github'];
const origin = 'https://owner-sign-in.test';
const ownerId = 'owner-A';
const ownerEmail = 'owner@example.test';
export const subjects = { google: '54321', github: '12345' };
const tokenURLs = {
  google: 'https://oauth2.googleapis.com/token',
  github: 'https://github.com/login/oauth/access_token',
};

const disabledPaths = [
  '/sign-up/email',
  '/sign-in/email',
  '/link-social',
  '/unlink-account',
  '/get-access-token',
  '/refresh-token',
  '/account-info',
  '/update-user',
  '/change-email',
  '/change-password',
  '/set-password',
  '/request-password-reset',
  '/reset-password',
  '/send-verification-email',
  '/verify-email',
  '/delete-user',
  '/delete-user/callback',
];

type Row = Record<string, unknown>;
type Profile = { subject: string; email: string; name: string };

export function createOwnerSignInFixture(
  enrolled = true,
  linking?: Provider,
  conflict = false,
  beforeLinkWrite?: () => void
) {
  const now = new Date();
  const database: Record<string, Row[]> = {
    user: enrolled
      ? [
          {
            id: ownerId,
            email: ownerEmail,
            name: 'Synthetic owner',
            emailVerified: true,
            createdAt: now,
            updatedAt: now,
          },
        ]
      : [],
    account: enrolled
      ? (linking ? [linking] : providers).map((providerId) => ({
          id: `binding-${providerId}`,
          providerId,
          accountId: subjects[providerId],
          userId: ownerId,
          createdAt: now,
          updatedAt: now,
        }))
      : [],
    session: [],
    verification: [],
  };
  if (conflict) {
    database.user.push({
      id: 'owner-B',
      email: 'other@example.test',
      name: 'Synthetic other',
      emailVerified: true,
      createdAt: now,
      updatedAt: now,
    });
    database.account.push({
      id: 'other-binding',
      providerId: 'github',
      accountId: '98765',
      userId: 'owner-B',
      createdAt: now,
      updatedAt: now,
    });
  }
  const pending: Array<{ url: string; method: string; response: Response }> = [];
  let unexpectedCalls = 0;
  let consoleCalls = 0;
  for (const method of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation(() => {
      consoleCalls += 1;
    });
  }
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    const next = pending.shift();
    if (!next || next.url !== url || next.method !== method) {
      unexpectedCalls += 1;
      throw new Error('Unexpected outbound request blocked');
    }
    return next.response;
  });
  onTestFinished(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    expect(unexpectedCalls, 'unexpected outbound request count').toBe(0);
    expect(pending.length, 'unconsumed provider responses').toBe(0);
    // Never print logger arguments: provider errors can contain credentials.
    expect(consoleCalls, 'unexpected console output count').toBe(0);
  });

  const policy = linking ? ownerLinkPolicy(linking, subjects[linking], beforeLinkWrite) : undefined;
  const auth = betterAuth({
    baseURL: origin,
    secret: randomBytes(32).toString('hex'),
    database: memoryAdapter(database),
    trustedOrigins: [origin],
    telemetry: { enabled: false },
    logger: { disabled: true },
    emailAndPassword: { enabled: false },
    account: {
      accountLinking: {
        enabled: Boolean(linking),
        disableImplicitLinking: true,
        allowDifferentEmails: Boolean(linking),
      },
    },
    databaseHooks: policy ? { account: { create: { before: policy.beforeCreate } } } : undefined,
    user: policy ? { validateUserInfo: policy.validate } : undefined,
    disabledPaths,
    plugins: [
      ...(policy ? [policy.plugin] : []),
      {
        id: 'private-owner-admission',
        async onResponse(response) {
          const location = response.headers.get('location');
          if (response.status !== 302 || !location) return;

          // Better Auth appends its error after any caller-supplied query parameters.
          const error = new URL(location, origin).searchParams.getAll('error').at(-1);
          if (error !== 'account_not_linked' && error !== 'signup_disabled') return;

          // Preserve state-cookie cleanup without revealing which admission check failed.
          const headers = new Headers(response.headers);
          headers.set('location', `${origin}/denied?error=signup_disabled`);
          return { response: new Response(null, { status: 302, headers }) };
        },
      },
    ],
    socialProviders: {
      google: {
        clientId: 'synthetic-google',
        clientSecret: 'synthetic-secret',
        disableSignUp: true,
        disableIdTokenSignIn: true,
      },
      github: {
        clientId: 'synthetic-github',
        clientSecret: 'synthetic-secret',
        disableSignUp: true,
        disableIdTokenSignIn: true,
      },
    },
  });
  const app = new Hono();
  app.all('/api/auth/*', async (context) => {
    const response = await auth.handler(context.req.raw);
    return policy ? policy.normalize(context.req.raw, response) : response;
  });

  function queueProfile(provider: Provider, changes: Partial<Profile> = {}) {
    const profile = {
      subject: subjects[provider],
      email: ownerEmail,
      name: 'Synthetic owner',
      ...changes,
    };
    const token = {
      access_token: randomBytes(24).toString('hex'),
      token_type: 'Bearer',
      expires_in: 3600,
    };
    if (provider === 'google') {
      const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
      const issuedAt = Math.floor(Date.now() / 1000);
      const header = Buffer.from(JSON.stringify({ alg: 'RS256', typ: 'JWT' })).toString(
        'base64url'
      );
      const payload = Buffer.from(
        JSON.stringify({
          iss: 'https://accounts.google.com',
          aud: 'synthetic-google',
          sub: profile.subject,
          email: profile.email,
          email_verified: true,
          name: profile.name,
          iat: issuedAt,
          exp: issuedAt + 3600,
        })
      ).toString('base64url');
      const message = `${header}.${payload}`;
      const signature = sign('RSA-SHA256', Buffer.from(message), privateKey).toString('base64url');
      pending.push({
        url: tokenURLs.google,
        method: 'POST',
        response: Response.json({ ...token, id_token: `${message}.${signature}` }),
      });
    } else {
      pending.push(
        { url: tokenURLs.github, method: 'POST', response: Response.json(token) },
        {
          url: 'https://api.github.com/user',
          method: 'GET',
          response: Response.json({
            id: Number(profile.subject),
            login: 'synthetic',
            name: profile.name,
            email: profile.email,
          }),
        },
        {
          url: 'https://api.github.com/user/emails',
          method: 'GET',
          response: Response.json([{ email: profile.email, primary: true, verified: true }]),
        }
      );
    }
  }

  function queueUnavailable(provider: Provider) {
    queueProfile(provider);
    if (provider === 'google') {
      pending[0].response = Response.json({ error: 'temporarily_unavailable' }, { status: 503 });
    } else {
      pending[1].response = Response.json({ error: 'temporarily_unavailable' }, { status: 503 });
      pending.pop();
    }
  }

  function client() {
    const cookies = new Map<string, string>();
    async function request(path: string, body?: unknown) {
      const headers = new Headers({ origin });
      headers.set('cookie', [...cookies].map(([key, value]) => `${key}=${value}`).join('; '));
      if (body !== undefined && !(body instanceof URLSearchParams)) {
        headers.set('content-type', 'application/json');
      }
      const response = await app.request(new URL(path, origin).href, {
        method: body === undefined ? 'GET' : 'POST',
        headers,
        body: body instanceof URLSearchParams ? body : JSON.stringify(body),
      });
      for (const cookie of response.headers.getSetCookie()) {
        const pair = cookie.split(';')[0];
        const separator = pair.indexOf('=');
        const key = pair.slice(0, separator);
        const value = pair.slice(separator + 1);
        if (value) cookies.set(key, value);
        else cookies.delete(key);
      }
      return response;
    }
    async function begin(provider: Provider, requestSignUp = false) {
      const response = await request('/api/auth/sign-in/social', {
        provider,
        callbackURL: `${origin}/signed-in`,
        errorCallbackURL: `${origin}/denied`,
        disableRedirect: true,
        requestSignUp,
      });
      expect(response.status).toBe(200);
      const result = (await response.json()) as { url: string };
      const authorization = new URL(result.url);
      expect(authorization.searchParams.has('state')).toBe(true);
      return authorization.searchParams.get('state')!;
    }
    async function callback(provider: Provider, state: string, error?: string) {
      const params = new URLSearchParams({ state });
      if (error) params.set('error', error);
      else params.set('code', randomBytes(24).toString('hex'));
      return request(`/api/auth/callback/${provider}?${params}`);
    }
    async function signIn(
      provider: Provider,
      changes: Partial<Profile> = {},
      requestSignUp = false
    ) {
      const state = await begin(provider, requestSignUp);
      queueProfile(provider, changes);
      return callback(provider, state);
    }
    async function signInByForm(provider: Provider, changes: Partial<Profile> = {}) {
      const state = await begin(provider);
      const path = `/api/auth/callback/${provider}`;
      const form = new URLSearchParams({ state, code: randomBytes(24).toString('hex') });
      const redirect = await request(path, form);
      expect(redirect.status).toBe(302);
      const target = new URL(redirect.headers.get('location')!);
      expect(target.origin).toBe(origin);
      expect(target.pathname).toBe(path);
      expect(target.searchParams.get('state') === state).toBe(true);
      queueProfile(provider, changes);
      return request(target.href);
    }
    async function session() {
      const response = await request('/api/auth/get-session');
      expect(response.status).toBe(200);
      const result = (await response.json()) as null | {
        user: { id: string };
        session: { id: string };
      };
      // Project only non-sensitive evidence; never print whole sessions on assertion failure.
      return result ? { ownerId: result.user.id, sessionId: result.session.id } : null;
    }
    return { request, begin, callback, signIn, signInByForm, session };
  }

  function identityState() {
    return {
      owners: database.user.map((user) => user.id),
      bindings: database.account.map(({ id, providerId, accountId, userId }) => ({
        id,
        providerId,
        accountId,
        userId,
      })),
      sessions: database.session.length,
    };
  }
  return { client, identityState, app, queueUnavailable, queueProfile };
}
