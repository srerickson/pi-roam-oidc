import {
	arr,
	bool,
	bytes,
	method,
	obj,
	opt,
	PersonId,
	Server,
	type Static,
	str,
	whileFollowed,
} from "@earendil-works/pi-roam/v1";
import { messages } from "./messages.ts";
import { oidcAuthPlugin as p } from "./plugin.ts";
export { messages };
export const Connection = p.thing("connection", {
	version: 1,
	seed: { name: "OpenID Connect", input: {} },
	input: obj({}),
	state: {},
	methods: {},
	ticks: { manage: { label: messages.message("title"), for: "people", gives: [] } },
});
export const base = "/_pi-roam/sign-in/oidc/";
export const App = p.app("settings");
export const personalUrl = `/?app=${encodeURIComponent(App)}`;
export const Settings = obj({ origin: str({ max: 300 }), label: str({ max: 60 }), issuer: str({ max: 512 }) });
export type Settings = Static<typeof Settings>;
export const Binding = obj({
	issuer: str({ min: 1, max: 512 }),
	sub: str({ min: 1, max: 255 }),
	person: PersonId,
	display: opt(str({ max: 200 })),
});
export type Binding = Static<typeof Binding>;
export const Data = obj({ settings: Settings, links: arr(Binding) });
export const ClientId = str({ max: 1024 });
export const Save = obj({ settings: Settings, clientId: ClientId, secret: bytes({ max: 16384 }) });
export type Save = Static<typeof Save>;
export const Account = p.remote("account", {
	version: 4,
	params: {},
	hostAddress: () => Server(),
	state: {},
	methods: {
		read: method(
			obj({ ticket: str() }),
			obj({
				names: arr(obj({ person: PersonId, name: str() })),
				pending: arr(Binding),
				data: Data,
				person: PersonId,
				admin: bool(),
				ready: bool(),
				clientId: ClientId,
			}),
		),
		discover: method(obj({})),
		cancel: method(obj({ ticket: str() })),
		confirm: method(obj({ ticket: str() })),
		save: method(Save),
		map: method(Binding),
		remove: method(Binding),
		begin: method(obj({ origin: str() }), obj({ url: str(), state: str(), proof: str() })),
	},
});

// Share never needs the owner’s mapping list or client metadata.
export const InviteProvider = p.remote("invite-provider", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	state: { provider: whileFollowed(obj({ label: str(), origin: str() })) },
});
