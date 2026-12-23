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
export function credentials() {
	const id = process.env.ROAM_OIDC_CLIENT_ID,
		secret = process.env.ROAM_OIDC_CLIENT_SECRET;
	return id && secret ? { id, secret } : null;
}
export async function configure(settings: Settings) {
	const keys = credentials();
	if (!keys) throw Error("No credentials");
	const config = await oidc.discovery(new URL(settings.issuer), keys.id, keys.secret, undefined, {
		timeout: 10,
		execute: [oidc.enableNonRepudiationChecks],
	});
	const meta = config.serverMetadata();
	if (meta.issuer !== settings.issuer) throw Error("Issuer mismatch");
	for (const url of [meta.authorization_endpoint, meta.token_endpoint, meta.jwks_uri])
		if (!url || new URL(url).protocol !== "https:") throw Error("Invalid endpoint");
	if (
		!meta.token_endpoint_auth_methods_supported ||
		meta.token_endpoint_auth_methods_supported.includes("client_secret_basic")
	) {
		const basic = new oidc.Configuration(meta, keys.id, keys.secret, oidc.ClientSecretBasic(keys.secret));
		oidc.enableNonRepudiationChecks(basic);
		basic.timeout = 10;
		return basic;
	}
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
	person?: Binding["person"];
	config: oidc.Configuration;
};
export async function finish(a: Attempt, query: string) {
	const callback = new URL(a.redirect);
	callback.search = query;
	const result = await oidc.authorizationCodeGrant(a.config, callback, {
		pkceCodeVerifier: a.verifier,
		expectedState: a.state,
		expectedNonce: a.nonce,
		idTokenExpected: true,
	});
	const claims = result.claims();
	if (!claims || claims.iss !== a.settings.issuer || !claims.sub || claims.sub.length > 255)
		throw Error("Invalid identity");
	return claims.sub;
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
