# Synthetic explicit linking proof

The optional fixture mode starts with one pre-enrolled provider. The normal sign-in fixture still disables explicit linking. Real provider responses are intercepted and synthetic, and all session operations run through the mounted Better Auth handler.

The opt-in plugin starts a single-use intent tied to the authenticated owner and exact session. Its five-minute deadline starts before re-proving the existing provider. The exported OAuth state and provider authorization API initiate each redirect. The validation hook sees the verified callback profile and refuses the built-in write while recording the pending proof. A separate same-origin confirmation uses the exported linking API after checking the original live session again.

This policy is test-only. Better Auth supplies provider callbacks, state validation, sessions, the validation hook and binding persistence. The plugin supplies proof order, the shorter deadline, consent, client binding and serialized confirmation. No production lifetime is selected. No stored session or successful lookup is fabricated. Tokens and profiles are not printed.

Initial tests cover both provider orders, different candidate emails, denial of ordinary login for an unbound identity, no binding before confirmation, both providers reaching the original owner through independent clients and refusal of repeated confirmation.

Failure cases and complete delivery verification remain in progress. Memory-adapter serialization is not a database isolation proof.
