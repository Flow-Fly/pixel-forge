import { randomUUID } from 'node:crypto';
import type { BetterAuthOptions, BetterAuthPlugin } from 'better-auth';
import {
  APIError,
  addOAuthServerContext,
  createAuthEndpoint,
  getAuthoritativeSessionFromCtx,
  getOAuthState,
} from 'better-auth/api';
import { generateState, getOAuthCallbackPath, linkOAuthAccount } from 'better-auth/oauth2';

type Validation = NonNullable<NonNullable<BetterAuthOptions['user']>['validateUserInfo']>;
type Context = Parameters<Validation>[1];
type Proof = {
  provider: string;
  subject: string;
  profile: Record<string, unknown>;
  user: Parameters<Validation>[0]['user'];
};
type Intent = {
  id: string;
  owner: string;
  session: string;
  deadline: number;
  phase: 'existing' | 'choose' | 'candidate' | 'confirm';
  provider: string;
  proof?: Proof;
};
const origin = 'https://owner-sign-in.test';
const denied = () => new APIError('FORBIDDEN', { code: 'link_denied', message: 'Link denied' });

// This policy is a synthetic experiment. It is never mounted by the normal server.
export function ownerLinkPolicy(
  initialProvider: string,
  initialSubject: string,
  beforeWrite?: () => void
) {
  const linkStates = new Set<string>();
  const provenStates = new Set<string>();
  const intents = new Map<string, Intent>();
  const completing = new Set<string>();
  const authorized = new WeakMap<object, Intent>();
  const linkedOwners = new Set<string>();
  async function session(ctx: Context) {
    const current = await getAuthoritativeSessionFromCtx(ctx);
    if (!current) throw denied();
    return current;
  }
  async function active(ctx: Context) {
    const current = await session(ctx);
    const intent = intents.get(current.session.id);
    if (!intent || intent.owner !== current.user.id || Date.now() >= intent.deadline) {
      intents.delete(current.session.id);
      throw denied();
    }
    return { current, intent };
  }
  function post(ctx: Context) {
    if (ctx.headers?.get('origin') !== origin) throw denied();
  }
  async function challenge(ctx: Context, intent: Intent) {
    await addOAuthServerContext({ ownerLink: intent.id, phase: intent.phase });
    const provider = ctx.context.socialProviders.find((p) => p.id === intent.provider);
    if (!provider) throw denied();
    const current = await session(ctx);
    ctx.body = { callbackURL: origin + '/link-result', errorCallbackURL: origin + '/link-result' };
    const state = await generateState(ctx, {
      link: { userId: current.user.id, email: current.user.email },
    });
    linkStates.add(state.state);
    const url = await provider.createAuthorizationURL({
      state: state.state,
      codeVerifier: state.codeVerifier,
      redirectURI: ctx.context.baseURL + getOAuthCallbackPath(provider),
    });
    return ctx.json({ url: url.toString() });
  }
  const validate: Validation = async (data, ctx) => {
    if (data.source.action !== 'link-account') return;
    const writeIntent = authorized.get(ctx);
    if (writeIntent) {
      if (Date.now() >= writeIntent.deadline || linkedOwners.has(writeIntent.owner))
        return { error: 'link_denied' };
      return;
    }
    const state = await getOAuthState();
    try {
      const { intent } = await active(ctx);
      if (
        state?.serverContext?.ownerLink !== intent.id ||
        state.serverContext.phase !== intent.phase ||
        data.source.method !== 'oauth'
      )
        throw denied();
      const oauth = data.source.oauth;
      const profile = oauth?.profile as Record<string, unknown> | undefined;
      const subject = oauth?.providerId === 'google' ? profile?.sub : profile?.id;
      if (!profile || subject === undefined || oauth?.providerId !== intent.provider)
        throw denied();
      if (intent.phase === 'existing') {
        if (
          intent.owner !== 'owner-A' ||
          intent.provider !== initialProvider ||
          String(subject) !== initialSubject
        )
          throw denied();
        intent.phase = 'choose';
      } else if (intent.phase === 'candidate') {
        intent.proof = {
          provider: intent.provider,
          subject: String(subject),
          profile,
          user: data.user,
        };
        intent.phase = 'confirm';
      } else throw denied();
      const callbackState = ctx.query?.state;
      if (typeof callbackState === 'string') provenStates.add(callbackState);
      return { error: 'link_pending' };
    } catch {
      return { error: 'link_denied' };
    }
  };
  const plugin: BetterAuthPlugin = {
    id: 'synthetic-explicit-owner-link',
    endpoints: {
      beginOwnerLink: createAuthEndpoint('/owner-link/begin', { method: 'POST' }, async (ctx) => {
        post(ctx);
        const current = await session(ctx);
        if (current.user.id !== 'owner-A' || completing.has(current.user.id)) throw denied();
        const intent: Intent = {
          id: randomUUID(),
          owner: current.user.id,
          session: current.session.id,
          deadline: Date.now() + 300000,
          phase: 'existing',
          provider: initialProvider,
        };
        intents.set(current.session.id, intent);
        return challenge(ctx, intent);
      }),
      proveCandidate: createAuthEndpoint(
        '/owner-link/candidate',
        { method: 'POST' },
        async (ctx) => {
          post(ctx);
          const { intent } = await active(ctx);
          if (intent.phase !== 'choose') throw denied();
          intent.phase = 'candidate';
          intent.provider = initialProvider === 'google' ? 'github' : 'google';
          return challenge(ctx, intent);
        }
      ),
      inspectOwnerLink: createAuthEndpoint(
        '/owner-link/preview',
        { method: 'GET' },
        async (ctx) => {
          const { current, intent } = await active(ctx);
          if (intent.phase !== 'confirm' || !intent.proof) throw denied();
          return ctx.json({
            intentId: intent.id,
            ownerId: current.user.id,
            existing: { provider: initialProvider, subject: initialSubject },
            candidate: {
              provider: intent.proof.provider,
              subject: intent.proof.subject,
              email: intent.proof.user.email,
            },
          });
        }
      ),
      cancelOwnerLink: createAuthEndpoint('/owner-link/cancel', { method: 'POST' }, async (ctx) => {
        post(ctx);
        const current = await session(ctx);
        intents.delete(current.session.id);
        return ctx.json({ canceled: true });
      }),
      confirmOwnerLink: createAuthEndpoint(
        '/owner-link/confirm',
        { method: 'POST' },
        async (ctx) => {
          post(ctx);
          const { current, intent } = await active(ctx);
          if (
            intent.phase !== 'confirm' ||
            !intent.proof ||
            completing.has(current.user.id) ||
            linkedOwners.has(current.user.id) ||
            ctx.body?.intentId !== intent.id
          )
            throw denied();
          intents.delete(current.session.id);
          completing.add(current.user.id);
          try {
            const fresh = await session(ctx);
            if (
              fresh.session.id !== intent.session ||
              fresh.user.id !== intent.owner ||
              Date.now() >= intent.deadline
            )
              throw denied();
            authorized.set(ctx, intent);
            const proof = intent.proof;
            const result = await linkOAuthAccount(ctx, {
              link: { userId: current.user.id, email: current.user.email },
              userInfo: proof.user,
              profile: proof.profile,
              account: { providerId: proof.provider, accountId: proof.subject },
            });
            if (!result.linked) throw denied();
            linkedOwners.add(current.user.id);
            return ctx.json({ linked: true });
          } finally {
            authorized.delete(ctx);
            completing.delete(current.user.id);
          }
        }
      ),
    },
  };
  function normalize(request: Request, response: Response): Response {
    const url = new URL(request.url);
    const state = url.searchParams.get('state');
    if (!url.pathname.startsWith('/api/auth/callback/') || !state || !linkStates.has(state))
      return response;
    const pending = provenStates.delete(state);
    const headers = new Headers(response.headers);
    headers.set('location', origin + '/link-result?status=' + (pending ? 'pending' : 'denied'));
    return new Response(null, { status: 302, headers });
  }

  const beforeCreate: NonNullable<
    NonNullable<NonNullable<BetterAuthOptions['databaseHooks']>['account']>['create']
  >['before'] = async (account, ctx) => {
    beforeWrite?.();
    if (!ctx) return false;
    const intent = authorized.get(ctx);
    if (!intent || Date.now() >= intent.deadline || linkedOwners.has(intent.owner)) return false;
    const current = await session(ctx);
    if (
      current.session.id !== intent.session ||
      current.user.id !== intent.owner ||
      Date.now() >= intent.deadline
    )
      return false;
    if (
      account.userId !== intent.owner ||
      account.providerId !== intent.proof?.provider ||
      account.accountId !== intent.proof.subject
    )
      return false;
    return { data: account };
  };
  return { plugin, validate, beforeCreate, normalize };
}
