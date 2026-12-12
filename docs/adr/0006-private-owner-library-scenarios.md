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
