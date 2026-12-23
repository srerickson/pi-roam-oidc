import { arr, bool, method, obj, PersonId, Server, type Static, str } from "@earendil-works/pi-roam/v1";
import { oidcAuthPlugin as p } from "./plugin.ts";

export { messages } from "./messages.ts";
export const base = "/_pi-roam/sign-in/oidc/";
export const App = p.app("settings");
export const Settings = obj({ origin: str({ max: 300 }), label: str({ max: 60 }), issuer: str({ max: 512 }) });
export type Settings = Static<typeof Settings>;
export const Binding = obj({ issuer: str({ min: 1, max: 512 }), sub: str({ min: 1, max: 255 }), person: PersonId });
export type Binding = Static<typeof Binding>;
export const Data = obj({ settings: Settings, links: arr(Binding) });
export const Account = p.remote("account", {
	version: 2,
	params: {},
	hostAddress: () => Server(),
	state: {},
	methods: {
		read: method(
			obj({ ticket: str() }),
			obj({ pending: arr(Binding), data: Data, person: PersonId, admin: bool(), ready: bool() }),
		),
		confirm: method(obj({ ticket: str() })),
		save: method(Settings),
		map: method(Binding),
		remove: method(Binding),
		begin: method(obj({ origin: str() }), obj({ url: str(), state: str(), proof: str() })),
	},
});
