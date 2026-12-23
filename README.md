# OpenID Connect

`roam.oidc` adds invite-only sign-in to Pi Roam through one OpenID Connect provider, such as Pocket ID, Google or Keycloak. It registers `oidc` with `pi.sign-in`, adds a public sign-in page and integrates with Profile and Share. No Pi core changes are needed.

**Pi controls access.** The provider verifies identity, not membership. Signing in alone never creates a person or grants a role. Pi invitations grant access, and Pi manages sessions. OIDC is disabled until the owner configures a provider.

## Install from this folder

Use Pi Roam with the `v1/server/sign-in` and `v1/server/secrets` APIs, Node 26.15.1+ and npm. Serve Pi at a dedicated HTTPS origin, e.g. `https://pi.example.org`. Configure this host in Pi's **Public address** and forward the original host and Origin header through your proxy. Keep Pi's native owner link available for recovery.

```sh
# Run from the root of the plugin checkout.
npm ci --ignore-scripts
npm run check
npm test
pi-roam plugin install "$PWD"
```

Run the last command against the intended, running Pi. Keep the source folder in place. Use `pi-roam apply` after source edits. A deployment without development tools can use `npm ci --ignore-scripts --omit=dev` instead and skip check/test. To turn off the entire plugin without clearing its configuration, run `pi-roam plugin off roam.oidc`.

## Configure

Pi Roam uses **one OIDC provider at a time**. Keep a native owner link available while setting it up.

1. Sign in as the owner and open **Global Settings → OpenID Connect → Set up provider**. You can also reach **Provider settings** from the OpenID Connect app. Enter the Pi HTTPS origin without a trailing slash (for example, `https://pi.example.org`), a display name, and the exact `issuer` from the provider's discovery document. For Google, use `https://accounts.google.com`. For Pocket ID, use your instance's issuer, for example `https://id.example.org`.
2. Register a **confidential web client** with your provider. Enable authorization code flow, S256 PKCE and the `openid` scope. Copy the callback from the app into the client's authorized redirect URIs. For the example origin, it is:

   ```text
   https://pi.example.org/_pi-roam/sign-in/oidc/callback
   ```

3. Enter the **Client ID** and **Client secret** in the same form and choose **Save configuration**. No environment variables or service restart are needed. Only use a trusted issuer: its discovered token endpoint receives the secret.
4. **Connect the owner first.** At the configured Pi origin, open **Profile → Linked accounts** or the **OpenID Connect** app (`/?app=roam.oidc.settings`). Choose **Connect** and sign in at the provider. Pi returns you directly to confirmation in the same tab. Check the Pi account and provider identity, then choose **Connect account** within five minutes. If already connected, test sign-in in a private window without closing your owner session.
5. **Invite other people through Pi.** Choose an invitation with your provider in Share, or send a standard invite and let the recipient connect from their profile. Invitations and role assignment remain entirely in Pi. Signing in with the provider alone never grants membership. Only the machine owner or a person with a Pi role can link or sign in.

## Inviting people

Open **Share** on the workspace or item you want to share. The provider section appears between **People with access** and **Share by link** when the provider is enabled and you have permission to share that target.

| Who needs access? | What to use |
| --- | --- |
| Someone who uses your provider and wants to sign back in with it | **Invite with [provider]** (for example, **Invite with Pocket ID**) |
| A guest who does not use that provider | **Share by link**, Pi’s standard invitation |
| Someone who already has a Pi account but hasn’t linked it | Have them connect through **Profile → Linked accounts** first to avoid creating a second Pi person. |

### Create a provider invitation

1. Choose **Create link** next to **Invite with [provider]**. Check the workspace or item name at the top of the popup.
2. Optionally enter a **Name** to help admins identify the link. Choose **Their role** (default: Viewer). Expand **Options** to change **Uses** or **Valid for** (default: single use, 7 days).
3. Choose **Create link** in the popup. Copy the finished link or let the recipient scan its QR code. Share it privately. No separate Pi link or extra callback registration is needed.

Pi creates the invitation with your permissions. The browser builds the provider URL from Pi’s reply. The public address in Pi must match the configured OIDC origin. If Pi creates a link but the plugin reports an unsupported address, revoke that link in **Share by link** before trying again.

### Accept and manage invitations

The recipient opens the full link in a browser without a Pi session (a private window works), signs in with the provider, checks the identity and chooses **Accept invitation** within five minutes. A new user supplies their own Pi name. An already linked user keeps their existing Pi account. The owner should connect from Profile, not through an invitation. Pi opens the invited workspace or item.

