# ADR 0006 scenario matrix

This is a documentation walkthrough of
[ADR 0006](0006-private-owner-library.md), not executed product evidence.
All identities and artifacts below are synthetic. Owner A is `owner-A`, Owner B
is an unrelated test principal, and Mac A is `mac-A`. The private pilot admits
only the owner; B exists solely in isolation tests. No real account or file is
used. Runtime acceptance and owner playtesting remain future gates.

## Identity scenarios — task #639

| ID | Setup and action | Required result | Review / later proof |
| --- | --- | --- | --- |
| I1 | An unknown first visitor uses either provider, with a matching or different email. | No account, binding, session or library admission. Local editing works. | Owner approves bootstrap ceremony; security tests every provisioning route. |
| I2 | Approved first provider proves A's enrolled subject; A freshly authenticates and explicitly links the second provider. Sign in with each on separate devices. | Both reach the same immutable internal owner and private library. No upload activation. | Verify callback identity, state, session freshness and database uniqueness. |
| I3 | An unrelated provider subject has A's verified email. | Ordinary sign-in denies; no implicit link, admission or merge. | Test separately from unknown-email enrollment denial. |
| I4 | A cancels linking, session expires, callback replays, or browser switches to B before callback. | No new binding; no state leaks to B. | Fresh proof and callback ownership must both hold. |
| I5 | Candidate subject is already bound elsewhere; concurrent links race. | Generic conflict; no ownership reassignment, account disclosure or duplicate binding. | Transactional uniqueness and negative authorization tests. |
| I6 | Provider is unavailable or access was revoked there. | Other linked method remains usable; local editor works offline. No replacement account. | Distinguish provider proof from app session revocation. |
| I7 | A unlinks a provider, then tries to remove the last usable method; repeat concurrently. | First removal requires fresh proof; final-method removal is refused atomically. Removed-method sessions revoked; files retained. | Security confirms method usability and session attribution. |
| I8 | Both provider methods are lost. | Remote access stays closed pending reviewed recovery; no email-only reset or deletion. | Owner/security must approve independent recovery evidence. |
| I9 | A expires, signs out or switches to B while a listing/download is in flight. | Clear private views, refuse old-session responses and cache reuse; preserve existing local copies. B cannot infer A's item existence. | Test browser cache, service worker, late promises and API authorization. |
| I10 | A signs out offline or requests all-device sign-out. | Local private view clears immediately; remote revocation is pending until acknowledged. All-device sign-out affects website sessions, with Mac grants separately identified. | Test reconnect and independently revocable sessions. |
| I11 | Editor is offline, signed out, or sign-in is denied. | Existing projects, import/export and local saves still work; no upload or Creative Run grant appears. | Cross-check #404, #636 and existing local import behavior. |

Identity review checklist:

- [x] Closed admission and implicit linking are distinct controls.
- [x] Both providers, fresh proof, collisions, recovery and last-method safety are specified.
- [x] Website sessions, local copies, Mac grants and editor permissions are distinct.
- [ ] Runtime security proof, actual owner enrollment and multi-device playtest.

## Deposit scenarios — task #640

Use synthetic valid files with layers, palette and at least two animation frames
with different durations. Let C1 and C2 be intentional creations of identical
bytes and C3 a different edit-as-copy; each has its own creation ID. Record the
exact input/download digest and decoded pixel/layer/palette/timing comparison.
These are proposed fixtures, not files uploaded by this slice.

