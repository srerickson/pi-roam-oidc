import { createHash } from "node:crypto";
import {
	arr,
	type Ctx,
	contribute,
	defineFacet,
	forbidden,
	method,
	obj,
	type PersonId,
	PI_WORKSPACE,
	SIGN_IN_STORAGE,
	str,
	until,
} from "@earendil-works/pi-roam/v1";
import { Http, type HttpResponse, OneThing, People, RolePersons, thingServer } from "@earendil-works/pi-roam/v1/server";
import { Secrets, withSecret } from "@earendil-works/pi-roam/v1/server/secrets";
import { SignInProviders, type SignInRoute, SignIns } from "@earendil-works/pi-roam/v1/server/sign-in";
import {
	Account,
	Binding,
	base,
	ClientId,
	Connection,
	InviteProvider,
	messages,
	personalUrl,
	Save,
	Settings,
} from "./contract.ts";
import { validLink } from "./invitations.ts";
import { oidcAuthPlugin as p } from "./plugin.ts";
import { type Attempt, Attempts, bind, configure, finish, random, same, start, validate } from "./protocol.ts";

const PrivateData = obj({ settings: Settings, links: arr(Binding), clientId: ClientId, token: str({ max: 200 }) });
async function connection(ctx: Ctx) {
	const one = await ctx.get(OneThing, { kind: Connection.name });
	const id = await until(one.thing, (id) => id !== "", ctx);
	return id || denied();
}
export const Stored = p.document("configuration", {
	version: 4,
	schema: PrivateData,
	migrate(old, from) {
		if (from === 3)
			return old as unknown as { settings: Settings; links: Binding[]; clientId: string; token: string };
		if (from === 2)
			return { ...(old as unknown as { settings: Settings; links: Binding[] }), clientId: "", token: "" };
		if (from !== 1) throw Error("Unsupported configuration version");
		const { settings, links } = old as unknown as {
			settings: { origin: string; providers: { issuer: string; label: string }[] };
			links: Binding[];
		};
		// Never guess which issuer should receive the new client credentials.
		const previous = settings.providers.length === 1 ? settings.providers[0] : undefined;
		return {
			clientId: "",
			token: "",
			settings: { origin: settings.origin, issuer: previous?.issuer ?? "", label: previous?.label ?? "" },
			links,
		};
	},
	persist: true,
	checkpointWhen: () => true,
	initial: () => ({ clientId: "", token: "", settings: { origin: "", issuer: "", label: "" }, links: [] }),
});
const Store = p.local("store", {
	version: 4,
	params: {},
	members: { data: PrivateData, save: method(Save), add: method(Binding), remove: method(Binding) },
});
const style = `body{margin:0;display:grid;min-height:100dvh;place-items:center;font:1rem/1.55 system-ui,sans-serif}
main{width:min(23rem,85vw);padding:2rem 0;text-align:center;overflow-wrap:anywhere}
h1{font-size:1.05rem;letter-spacing:.03em}h2{font-size:1.8rem;letter-spacing:-.04em}
a{color:inherit}#start[hidden]{display:none}button,input{font:inherit;box-sizing:border-box;width:100%;padding:.65rem}button{cursor:pointer}#start{display:block;border:1px solid;border-radius:12px;padding:.8rem;font-weight:600;text-decoration:none}
#start{background:CanvasText;color:Canvas}#start:hover{opacity:.8}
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
	thingServer(host, Connection, { implement: () => ({}) });
	// Only public metadata is shared across attempts.
	let discovery: { token: string; expires: number; config: ReturnType<typeof configure> } | undefined;
	const attempts = new Attempts<Attempt & { link?: string }>();
	const joins = new Map<
		string,
		{
			origin: string;
			token: string;
			expires: number;
			issuer: string;
			sub: string;
			display?: string;
			person?: PersonId;
			link: string;
		}
	>();
	// Serialize mapping/config changes against the invitation commit, not the provider round trip.
	let changing = false;
	async function exclusive<T>(write: () => Promise<T>) {
		if (changing) denied();
		changing = true;
		try {
			return await write();
		} finally {
			changing = false;
		}
	}
	const pending = new Map<string, { binding: Binding; token: string; expires: number }>();
	host.serve(Store, (_, self) => {
		const doc = self.document(Stored);
		let saving = false;
		return {
			data: doc,
			save: async ({ settings, clientId, secret }, ctx) => {
				if (saving) denied();
				saving = true;
				try {
					validate(settings);
					const before = await until(doc, () => true, ctx);
					const active = !!settings.issuer;
					if (active ? !clientId.trim() || clientId !== clientId.trim() : !!clientId || !!secret.length) denied();
					if (
						active &&
						!secret.length &&
						(!before.token || before.settings.issuer !== settings.issuer || before.clientId !== clientId)
					)
						denied();
					const thing = await connection(ctx);
					const secrets = await ctx.get(Secrets, {});
					// Write a fresh vault item before publishing the new issuer/client/token together.
					const previous = before.token;
					const token = secret.length ? await secrets.put({ thing, value: secret }, ctx) : active ? previous : "";
					await doc.change((d) => {
						if (d.token !== previous) denied();
						d.settings = structuredClone(settings);
						d.clientId = clientId;
						d.token = token;
					}, ctx);
					// Also retire any unreferenced item left by an interrupted save.
					await secrets.keepOnly({ thing, tokens: token ? [token] : [] }, ctx);
					return null;
				} finally {
					saving = false;
					secret.fill(0);
				}
			},
			add: async (b, ctx) => {
				await doc.change((d) => {
					if (d.settings.issuer !== b.issuer) denied();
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
	async function begin(origin: string, ctx: Ctx, person?: PersonId, link?: string) {
		const store = await ctx.get(Store, {});
		const { settings, clientId, token } = await until(store.data, () => true, ctx);
		if (!token || !settings.issuer || origin !== settings.origin) return denied();
		let cached = discovery;
		if (!cached || cached.expires <= Date.now() || cached.token !== token) {
			cached = { token, expires: Date.now() + 300000, config: configure(settings, clientId) };
			discovery = cached;
		}
		const config = await cached.config.catch((error) => {
			if (discovery === cached) discovery = undefined;
			throw error;
		});
		const a = await start(config, `${origin}${base}callback`);
		attempts.add({ ...a, config, settings, token, person, link });
		return { state: a.state, url: a.url, proof: a.proof };
	}
	host.serve(InviteProvider, (_, principal, self) => {
		if (principal.kind !== "person") return denied();
		return {
			provider: self.derive([self.get(Store, {}).data], ([{ token, settings }]) =>
				token ? { label: settings.label, origin: settings.origin } : { label: "", origin: "" },
			),
		};
	});
	host.serve(Account, (_, principal, self) => {
		if (principal.kind !== "person") return denied();
		const person = principal.person;
		const store = self.get(Store, {});
		const people = self.get(People, {});
		const admin = async (ctx: Ctx) => (await people.owner({}, ctx)).person === person;
		const proposal = (ticket: string, token: string) => {
			const row = pending.get(ticket);
			return row && row.token === token && row.expires > Date.now() && row.binding.person === person
				? row.binding
				: undefined;
		};
		return {
			read: async ({ ticket }, ctx) => {
				const all = await admin(ctx);
				const { settings, links, token, clientId } = await until(store.data, () => true, ctx);
				const b = proposal(ticket, token);
				const visible = links.filter((x) => all || x.person === person);
				const names = [];
				for (const id of new Set([person, ...visible.map((b) => b.person)])) {
					const row = await people.named({ person: id }, ctx);
					names.push({ person: id, name: row?.name || (id === person ? "You" : "Former member") });
				}
				return {
					admin: all,
					names,
					person,
					pending: b ? [b] : [],
					ready: !!token,
					clientId: all ? clientId : "",
					data: { settings, links: visible },
				};
			},
			discover: async (_, ctx) => {
				if (!(await admin(ctx))) denied();
				const { settings, clientId, token } = await until(store.data, () => true, ctx);
				if (!token) denied();
				await configure(settings, clientId);
				return null;
			},
			save: async (input, ctx) => {
				try {
					if (!(await admin(ctx))) denied();
					return await exclusive(() => store.save(input, ctx));
				} finally {
					input.secret.fill(0);
				}
			},
			map: async (b, ctx) => {
				if (!(await admin(ctx))) denied();
				await allowed(b.person, ctx);
				return exclusive(() => store.add({ issuer: b.issuer, sub: b.sub, person: b.person }, ctx));
			},
			remove: async (b, ctx) => {
				if (b.person !== person && !(await admin(ctx))) denied();
				return exclusive(() => store.remove(b, ctx));
			},
			begin: async ({ origin }, ctx) => {
				await allowed(person, ctx);
				return begin(origin, ctx, person);
			},
			cancel: async ({ ticket }) => {
				if (pending.get(ticket)?.binding.person === person) pending.delete(ticket);
				return null;
			},
			confirm: async ({ ticket }, ctx) => {
				const b = proposal(ticket, (await until(store.data, () => true, ctx)).token) ?? denied();
				pending.delete(ticket);
				await allowed(person, ctx);
				return exclusive(() => store.add(b, ctx));
			},
		};
	});
	const routes: Record<string, SignInRoute> = {
		"GET /": async (req, ctx) => {
			const { settings, token } = await until((await ctx.get(Store, {})).data, () => true, ctx);
			if (settings.origin !== req.origin || !settings.issuer || !token)
				return page(req.nonce, "<p>OpenID Connect is not configured at this address.</p>");
			return page(
				req.nonce,
				`<h2>Sign in</h2><a id="start" href="${base}start">Continue</a>`,
				`document.getElementById('start').textContent='Continue with '+${js(settings.label)}`,
			);
		},
		"GET /join": async (req, ctx) => {
			const { settings, token } = await until((await ctx.get(Store, {})).data, () => true, ctx);
			if (!token || settings.origin !== req.origin)
				return page(req.nonce, "<p>Invitations are not available at this address.</p>");
			return page(
				req.nonce,
				`<h2>You’re invited</h2><p>Sign in to review and accept your Pi invitation.</p><button id="start" hidden>Continue</button>`,
				`
 const link=location.hash.slice(1);history.replaceState(null,'',location.pathname);
 const button=document.getElementById('start'), note=document.getElementById('status');
 if(localStorage.getItem(${js(SIGN_IN_STORAGE)}))note.textContent='This browser already has a Pi sign-in. Open the original invitation in a private window to keep that session separate.';
 else if(!link)note.textContent='Open the full invitation link.';
 else{button.hidden=false;button.textContent='Continue with '+${js(settings.label)};
 button.onclick=async()=>{button.disabled=true;try{
 const r=await fetch('${base}join',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({link})});
 if(!r.ok)throw Error();(${enter})(await r.json());
 }catch{note.textContent='Could not start. Reopen your invitation or ask for a new link.';}};}`,
			);
		},
		"POST /join": async (req, ctx) => {
			try {
				if (req.headers.get("origin") !== req.origin) denied();
				const { link } = (await req.json(2048)) as { link: unknown };
				if (!validLink(link)) return denied();
				return { kind: "json", headers, value: await begin(req.origin, ctx, undefined, link) };
			} catch {
				return { kind: "error", status: 403, headers };
			}
		},
		"POST /accept": async (req, ctx) => {
			try {
				if (req.headers.get("origin") !== req.origin) denied();
				const { ticket, name } = (await req.json(4096)) as { ticket: string; name: string };
				const row = joins.get(ticket) ?? denied();
				joins.delete(ticket);
				if (
					row.expires <= Date.now() ||
					row.origin !== req.origin ||
					typeof name !== "string" ||
					name.length > 200 ||
					(!row.person && !name.trim())
				)
					denied();
				return await exclusive(async (): Promise<HttpResponse> => {
					const store = await ctx.get(Store, {});
					const { settings, links, token } = await until(store.data, () => true, ctx);
					const { issuer, sub, display, link } = row;
					const known = links.find((x) => same(row, x))?.person;
					if (
						!token ||
						row.token !== token ||
						issuer !== settings.issuer ||
						settings.origin !== req.origin ||
						known !== row.person
					)
						denied();
					const people = await ctx.get(People, {});
					const owner = (await people.owner({}, ctx)).person;
					if (known === owner) denied();
					const joined = await people.redeemInvite(
						known ? { link, person: known } : { link, name: name.trim() },
						ctx,
					);
					if (joined.kind !== "made" && joined.kind !== "joined") return denied();
					const person = joined.kind === "made" ? joined.person : (known ?? denied());
					if (person === owner || (joined.kind === "made" && (known || links.some((b) => b.person === person))))
						denied();
					const member = await allowed(person, ctx);
					const sessions = await ctx.get(SignIns, {});
					const issued = await sessions.issue(
						{
							person,
							name: member.name,
							provider: "oidc",
							subject: JSON.stringify([issuer, sub]),
							kind: "browser",
							label: settings.label,
						},
						ctx,
					);
					try {
						// Never publish a persistent binding for a losing one-use redemption.
						if (
							joined.kind === "made" &&
							!joined.several &&
							(await people.spendInvite({ link, person }, ctx)).kind !== "spent"
						)
							denied();
						await allowed(person, ctx);
						if (!known) await store.add({ issuer, sub, person, ...(display ? { display } : {}) }, ctx);
					} catch (error) {
						await sessions.revoke({ person, signIn: issued.signIn }, ctx);
						throw error;
					}
					const open = `/w/${joined.path.map(encodeURIComponent).join("/")}${joined.thing ? `/t/${encodeURIComponent(joined.thing)}` : ""}`;
					return { kind: "json", headers, value: { token: issued.token, open } };
				});
			} catch {
				return { kind: "error", status: 403, headers };
			}
		},
		"GET /start": async (req, ctx) => {
			try {
				const a = await begin(req.origin, ctx);
				return page(req.nonce, "<p>Opening sign-in…</p>", `(${enter})(${js(a)})`);
			} catch {
				return page(req.nonce, "<p>Provider unavailable. Check its configuration.</p>");
			}
		},
		"POST /finish": async (req, ctx): Promise<HttpResponse> => {
			try {
				if (req.headers.get("origin") !== req.origin) return denied();
				const input = (await req.json(16384)) as { query: string; proof: string };
				const q = new URLSearchParams(input.query);
				if (q.getAll("state").length !== 1 || q.getAll("code").length !== 1) denied();
				const a = attempts.take(q.get("state") ?? "", input.proof);
				if (a.redirect !== `${req.origin}${base}callback`) denied();

				const issuer = a.settings.issuer;
				const store = await ctx.get(Store, {});
				const current = async () => {
					const { settings, links, token } = await until(store.data, () => true, ctx);
					if (token !== a.token || settings.origin !== req.origin || settings.issuer !== issuer) denied();
					return links;
				};
				await current();
				const { sub, display } = await withSecret(
					await ctx.get(Secrets, {}),
					{ thing: await connection(ctx), token: a.token },
					(value) => finish(a, input.query, value),
					ctx,
				);
				const mapping = async () => (await current()).find((x) => same({ issuer, sub }, x))?.person;
				// Linking never issues a sign-in. A separate authenticated action commits the binding.
				const mapped = await mapping();
				if (a.link) {
					if (mapped === (await (await ctx.get(People, {})).owner({}, ctx)).person) denied();
					for (const [key, row] of joins) if (row.expires <= Date.now()) joins.delete(key);
					if (joins.size >= 512) denied();
					const join = random();
					joins.set(join, {
						link: a.link,
						origin: req.origin,
						issuer,
						sub,
						display,
						token: a.token,
						person: mapped,
						expires: Date.now() + 300000,
					});
					return {
						kind: "json",
						headers,
						value: { join, account: display || sub, provider: a.settings.label, known: !!mapped },
					};
				}
				if (a.person) {
					if (mapped) denied();
					await allowed(a.person, ctx);
					for (const [k, v] of pending) if (v.expires <= Date.now()) pending.delete(k);
					if (pending.size >= 512) denied();
					const ticket = random();
					pending.set(ticket, {
						token: a.token,
						binding: { issuer, sub, person: a.person, ...(display ? { display } : {}) },
						expires: Date.now() + 300000,
					});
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
						label: a.settings.label,
						kind: "browser",
					},
					ctx,
				);
				try {
					await allowed(person, ctx);
					if ((await mapping()) !== person) denied();
				} catch {
					await signIns.revoke({ person, signIn: issued.signIn }, ctx);
					denied();
				}
				return { kind: "json", headers, value: { token: issued.token } };
			} catch {
				return { kind: "error", status: 403, headers };
			}
		},
		"GET /callback": async (req) =>
			page(
				req.nonce,
				"",
				`(async()=>{
 const query=location.search;history.replaceState(null,'',location.pathname);
 const state=new URLSearchParams(query).get('state');if(!/^[A-Za-z0-9_-]{43}$/.test(state))throw Error();const key='oidc.'+state;const proof=sessionStorage.getItem(key);sessionStorage.removeItem(key);if(!proof)throw Error();
 const res=await fetch('${base}finish',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({query,proof})});if(!res.ok)throw Error();
 const answer=await res.json();
 if(answer.join){
 const status=document.getElementById('status');
 status.textContent=answer.provider+' · '+answer.account;
 const text=document.createElement('p');text.textContent=answer.known?'Accept this invitation with your linked Pi account?':'Create a Pi account linked to this identity? If you already use Pi, connect this identity from your profile first.';
 const name=document.createElement('input');name.placeholder='Your name in Pi';name.autocomplete='name';name.maxLength=200;name.hidden=answer.known;
 const button=document.createElement('button');button.textContent='Accept invitation';button.id='start';
 const cancel=document.createElement('a');cancel.href='/';cancel.textContent='Cancel';
 status.after(text,name,button,cancel);
 button.onclick=async()=>{
 if(!answer.known&&!name.value.trim()){name.focus();return;}
 if(localStorage.getItem(${js(SIGN_IN_STORAGE)})){text.textContent='Open your invitation in a private window.';return;}
 button.disabled=true;
 try{
 const r=await fetch('${base}accept',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({ticket:answer.join,name:name.value.trim()})});
 if(!r.ok)throw Error();const result=await r.json();
 if(!result.token)throw Error();localStorage.setItem(${js(SIGN_IN_STORAGE)},result.token);location.replace(result.open);
 }catch{text.textContent='Unable to accept. Reopen the invitation or ask the sender to check it.';}
 };return;}
 if(answer.ticket){sessionStorage.setItem('oidc.confirm',answer.ticket);location.replace(${js(personalUrl)});return}
 if(!answer.token)throw Error();localStorage.setItem(${js(SIGN_IN_STORAGE)},answer.token);location.replace('/');})().catch(()=>{${failure}})`,
			),
	};
	contribute(host, p.id("provider"), (self) => {
		self.contribute(Http, {
			csp: { "style-src": [`'sha256-${createHash("sha256").update(style).digest("base64")}'`] },
		});
		self.contribute(SignInProviders, { name: "oidc", title: messages.message("title"), routes });
	});
});
