import { expect, it } from 'vitest';
import { createOwnerSignInFixture, providers } from './owner-sign-in-fixture.js';

for (const provider of providers) {
  it(`links the other provider after ${provider} proof and explicit confirmation`, async () => {
    const f = createOwnerSignInFixture(true, provider),
      c = f.client();
    await c.signIn(provider);
    const original = await c.session();
    const other = provider === 'google' ? 'github' : 'google';
    await f.client().signIn(other);
    expect(f.identityState().bindings).toHaveLength(1);
    for (const [path, p] of [
      ['begin', provider],
      ['candidate', other],
    ] as const) {
      const response = await c.request('/api/auth/owner-link/' + path, {});
      expect(response.status).toBe(200);
      const { url } = (await response.json()) as { url: string };
      f.queueProfile(p, p === other ? { email: 'different@example.test' } : {});
      const result = await c.callback(p, new URL(url).searchParams.get('state')!);
      expect(result.headers.get('location')).toBe(
        'https://owner-sign-in.test/link-result?status=pending'
      );
      expect(f.identityState().bindings).toHaveLength(1);
    }
    expect((await c.request('/api/auth/owner-link/preview')).status).toBe(200);
    const confirmed = await c.request('/api/auth/owner-link/confirm', {});
    expect(confirmed.status).toBe(200);
    expect(f.identityState().bindings).toHaveLength(2);
    for (const method of providers) {
      const client = f.client();
      await client.signIn(method);
      expect((await client.session())?.ownerId).toBe(original?.ownerId);
    }
    expect((await c.request('/api/auth/owner-link/confirm', {})).status).toBe(403);
  });
}
