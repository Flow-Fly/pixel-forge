import { expect, it, vi } from 'vitest';
import { createOwnerSignInFixture, providers, subjects } from './owner-sign-in-fixture.js';

for (const provider of providers) {
  it(`links the other provider after ${provider} proof and explicit confirmation`, async () => {
    const f = createOwnerSignInFixture(true, provider),
      c = f.client();
    await c.signIn(provider);
    const original = await c.session();
    expect(original?.ownerId).toBe('owner-A');
    const other = provider === 'google' ? 'github' : 'google';
    const stranger = f.client();
    const denied = await stranger.signIn(other);
    expect(denied.headers.get('location')).toBe(
      'https://owner-sign-in.test/denied?error=signup_disabled'
    );
    expect(await stranger.session()).toBeNull();
    expect(f.identityState().sessions).toBe(1);
    expect(f.identityState().bindings.length).toBe(1);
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
      expect(f.identityState().bindings.length).toBe(1);
    }
    const preview = (await (await c.request('/api/auth/owner-link/preview')).json()) as {
      intentId: string;
      existing: { provider: string; subject: string };
      candidate: { provider: string; subject: string };
    };
    expect(
      preview.existing.provider === provider && preview.existing.subject === subjects[provider]
    ).toBe(true);
    expect(
      preview.candidate.provider === other && preview.candidate.subject === subjects[other]
    ).toBe(true);
    const confirmed = await c.request('/api/auth/owner-link/confirm', {
      intentId: preview.intentId,
    });
    expect(confirmed.status).toBe(200);
    expect(f.identityState().bindings.length).toBe(2);
    await bothMethodsWork(f, c, original!.ownerId);
    expect((await c.request('/api/auth/owner-link/confirm', {})).status).toBe(403);
  });
}

async function bothMethodsWork(f: Fixture, c: Client, ownerId: string) {
  const accounts = (await (await c.request('/api/auth/list-accounts')).json()) as Array<{
    providerId: string;
    accountId: string;
  }>;
  expect(accounts.map((a) => a.providerId).sort()).toEqual(['github', 'google']);
  for (const method of providers) {
    const client = f.client();
    await client.signIn(method);
    expect((await client.session())?.ownerId).toBe(ownerId);
  }
}
async function originalStillWorks(f: ReturnType<typeof createOwnerSignInFixture>) {
  const original = f.identityState().bindings.find((binding) => binding.id === 'binding-google');
  expect(
    original?.providerId === 'google' &&
      original.accountId === subjects.google &&
      original.userId === 'owner-A'
  ).toBe(true);
  const fresh = f.client();
  await fresh.signIn('google');
  expect((await fresh.session())?.ownerId).toBe('owner-A');
}

