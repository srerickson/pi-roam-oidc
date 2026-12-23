import { INVITE_PATH } from "@earendil-works/pi-roam/v1";
import { base } from "./contract.ts";

export function validLink(link: unknown): link is string {
	return typeof link === "string" && link.length <= 1024 && /^[\w-]+\.[\w-]+$/.test(link);
}
// No copy of the Pi invitation is stored in the plugin's configuration.
export function invitationUrl(origin: string, input: string) {
	try {
		const url = new URL(input.trim(), origin);
		if (url.origin !== origin || url.username || url.password || url.search || url.pathname !== INVITE_PATH) return;
		const link = url.hash.slice(1);
		if (validLink(link)) return `${origin}${base}join#${link}`;
	} catch {
		return;
	}
}
