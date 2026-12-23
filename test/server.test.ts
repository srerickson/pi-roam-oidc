import assert from "node:assert/strict";
import { copyFile, cp, mkdtemp, readdir, rm } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";
import { BACKGROUND_CONTEXT as context, until, Workspace, withTicks } from "@earendil-works/pi-roam/v1";
import { FileVaultKind } from "@earendil-works/pi-roam/v1/secrets";
import { type HttpRequest, OneThing } from "@earendil-works/pi-roam/v1/server";
import { SignInProviders, SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { owner, Place, person, TEST_PLACES, testServer, thingsStore } from "@earendil-works/pi-roam/v1/testing";
import { Account, base, InviteProvider, personalUrl } from "../contract.ts";
import { invitationUrl } from "../invitations.ts";
import { fixture, issuer } from "./provider.ts";

test("Pi routes, owner configuration, invite-only mapping and isolation", async (t) => {
	const root = new URL("../", import.meta.url);
	const folder = await mkdtemp(fileURLToPath(new URL("test/runtime-", root)));
	t.after(() => rm(folder, { recursive: true, force: true }));
	for (const name of await readdir(root))
		if (/\.(ts|tsx|css|json)$/.test(name)) await copyFile(new URL(name, root), `${folder}/${name}`);
	for (const pkg of ["openid-client", "oauth4webapi", "jose"])
		await cp(new URL(`node_modules/${pkg}`, root), `${folder}/node_modules/${pkg}`, { recursive: true });
	const { model, mock } = fixture();
	t.mock.method(globalThis, "fetch", mock);
	const credentials = { clientId: "testing", secret: new TextEncoder().encode("fixture") };
	let server = await testServer({ plugins: [folder, TEST_PLACES] }, context);
	try {
		const url = `http://127.0.0.1:${server.port}${base}`;
		const response = await fetch(url);
		assert.equal(response.status, 200, JSON.stringify(server.errors));
		assert.match(await response.text(), /not configured/);
		// Test servers can accept requests before the built-in vault seed is published.
		await server.host.root(async (ctx) => {
			const vault = await ctx.get(OneThing, { kind: FileVaultKind.name });
			await until(vault.thing, (id) => !!id, ctx);
		}, context);
		const primary = await owner(server, context);
		const guest = await person(server, { name: "No roles" }, context);
		let admin = await server.client(primary, context);
		const settings = { origin: "https://pi.example", label: "Google", issuer };
		const binding = { person: primary.person, issuer, sub: "example" };
		await admin.root(async (ctx) => {
			const api = await ctx.get(Account, {});
			assert.equal((await api.read({ ticket: "" }, ctx)).admin, true);
			const keep = { settings, clientId: "testing", secret: new Uint8Array() };
			await assert.rejects(api.save(keep, ctx));
			await api.save({ settings, ...credentials }, ctx);
			const snapshot = await api.read({ ticket: "" }, ctx);
			assert.equal(snapshot.clientId, "testing");
			assert.equal(snapshot.ready, true);
			assert.equal("secret" in snapshot, false);
			assert.equal("token" in snapshot.data, false);
			await api.save(keep, ctx);
			await assert.rejects(api.save({ ...keep, clientId: "other" }, ctx));
			await assert.rejects(api.save({ ...keep, settings: { ...settings, issuer: "https://other.example" } }, ctx));
			await api.map(binding, ctx);
			assert.deepEqual((await api.read({ ticket: "" }, ctx)).data.links, [binding]);
			await assert.rejects(api.map({ ...binding, person: guest.person, sub: "new" }, ctx));
		}, context);
		// No client credentials are supplied to the restarted server.
		server = await server.restart(context);
		admin = await server.client(primary, context);
		const other = await server.client(guest, context);
		const providers = await server.host.registry(SignInProviders, context);
		const routes = providers.value.get("oidc")!.routes;
		const request: HttpRequest = {
			method: "GET",
			path: `${base}start`,
			params: {},
			remoteAddress: undefined,
			framer: undefined,
			provenance: { kind: "remote", host: "pi.example" },
			body: async function* () {
				yield new Uint8Array();
			},
			json: async () => null,
			origin: settings.origin,
			nonce: "example",
			query: new URLSearchParams(),
			headers: new Headers({ origin: settings.origin }),
		};
		assert.deepEqual(Object.keys(routes).sort(), [
			"GET /",
			"GET /callback",
			"GET /join",
			"GET /start",
			"POST /accept",
			"POST /finish",
			"POST /join",
		]);
		const start = async () =>
			server.host.root(async (ctx) => {
				const res = await routes["GET /start"](request as HttpRequest, ctx);
				assert.equal(res.kind, "html");
				const match = res.body.match(/\((\{"state":.*?\})\)<\/script>/);
				assert.ok(match, res.body);
				return JSON.parse(match[1]) as { url: string; state: string; proof: string };
			}, context);
		const finish = async (a: { url: string; state: string; proof: string }) =>
			server.host.root(async (ctx) => {
				const q = new URL(a.url).searchParams;
				assert.equal(q.get("redirect_uri"), `${settings.origin}${base}callback`);
				assert.equal(q.get("code_challenge_method"), "S256");
				model.challenge = q.get("code_challenge")!;
				model.nonce = q.get("nonce")!;
				const response = await routes["POST /finish"](
					{ ...request, json: async () => ({ query: `?code=abc&state=${a.state}`, proof: a.proof }) },
					ctx,
				);
				assert.ok(response.kind === "json" || response.kind === "error");
				return response;
			}, context);
		await server.host.root(async (ctx) => {
			const callback = await routes["GET /callback"](request, ctx);
			assert.equal(callback.kind, "html");
			assert.ok(callback.body.includes(`location.replace(${JSON.stringify(personalUrl)})`));
			assert.ok(callback.body.includes("sessionStorage.setItem('oidc.confirm'"));
		}, context);
		const a = await start();
		assert.equal((await finish({ ...a, proof: "bad" })).status, 403);
		const login = await finish(a);
		assert.equal(login.kind, "json");
		const token = (login.value as { token: string }).token;
		await server.host.root(async (ctx) => {
			const principal = await (await ctx.get(SignIns, {})).verify(token, ctx);
			assert.equal(principal?.kind, "person");
			assert.equal(principal.person, primary.person);
		}, context);
		assert.equal((await finish(a)).status, 403);
		for (const bad of [
			{ iss: "https://other.example" },
			{ sub: "unknown" },
			{ aud: "other" },
			{ nonce: "other" },
			{ exp: 1 },
		]) {
			model.claims = bad;
			assert.equal((await finish(await start())).status, 403);
		}
		model.claims = {};
		model.wrongKey = true;
		assert.equal((await finish(await start())).status, 403);
		model.wrongKey = false;
		model.claims = { sub: "second", email_verified: true, email: "account@example.org" };
		const abandoned = await finish(
			await admin.root(async (ctx) => (await ctx.get(Account, {})).begin({ origin: settings.origin }, ctx), context),
		);
		assert.equal(abandoned.kind, "json");
		await admin.root(async (ctx) => {
			const api = await ctx.get(Account, {});
			await api.discover({}, ctx);
			const cancel = abandoned.value as { ticket: string };
			await api.cancel(cancel, ctx);
			await assert.rejects(api.confirm(cancel, ctx));
		}, context);
		const linking = await admin.root(
			async (ctx) => (await ctx.get(Account, {})).begin({ origin: settings.origin }, ctx),
			context,
		);
		const linked = await finish(linking);
		assert.equal(linked.kind, "json");
		const { ticket } = linked.value as { ticket: string };
		await other.root(async (ctx) => {
			const api = await ctx.get(Account, {});
			await assert.rejects(api.discover({}, ctx));
			await api.cancel({ ticket }, ctx);
			assert.deepEqual((await api.read({ ticket }, ctx)).pending, []);
		}, context);
		await admin.root(async (ctx) => {
			const api = await ctx.get(Account, {});
			assert.equal((await api.read({ ticket }, ctx)).pending[0].sub, "second");
			assert.equal((await api.read({ ticket }, ctx)).pending[0].display, "account@example.org");
			await api.confirm({ ticket }, ctx);
			const saved = await api.read({ ticket: "" }, ctx);
			assert.equal(saved.names[0].person, primary.person);
			assert.equal(saved.data.links.find((x) => x.sub === "second")?.display, "account@example.org");
			await assert.rejects(api.confirm({ ticket }, ctx));
			await api.remove({ ...binding, sub: "second" }, ctx);
		}, context);
		await other.root(async (ctx) => {
			const api = await ctx.get(Account, {});
			const view = await api.read({ ticket: "" }, ctx);
			assert.equal(view.admin, false);
			assert.equal(view.clientId, "");
			assert.deepEqual(view.data.links, []);
			await assert.rejects(api.save({ settings, ...credentials }, ctx));
			await assert.rejects(api.remove(binding, ctx));
			await assert.rejects(api.confirm({ ticket: "missing" }, ctx));
		}, context);
		const store = await thingsStore(server.host, context);
		const by = { kind: "person", person: primary.person } as const;
		const team = await store.makeWorkspace(
			{ kind: Place.name, workspace: store.pi, name: "Invite team", input: {}, by },
			context,
		);
		const invite = () => store.createInvite({ workspace: team, role: "viewer", by }, context);
		const nativeUrl = await admin.root(async (ctx) => {
			const provider = await until((await ctx.get(InviteProvider, {})).provider, () => true, ctx);
			assert.deepEqual(provider, { label: settings.label, origin: settings.origin });
			const share = withTicks(await ctx.get(Workspace, { workspace: team }), "share");
			assert.ok(share);
			return (await share.invite({ role: "viewer", uses: 1, expires: 168 * 3600000, note: "Test from Share" }, ctx))
				.url;
		}, context);
		const link = new URL(nativeUrl, settings.origin).hash.slice(1);
		assert.ok(link);
		assert.equal(invitationUrl(settings.origin, nativeUrl), `${settings.origin}${base}join#${link}`);
		assert.equal(invitationUrl("https://other.example", new URL(nativeUrl, settings.origin).href), undefined);
		await server.host.root(async (ctx) => {
			for (const key of ["GET /join", "GET /callback"]) {
				const response = await routes[key](request, ctx);
				assert.equal(response.kind, "html");
				const script = response.body.match(/<script[^>]*>([\s\S]+)<\/script>/)?.[1];
				assert.ok(script);
				new Script(script);
			}
		}, context);
		const post = (key: string, body: Record<string, string>, origin = settings.origin) =>
			server.host.root(async (ctx) => {
				const response = await routes[key](
					{ ...request, headers: new Headers({ origin }), json: async () => body },
					ctx,
				);
				assert.ok(response.kind === "json" || response.kind === "error");
				return response;
			}, context);
		const join = async (link: string) => {
			const response = await post("POST /join", { link });
			assert.equal(response.kind, "json");
			return finish(response.value as { url: string; proof: string; state: string });
		};
		const accept = (ticket: string) => post("POST /accept", { ticket, name: "Invited person" });
		assert.equal((await post("POST /join", { link }, "https://other.example")).status, 403);
		model.claims = {};
		assert.equal((await join(link)).status, 403); // No owner binding through an invite.
		model.claims = { sub: "invited" };
		const proposal = await join(link);
		assert.equal(proposal.kind, "json");
		const pendingJoin = proposal.value as { join: string; known: boolean };
		assert.equal(pendingJoin.known, false);
		assert.equal((await finish(await start())).status, 403); // No membership before confirmation.
		const joined = await accept(pendingJoin.join);
		assert.equal(joined.kind, "json");
		const issued = joined.value as { token: string; open: string };
		assert.ok(issued.open.endsWith(team));
		assert.equal((await accept(pendingJoin.join)).status, 403);
		const verify = (token: string) =>
			server.host.root(async (ctx) => (await ctx.get(SignIns, {})).verify(token, ctx), context);
		const invited = await verify(issued.token);
		assert.equal(invited?.kind, "person");
		assert.notEqual(invited.person, primary.person);
		const viewer = await server.client(invited, context);
		await viewer.root(async (ctx) => {
			assert.equal(withTicks(await ctx.get(Workspace, { workspace: team }), "share"), undefined);
		}, context);
		const returning = await finish(await start());
		assert.equal(returning.kind, "json");
		const returningUser = await verify((returning.value as { token: string }).token);
		assert.equal(returningUser?.kind, "person");
		assert.equal(returningUser.person, invited.person);
		const next = await join((await invite()).link);
		assert.equal(next.kind, "json");
		const known = next.value as { join: string; known: boolean };
		assert.equal(known.known, true);
		const accepted = await accept(known.join);
		assert.equal(accepted.kind, "json");
		const acceptedUser = await verify((accepted.value as { token: string }).token);
		assert.equal(acceptedUser?.kind, "person");
		assert.equal(acceptedUser.person, invited.person);
		model.claims = { sub: "other-invitee" };
		const reused = await join(link);
		assert.equal(reused.kind, "json");
		assert.equal((await accept((reused.value as { join: string }).join)).status, 403);
		assert.equal((await finish(await start())).status, 403);
		await admin.root(async (ctx) => {
			const api = await ctx.get(Account, {});
			await api.remove({ issuer, person: invited.person, sub: "invited" }, ctx);
		}, context);
		model.claims = { sub: "invited" };
		assert.equal((await finish(await start())).status, 403);
		const stale = await start();
		await admin.root(async (ctx) => {
			const api = await ctx.get(Account, {});
			await api.save({ settings, clientId: "testing", secret: new TextEncoder().encode("updated") }, ctx);
		}, context);
		model.claims = {};
		model.expected = "updated";
		assert.equal((await finish(stale)).status, 403);
		assert.equal((await finish(await start())).kind, "json");
		await admin.root(async (ctx) => {
			const api = await ctx.get(Account, {});
			await api.save(
				{ settings: { ...settings, issuer: "", label: "" }, clientId: "", secret: new Uint8Array() },
				ctx,
			);
			await assert.rejects(api.begin({ origin: settings.origin }, ctx));
			const disabled = await api.read({ ticket: "" }, ctx);
			assert.equal(disabled.ready, false);
			assert.deepEqual(await until((await ctx.get(InviteProvider, {})).provider, () => true, ctx), {
				origin: "",
				label: "",
			});
			assert.equal(disabled.clientId, "");
			assert.deepEqual((await api.read({ ticket: "" }, ctx)).data.links, [binding]);
			await api.remove(binding, ctx);
			assert.deepEqual((await api.read({ ticket: "" }, ctx)).data.links, []);
		}, context);
	} finally {
		await server.close(context);
	}
});

import { Stored } from "../server.ts";

test("upgrade retains mappings without choosing between issuers", () => {
	const origin = "https://pi.example";
	const google = { label: "Google", issuer: "https://accounts.google.com" };
	const links = [{ issuer, sub: "abc", person: "person" }];
	for (const providers of [[], [google], [google, { label: "Pocket ID", issuer }]]) {
		const migrated = Stored.migrate({ settings: { origin, providers }, links }, 1, context);
		assert.deepEqual(migrated.settings, { origin, ...(providers.length === 1 ? google : { label: "", issuer: "" }) });
		assert.deepEqual(migrated.links, links);
		assert.equal(migrated.token, "");
	}
});

test("upgrade from environment-based configuration requires vault setup", () => {
	const settings = { origin: "https://pi.example", issuer, label: "Test" };
	assert.deepEqual(Stored.migrate({ settings, links: [] }, 2, context), {
		settings,
		links: [],
		clientId: "",
		token: "",
	});
});

test("upgrade from 0.3 preserves vault reference and existing bindings without display metadata", () => {
	const previous = {
		settings: { origin: "https://pi.example", issuer, label: "Test" },
		links: [{ issuer, sub: "test", person: "owner" }],
		clientId: "testing",
		token: "opaque-reference",
	};
	assert.deepEqual(Stored.migrate(previous, 3, context), previous);
});
