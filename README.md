# OpenID Connect

`roam.oidc` registers the `oidc` provider with `pi.sign-in`. It adds an **OpenID Connect** app for signed-in people and a public sign-in page. No core patches. No automatic enrollment. An empty configuration allows **no OIDC sign-ins**.

## Install from this folder

Use Pi Roam with the `v1/server/sign-in` API, Node 26.15.1+ and npm. Serve Pi at a dedicated HTTPS origin, e.g. `https://pi.example.org`. Configure this host in Pi's **Public address** and forward the original host and Origin header through your proxy. Keep Pi's native owner link available for recovery.

```sh
cd oidc-auth
npm ci --ignore-scripts
npm run check
npm test
pi-roam plugin install "$PWD"
```

Run the last command against the intended, running Pi. Keep the source folder in place. Use `pi-roam apply` after source edits. A deployment without development tools can use `npm ci --ignore-scripts --omit=dev` instead and skip check/test. To disable the provider: `pi-roam plugin off roam.oidc`.

## Configure

1. Sign in with the owner link. Open **OpenID Connect** in Pi's apps. Only the machine owner can edit providers and manage other people's mappings. Set the exact Pi HTTPS origin without a trailing slash. Add a provider, set a display name and the exact `issuer` from its discovery document. Save. Up to eight providers can coexist. The app shows the slot, callback and credential variable names for each one.
2. Register a **confidential web client** with the provider. Enable authorization code flow, S256 PKCE and the `openid` scope. Register the **exact callback**, including slot number. For example:

   | Slot | Provider | Issuer | Authorized redirect URI |
   | --- | --- | --- | --- |
   | 1 | Google web application | `https://accounts.google.com` | `https://pi.example.org/_pi-roam/sign-in/oidc/callback/1` |
   | 2 | Pocket ID | `https://id.example.org` (replace with your issuer) | `https://pi.example.org/_pi-roam/sign-in/oidc/callback/2` |

3. Supply credentials to the **Pi server process** via its service environment, not to a browser or agent. Replace the placeholders using your secret manager. Restart the service with the updated environment. Do not commit credentials or put them in a shared shell history.

   ```ini
   ROAM_OIDC_1_CLIENT_ID=<google-web-client-id>
   ROAM_OIDC_1_CLIENT_SECRET=<google-client-secret>
   ROAM_OIDC_2_CLIENT_ID=<pocket-id-client-id>
   ROAM_OIDC_2_CLIENT_SECRET=<pocket-id-client-secret>
   ```

   Only configure the slots you use. Credentials stay server-side (the OAuth client ID, necessarily, appears in the authorization request). Use only trusted issuers: their discovered endpoints receive the client secret. Before reusing a slot for a different provider, remove the old credentials and restart. A missing credential hides that provider from the public page.
4. **Link the owner first.** At the configured Pi origin, with an existing Pi session, press **Link my … account**. Authenticate with the IdP. Follow the return link and reopen **OpenID Connect** in the same tab. Verify the issuer and subject, then confirm within five minutes. Test sign-in in a separate private window before relying on it.
5. **Invite other people through Pi.** They redeem the invite, then follow the same linking steps. Alternatively, the owner can map an existing person's Pi ID (shown in their app) to a verified issuer and exact `sub` for this client. Never substitute an email or display name. Only the machine owner or a person with a Pi role may link or sign in. A binding cannot overwrite another person's. Remove a mapping before changing it.

## Primary sign-in and fallback

Publish `https://pi.example.org/_pi-roam/sign-in/oidc/` as the sign-in URL. **Make primary** moves a provider to the first, emphasized position; save the configuration. To skip the chooser, use `https://pi.example.org/_pi-roam/sign-in/oidc/start?slot=1`. Pi's stock signed-out screen runs without a plugin host, so this plugin cannot replace `/`. Do not unconditionally redirect `/`: that would loop after successful login. Existing owner, device and invite links still work.

## Lifecycle and security

- The server uses `openid-client` with discovery and signature verification via JWKS, issuer/audience/time/nonce checks, random state, S256 PKCE and separate callback paths. Providers must support HTTPS discovery, signed ID tokens, query-mode code responses and `client_secret_basic` or `client_secret_post`.
- Each attempt lasts five minutes, can be consumed once and requires a separate secret held in the initiating tab's session storage. The callback removes the code from the browser address and completes by same-origin POST. Linking additionally requires confirmation by the original signed-in person. Restarting loses pending attempts. Use a single Pi server, allow browser storage, rate-limit public routes and omit callback query strings from proxy logs.
- The plugin stores only settings and `(issuer, subject) → Pi person` bindings in a Pi document. No email inference, no user creation, no IdP tokens persisted. Removing a provider disables its mappings but does not delete them; re-adding its issuer restores them. Remove obsolete mappings explicitly.
- Successful logins use native `SignIns.issue`. **Unlinking, disabling an IdP account or disabling the plugin does not revoke existing Pi sessions.** Use Pi's **End sign-ins** to revoke them. Native inactivity expiry applies. No IdP session polling or single logout.
- The automated tests use an isolated Pi server and simulated discovery, token and JWKS endpoints. They do not require a real provider. Validate the actual browser redirect, provider consent and proxy configuration in your deployment.
