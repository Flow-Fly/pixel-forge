# Local owner sign-in proof — delivery slice #648

This fixture uses Better Auth **1.7.30**, its public
`better-auth/adapters/memory` adapter, the existing server Vitest runner and a
test-only Hono `auth.handler(request)` mount. It does not configure the normal
server. Each case creates a new store, secret and independent cookie jars.
Only provider HTTP transport is replaced. Unexpected fetches throw, are counted
and fail teardown even if the framework catches the exception. Telemetry is
disabled. Queued provider responses must all be consumed. Console calls are
captured without printing their arguments and fail teardown.

## Observed scenarios

| Scenario                              | Evidence                                                                                                                        | Outcome                                 |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
| I2, returning pre-bound identities    | `owner-sign-in.test.ts`: Google and GitHub callbacks, separate clients, real session reads, one owner/two bindings/two sessions | Passed                                  |
| I2, profile changes                   | Same provider subject with changed email/name, old and new sessions still resolve the immutable owner                           | Passed for both providers               |
| I1, empty store                       | Real sign-in/callback, including `requestSignUp: true`; no user, binding or session created                                     | Passed for both providers               |
| I1/I3, unbound subject                | Fresh and matching verified emails refused; existing owner session survives; owner/binding/session state unchanged              | Passed for both providers               |
| I3, no account-existence disclosure   | Compare public refusal errors for fresh and matching email                                                                      | **Blocked: two retained failing tests** |
| Provider/subject identity             | A Google subject equal to the pre-bound GitHub subject is refused                                                               | Passed                                  |
| I6, cancellation/unavailable provider | No replacement identity or session; other pre-bound method succeeds                                                             | Passed for both providers               |
| I11, authority separation             | Fresh client signed out, deposit/automation paths absent; normal app health unchanged and auth routes absent                    | Passed at the test server boundary only |

The required non-disclosure assertions intentionally remain ordinary failing
tests, not skipped or expected failures. An unbound subject with a fresh email
receives `signup_disabled`; the same subject with the existing owner's email
receives `account_not_linked`. Both are 302 redirects to the same error path,
but their query parameters reveal the distinction. No session or binding is
created in either case. #650 is therefore incomplete and the PR must stay draft.

In this pinned package, `handleOAuthUserInfo` in
`better-auth/dist/oauth2/link-account.mjs` returns the email-match linking error
before `user.validateUserInfo` runs; its fresh-user branch returns the disabled
signup error before that hook too. The callback preserves those errors in its
redirect. The documented validation hook alone does not homogenize these two
refusals. No error-rewriting wrapper or alternate authentication service has
been added. A separately reviewed decision is needed before choosing a repair.

## Entry-point inventory

All paths below are relative to `/api/auth` in this fixture only. Inspected
against the pinned `dist/api/index.mjs` and route implementations.

- Enabled admission: `POST /sign-in/social`, `GET /callback/:id` for Google and
  GitHub. `POST /callback/:id` is also registered by Better Auth and redirects
  to the GET handler; that form path has not yet been exercised in this proof.
- Direct ID-token branch of social sign-in: `disableIdTokenSignIn: true` for
  both providers; requests from both anonymous and signed-in clients return
  `ID_TOKEN_NOT_SUPPORTED` without outbound calls.
- Enrollment: each provider has `disableSignUp: true`; email/password is off
  and `/sign-up/email`, `/sign-in/email` are disabled. The explicit signup
  request flag cannot reopen enrollment.
- Implicit email linking: `accountLinking.enabled: false` and
  `disableImplicitLinking: true`. This is separate from closing new-user signup.
  Explicit `/link-social` and `/unlink-account` paths are disabled, including
  for the authenticated owner. No enrollment or linking fixture endpoint exists.
- Provider token/profile access: `/get-access-token`, `/refresh-token`,
  `/account-info` disabled. Profile, email, password, email verification,
  reset-request and account-deletion mutation paths are also disabled; the
  test probes them at the handler boundary.
- No plugins: magic link, One Tap, generic OAuth, OAuth proxy, device auth and
  OAuth-provider grants are not installed. Representative absent paths return 404. No API key, bearer-session or custom token plugin is configured.
- Existing-session operations remain framework defaults: `/get-session`,
  `/sign-out`, `/list-sessions`, `/revoke-session`, `/revoke-sessions`,
  `/revoke-other-sessions`, `/update-session`, `/list-accounts`. Only session
  reads are proven here. `/verify-password` and `/reset-password/:token` remain
  registered, with no passwords or reset-token producer enabled. `/ok` and
  `/error` remain framework utility routes. These are not new-account admission
  paths; session lifecycle and recovery remain unproven.

## Dependency and evidence boundaries

The exact dev-only lock has SHA-256
`335a60a6fc0fc418034b65ffe11f403a17ef24ba60da09f4cf1e873122071c89`.
It adds 20 MIT dev packages under the server workspace and changes no existing
resolved dependency. Node 22.22.3 imports and focused tests work. A fresh install
with the Dockerfile production flags installs 31 packages: all 6,561 dependency
files match the director's baseline, excluding npm's hidden lock metadata.
Better Auth is absent. The candidate audit introduces no advisory IDs relative
to the baseline; existing repository advisories remain. This is a local package
closure check, not a local Docker image execution.

The memory adapter is a development store, not proof of persistent uniqueness,
transaction isolation or production callback security. Google's callback path
in this version decodes the ID token received from the token endpoint; the
fixture returns a synthetic signed token but does not claim production signature
or issuer/audience/nonce validation. Actual providers, HTTPS deployment, rate
limits, enrollment, explicit linking, collisions, recovery, last-method safety,
session revocation, account switching, editor offline behavior and all uploads
remain deferred. No actual provider requests, credentials or profiles are used.

Documentation consulted, then checked against installed source:
[Hono integration](https://better-auth.com/docs/integrations/hono),
[OAuth validation](https://better-auth.com/docs/concepts/oauth), and
[account linking](https://better-auth.com/docs/concepts/users-accounts).
