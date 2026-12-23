import { randomBytes } from "node:crypto";
import * as oidc from "openid-client";
import type { Binding, Settings } from "./contract.ts";
export const random = () => randomBytes(32).toString("base64url");
export function validate({ origin, issuer, label }: Settings) {
	const site = new URL(origin);
	if (site.origin !== origin || site.protocol !== "https:") throw Error("Expected an HTTPS origin");
	if (!issuer && !label) return;
	const url = new URL(issuer);
	if (
		url.protocol !== "https:" ||
		url.username ||
		url.password ||
		url.search ||
		url.hash ||
		![url.href, url.origin].includes(issuer) ||
		!label.trim()
	)
		throw Error("Invalid issuer or display name");
}
// Discovery and authorization requests use only public client metadata.
export async function configure(settings: Settings, clientId: string) {
	const config = await oidc.discovery(new URL(settings.issuer), clientId, undefined, oidc.None(), { timeout: 10 });
	const meta = config.serverMetadata();
	if (meta.issuer !== settings.issuer) throw Error("Issuer mismatch");
	for (const url of [meta.authorization_endpoint, meta.token_endpoint, meta.jwks_uri])
		if (!url || new URL(url).protocol !== "https:") throw Error("Invalid endpoint");
	const methods = meta.token_endpoint_auth_methods_supported;
	if (methods && !methods.includes("client_secret_basic") && !methods.includes("client_secret_post"))
		throw Error("Unsupported client authentication");
	return config;
}
export async function start(config: oidc.Configuration, redirect: string) {
	const verifier = oidc.randomPKCECodeVerifier(),
		nonce = random(),
		state = random(),
		proof = random();
	const url = oidc.buildAuthorizationUrl(config, {
		scope: "openid",
		redirect_uri: redirect,
		response_type: "code",
		code_challenge_method: "S256",
		code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
		nonce,
		state,
	});
	return { state, proof, verifier, nonce, redirect, url: url.href };
}
export type Attempt = Awaited<ReturnType<typeof start>> & {
	settings: Settings;
	token: string;
	person?: Binding["person"];
	config: oidc.Configuration;
};
export async function finish(a: Attempt, query: string, value: Uint8Array) {
	const meta = a.config.serverMetadata();
	const methods = meta.token_endpoint_auth_methods_supported;
	const auth = !methods || methods.includes("client_secret_basic") ? oidc.ClientSecretBasic : oidc.ClientSecretPost;
	const config = new oidc.Configuration(
		meta,
		a.config.clientMetadata().client_id,
		undefined,
		auth(new TextDecoder().decode(value)),
	);
	config.timeout = 10;
	oidc.enableNonRepudiationChecks(config);
	const callback = new URL(a.redirect);
	callback.search = query;
	const result = await oidc.authorizationCodeGrant(config, callback, {
		pkceCodeVerifier: a.verifier,
		expectedState: a.state,
		expectedNonce: a.nonce,
		idTokenExpected: true,
	});
	const claims = result.claims();
	if (!claims || claims.iss !== a.settings.issuer || !claims.sub || claims.sub.length > 255)
		throw Error("Invalid identity");
	// Optional display text only; an identifier is always the issuer and subject.
	const display = [claims.email_verified === true ? claims.email : null, claims.name, claims.preferred_username].find(
		(value): value is string => typeof value === "string" && !!value.trim() && value.length <= 200,
	);
	return { sub: claims.sub, display };
}
export class Attempts<T extends { state: string; proof: string }> {
	private entries = new Map<string, { expires: number; value: T }>();
	add(value: T, now = Date.now()) {
		for (const [key, row] of this.entries) if (row.expires <= now) this.entries.delete(key);
		if (this.entries.size >= 512) throw Error("Too many attempts");
		this.entries.set(value.state, { value, expires: now + 300000 });
	}
	take(state: string, proof: string, now = Date.now()) {
		const row = this.entries.get(state);
		if (!row || row.value.proof !== proof || row.expires <= now) throw Error("Expired or invalid attempt");
		this.entries.delete(state);
		return row.value;
	}
}
export function same(a: Pick<Binding, "issuer" | "sub">, b: Binding) {
	return a.issuer === b.issuer && a.sub === b.sub;
}
export function bind(links: Binding[], next: Binding) {
	if (links.some((b) => same(next, b))) throw Error("Already linked");
	links.push({ ...next });
}
