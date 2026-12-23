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
test("only unique HTTPS providers and a canonical origin", () => {
	const origin = "https://pi.example";
	const google = { slot: "1", issuer: "https://accounts.google.com", label: "Google" };
	const pocket = { slot: "2", issuer: "https://id.example", label: "Pocket ID" };
	validate({ origin, providers: [google, pocket] });
	for (const address of ["http://pi.example", `${origin}/callback`, `${origin}?x`])
		assert.throws(() => validate({ origin: address, providers: [] }));
	for (const invalid of [
		{ slot: "2" },
		{ issuer: pocket.issuer },
		{ issuer: "http://example.org" },
		{ issuer: "https://id.example?bad" },
	])
		assert.throws(() => validate({ origin, providers: [{ ...google, ...invalid }, pocket] }));
});
test("issuer and subject are both required; an existing binding cannot be overwritten", () => {
	const b = { issuer: "https://id.example", sub: "first", person: "one" } as Binding;
	const links = [b];
	assert.throws(() => bind(links, { ...b, person: "two" } as Binding));
	bind(links, { ...b, issuer: "https://other.example" });
	assert.equal(links.length, 2);
});
