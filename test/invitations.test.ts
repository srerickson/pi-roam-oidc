import assert from "node:assert/strict";
import { test } from "node:test";
import { BACKGROUND_CONTEXT as context, until } from "@earendil-works/pi-roam/v1";
import { People, RolePersons } from "@earendil-works/pi-roam/v1/server";
import { SignInFlow, SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { owner, Place, TEST_PLACES, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { configure, finish, start } from "../protocol.ts";
import { fixture, issuer } from "./provider.ts";

// Feasibility probe only. No plugin routes or production configuration changes.
test("OIDC identity and native Pi invitation round-trip without a relay", async (t) => {
	const { model, mock } = fixture();
	t.mock.method(globalThis, "fetch", mock);
	const settings = { origin: "https://pi.example", issuer, label: "Test" };
	const config = await configure(settings, "testing");
	async function authenticate() {
		const a = await start(config, `${settings.origin}/callback`);
		model.nonce = a.nonce;
		model.challenge = new URL(a.url).searchParams.get("code_challenge")!;
		const { sub } = await finish(
			{ ...a, config, settings, token: "fixture" },
			`?code=abc&state=${a.state}`,
			new TextEncoder().encode("fixture"),
		);
		return { provider: "oidc", subject: JSON.stringify([issuer, sub]) };
	}
	const server = await testServer({ plugins: [TEST_PLACES] }, context);
	try {
		const store = await thingsStore(server.host, context);
		const by = { kind: "person", person: (await owner(server, context)).person } as const;
		const workspace = await store.makeWorkspace(
			{ kind: Place.name, workspace: store.pi, name: "Team", input: {}, by },
			context,
		);
		const invite = () => store.createInvite({ workspace, role: "viewer", by }, context);
		const { link } = await invite();
		await server.host.root(async (ctx) => {
			const flow = await ctx.get(SignInFlow, {}),
				people = await ctx.get(People, {}),
				sessions = await ctx.get(SignIns, {});
			const id = await authenticate();
			const complete = async (identity: typeof id) =>
				flow.complete({ ...identity, makes: "none", label: "Test", name: "Guest", kind: "browser" }, ctx);
			assert.equal((await complete(id)).kind, "refused");
			assert.equal((await people.redeemInvite({ link: "invalid", name: "Guest" }, ctx)).kind, "refused");
			assert.equal(await flow.personOf(id, ctx), null);
			const result = await people.redeemInvite({ link, name: "Guest" }, ctx);
			assert.equal(result.kind, "made");
			assert.notEqual(result.person, by.person);
			assert.equal(result.several, false);
			const roles = await ctx.get(RolePersons, { workspace: store.pi });
			assert.ok((await until(roles.persons, () => true, ctx)).includes(result.person));
			await flow.identify({ ...id, person: result.person }, ctx);
			const first = await complete(id);
			assert.equal(first.kind, "signed-in");
			assert.equal(first.person, result.person);
			assert.equal((await people.spendInvite({ link, person: result.person }, ctx)).kind, "spent");
			assert.equal((await people.redeemInvite({ link, name: "Guest" }, ctx)).kind, "refused");
			const browser = await sessions.verify(first.issued.token, ctx);
			assert.equal(browser?.kind, "person");
			assert.equal(browser.person, result.person);
			const again = await authenticate();
			assert.equal(await flow.personOf(again, ctx), result.person);
			const second = await complete(again);
			assert.equal(second.kind, "signed-in");
			assert.equal(second.person, result.person);
			assert.equal(
				(await complete({ ...id, subject: JSON.stringify(["https://other.example", "example"]) })).kind,
				"refused",
			);
			const secondWorkspace = await store.makeWorkspace(
				{ kind: Place.name, workspace: store.pi, name: "Second", input: {}, by },
				context,
			);
			const another = await store.createInvite({ workspace: secondWorkspace, role: "viewer", by }, context);
			const rolesOfGuest = () => store.rolesOf({ kind: "person", person: result.person }, context);
			assert.deepEqual(
				(await rolesOfGuest()).map((r) => r.role),
				["viewer"],
			);
			assert.equal((await people.redeemInvite({ link: another.link, person: result.person }, ctx)).kind, "joined");
			assert.deepEqual(
				(await rolesOfGuest()).map((r) => r.role),
				["viewer", "viewer"],
			);
			await flow.revokeIdentity(id, ctx);
			assert.equal(await sessions.verify(first.issued.token, ctx), null);
			assert.equal(await sessions.verify(second.issued.token, ctx), null);
			assert.equal(await flow.personOf(id, ctx), result.person, "revocation does not disconnect the identity");
			// Inspect retry semantics before committing to a production linking strategy.
			const retry = await invite();
			const once = await people.redeemInvite({ link: retry.link, name: "Retry" }, ctx);
			assert.equal(once.kind, "made");
			const twice = await people.redeemInvite({ link: retry.link, name: "Retry" }, ctx);
			assert.equal(twice.kind, "made");
			assert.equal(twice.person, once.person);
			assert.equal((await people.spendInvite({ link: retry.link, person: once.person }, ctx)).kind, "spent");
			assert.equal((await people.spendInvite({ link: retry.link, person: twice.person }, ctx)).kind, "lost");
		}, context);
	} finally {
		await server.close(context);
	}
});
