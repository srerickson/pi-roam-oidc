## [0.3.0]

- Configure the client ID and write-only client secret in OpenID Connect. The secret is encrypted by Pi's native vault; rotation requires no restart.
- Breaking change: environment credentials are no longer used. After upgrading, enter the client ID and secret in the app. Existing account mappings are retained.
- Changing the issuer or client ID requires a fresh secret. Disabling OIDC deletes the saved credential.

## [0.2.0]

- Configure a single issuer in the OpenID Connect app. The sign-in page now links directly to that provider.
- Breaking change: register `/_pi-roam/sign-in/oidc/callback` and set `ROAM_OIDC_CLIENT_ID` and `ROAM_OIDC_CLIENT_SECRET`. See the README for upgrade steps.
- Preserve existing mappings and migrate the provider when only one was configured.

## [0.1.0]

- First release: invite-only OIDC, native Pi sessions, owner-managed providers, explicit mappings and self-service account linking.
