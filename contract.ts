import { arr, bool, method, obj, PersonId, Server, type Static, str } from "@earendil-works/pi-roam/v1";
import { oidcAuthPlugin as p } from "./plugin.ts";

export { messages } from "./messages.ts";
export const base = "/_pi-roam/sign-in/oidc/";
export const App = p.app("settings");
const Slot = str({ pattern: "^[1-8]$" });
export const Provider = obj({ slot: Slot, label: str({ min: 1, max: 60 }), issuer: str({ min: 1, max: 512 }) });
export type Provider = Static<typeof Provider>;
export const Settings = obj({ origin: str({ max: 300 }), providers: arr(Provider, { max: 8 }) });
export type Settings = Static<typeof Settings>;
export const Binding = obj({ issuer: str({ min: 1, max: 512 }), sub: str({ min: 1, max: 255 }), person: PersonId });
export type Binding = Static<typeof Binding>;
export const Data = obj({ settings: Settings, links: arr(Binding) });
export const Account = p.remote("account", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	state: {},
	methods: {
		read: method(
			obj({ ticket: str() }),
			obj({ pending: arr(Binding), data: Data, person: PersonId, admin: bool(), ready: arr(str()) }),
		),
		confirm: method(obj({ ticket: str() })),
		save: method(Settings),
		map: method(Binding),
		remove: method(Binding),
		begin: method(obj({ slot: Slot, origin: str() }), obj({ url: str(), state: str(), proof: str() })),
	},
});
