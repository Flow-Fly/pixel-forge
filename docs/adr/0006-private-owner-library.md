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

## Proposed Mac authorization and deposit lifecycle

### Activation and custody

The owner starts activation in a trusted local deposit client. The browser
requires a fresh admitted-owner session, shows the owner, recognizable Mac label,
client identity and matching one-time code, and offers explicit approve/deny.
A label is explanatory, not cryptographic proof of a physical machine. Bind the
installation to a random device identifier and protected local key/credential;
proof of possession and resistance to local caller impersonation need review.

Proposed consent wording:

> Allow this Mac to add all successful new Pixel Forge skill .pf creations to
> your private library across every T3 thread and project, including new copies
> made by editing, from activation onward. Existing files are not scanned. This
> Mac cannot read, replace, delete or publish library items. You can disable
> delivery here or revoke this Mac from the website. Local files stay saved.

The confirmation also names the selected account and explains that this is
separate from signing in and approving an editor Creative Run. Local disable and
remote revoke must remain easy to find. Do not approve unsolicited codes.

The [Better Auth device authorization documentation](https://better-auth.com/docs/plugins/device-authorization)
describes a standalone session-token flow and an OAuth Provider integration for
scoped, audience-bound access tokens. Reject the standalone session-token flow
for this client. Evaluate the scoped integration with a public native client,
only a private-deposit scope, the exact API audience, finite token lifetime,
and explicit browser consent. A scope string alone does not restrict endpoints:
the API must enforce the grant and owner on every operation. This choice is a
proposal, not proof the current repository or an installed version supports it.

Device flow is a candidate for the out-of-browser CLI, not an automatic choice
for a browser-capable Mac. Compare it with native authorization-code + PKCE
and a trusted callback in the security slice; RFC 8628 cautions against replacing
browser-based native authorization where that route is suitable.

Follow [RFC 8628](https://www.rfc-editor.org/rfc/rfc8628.html) for code expiry,
polling intervals, pending/slow-down responses and denial. Keep the device code
inside the trusted client; display the user code only in its activation UI.
The skill and model receive only activation/status outcomes, never device codes,
access/refresh tokens or a general session. Do not exchange a broad session
through the skill as a shortcut. If the pinned integration cannot issue and
revoke the required narrow authority, stop for a reviewed alternative protocol.

Credential custody belongs to a separately distributed trusted deposit client
using macOS Keychain with reviewed access controls. No credential in environment
arguments visible to the agent, stdout, prompts, tool results, project files or
ordinary logs. The caller can submit a completed creation and receive a bounded
status, not retrieve credentials or browse the library. Keychain custody alone
does not isolate an agent with arbitrary same-user shell access: the security
proof must cover client signing/access controls, IPC caller authorization,
allowed operations and the agent's actual host privileges. Until that is proven,
this is not a safe release design. The Mac scope means the activated owner's
installed personal skill across projects, not every macOS user or arbitrary app.

### Eligibility and activation boundary

Activation is effective only when server approval is committed and the client
has durably installed the grant. Use a serialized local activation generation
and completion journal, not file modification time or wall-clock comparison.
A successful output completion after that boundary captures the active grant.
A creation started earlier but successfully saved afterward qualifies; one saved
before activation does not, even if a delayed notification arrives afterward.
Record completion ordering at the trusted output boundary to make this testable.

Only successful new `.pf` outputs from creation or intentional edit-as-copy
qualify. In-place overwrite, historical scanning, import-on-login, project folder
monitoring, inspection, palette lookup and failed generation never enqueue work.
No prompts, game sources, workspace paths, ancillary files or public publication.
Only exact `.pf` bytes plus minimal receipt metadata leave the Mac; the `.pf`
contains its own project metadata and that fact belongs in consent/privacy review.
Do not send the local filename/path as transfer metadata.

At local disable, serialize a new disabled generation: no later completion is
eligible and pending transfers pause visibly. Re-enable requires an explicit
local action for the same still-valid grant and confirmation of pending work;
it never backfills outputs made while disabled. Remote revocation is terminal
for that grant. Reactivation creates a new grant and boundary, never retags old
pending work. If the client learns about revocation only after being offline,
locally queued work is marked revoked when it reconnects and cannot transfer.

### Local save and durable queue

1. Assign a random per-creation ID to a deliberate creation, independent of file
   name, project ID and content digest. Concurrent T3 threads each get their own
   ID. Retrying the same completion retains its ID; two intentional identical
   creations get different IDs and may coexist.
2. Save the complete `.pf` locally before any network attempt. Use an atomic
   completion manifest/journal to associate successful saved bytes, digest,
   creation ID and activation generation. A partial write is not a successful
   output. Failed queue persistence must not turn a successful local save into
   failure; report “saved locally; deposit registration needs recovery”.
3. Persist an immutable snapshot in a private local queue with owner ID, device
   ID, grant ID/generation, creation ID, byte length, digest and state. A local
   path may exist in this private journal for recovery; it never leaves the Mac.
   Serialize concurrent queue claims and use recoverable leases. Never reopen
   an arbitrary changing source path to decide what bytes to send.
4. After a crash, reconcile only recorded completion intents/snapshots. Verify
   durable save and digest before enqueueing. An incomplete save is ignored as
   a deposit and preserved for local recovery; uncertain completion is surfaced
   for owner action. Do not scan folders or invent a new ID to retry.
5. Send the exact bytes with the original idempotency identity. Offline work
   stays queued. Transient errors use bounded exponential backoff with jitter;
   rate-limit responses respect server delay. Validation, collision and revoked
   authority errors do not retry automatically. Concrete budgets and queue
   capacity are release gates; exhaustion becomes visible failed/paused work,
   not a silent drop or repeated unbounded traffic.

State visible to the owner: **queued** (including offline or retry scheduled),
**confirmed** (durable server receipt for this creation and digest), **failed**
(with safe retry/recovery action), **disabled** (paused locally), or **revoked**
(terminal grant). Expired tokens show queued/paused with “reauthorization
required”, never confirmed. A trusted client may renew a token only for the same
active grant under an approved renewal policy. A new approval or account cannot
silently adopt queued work. Lost responses remain queued/uncertain until an
idempotent retry confirms them; do not promise absence from the cloud.

### Private server commit and recovery

Propose an authenticated application endpoint, not direct bucket access. Validate
current owner/grant, scope, issuer, audience and expiry, then enforce compressed
size, decompressed size and structural limits before accepting zlib JSON through
the shared decoder. Check byte length and a cryptographic digest (proposed
SHA-256) independently at client, server and retrieval. A digest detects byte
mismatch; authorization and TLS establish origin. Validation may decode/migrate
in memory but must not reserialize or replace the uploaded bytes. Reject invalid
or unsupported inputs without losing the successful local result.

Use a database uniqueness key `(owner ID, grant ID, creation ID)` and immutable
byte length/digest. Same key and bytes returns the same committed receipt; same
key with different bytes returns a conflict. Different IDs with identical bytes
produce separate entries. Do not globally deduplicate or let digest queries
reveal another account's content. Store metadata in PostgreSQL, exact bytes in a
private server-owned object key scoped to the owner and reserved creation.

PostgreSQL and object storage are not one transaction. Proposed sequence:

1. Reserve an immutable pending row under the idempotency key and validate the
   grant. Concurrent requests share that reservation; only its fenced writer
   may progress it.
2. Put exact bytes under its private staging/object key and verify storage
   integrity. Never expose pending rows in listings. Repeated writes must be
   identical and fenced; never replace a committed item's bytes.
3. In a short transaction, recheck current grant authority and atomically mark
   the row committed with its receipt. Serialize this final authorization check
   against revocation of the same grant. Only this commit makes an item visible.
4. A lost response retries the same key. Object success with metadata failure
   leaves pending work for idempotent reconciliation; metadata must never claim
   confirmed while bytes are missing. A durable external job, not an in-process
   timer, reconciles pending reservations and orphaned private objects.

If revocation wins that serialized race, no later commit is allowed and the
staged object remains inaccessible pending cleanup. If the item commits first,
it stays private and retained even when its response was lost. After revocation,
retries cannot recover receipts using that credential; the owner checks the
website after signing in. The client reports revoked/confirmation unknown and
does not create a new item. Fence stale writers and wait for writer leases to
expire before orphan cleanup; never delete a referenced committed object.
Exact staging retention, reconciliation schedule and cleanup proofs remain gates.

The deposit response may acknowledge only the submitted creation, not enumerate
or fetch anything. A Mac grant cannot list, retrieve, replace or delete. A
request from another principal must get indistinguishable inaccessible/not-found
responses for known and unknown item identifiers, with no object URLs, digest
oracle, counts or other existence leaks. Test timing and error behavior as well
as status codes. Runtime storage credentials stay solely on the server.

### Revocation, switching and second-device retrieval

Device loss: the owner signs in through either linked method on another device
and revokes the Mac grant and its renewal authority. Credential theft thereafter
cannot authorize a new commit. Local disable is not remote revocation; an
already in-flight commit may finish. Explain that outcome and offer remote
revocation for stronger protection. Neither action deletes saved work.

A website account switch does not activate, redirect or replace a Mac grant.
Show the fixed deposit account in local status. Switching the deposit client's
account pauses old work, requires explicit new browser activation, and starts
a new generation for future creations. Old entries remain bound to their old
owner/grant. Resuming a still-valid old grant requires choosing that owner and
explicitly confirming its queue; revoked queues require a separately reviewed
recovery choice, never automatic reassignment, including to a new grant for A.

On the second device, a currently authenticated owner lists only committed
private items, retrieves exact stored bytes, checks their digest and validates
them before preview/import. Render previews in the browser. Open as a fresh
editable Local Project Library copy with a new local ID; no overwrite by cloud
ID or filename. Verify pixels, layers, palette, timing and animation. Stored
bytes stay exact even if an older format is migrated in memory for local use.
Existing local copies and conflict copies survive sign-out and future imports.
No cloud head update, two-way merge, revision synchronization or editor grant
is implied by opening a snapshot.

## Future decisions and release gates

These gates are unresolved proposals, not owner approval to execute them:

| Gate | Decision owner | Required evidence before the relevant implementation/release |
| --- | --- | --- |
| Enrollment and recovery | Owner + security reviewer | Exact provider subjects, independent bootstrap/recovery evidence, last-method safety, fresh-proof windows, collision behavior and closed route coverage. |
| Browser boundary | Security reviewer | Pinned Better Auth version; cookie host/path/SameSite, exact callback/API/local/preview origins, CSRF, redirects, rate limits, session lifetimes and revocation tests. |
| Device authority | Owner + security reviewer | Scoped device-flow feasibility, finite credential lifetime, renewal/rotation, grant revocation race, Keychain custody, IPC privileges and no model-visible reusable secret. |
| Activation and distribution | Owner + tool maintainer | Approved wording, Mac/account display, versioned personal-skill/client distribution, trusted save hook, local completion ordering and concurrent thread proof. |
| Storage and recovery | Owner + storage reviewer | Size/quota limits, immutable reservations, orphan recovery, queue capacity/backoff/retention, reconciliation fencing, backup/restore and ambiguous receipt recovery. No automatic purge of local results. |
| Privacy and erasure | Owner + privacy/security reviewer | Retention for queue, pending objects, snapshots and backups; explicit owner export/erasure and recovery policy. Do not inherit #132's commercial time windows without review. |
| Release | Owner + workflow director | Separate ready runtime slices, #264 infrastructure gate plus a private-library release gate, costs/secrets/migrations/deployment/rollback approval, and owner acceptance of the second-device journey. |

Before runtime work, pin and test the official documentation assumptions above;
they were read on 2026-12-12 and do not establish installed behavior. The matrix
is the proposed acceptance plan. Automated evidence must be recorded separately
from the owner's actual two-device, two-provider playtest. Public publishing,
editor grants, paid sync and full revision history remain separate work.
