import { createHash } from "node:crypto";
import {
	type Ctx,
	contribute,
	defineFacet,
	forbidden,
	method,
	type PersonId,
	PI_WORKSPACE,
	SIGN_IN_STORAGE,
	until,
} from "@earendil-works/pi-roam/v1";
import { Http, type HttpResponse, People, RolePersons } from "@earendil-works/pi-roam/v1/server";
import { SignInProviders, type SignInRoute, SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import { Account, Binding, base, Data, messages, Settings } from "./contract.ts";
import { oidcAuthPlugin as p } from "./plugin.ts";
import {
	type Attempt,
	Attempts,
	bind,
	configure,
	credentials,
	finish,
	random,
	same,
	start,
	validate,
} from "./protocol.ts";

const Stored = p.document("configuration", {
	version: 1,
	schema: Data,
	persist: true,
	checkpointWhen: () => true,
	initial: () => ({ settings: { origin: "", providers: [] }, links: [] }),
});
const Store = p.local("store", {
	version: 1,
	params: {},
	members: { data: Data, save: method(Settings), add: method(Binding), remove: method(Binding) },
});
const style = `body{margin:0;display:grid;min-height:100dvh;place-items:center;font:1rem/1.55 system-ui,sans-serif}
main{width:min(23rem,85vw);padding:2rem 0;text-align:center;overflow-wrap:anywhere}
h1{font-size:1.05rem;letter-spacing:.03em}h2{font-size:1.8rem;letter-spacing:-.04em}
a{color:inherit}#choices a{display:block;border:1px solid;border-radius:12px;padding:.8rem;font-weight:600;text-decoration:none}
#choices a:first-child{background:CanvasText;color:Canvas}#choices a:hover{opacity:.8}
hr{margin:2rem auto;border:0;border-top:1px solid;opacity:.2}main>p{opacity:.75;font-size:.9rem}`;
const headers = { "Cache-Control": "no-store", "Referrer-Policy": "same-origin" };
function denied(): never {
	throw forbidden("OpenID Connect: access denied");
}
async function allowed(person: PersonId, ctx: Ctx) {
	const people = await ctx.get(People, {});
	const owner = await people.owner({}, ctx);
	if (owner.person === person) return owner;
	const roles = await ctx.get(RolePersons, { workspace: PI_WORKSPACE });
	if (!(await until(roles.persons, () => true, ctx)).includes(person)) return denied();
	return (await people.named({ person }, ctx)) ?? denied();
}
function page(nonce: string, content: string, script = ""): HttpResponse {
	return {
		kind: "html",
		headers,
		body: `<!doctype html><meta charset=utf-8><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light dark"><title>Sign in · Pi Roam</title><style>${style}</style><main><h1>Pi Roam</h1>${content}<p id="status" role="status"></p><hr><a href="/">Open Pi with an existing session</a><p>Or use your Pi invite, device link or owner link.</p></main><script nonce="${nonce}">${script}</script>`,
	};
}
const js = (value: unknown) => JSON.stringify(value).replaceAll("<", "\\u003c");
const failure = `document.getElementById('status').textContent='Sign-in failed or access denied. Ask the Pi owner for an invite or account mapping.'`;
const enter = `a=>{sessionStorage.setItem('oidc.'+a.state,a.proof);location.replace(a.url)}`;
export default defineFacet((host) => {
	// Share discovery and the library's JWKS cache, but never an authorization attempt.
	const discovery = new Map<string, { issuer: string; expires: number; config: ReturnType<typeof configure> }>();
	const attempts = new Attempts<Attempt>();
	const pending = new Map<string, { binding: Binding; expires: number }>();
	host.serve(Store, (_, self) => {
		const doc = self.document(Stored);
		return {
			data: doc,
			save: async (settings, ctx) => {
				validate(settings);
				await doc.change((d) => {
					d.settings = structuredClone(settings);
				}, ctx);
				return null;
			},
			add: async (b, ctx) => {
				await doc.change((d) => {
					if (!d.settings.providers.some((x) => x.issuer === b.issuer)) denied();
					bind(d.links, b);
				}, ctx);
				return null;
			},
			remove: async (b, ctx) => {
				await doc.change((d) => {
					d.links = d.links.filter((x) => !same(b, x) || x.person !== b.person);
				}, ctx);
				return null;
			},
		};
	});
	async function begin(slot: string, origin: string, ctx: Ctx, person?: PersonId) {
		const store = await ctx.get(Store, {});
		const { settings } = await until(store.data, () => true, ctx);
		const provider = settings.providers.find((x) => x.slot === slot);
		if (!provider || origin !== settings.origin) return denied();
		let cached = discovery.get(slot);
		if (!cached || cached.expires <= Date.now() || cached.issuer !== provider.issuer) {
			cached = { issuer: provider.issuer, expires: Date.now() + 300000, config: configure(provider) };
			discovery.set(slot, cached);
		}
		const config = await cached.config.catch((error) => {
			if (discovery.get(slot) === cached) discovery.delete(slot);
			throw error;
		});
		const a = await start(config, `${origin}${base}callback/${slot}`);
		attempts.add({ ...a, config, provider, person });
		return { state: a.state, url: a.url, proof: a.proof };
	}
	host.serve(Account, (_, principal, self) => {
		if (principal.kind !== "person") return denied();
		const person = principal.person;
		const store = self.get(Store, {});
		const people = self.get(People, {});
		const admin = async (ctx: Ctx) => (await people.owner({}, ctx)).person === person;
		const proposal = (ticket: string) => {
			const row = pending.get(ticket);
			return row && row.expires > Date.now() && row.binding.person === person ? row.binding : undefined;
		};
		return {
			read: async ({ ticket }, ctx) => {
				const all = await admin(ctx);
				const { settings, links } = await until(store.data, () => true, ctx);
				const b = proposal(ticket);
				return {
					admin: all,
					person,
					pending: b ? [b] : [],
					ready: settings.providers.filter((x) => credentials(x.slot)).map((x) => x.slot),
					data: { settings, links: links.filter((x) => all || x.person === person) },
				};
			},
			save: async (settings, ctx) => {
				if (!(await admin(ctx))) denied();
				return store.save(settings, ctx);
			},
			map: async (b, ctx) => {
				if (!(await admin(ctx))) denied();
				await allowed(b.person, ctx);
				return store.add(b, ctx);
			},
			remove: async (b, ctx) => {
				if (b.person !== person && !(await admin(ctx))) denied();
				return store.remove(b, ctx);
			},
			begin: async ({ slot, origin }, ctx) => {
				await allowed(person, ctx);
				return begin(slot, origin, ctx, person);
			},
			confirm: async ({ ticket }, ctx) => {
				const b = proposal(ticket) ?? denied();
				pending.delete(ticket);
				await allowed(person, ctx);
				return store.add(b, ctx);
			},
		};
	});
	const routes: Record<string, SignInRoute> = {
		"GET /": async (req, ctx) => {
			const { settings } = await until((await ctx.get(Store, {})).data, () => true, ctx);
			const choices = settings.origin === req.origin ? settings.providers.filter((x) => credentials(x.slot)) : [];
			return page(
				req.nonce,
				choices.length
					? '<h2>Sign in</h2><div id="choices"></div>'
					: "<p>OpenID Connect is not configured at this address.</p>",
				`for(const p of ${js(choices)}){const link=document.createElement('a');link.href='${base}start?slot='+p.slot;link.textContent='Continue with '+p.label;document.getElementById('choices').append(link,document.createElement('p'))}`,
			);
		},
		"GET /start": async (req, ctx) => {
			try {
				const a = await begin(req.query.get("slot") ?? "", req.origin, ctx);
				return page(req.nonce, "<p>Opening sign-in…</p>", `(${enter})(${js(a)})`);
			} catch {
				return page(req.nonce, "<p>Provider unavailable. Check its configuration.</p>");
			}
		},
		"POST /finish": async (req, ctx): Promise<HttpResponse> => {
			try {
				if (req.headers.get("origin") !== req.origin) return denied();
				const input = (await req.json(16384)) as { query: string; proof: string; slot: string };
				const q = new URLSearchParams(input.query);
				if (q.getAll("state").length !== 1 || q.getAll("code").length !== 1) denied();
				const a = attempts.take(q.get("state") ?? "", input.proof);
				if (a.redirect !== `${req.origin}${base}callback/${input.slot}`) denied();
				const sub = await finish(a, input.query);
				const issuer = a.provider.issuer;
				const store = await ctx.get(Store, {});
				const current = async () => {
					const { settings, links } = await until(store.data, () => true, ctx);
					if (
						settings.origin !== req.origin ||
						!settings.providers.some((x) => x.slot === a.provider.slot && x.issuer === issuer)
					)
						denied();
					return links.find((x) => same({ issuer, sub }, x))?.person;
				};
				// Linking never issues a sign-in. A separate authenticated action commits the binding.
				const mapped = await current();
				if (a.person) {
					if (mapped) denied();
					await allowed(a.person, ctx);
					for (const [k, v] of pending) if (v.expires <= Date.now()) pending.delete(k);
					if (pending.size >= 512) denied();
					const ticket = random();
					pending.set(ticket, { binding: { issuer, sub, person: a.person }, expires: Date.now() + 300000 });
					return { kind: "json", headers, value: { ticket } };
				}
				// Only a pre-existing binding can reach issuance. Recheck after issuance for concurrent removals.
				const person = mapped ?? denied();
				const row = await allowed(person, ctx);
				const signIns = await ctx.get(SignIns, {});
				const issued = await signIns.issue(
					{
						person,
						name: row.name,
						provider: "oidc",
						subject: JSON.stringify([issuer, sub]),
						label: a.provider.label,
						kind: "browser",
					},
					ctx,
				);
				try {
					await allowed(person, ctx);
					if ((await current()) !== person) denied();
				} catch {
					await signIns.revoke({ person, signIn: issued.signIn }, ctx);
					denied();
				}
				return { kind: "json", headers, value: { token: issued.token } };
			} catch {
				return { kind: "error", status: 403, headers };
			}
		},
	};
	for (let slot = 1; slot <= 8; slot++)
		routes[`GET /callback/${slot}`] = async (req) =>
			page(
				req.nonce,
				"",
				`(async()=>{
 const query=location.search;history.replaceState(null,'',location.pathname);
 const state=new URLSearchParams(query).get('state');if(!/^[A-Za-z0-9_-]{43}$/.test(state))throw Error();const key='oidc.'+state;const proof=sessionStorage.getItem(key);sessionStorage.removeItem(key);if(!proof)throw Error();
 const res=await fetch('${base}finish',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query,proof,slot:'${slot}'})});if(!res.ok)throw Error();
 const answer=await res.json();if(answer.ticket){sessionStorage.setItem('oidc.confirm',answer.ticket);document.getElementById('status').textContent='Return to Pi and open the OpenID Connect app in this tab to confirm the link within five minutes.';return}
 if(!answer.token)throw Error();localStorage.setItem(${js(SIGN_IN_STORAGE)},answer.token);location.replace('/');})().catch(()=>{${failure}})`,
			);
	contribute(host, p.id("provider"), (self) => {
		self.contribute(Http, {
			csp: { "style-src": [`'sha256-${createHash("sha256").update(style).digest("base64")}'`] },
		});
		self.contribute(SignInProviders, { name: "oidc", title: messages.message("title"), routes });
	});
});
