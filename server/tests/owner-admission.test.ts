import { describe, expect, it } from 'vitest';
import { createOwnerSignInFixture, providers, subjects } from './owner-sign-in-fixture.js';

function denial(response: Response) {
  expect(response.status).toBe(302);
  const location = new URL(response.headers.get('location')!);
  expect(location.pathname).toBe('/denied');
  // Only retain the public coarse error, never callback state or provider data.
  return location.searchParams.get('error');
}

async function expectPrivateRefusal(response: Response) {
  // Compare the entire redirect and body without printing sensitive values on failure.
  const target = 'https://owner-sign-in.test/denied?error=signup_disabled';
  expect(response.headers.get('location') === target).toBe(true);
  expect((await response.text()).length).toBe(0);
}

describe('closed owner admission at the Better Auth handler', () => {
  it.each(providers)(
    'refuses first-visitor enrollment through %s even with requestSignUp',
    async (provider) => {
      const fixture = createOwnerSignInFixture(false);
      const before = fixture.identityState();
      const visitor = fixture.client();
      expect(denial(await visitor.signIn(provider, {}, true))).toBe('signup_disabled');
      expect(await visitor.session()).toBeNull();
      expect(fixture.identityState()).toEqual(before);
    }
  );

  it.each(providers)(
    'refuses unbound %s subjects with fresh and matching verified emails',
    async (provider) => {
      const fixture = createOwnerSignInFixture();
      const owner = fixture.client();
      await owner.signIn(provider);
      const before = fixture.identityState();
      for (const email of ['unrelated@example.test', 'owner@example.test']) {
        const visitor = fixture.client();
        const response = await visitor.signIn(provider, { subject: '67890', email });
        expect(denial(response)).toBe('signup_disabled');
        await expectPrivateRefusal(response);
        expect(await visitor.session()).toBeNull();
        expect(fixture.identityState()).toEqual(before);
        expect((await owner.session())?.ownerId).toBe('owner-A');
      }
    }
  );

  it.each(providers)(
    'does not disclose owner existence through %s refusal results',
    async (provider) => {
      const fixture = createOwnerSignInFixture();
      const unrelated = fixture.client();
      const matching = fixture.client();
      const freshEmail = denial(
        await unrelated.signIn(provider, {
          subject: '67890',
          email: 'unrelated@example.test',
        })
      );
      const matchingEmail = denial(
        await matching.signIn(provider, {
          subject: '67890',
          email: 'owner@example.test',
        })
      );
      expect(await unrelated.session()).toBeNull();
      expect(await matching.session()).toBeNull();
      expect(matchingEmail).toBe(freshEmail);
    }
  );

  it.each(providers)('applies closed admission to %s form callbacks', async (provider) => {
    const fixture = createOwnerSignInFixture();
    const owner = fixture.client();
    await owner.signInByForm(provider);
    expect((await owner.session())?.ownerId).toBe('owner-A');
    const before = fixture.identityState();

    for (const email of ['unrelated@example.test', 'owner@example.test']) {
      const visitor = fixture.client();
      const response = await visitor.signInByForm(provider, { subject: '67890', email });
      expect(denial(response)).toBe('signup_disabled');
      await expectPrivateRefusal(response);
      expect(await visitor.session()).toBeNull();
      expect(fixture.identityState()).toEqual(before);
    }
    expect((await owner.session())?.ownerId).toBe('owner-A');
  });

  it.each(providers)(
    'does not confuse a subject from the other provider with a %s binding',
    async (provider) => {
      const fixture = createOwnerSignInFixture();
      const before = fixture.identityState();
      const visitor = fixture.client();
      const subject = provider === 'google' ? subjects.github : subjects.google;
      expect(denial(await visitor.signIn(provider, { subject }))).toBeTruthy();
      expect(await visitor.session()).toBeNull();
      expect(fixture.identityState()).toEqual(before);
    }
  );

  it.each(providers)(
    'keeps the other method usable after %s cancellation and unavailability',
    async (provider) => {
      const fixture = createOwnerSignInFixture();
      const before = fixture.identityState();
      const cancelled = fixture.client();
      const cancelState = await cancelled.begin(provider);
      expect(denial(await cancelled.callback(provider, cancelState, 'access_denied'))).toBe(
        'access_denied'
      );
      expect(await cancelled.session()).toBeNull();
      expect(fixture.identityState()).toEqual(before);

      const unavailable = fixture.client();
      const state = await unavailable.begin(provider);
      fixture.queueUnavailable(provider);
      expect(denial(await unavailable.callback(provider, state))).toBeTruthy();
      expect(await unavailable.session()).toBeNull();
      expect(fixture.identityState()).toEqual(before);

      const alternative = fixture.client();
      await alternative.signIn(provider === 'google' ? 'github' : 'google');
      expect((await alternative.session())?.ownerId).toBe('owner-A');
      expect(fixture.identityState()).toEqual({ ...before, sessions: 1 });
    }
  );

  it('disables signup, explicit linking, credential changes and provider token routes', async () => {
    const fixture = createOwnerSignInFixture();
    const owner = fixture.client();
    await owner.signIn('github');
    const before = fixture.identityState();
    const visitor = fixture.client();
    for (const client of [visitor, owner]) {
      for (const path of [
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
      ]) {
        expect(
          (
            await client.request(`/api/auth${path}`, {
              provider: 'google',
              providerId: 'google',
              email: 'owner@example.test',
              password: 'synthetic-password',
              name: 'Synthetic visitor',
            })
          ).status,
          path
        ).toBe(404);
      }
      for (const path of [
        '/sign-in/magic-link',
        '/one-tap/callback',
        '/oauth2/callback/google',
        '/device/token',
        '/sign-up/email',
        '/link-social',
        '/get-access-token',
      ]) {
        expect((await client.request(`/api/auth${path}`)).status, path).toBe(404);
      }
      for (const provider of providers) {
        const response = await client.request('/api/auth/sign-in/social', {
          provider,
          idToken: { token: 'synthetic-token' },
          requestSignUp: true,
        });
        expect(response.status).toBe(404);
        const result = (await response.json()) as { code: string };
        expect(result.code).toBe('ID_TOKEN_NOT_SUPPORTED');
      }
    }
    expect(await visitor.session()).toBeNull();
    expect((await owner.session())?.ownerId).toBe('owner-A');
    expect(fixture.identityState()).toEqual(before);
  });
});
