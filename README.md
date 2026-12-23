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

Pi Roam uses **one OIDC provider at a time**. Keep a native owner link available while setting it up.

1. Sign in as the owner and open **OpenID Connect** in Pi's apps. Enter the Pi HTTPS origin without a trailing slash (for example, `https://pi.example.org`), a display name, and the exact `issuer` from the provider's discovery document. Save the configuration. For Google, use `https://accounts.google.com`. For Pocket ID, use your instance's issuer, for example `https://id.example.org`.
2. Register a **confidential web client** with your provider. Enable authorization code flow, S256 PKCE and the `openid` scope. Copy the callback from the app into the client's authorized redirect URIs. For the example origin, it is:

   ```text
   https://pi.example.org/_pi-roam/sign-in/oidc/callback
   ```

3. Supply the client credentials to the **Pi server process** through its service environment. Use a secret manager and restart the service. Never commit credentials. If either variable is missing, OIDC sign-in is unavailable.

   ```ini
   ROAM_OIDC_CLIENT_ID=<client-id>
   ROAM_OIDC_CLIENT_SECRET=<client-secret>
   ```

4. **Link the owner first.** At the configured Pi origin, with an existing Pi session, press **Link my … account**. Authenticate with the IdP. Follow the return link and reopen **OpenID Connect** in the same tab. Verify the issuer and subject, then confirm within five minutes. Test sign-in in a separate private window before relying on it.
5. **Invite other people through Pi.** They redeem the invite, then follow the same linking steps. Alternatively, the owner can map an existing person's Pi ID (shown in their app) to a verified issuer and exact `sub` for this client. Never substitute an email or display name. Only the machine owner or a person with a Pi role may link or sign in. A binding cannot overwrite another person's. Remove a mapping before changing it.

## Primary sign-in and fallback

Publish `https://pi.example.org/_pi-roam/sign-in/oidc/` as the sign-in URL. To go straight to the configured provider, use `https://pi.example.org/_pi-roam/sign-in/oidc/start`. Pi's stock signed-out screen runs without a plugin host, so this plugin cannot replace `/`. Do not unconditionally redirect `/`: that would loop after successful login. Existing owner, device and invite links still work.

## Upgrading from 0.1.0

The upgrade preserves the Pi origin and all account mappings. If exactly one provider was configured, it also keeps its issuer and display name. Otherwise OIDC stays disabled until the owner saves a provider. Update the registered redirect URI to the unnumbered `/_pi-roam/sign-in/oidc/callback` path, replace the numbered environment variables with the two names above, and restart Pi. Update any direct sign-in bookmarks.

## Changing or disabling the provider

Only the owner can edit the provider or manage other people's mappings. Choose **Disable OIDC** to stop new OIDC sign-ins without deleting mappings. Only use trusted issuers: the discovered token endpoint receives the client secret. To switch providers, disable OIDC, remove the old credentials and restart Pi before changing the issuer. Then follow the setup steps with the new provider. Mappings for a different issuer stay inactive unless you switch back.

## Lifecycle and security

- The server uses `openid-client` with discovery and signature verification via JWKS, issuer/audience/time/nonce checks, random state and S256 PKCE. Providers must support HTTPS discovery, signed ID tokens, query-mode code responses and `client_secret_basic` or `client_secret_post`.
- Each attempt lasts five minutes, can be consumed once and requires a separate secret held in the initiating tab's session storage. The callback removes the code from the browser address and completes by same-origin POST. Linking additionally requires confirmation by the original signed-in person. Restarting loses pending attempts. Use a single Pi server, allow browser storage, rate-limit public routes and omit callback query strings from proxy logs.
- The plugin stores only settings and `(issuer, subject) → Pi person` bindings in a Pi document. No email inference, no user creation, no IdP tokens persisted. Remove obsolete mappings explicitly.
- Successful logins use native `SignIns.issue`. **Unlinking, disabling an IdP account or disabling the plugin does not revoke existing Pi sessions.** Use Pi's **End sign-ins** to revoke them. Native inactivity expiry applies. No IdP session polling or single logout.
- The automated tests use an isolated Pi server and simulated discovery, token and JWKS endpoints. They do not require a real provider. Validate the actual browser redirect, provider consent and proxy configuration in your deployment.
