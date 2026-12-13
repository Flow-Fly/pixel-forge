import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { createOwnerSignInFixture, providers } from './owner-sign-in-fixture.js';

describe('returning owner sign-in through real Better Auth callbacks', () => {
  it('gives independent Google and GitHub clients separate sessions for one owner', async () => {
    const fixture = createOwnerSignInFixture();
    const before = fixture.identityState();
    const google = fixture.client();
    const github = fixture.client();
    for (const [client, provider] of [
      [google, 'google'],
      [github, 'github'],
    ] as const) {
      const response = await client.signIn(provider);
      expect(response.status).toBe(302);
      expect(new URL(response.headers.get('location')!).pathname).toBe('/signed-in');
      expect((await client.session())?.ownerId).toBe('owner-A');
    }
    expect((await google.session())?.sessionId === (await github.session())?.sessionId).toBe(false);
    expect(fixture.identityState()).toEqual({ ...before, sessions: 2 });
    expect(await fixture.client().session()).toBeNull();
    for (const client of [google, github]) {
      expect((await client.request('/api/deposits', {})).status).toBe(404);
      expect((await client.request('/api/automation', {})).status).toBe(404);
    }
  });

  it.each(providers)('keeps the immutable owner when the %s profile changes', async (provider) => {
    const fixture = createOwnerSignInFixture();
    const first = fixture.client();
    await first.signIn(provider);
    const before = fixture.identityState();
    const returning = fixture.client();
    const response = await returning.signIn(provider, {
      email: 'changed@example.test',
      name: 'Changed synthetic profile',
    });
    expect(response.status).toBe(302);
    expect(new URL(response.headers.get('location')!).pathname).toBe('/signed-in');
    expect((await returning.session())?.ownerId).toBe('owner-A');
    expect((await first.session())?.ownerId).toBe('owner-A');
    expect(fixture.identityState()).toEqual({ ...before, sessions: 2 });
  });

  it('leaves the normal health-only app usable without auth settings', async () => {
    const app = createApp({
      allowedOrigins: [],
      buildRevision: 'test-only',
      host: '127.0.0.1',
      port: 3001,
    });
    const response = await app.request('/api/health');
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      revision: 'test-only',
      service: 'pixel-forge-api',
      status: 'ok',
      version: '0.1.0',
    });
    expect((await app.request('/api/auth/get-session')).status).toBe(404);
    expect((await app.request('/api/auth/sign-in/social', { method: 'POST' })).status).toBe(404);
  });
});
