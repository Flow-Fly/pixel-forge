# Synthetic explicit linking proof

The optional fixture mode starts with one pre-enrolled provider. The normal sign-in fixture still disables explicit linking. Real provider responses are intercepted and synthetic, and all session operations run through the mounted Better Auth handler.

The opt-in plugin starts a single-use intent tied to the authenticated owner and exact session. Its five-minute deadline starts before re-proving the existing provider. The exported OAuth state and provider authorization API initiate each redirect. The validation hook sees the verified callback profile and refuses the built-in write while recording the pending proof. A separate same-origin confirmation uses the exported linking API after checking the original live session again.

This policy is test-only. Better Auth supplies provider callbacks, state validation, sessions, the validation hook and binding persistence. The plugin supplies proof order, the shorter deadline, consent, client binding and serialized confirmation. No production lifetime is selected. No stored session or successful lookup is fabricated. Tokens and profiles are not printed.

Initial tests cover both provider orders, different candidate emails, denial of ordinary login for an unbound identity, no binding before confirmation, both providers reaching the original owner through independent clients and refusal of repeated confirmation.

The failure suite covers cancellation, expiry at exactly five minutes, acceptance immediately before expiry, sign-out, revoked sessions, wrong clients, switched owners, replay, replaced intent, concurrent confirmation and a candidate bound to another owner. Confirmation echoes the opaque preview intent ID. A final account-create hook checks expiry and the original live session at the persistence boundary. Direct linking remains disabled. The fixture serializes candidate confirmation for one owner and retains the original binding after denial.

Memory-adapter serialization is not a database isolation proof. Real provider reauthentication prompts, production session lifetimes, database uniqueness, deployment and owner interface remain unproven. The synthetic provider proves a new callback in each phase but does not demonstrate a real human repeating provider authentication. Neither cloud access nor editor authority is granted.

The Hono test boundary normalizes responses only for callback states issued by the link policy. A successful validation hook marks the exact callback Request as pending for its immediate response. A request-local WeakSet prevents a concurrent callback using the same state from borrowing that result. Provider-supplied error text never selects pending. All other callbacks for a recognized linking state get the same fixed denial with cookie cleanup preserved. Ordinary admission privacy regressions remain unchanged. Provider profiles and codes are never included in assertion differences. The pending proof and state inventory live in process memory for this test only.

An optional test-only callback advances the fake clock at the final create hook. It demonstrates that confirmation begun before expiry cannot write after the original deadline. This hook controls the clock only and never manufactures a session or persistence result.
