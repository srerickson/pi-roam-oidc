import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
export const issuer = "https://id.example";
const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const encode = (x: unknown) => Buffer.from(JSON.stringify(x)).toString("base64url");
export function fixture() {
	const model = {
		challenge: "",
		nonce: "",
		claims: {} as Record<string, unknown>,
		wrongKey: false,
		expected: "fixture",
	};
	const original = globalThis.fetch;
	const mock: typeof fetch = async (input, init) => {
		const url = String(input);
		if (!url.startsWith(`${issuer}/`)) return original(input, init);
		if (url === `${issuer}/.well-known/openid-configuration`)
			return Response.json({
				issuer,
				authorization_endpoint: `${issuer}/auth`,
				token_endpoint: `${issuer}/token`,
				jwks_uri: `${issuer}/keys`,
				id_token_signing_alg_values_supported: ["RS256"],
				token_endpoint_auth_methods_supported: ["client_secret_basic"],
			});
		if (url === `${issuer}/keys`)
			return Response.json({ keys: [{ ...publicKey.export({ format: "jwk" }), kid: "test", alg: "RS256" }] });
		assert.equal(url, `${issuer}/token`);
		assert.equal(
			new Headers(init?.headers).get("authorization"),
			`Basic ${Buffer.from(`testing:${model.expected}`).toString("base64")}`,
		);
		const form = new URLSearchParams(String(init?.body));
		assert.equal(
			createHash("sha256")
				.update(form.get("code_verifier") ?? "")
				.digest("base64url"),
			model.challenge,
		);
		const now = Math.floor(Date.now() / 1000);
		const claims = {
			iss: issuer,
			aud: "testing",
			sub: "example",
			nonce: model.nonce,
			iat: now,
			exp: now + 600,
			...model.claims,
		};
		const data = `${encode({ alg: "RS256", kid: "test" })}.${encode(claims)}`;
		const signature = sign("sha256", Buffer.from(data), privateKey);
		if (model.wrongKey) signature[0] ^= 1;
		return Response.json({
			token_type: "Bearer",
			access_token: "fixture",
			id_token: `${data}.${signature.toString("base64url")}`,
		});
	};
	return { model, mock };
}
