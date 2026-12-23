import assert from "node:assert/strict";
import { copyFile, cp, mkdtemp, readdir, rm } from "node:fs/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import type { HttpRequest } from "@earendil-works/pi-roam/v1/server";
import { SignInProviders, SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { owner, person, testServer } from "@earendil-works/pi-roam/v1/testing";
import { Account, base } from "../contract.ts";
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
	process.env.ROAM_OIDC_CLIENT_ID = "testing";
	process.env.ROAM_OIDC_CLIENT_SECRET = "fixture";
	const server = await testServer({ plugins: [folder] }, context);
	try {
		const url = `http://127.0.0.1:${server.port}${base}`;
		const response = await fetch(url);
		assert.equal(response.status, 200, JSON.stringify(server.errors));
		assert.match(await response.text(), /not configured/);
		const primary = await owner(server, context);
		const guest = await person(server, { name: "No roles" }, context);
		const admin = await server.client(primary, context);
		const other = await server.client(guest, context);
		const settings = { origin: "https://pi.example", label: "Google", issuer };
		const binding = { person: primary.person, issuer, sub: "example" };
		await admin.root(async (ctx) => {
			const api = await ctx.get(Account, {});
			assert.equal((await api.read({ ticket: "" }, ctx)).admin, true);
			await api.save(settings, ctx);
			await api.map(binding, ctx);
			assert.deepEqual((await api.read({ ticket: "" }, ctx)).data.links, [binding]);
			await assert.rejects(api.map({ ...binding, person: guest.person, sub: "new" }, ctx));
		}, context);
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
		assert.deepEqual(Object.keys(routes).sort(), ["GET /", "GET /callback", "GET /start", "POST /finish"]);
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
		model.claims = { sub: "second" };
		const linking = await admin.root(
			async (ctx) => (await ctx.get(Account, {})).begin({ origin: settings.origin }, ctx),
			context,
		);
		const linked = await finish(linking);
		assert.equal(linked.kind, "json");
		const { ticket } = linked.value as { ticket: string };
		await admin.root(async (ctx) => {
			const api = await ctx.get(Account, {});
			assert.equal((await api.read({ ticket }, ctx)).pending[0].sub, "second");
			await api.confirm({ ticket }, ctx);
			await assert.rejects(api.confirm({ ticket }, ctx));
			await api.remove({ ...binding, sub: "second" }, ctx);
		}, context);
		await other.root(async (ctx) => {
			const api = await ctx.get(Account, {});
			const view = await api.read({ ticket: "" }, ctx);
			assert.equal(view.admin, false);
			assert.deepEqual(view.data.links, []);
			await assert.rejects(api.save(settings, ctx));
			await assert.rejects(api.remove(binding, ctx));
			await assert.rejects(api.confirm({ ticket: "missing" }, ctx));
		}, context);
		await admin.root(async (ctx) => {
			const api = await ctx.get(Account, {});
			await api.save({ ...settings, issuer: "", label: "" }, ctx);
			await assert.rejects(api.begin({ origin: settings.origin }, ctx));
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
	}
});