| ID | Setup and action | Required result | Review / later proof |
| --- | --- | --- | --- |
| D1 | A starts activation on Mac A, checks matching code/account/global scope and approves; repeat with deny, expired code and unexpected code. | Only explicit valid approval installs a grant. No historical upload. Denial/expiry gives no authority. | Owner wording review; security proves HTTPS, bounded polling and no session token returned to skill. |
| D2 | Save before activation; delay its notification. Start another creation before activation and finish after it. Inspect a file, look up a palette, fail generation, overwrite in place, then make an edit-as-copy. | Only the post-boundary successful creation and new copy qualify. Ordering uses the completion journal, not mtime. | Prove all exclusions, including old folders, game sources, prompts, paths and ancillary files. |
| D3 | Two T3 threads in different projects finish C1 and C2 simultaneously, with the same filename and bytes. | Two queue entries and two cloud items survive. No hash/name-based merging. | Concurrent client journal and server reservation tests. |
| D4 | Save C3 offline, then reconnect; lose the commit response and retry in parallel. | Local success is immediate. One receipt/item for C3; visible queued then confirmed. No new creation ID for a retry. | Inject timeout after server commit; verify count, bytes and key. |
| D5 | Crash before local save completion, after save but before queue registration, and after queue write. | No partial upload; recorded completion recovers once with original ID/digest. Uncertain local completion is visible for recovery, without scanning directories. | Local crash-journal proof; never mark successful save failed because deposit failed. |
| D6 | Server stores object but metadata commit fails; retry, crash recovery and cleanup overlap. | Pending item is invisible; same key recovers once. Orphan cleanup waits for fenced writers and cannot delete a committed reference. | Fault injection across both resources and durable job boundary. |
| D7 | Submit changed bytes with C1's key, corrupt bytes, invalid structure or compressed expansion beyond limits. | Conflict or safe validation failure; no overwrite, confirmation or loss of local original. | Digest, compressed/decompressed bounds and shared-decoder proof. |
| D8 | Temporary failure, throttling, quota exhaustion or token expiry interrupts deposit. | Bounded retry only for transient failures; visible queue/failure. Expiry pauses unless same-grant renewal is authorized. No silent discard. | Owner approves concrete retry, retention, quota and lifetime policy. |
| D9 | Disable locally during an in-flight transfer; create while disabled; explicitly re-enable. | In-flight commit may finish; local status says so. Pending work resumes only by explicit same-grant confirmation; disabled-period output is not backfilled. | Test serialized completion/disable boundary and distinguish remote revoke. |
| D10 | Revoke while an object is staged, and separately just after commit but before response. | Revocation first prevents commit; commit first retains the item. Revoked client cannot retry for receipt or renew; status may be confirmation unknown. | Transactional ordering, stale writer fencing and owner website reconciliation. |
| D11 | Revoke Mac A while it is offline or lost; then reconnect with expired/stolen credentials. | Queued work becomes revoked; no later deposit or renewal. Existing local and committed files survive. | Owner tests remote revoke from second device; no JWT-only stale authority. |
| D12 | Website changes from A to B while A's queue is pending; separately switch the deposit client to B or reactivate A with a new grant. | Website switch does not retarget queue. Client switch pauses old work; new grant serves only future eligible output. No silent old-item replay to B or new A grant. | Persist and validate owner/device/grant generation on every queue transition. |
| D13 | Mac grant attempts list, get, replace or delete; B guesses A's known and nonexistent IDs/digests. | All unauthorized actions fail without existence disclosure or public object access. Only own submitted creation can be acknowledged by active grant. | Negative endpoint, scope, cache, error and timing tests. |
| D14 | A signs in with the linked other provider on device two, previews and opens C3 next to an existing same-name local project. | Exact download digest; editable new local ID; matching pixels/layers/palette/frame durations. Existing project preserved. No new editor grant. | Local deterministic tests, then separate owner two-device proof. |
| D15 | Download is corrupted or sign-out/account switch occurs before download completion. | No invalid import or old-account private view; existing local copies remain. | Validate before preview/import; reject late response from old session generation. |
| D16 | Model asks client for a token or arbitrary library data; untrusted local caller bypasses normal skill completion. | No secret or library access. Unsupported caller/operation rejected. | Security must prove Keychain/IPC/host privilege isolation; custody alone is insufficient. |

## Requirement coverage and evidence boundaries

| Governing requirement | Walkthrough coverage |
| --- | --- |
| #638: accepted choices separate from proposals and future gates | ADR status, accepted-owner list, proposed lifecycles and future-gate table. |
| #639 / #404: identity, recovery and browser request protections | I1–I11; identity lifecycle and request boundary. |
| #640 / #636: Mac consent, output boundary, queue and failure safety | D1–D12, D16; activation and deposit lifecycle. |
| #636: private second-device editable copy and isolation | I2, I9, D13–D15. |
| #523 / #524: updated priority without editor upload permission | Three-permission table; context and D14. |
| #132 / #133 / backend ADR: preservation and private metadata/blob split | D5–D7, D10, D14; storage recovery and deferred retention/erasure gate. |
| #264: separate operational permission | Release gate remains closed; no deployment evidence claimed. |

Documentation review checklist:

- [x] All #639 and #640 acceptance topics have a scenario or explicit future gate.
- [x] Synthetic cases cover concurrent threads, offline/reconnect, identical intentional outputs and ambiguous receipts.
- [x] Account and grant changes never silently adopt old work; revocation has an explicit commit race boundary.
- [x] Current health-only server, private storage port, shared decoder and fresh-ID local import were inspected.
- [x] Official identity, session, security and device-flow documentation was reviewed; proposals are not described as implemented features.
- [ ] Runtime tests against pinned providers and local Postgres/MinIO.
- [ ] Installed personal-skill integration and credential-custody security review.
- [ ] Owner two-provider/two-device playtest, including offline creation, revocation and byte/editability comparison.
- [ ] Separate release approval and infrastructure evidence.

Later evidence must identify exact source head, fixture digests, configuration,
executed scenarios and retained artifacts. Keep deterministic results separate
from owner observations. A passing documentation walkthrough or existing editor
test suite does not prove the future OAuth, upload, cleanup or release paths.
