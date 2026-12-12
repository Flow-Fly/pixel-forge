# ADR 0006: One private owner library and a separate Mac deposit grant

- Date: 2026-12-12
- Status: Owner product decisions recorded; technical design proposed for review.
- Authority: [#638](https://github.com/Flow-Fly/pixel-forge/issues/638), the
  Director's record of explicit owner authorization; tasks
  [#639](https://github.com/Flow-Fly/pixel-forge/issues/639) and
  [#640](https://github.com/Flow-Fly/pixel-forge/issues/640).
- Verification: [scenario matrix](0006-private-owner-library-scenarios.md).
- Observability: none in this documentation slice; no executable path is added.

## Context and scope

The owner wants to make a new editable asset with the installed personal Pixel
Forge skill in any T3 project on one Mac, then open it privately on a second
device. [#637](https://github.com/Flow-Fly/pixel-forge/issues/637) delivers
[#636](https://github.com/Flow-Fly/pixel-forge/issues/636) under
[#524](https://github.com/Flow-Fly/pixel-forge/issues/524). The private pilot now
precedes the Local Automation Bridge and Embedded Creative Agent. The creative
proofs and browser authority in
[#523](https://github.com/Flow-Fly/pixel-forge/issues/523) remain required.

This record does not enable accounts or transfers. Runtime implementation,
provider registration, migrations, secrets, infrastructure, spending and release
require separate approved slices. [#264](https://github.com/Flow-Fly/pixel-forge/issues/264)
remains the backend deployment gate, not permission to deploy this library.
General accounts in [#404](https://github.com/Flow-Fly/pixel-forge/issues/404)
and paid continuity in [#132](https://github.com/Flow-Fly/pixel-forge/issues/132)
remain broader deferred capabilities. Their billing, history, deduplication and
trash policies are not silently adopted for this snapshot pilot.

## Accepted owner decisions

These are the confirmed choices recorded in #638, separate from the proposed
mechanisms below:

1. Enrollment is closed. An unknown principal cannot create or join an account.
2. GitHub and Google are both available in the first pilot and can reach one
   internal owner identity. Linking requires an authenticated owner and fresh
   provider proof. Matching email never admits, links or merges identities.
3. One explicit browser approval can activate the Mac across T3 threads and
   projects for add-only deposit of successful new skill `.pf` outputs after
   activation, including deliberate edit-as-copy creations.
4. The grant is revocable. It grants no listing, retrieval, replacement,
   deletion, editor control, publication, historical scan or folder watching.
5. Local creation succeeds before network delivery. Disabling or revoking
   delivery removes neither local results nor already deposited private items.

## Current contracts and proposed seams

At base `aa679c699875765309942f05a24e01fc4785e844`,
[the Hono app](../../server/src/app.ts) exposes health, not authentication or a
library API. [Backend ADR 0001](../../specs/adr/0001-backend-walking-skeleton.md)
and [#133](https://github.com/Flow-Fly/pixel-forge/issues/133) keep metadata in
PostgreSQL and exact project bytes behind
[BlobStorage](../../server/src/storage/blob-storage.ts). That internal port's
get/put/delete methods are not permissions available to a Mac client. The private
bucket must remain separate from the public website bucket.

[Shared validation](../../shared/src/project-validation.ts) owns decoding and
compatibility. [Local file import](../../src/services/project-file-import.ts)
inflates `.pf` zlib JSON and decodes it; it is not a bounded hostile-network
upload handler. [The local library](../../src/services/project-library.ts)
assigns a new local project ID on import. Later cloud retrieval should preserve
that open-as-copy behavior, with network validation added before import.
No format, persisted project field, existing file or runtime is changed here.

The personal skill is installed outside this repository. A later slice must
establish its versioned distribution and trusted completion/deposit boundary.
Editing repository documentation alone cannot activate that installed tool.

## Proposed identity lifecycle

### Enrollment and linking

Use Better Auth with the Hono/PostgreSQL boundary requested by #404. Give the
owner one immutable, opaque internal account ID. Provider bindings are unique
pairs of provider and verified provider subject; neither email, display name,
GitHub login nor filename is a library key. Google identifies users with `sub`,
not email ([Google OIDC](https://developers.google.com/identity/openid-connect/openid-connect)).
Resolve GitHub identity from the authenticated provider response, including its
numeric `id` ([GitHub authenticated user](https://docs.github.com/en/rest/users/users#get-the-authenticated-user)).
Provider profile changes do not change ownership.

Before first use, the owner and security reviewer must approve a controlled
bootstrap record associating the intended provider subject with the internal
owner ID. Evidence must include a fresh verified provider callback, exact
issuer/provider and subject, owner confirmation through an independent trusted
channel, and a reviewed one-time provisioning procedure. An email or the first
visitor is never sufficient. Bootstrap is closed by default, atomic, single-use,
and disabled afterward. No subject values or actual identities are collected
in this documentation task.

Either provider can be the approved first method. To add the other, the owner
signs in, freshly reauthenticates, chooses “Link Google” or “Link GitHub”, proves
control of the new subject, and confirms the displayed identities. Bind the
link intent to that owner, session and one-time OAuth state; verify it again at
the callback. Require fresh proof of both the existing owner and candidate
provider, with exact freshness windows approved before implementation. Cancel,
expired session, replay or changed signed-in account aborts without a binding.
Different provider emails are allowed only through this explicit proof path.
A subject bound elsewhere causes a generic collision error, never a merge or
ownership transfer. A uniqueness constraint must also reject concurrent links.

Better Auth documents `disableImplicitLinking: true` while retaining explicit
`linkSocial()`; setting all account linking to false would prevent that journey.
Disabling implicit linking **does not close enrollment**: new users can still
sign up. Add a separate server-side closed-admission check on every provision,
link and sign-in route, including alternate callback/token paths. Do not rely
on a hidden sign-up button or trusted-provider email matching.
([Better Auth account linking](https://better-auth.com/docs/concepts/users-accounts))
The documented `user.validateUserInfo` hook is a candidate enforcement seam;
prove its action coverage on the pinned version, plus transactional subject
checks, before accepting it as the admission boundary.
([Better Auth OAuth](https://better-auth.com/docs/concepts/oauth))

### Denial and recovery

Denied or unavailable sign-in leaves the local editor usable. Offer the other
already linked provider; do not create a replacement owner account. Provider
revocation prevents new proof through that method; the application's own
sessions and grants have separate revocation controls. Define provider-event
handling before release rather than claiming automatic global logout.

Unlink only with fresh owner proof and another verified, usable sign-in method.
Reject removal of the final method, including concurrent removal attempts.
Revoke sessions established through the removed binding; retain projects and
the internal owner ID. A lost provider can be replaced through the other usable
method. If both are lost, freeze remote access pending a separately reviewed
owner recovery ceremony. No email-only reset, first-visitor recovery, account
merge or destructive recreation. The owner/security reviewer must define the
independent recovery evidence and operator authority before enrollment.

### Website sessions and device switching

Propose server-backed, independently revocable sessions for each browser/device,
with explicit finite absolute and idle lifetimes and renewal rules agreed at the
security gate. Sensitive actions require fresh authentication. Validate current
session and owner membership on every private operation; reject expiry and
revocation immediately at that boundary. Avoid cookie-cache authorization for
private data: Better Auth documents a revocation delay when cached sessions are
accepted ([session management](https://better-auth.com/docs/concepts/session-management)).

Sign out invalidates the current server session, clears its cookies and private
view/cache, and offers a distinct “sign out all devices” action. All-device
sign-out revokes website sessions; Mac grants remain separately visible and
revocable. Make that distinction explicit. Offline sign-out clears the local
private view immediately and reports remote revocation as pending until the
server confirms; never claim an offline request revoked other devices.

On sign-out, expiry or account switch, cancel private fetches and discard late
responses from the old session generation. Never show a cached listing or
preview from another account. Propose no persistent private response cache in
the first pilot; bypass service-worker caches and use private no-store responses.
Local projects already imported are independent local copies and remain usable,
as do every pre-existing local file and project. Signing in does not attach or
upload them. The browser's current account never rewrites a queued Mac item's
owner or grant. A wrong account must sign out and choose the intended linked
method; it cannot claim another library by email.

### Three separate permissions

| Permission | Holder and authority | Does not authorize |
| --- | --- | --- |
| Website session | Admitted owner; private list, retrieve and open-as-copy | Automatic uploads, editor automation or publication |
| Mac deposit grant | Trusted local client; add a new private snapshot under its fixed owner/grant | Library read, replace, delete or a general website session |
| Creative Run / Automation Session | Browser policy gate; specifically approved editor capabilities | Account access or remote deposit through editor tools |

#523's prohibition on agent uploads through editor tools remains intact. The
separate local deposit client performs the owner-authorized transfer outside
the editor session. The model needs neither a cloud library view nor a secret.

### Request and credential boundary to prove

Keep production HTTPS and exact origins: `https://pixel-forge.app` for the
browser and the separately approved API origin. Review callback paths, local
origins and preview isolation; no wildcard or dynamic untrusted callback.
Specify secure, HttpOnly cookie host/path and SameSite behavior for the actual
site/API topology. Test OAuth state, nonce where applicable, PKCE support,
callback binding, CSRF/origin checks on browser mutations and rejection of
untrusted redirects. CORS alone is not authorization. Better Auth's documented
origin and CSRF protections inform this review, not a waiver of application
checks ([security](https://better-auth.com/docs/reference/security)).

Bound sign-in, link, bootstrap, activation, polling and deposit attempts with
rate limits and safe generic denials. Verify issuer, audience, expiry and scope
for non-cookie API credentials. Keep provider secrets server-side and prevent
provider access/refresh tokens from reaching the browser app, skill, prompts,
logs or project files. Record only reviewed operational categories in a future
observability slice, never tokens, content, filenames or paths. Exact limits,
cookie configuration, recovery policy and provider scopes remain future gates.