type Fixture = ReturnType<typeof createOwnerSignInFixture>;
type Client = ReturnType<Fixture['client']>;
async function challenge(f: Fixture, c: Client, stage: 'begin' | 'candidate', subject?: string) {
  const response = await c.request('/api/auth/owner-link/' + stage, {});
  expect(response.status).toBe(200);
  const { url } = (await response.json()) as { url: string };
  const provider = stage === 'begin' ? 'google' : 'github';
  f.queueProfile(provider, subject ? { subject } : {});
  const state = new URL(url).searchParams.get('state')!;
  return { state, response: await c.callback(provider, state) };
}
async function pending(f: Fixture, c: Client, subject?: string) {
  await challenge(f, c, 'begin');
  await challenge(f, c, 'candidate', subject);
  const response = await c.request('/api/auth/owner-link/preview');
  expect(response.status).toBe(200);
  return (await response.json()) as { intentId: string };
}
for (const failure of ['cancel', 'expiry', 'logout', 'other-client', 'replacement'] as const) {
  it(`refuses ${failure} before confirmation and preserves the original binding`, async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const f = createOwnerSignInFixture(true, 'google'),
        c = f.client();
      await c.signIn('google');
      const start = Date.now();
      const proof = await pending(f, c);
      let caller = c;
      if (failure === 'cancel') await c.request('/api/auth/owner-link/cancel', {});
      if (failure === 'expiry') vi.setSystemTime(start + 300000);
      if (failure === 'logout') await c.request('/api/auth/sign-out', {});
      if (failure === 'other-client') {
        caller = f.client();
        await caller.signIn('google');
      }
      if (failure === 'replacement') await pending(f, c, '98765');
      expect(
        (await caller.request('/api/auth/owner-link/confirm', { intentId: proof.intentId })).status
      ).toBe(403);
      expect(f.identityState().bindings.length).toBe(1);
      await originalStillWorks(f);
    } finally {
      vi.useRealTimers();
    }
  });
}
it('accepts just before deadline and refuses repeated concurrent confirmation', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const f = createOwnerSignInFixture(true, 'google'),
      c = f.client();
    await c.signIn('google');
    const start = Date.now(),
      proof = await pending(f, c);
    vi.setSystemTime(start + 299999);
    const responses = await Promise.all([
      c.request('/api/auth/owner-link/confirm', proof),
      c.request('/api/auth/owner-link/confirm', proof),
    ]);
    expect(responses.map((r) => r.status).sort()).toEqual([200, 403]);
    expect(f.identityState().bindings.length).toBe(2);
  } finally {
    vi.useRealTimers();
  }
});
it('rejects a callback from another session and consumes replayed state', async () => {
  const f = createOwnerSignInFixture(true, 'google'),
    a = f.client(),
    b = f.client();
  await a.signIn('google');
  await b.signIn('google');
  await challenge(f, a, 'begin');
  const begin = await a.request('/api/auth/owner-link/candidate', {});
  const { url } = (await begin.json()) as { url: string };
  const state = new URL(url).searchParams.get('state')!;
  expect((await b.callback('github', state)).headers.get('location')).toBe(
    'https://owner-sign-in.test/link-result?status=denied'
  );
  expect(f.identityState().bindings.length).toBe(1);
  expect((await b.request('/api/auth/owner-link/preview')).status).toBe(403);
  // The initiating browser may finish its own pending callback, then cannot replay it.
  f.queueProfile('github');
  expect((await a.callback('github', state)).headers.get('location')).toBe(
    'https://owner-sign-in.test/link-result?status=pending'
  );
  expect((await a.request('/api/auth/owner-link/preview')).status).toBe(200);
  expect((await a.callback('github', state)).headers.get('location')).toBe(
    'https://owner-sign-in.test/link-result?status=denied'
  );
  expect(f.identityState().bindings.length).toBe(1);
  await originalStillWorks(f);
});
it('serializes competing candidates from separate owner sessions', async () => {
  const f = createOwnerSignInFixture(true, 'google'),
    a = f.client(),
    b = f.client();
  await a.signIn('google');
  await b.signIn('google');
  const pa = await pending(f, a),
    pb = await pending(f, b, '98765');
  const results = await Promise.all([
    a.request('/api/auth/owner-link/confirm', pa),
    b.request('/api/auth/owner-link/confirm', pb),
  ]);
  expect(results.map((r) => r.status).sort()).toEqual([200, 403]);
  expect(f.identityState().bindings.length).toBe(2);
});
it('keeps direct linking disabled and refuses provider cancellation', async () => {
  const f = createOwnerSignInFixture(true, 'google'),
    c = f.client();
  await c.signIn('google');
  expect((await c.request('/api/auth/link-social', { provider: 'github' })).status).toBe(404);
  const response = await c.request('/api/auth/owner-link/begin', {});
  const { url } = (await response.json()) as { url: string };
  const canceled = await c.callback(
    'google',
    new URL(url).searchParams.get('state')!,
    'access_denied'
  );
  expect(canceled.headers.get('location')).toBe(
    'https://owner-sign-in.test/link-result?status=denied'
  );
  expect((await c.request('/api/auth/owner-link/candidate', {})).status).toBe(403);
  expect(f.identityState().bindings.length).toBe(1);
  await originalStillWorks(f);
});
it('refuses another owner’s subject without changing either binding', async () => {
  const f = createOwnerSignInFixture(true, 'google', true),
    c = f.client();
  await c.signIn('google');
  const before = f.identityState().bindings;
  const proof = await pending(f, c, '98765');
  const response = await c.request('/api/auth/owner-link/confirm', proof);
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ code: 'link_denied', message: 'Link denied' });
  expect(JSON.stringify(f.identityState().bindings) === JSON.stringify(before)).toBe(true);
  const a = f.client(),
    b = f.client();
  await a.signIn('google');
  await b.signIn('github', { subject: '98765', email: 'other@example.test' });
  expect((await a.session())?.ownerId).toBe('owner-A');
  expect((await b.session())?.ownerId).toBe('owner-B');
});
it('refuses a candidate callback after switching to another owner in the same browser', async () => {
  const f = createOwnerSignInFixture(true, 'google', true),
    c = f.client();
  await c.signIn('google');
  await challenge(f, c, 'begin');
  const response = await c.request('/api/auth/owner-link/candidate', {});
  const { url } = (await response.json()) as { url: string };
  const state = new URL(url).searchParams.get('state')!;
  await c.request('/api/auth/sign-out', {});
  await c.signIn('github', { subject: '98765', email: 'other@example.test' });
  const before = f.identityState().bindings;
  // A new sign-in replaces the state cookie, so the old callback must be rejected before provider transport.
  expect((await c.callback('github', state)).headers.get('location')).toBe(
    'https://owner-sign-in.test/link-result?status=denied'
  );
  expect(JSON.stringify(f.identityState().bindings) === JSON.stringify(before)).toBe(true);
  expect((await c.request('/api/auth/owner-link/preview')).status).toBe(403);
  expect((await c.request('/api/auth/owner-link/begin', {})).status).toBe(403);
  await originalStillWorks(f);
});
it('revoked initiating session cannot confirm a pending proof', async () => {
  const f = createOwnerSignInFixture(true, 'google'),
    a = f.client(),
    b = f.client();
  await a.signIn('google');
  const proof = await pending(f, a);
  await b.signIn('google');
  expect((await b.request('/api/auth/revoke-other-sessions', {})).status).toBe(200);
  expect((await a.request('/api/auth/owner-link/confirm', proof)).status).toBe(403);
  expect(f.identityState().bindings.length).toBe(1);
  await originalStillWorks(f);
});
for (const stage of ['begin', 'candidate'] as const) {
  it(`keeps the original method usable after ${stage} provider failure`, async () => {
    const f = createOwnerSignInFixture(true, 'google'),
      c = f.client();
    await c.signIn('google');
    if (stage === 'candidate') await challenge(f, c, 'begin');
    const response = await c.request('/api/auth/owner-link/' + stage, {});
    const { url } = (await response.json()) as { url: string };
    const provider = stage === 'begin' ? 'google' : 'github';
    f.queueUnavailable(provider);
    const failed = await c.callback(provider, new URL(url).searchParams.get('state')!);
    expect(failed.headers.get('location')).toBe(
      'https://owner-sign-in.test/link-result?status=denied'
    );
    expect(f.identityState().bindings.length).toBe(1);
    expect((await c.request('/api/auth/owner-link/preview')).status).toBe(403);
    await originalStillWorks(f);
  });
}
it('refuses an expired candidate callback before proof becomes confirmable', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const f = createOwnerSignInFixture(true, 'google'),
      c = f.client();
    await c.signIn('google');
    const start = Date.now();
    await challenge(f, c, 'begin');
    const response = await c.request('/api/auth/owner-link/candidate', {});
    const { url } = (await response.json()) as { url: string };
    vi.setSystemTime(start + 300000);
    f.queueProfile('github');
    expect(
      (await c.callback('github', new URL(url).searchParams.get('state')!)).headers.get('location')
    ).toBe('https://owner-sign-in.test/link-result?status=denied');
    expect((await c.request('/api/auth/owner-link/preview')).status).toBe(403);
    expect(f.identityState().bindings.length).toBe(1);
    await originalStillWorks(f);
  } finally {
    vi.useRealTimers();
  }
});
it('refuses expiry during the final create hook', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const start = Date.now();
    const f = createOwnerSignInFixture(true, 'google', false, () =>
        vi.setSystemTime(start + 300000)
      ),
      c = f.client();
    await c.signIn('google');
    await challenge(f, c, 'begin');
    vi.setSystemTime(start + 100000);
    await challenge(f, c, 'candidate');
    vi.setSystemTime(start + 200000);
    const proof = (await (await c.request('/api/auth/owner-link/preview')).json()) as {
      intentId: string;
    };
    expect((await c.request('/api/auth/owner-link/confirm', proof)).status).toBe(403);
    expect(f.identityState().bindings.length).toBe(1);
    await originalStillWorks(f);
  } finally {
    vi.useRealTimers();
  }
});
it('does not renew the original deadline at later proofs or preview', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  try {
    const f = createOwnerSignInFixture(true, 'google'),
      c = f.client();
    await c.signIn('google');
    const start = Date.now();
    await challenge(f, c, 'begin');
    vi.setSystemTime(start + 100000);
    await challenge(f, c, 'candidate');
    vi.setSystemTime(start + 200000);
    const proof = (await (await c.request('/api/auth/owner-link/preview')).json()) as {
      intentId: string;
    };
    vi.setSystemTime(start + 300000);
    expect((await c.request('/api/auth/owner-link/confirm', proof)).status).toBe(403);
    expect(f.identityState().bindings.length).toBe(1);
    await originalStillWorks(f);
  } finally {
    vi.useRealTimers();
  }
});
it('provider error text cannot claim a pending proof', async () => {
  const f = createOwnerSignInFixture(true, 'google'),
    c = f.client();
  await c.signIn('google');
  const response = await c.request('/api/auth/owner-link/begin', {});
  const { url } = (await response.json()) as { url: string };
  const result = await c.callback(
    'google',
    new URL(url).searchParams.get('state')!,
    'link_pending'
  );
  expect(result.headers.get('location')).toBe(
    'https://owner-sign-in.test/link-result?status=denied'
  );
  expect((await c.request('/api/auth/owner-link/preview')).status).toBe(403);
  expect(f.identityState().bindings.length).toBe(1);
  await originalStillWorks(f);
});
