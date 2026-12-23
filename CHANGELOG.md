## [0.5.0-test.2]

- Place **Invite with [provider]** between **People with access** and **Share by link**, with guidance on choosing the right link.
- Open a native invitation popup with the destination, optional name, role and collapsible options. Default to Viewer, single use and 7 days. Show the finished URL, copy button and QR code.
- Create provider invitations directly in Share using the caller’s native workspace permissions. Preserve item targets, roles, expiry, use limits and notes.
- Remove the manual paste-and-convert step from provider settings. No changes to recipient sign-in or existing links.

## [0.5.0-test.1]

- Wrap a native Pi invitation in an optional OIDC sign-in and confirmation flow. Preserve Pi roles, revocation, limitations and workspace destination.
- Keep disconnectable plugin bindings and native Pi sessions. No changes to stored settings or credentials.

## [0.4.0]

- Separate profile connections, provider settings and owner-only linked account management. Add a discovery check and copyable URLs.
- Return directly to authenticated confirmation after linking. Support cancellation and optional signed display metadata without changing identity matching.
- Preserve 0.3 settings, credentials and bindings. Membership still requires a native Pi invitation or an existing eligible account.

## [0.3.0]

- Configure the client ID and write-only client secret in OpenID Connect. The secret is encrypted by Pi's native vault; rotation requires no restart.
- Breaking change: environment credentials are no longer used. After upgrading, enter the client ID and secret in the app. Existing account mappings are retained.
- Changing the issuer or client ID requires a fresh secret. Disabling OIDC deletes the saved credential.

## [0.2.0]

- Configure a single issuer in the OpenID Connect app. The sign-in page now links directly to that provider.
- Breaking change: register `/_pi-roam/sign-in/oidc/callback` and set `ROAM_OIDC_CLIENT_ID` and `ROAM_OIDC_CLIENT_SECRET`. These environment variables applied to 0.2 only.
- Preserve existing mappings and migrate the provider when only one was configured.

## [0.1.0]

- First release: invite-only OIDC, native Pi sessions, owner-managed providers, explicit mappings and self-service account linking.
