import assert from "node:assert/strict";
import { test } from "node:test";
import type { Binding } from "../contract.ts";
import { Attempts, bind, validate } from "../protocol.ts";

test("browser binding, one-time consumption and five minute expiry", () => {
	const attempts = new Attempts();
	const a = { state: "abc", proof: "xyz" };
	attempts.add(a, 0);
	assert.throws(() => attempts.take(a.state, "wrong", 1));
	assert.equal(attempts.take(a.state, a.proof, 1), a);
	assert.throws(() => attempts.take(a.state, a.proof, 2));
	attempts.add(a, 0);
	assert.throws(() => attempts.take(a.state, a.proof, 300000));
});
test("one HTTPS issuer and a canonical origin", () => {
	const origin = "https://pi.example";
	const settings = { origin, issuer: "https://accounts.google.com", label: "Google" };
	validate(settings);
	validate({ origin, label: "Pocket ID", issuer: "https://id.example" });
	validate({ origin, label: "", issuer: "" });
	for (const address of ["http://pi.example", `${origin}/callback`, `${origin}?x`])
		assert.throws(() => validate({ ...settings, origin: address }));
	for (const invalid of [
		{ label: " " },
		{ issuer: "" },
		{ issuer: "http://example.org" },
		{ issuer: "https://id.example?bad" },
	])
		assert.throws(() => validate({ ...settings, ...invalid }));
});
test("issuer and subject are both required; an existing binding cannot be overwritten", () => {
	const b = { issuer: "https://id.example", sub: "first", person: "one" } as Binding;
	const links = [b];
	assert.throws(() => bind(links, { ...b, person: "two" } as Binding));
	bind(links, { ...b, issuer: "https://other.example" });
	assert.equal(links.length, 2);
});