**Provider onboarding is optional, not enforced.** The provider link and the standard link contain the same Pi invitation. The ordinary invite list shows the standard link, which works without OIDC. Both share the same permissions, use limit, expiration and revocation. Manage or revoke the invitation in **Share by link**.

**Experimental limitation:** Pi validates the invitation at acceptance. Membership, consuming a single-use invitation and saving the identity binding are separate writes. If interrupted after consumption, a person may have access but no binding. Check **People with access** and **Provider settings → Linked accounts** before reissuing the invitation.

## Managing accounts

- **Profile → Linked accounts** shows your connections. Disconnecting prevents future logins through that identity, not your current session. Keep another sign-in method available.
- **Global Settings → OpenID Connect** shows provider status, discovery and copyable URLs. Discovery checks the issuer metadata, not the client secret. Use **Edit provider** for credentials or to disable OIDC.
- **Provider settings → Linked accounts** is the owner’s list of connected identities, by Pi name. Select an entry for details or to disconnect it. Manual mapping is an advanced option for a known Pi person ID and an independently verified exact subject (`sub`); do not substitute an email. A binding cannot overwrite another person's.
- If a signed ID token includes a verified email, name or username, a new link may save it for display only. No extra scopes are requested. Otherwise confirmation shows the subject; existing links without a display label use the Pi name. Identity matching always uses issuer and subject, never a display label.

## Primary sign-in and fallback

Publish `https://pi.example.org/_pi-roam/sign-in/oidc/` as the sign-in URL. To go straight to the configured provider, use `https://pi.example.org/_pi-roam/sign-in/oidc/start`. Pi's stock signed-out screen runs without a plugin host, so this plugin cannot replace `/`. Do not unconditionally redirect `/`: that would loop after successful login. Existing owner, device and invite links still work.

## Credentials and rotation

Only the Pi owner can edit the provider or manage other people's mappings. The client ID is public OAuth metadata stored in the plugin configuration. Pi's Secrets service encrypts the client secret under the active vault and binds it to the fixed **OpenID Connect** item. See **Settings → Things → Vault** for saved secrets and key management. Keep the vault recovery key separate from backups.

The client secret field is write-only. Leave it blank to keep the saved value when editing the display name or Pi origin. To rotate the secret, enter its replacement and save. Changing the issuer or client ID requires a new secret. Start any unfinished logins or links again after a credential change.

The server opens the saved secret only for the code exchange. If the vault cannot unlock it, OIDC sign-in fails; use a native owner link to recover. **Disable OIDC** clears the client ID and deletes the saved secret without deleting mappings or revoking Pi sessions. Mappings for a different issuer stay inactive unless you switch back.

## Lifecycle and security

- The server uses `openid-client` with discovery and signature verification via JWKS, issuer/audience/time/nonce checks, random state and S256 PKCE. Providers must support HTTPS discovery, signed ID tokens, query-mode code responses and `client_secret_basic` or `client_secret_post`.
- Each attempt lasts five minutes, can be consumed once and requires a separate secret held in the initiating tab's session storage. The callback removes the code from the browser address and completes by same-origin POST. Linking additionally requires confirmation by the original signed-in person. Restarting loses pending attempts. Use a single Pi server, allow browser storage, rate-limit public routes and omit callback query strings from proxy logs.
- The plugin stores settings, an opaque vault reference and `(issuer, subject) → Pi person` bindings in a Pi document. No email inference, no user creation outside native invitation redemption, no IdP tokens persisted. Remove obsolete mappings explicitly.
- Successful logins use native `SignIns.issue`. **Unlinking, disabling an IdP account or disabling the plugin does not revoke existing Pi sessions.** Use Pi's **End sign-ins** to revoke them. Native inactivity expiry applies. No IdP session polling or single logout.
- The automated tests use an isolated Pi server, its real file vault and simulated discovery, token and JWKS endpoints. They do not require a real provider. Validate the actual browser redirect, provider consent and proxy configuration in your deployment.

<details>
<summary>Historical upgrade notes for early test builds</summary>

### Upgrading from 0.3

Provider settings, vault references and existing mappings carry over. There is no need to reconnect. Start any unfinished login or connection again after applying the update.

### Upgrading from 0.1 or 0.2

Keep an owner session or native owner link available. The upgrade preserves account mappings and the Pi origin. It retains the issuer and display name if there was one provider. If there were several, choose one in the settings form. From 0.1, also update the provider's redirect URI to the unnumbered callback above.

**Re-enter the client ID and secret in OpenID Connect.** Old environment variables are neither read nor imported. OIDC remains unavailable until you save credentials. After verifying sign-in, remove the obsolete variables from the Pi service configuration.

</details>
