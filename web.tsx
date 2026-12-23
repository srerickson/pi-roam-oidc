import { CopyButton, Stack } from "@earendil-works/elanor-react";
import { defineFacet, type PersonId, Translations } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	appView,
	ErrorLine,
	type Held,
	InputRow,
	PublicIcon,
	RowHeading,
	RowList,
	RowNote,
	thingPage,
	useAction,
	useHeld,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { profileRow } from "@earendil-works/pi-roam/v1/web/preferences";
import { useEffect, useRef, useState } from "react";
import {
	Account,
	App,
	type Binding,
	base,
	Connection,
	messages,
	personalUrl,
	type Save,
	type Settings,
} from "./contract.ts";
import { invitationUrl } from "./invitations.ts";
import { oidcAuthPlugin as plugin } from "./plugin.ts";
import styles from "./screen.module.css";
export default defineFacet((_, self) => {
	self.contribute(Translations, messages.translations);
	profileRow(self, { slot: "profile", part: plugin.id("linked-account"), component: ProfileLink });
	thingPage(self, Connection, {
		title: messages.message("title"),
		icon: PublicIcon,
		views: [],
		configuration: true,
		settings: { component: GlobalSettings },
	});
	appView(self, { id: App, title: messages.message("title"), icon: PublicIcon, component: AppScreen });
});
const empty = [] as const;
function ProfileLink() {
	return <ValueRow Icon={PublicIcon} label="Linked accounts" value="OpenID Connect" href={personalUrl} />;
}
function GlobalSettings() {
	return <Screen globalSettings />;
}
function AppScreen() {
	return (
		<div className={styles.view}>
			<div className={styles.content}>
				<RowList>
					<ValueRow Icon={PublicIcon} label="OpenID Connect" description="Sign-in methods" />
				</RowList>
				<Screen />
			</div>
		</div>
	);
}
function Screen({ globalSettings = false }: { globalSettings?: boolean }) {
	const hold = useHeld(Account, {}, empty);
	if (hold.kind === "ready") return <Panel held={hold.held} globalSettings={globalSettings} />;
	return <RowNote>{hold.kind === "loading" ? "Loading…" : "OpenID Connect unavailable."}</RowNote>;
}
type Handle = Held<typeof Account, typeof empty>;
type Snapshot = Awaited<ReturnType<Handle["plain"]["read"]>>;
type Page = "invite" | "personal" | "provider" | "edit" | "accounts" | "mapping" | "details";
function Panel({ held, globalSettings }: { held: Handle; globalSettings: boolean }) {
	const [page, setPage] = useState<Page>(globalSettings ? "provider" : "personal");
	const [selected, select] = useState<Binding>();
	function go(next: Page) {
		setPage(next);
		say("");
	}
	const action = useAction(held);
	const api = held.plain;
	const [data, set] = useState<Snapshot>();
	const [note, say] = useState("");
	const [ticket, setTicket] = useState("");
	const [expired, setExpired] = useState(false);

	async function refresh(msg = "") {
		const current = sessionStorage.getItem("oidc.confirm") ?? "";
		const r = await action.run((ctx) => api.read({ ticket: current }, ctx));
		if (r.kind === "done") {
			setTicket(current);
			setExpired(!!current && !r.value.pending.length);
			if (current && !r.value.pending.length) sessionStorage.removeItem("oidc.confirm");
			set(r.value);
			say(msg);
		}
	}
	const loaded = useRef(false);
	// biome-ignore lint/correctness/useExhaustiveDependencies: one initial read per mounted panel, no reload on edits.
	useEffect(() => {
		if (!loaded.current) {
			loaded.current = true;
			void refresh();
		}
	}, []);
	async function write(fn: Parameters<typeof action.run>[0]) {
		say("");
		const result = await action.run(fn);
		if (result.kind === "done") {
			if (page === "edit") go("provider");
			if (page === "mapping" || page === "details") go("accounts");
			await refresh("Saved.");
		}
	}
	async function confirmLink() {
		const result = await action.run((ctx) => api.confirm({ ticket }, ctx));
		if (result.kind === "done") {
			sessionStorage.removeItem("oidc.confirm");
			await refresh("Account linked. Test sign-in in a private window before signing out here.");
		} else {
			await refresh("Couldn’t confirm the link. Check your account and try again.");
		}
	}
	async function link() {
		const r = await action.run((ctx) => api.begin({ origin: location.origin }, ctx));
		if (r.kind === "done") {
			const a = r.value;
			sessionStorage.removeItem("oidc.confirm");
			sessionStorage.setItem(`oidc.${a.state}`, a.proof);
			location.replace(a.url);
		}
	}
	if (!data)
		return (
			<>
				<ErrorLine text={action.error} />
				{!action.error && <RowNote>Loading…</RowNote>}
			</>
		);
	const { settings, links } = data.data;
	const busy = action.pending;
	const pending = data.pending[0];
	const here = settings.origin === location.origin;
	const own = links.filter((b) => b.person === data.person);
	const active = own.filter((b) => b.issuer === settings.issuer);
	const label = settings.label || "OpenID Connect";
	const name = (b: Binding) => data.names.find((n) => n.person === b.person)?.name || "Pi member";
	const current = data.admin ? page : "personal";
	const feedback = (
		<>
			<ErrorLine text={action.error} />
			{note && (
				<RowNote>
					<output>{note}</output>
				</RowNote>
			)}
		</>
	);
	const back = (to: Page, text: string) => (
		<RowList>
			<ActionRow label={`‹ ${text}`} disabled={busy} onChoose={() => go(to)} />
		</RowList>
	);
	function disconnect(b: Binding) {
		if (
			confirm(
				"Disconnect this account? Existing Pi sessions will remain active. Make sure you have another way to sign in.",
			)
		)
			void write((ctx) => api.remove(b, ctx));
	}
	if (current === "invite")
		return (
			<Stack align="stretch" gap="small">
				{back("provider", "Provider")}
				<Invitation settings={settings} />
			</Stack>
		);
	if (current === "edit")
		return (
			<Stack align="stretch" gap="small">
				{back("provider", "Provider")}
				<Editor
					key={JSON.stringify([settings, data.clientId])}
					initial={settings}
					busy={busy}
					clientId={data.clientId}
					save={(s) => write((ctx) => api.save(s, ctx)).finally(() => s.secret.fill(0))}
				/>
				{feedback}
			</Stack>
		);
	if (current === "mapping")
		return (
			<Stack align="stretch" gap="small">
				{back("accounts", "Linked accounts")}
				<Mapping settings={settings} busy={busy} add={(b) => write((ctx) => api.map(b, ctx))} />
				{feedback}
			</Stack>
		);
	if (current === "details" && selected)
		return (
			<Stack align="stretch" gap="small">
				{back("accounts", "Linked accounts")}
				<RowHeading>{name(selected)}</RowHeading>
				<RowList>
					<CopyRow label="Pi person ID" value={selected.person} />
					<CopyRow label="Issuer" value={selected.issuer} />
					<CopyRow label="Subject" value={selected.sub} />
					<ActionRow danger label="Disconnect account" disabled={busy} onChoose={() => disconnect(selected)} />
				</RowList>
				<RowNote>Use Pi’s End sign-ins to revoke existing sessions.</RowNote>
				{feedback}
			</Stack>
		);
	if (current === "accounts")
		return (
			<Stack align="stretch" gap="small">
				{back("provider", "Provider")}
				<RowHeading>Linked accounts</RowHeading>
				{!links.length && (
					<RowNote>
						No linked accounts yet. Invite people through Pi, then ask them to connect from their profile.
					</RowNote>
				)}
				<RowList>
					{links.map((b) => (
						<ValueRow
							key={JSON.stringify(b)}
							label={name(b)}
							description={b.display || b.issuer}
							value={b.issuer === settings.issuer && data.ready ? label : "Inactive"}
							onChoose={() => {
								select(b);
								go("details");
							}}
						/>
					))}
				</RowList>
				{data.ready && (
					<>
						<RowHeading>Advanced</RowHeading>
						<RowList>
							<ActionRow label="Map an existing Pi person manually" onChoose={() => go("mapping")} />
						</RowList>
					</>
				)}
				{feedback}
			</Stack>
		);
	if (current === "provider")
		return (
			<Stack align="stretch" gap="small">
				{!globalSettings && back("personal", "My sign-in methods")}
				<RowList>
					<ValueRow label="Provider" value={settings.label || "Not configured"} />
					<ValueRow
						label="Status"
						value={data.ready ? "Configured" : settings.issuer ? "Credentials required" : "Disabled"}
					/>
					<ActionRow label={settings.issuer ? "Edit provider" : "Set up provider"} onChoose={() => go("edit")} />
					{data.ready && (
						<ActionRow
							label="Check provider discovery"
							disabled={busy}
							onChoose={async () => {
								say("");
								const r = await action.run((ctx) => api.discover({}, ctx));
								if (r.kind === "done")
									say("Discovery succeeded. Test sign-in separately to verify the credentials.");
							}}
						/>
					)}
				</RowList>
				{feedback}
				{data.ready && (
					<>
						<RowHeading>Sign-in</RowHeading>
						<RowList>
							<CopyRow label="Sign-in URL" value={settings.origin + base} />
							<CopyRow label="Callback URL" value={`${settings.origin}${base}callback`} />
							<ActionRow label="My sign-in methods" href={personalUrl} />
						</RowList>
					</>
				)}
				<RowHeading>Administration</RowHeading>
				<RowList>
					<ValueRow label="Access" value="Invite only" />
					{data.ready && <ActionRow label="Create OIDC invitation" onChoose={() => go("invite")} />}
					<ValueRow label="Linked accounts" value={String(links.length)} onChoose={() => go("accounts")} />
				</RowList>
				<RowNote>Pi controls membership. Invite people through Pi before they connect an account.</RowNote>
			</Stack>
		);
	if (pending)
		return (
			<Stack align="stretch" gap="small">
				<RowHeading>Connect {label}?</RowHeading>
				<RowList>
					<ValueRow label="Pi account" value={name(pending)} />
					<ValueRow label={pending.display || label} description={pending.issuer} />
					{!pending.display && <ValueRow label="Account identifier" description={pending.sub} />}
					<ActionRow label="Connect account" disabled={busy} onChoose={confirmLink} />
					<ActionRow
						label="Cancel"
						disabled={busy}
						onChoose={async () => {
							const result = await action.run((ctx) => api.cancel({ ticket }, ctx));
							if (result.kind !== "done") return;
							sessionStorage.removeItem("oidc.confirm");
							await refresh("Link cancelled.");
						}}
					/>
				</RowList>
				<RowNote>Confirm within five minutes. Only connect an account you control.</RowNote>
				{feedback}
			</Stack>
		);
	return (
		<Stack align="stretch" gap="small">
			{expired && <RowNote>Confirmation is no longer available. Start again to connect.</RowNote>}
			<RowList>
				<ValueRow
					label={label}
					value={!data.ready ? "Not configured" : active.length ? "Connected" : "Not connected"}
				/>
				{data.ready && here && !active.length && (
					<ActionRow label={`Connect ${label}`} disabled={busy} onChoose={link} />
				)}
				{data.ready && !here && (
					<ActionRow label={`Open Pi at ${settings.origin}`} href={settings.origin + personalUrl} />
				)}
			</RowList>
			{data.ready && !here && (
				<RowNote>Connect from the configured Pi address. You may need to sign in there first.</RowNote>
			)}
			{!data.ready && (
				<RowNote>
					{data.admin
						? "Set up the provider before connecting your account."
						: "Your Pi owner hasn’t configured sign-in yet."}
				</RowNote>
			)}
			{feedback}
			{own.map((b) => (
				<RowList key={JSON.stringify(b)}>
					<ValueRow
						label={b.display || name(b)}
						description={b.issuer}
						value={b.issuer !== settings.issuer || !data.ready ? "Inactive" : undefined}
					/>
					<ActionRow danger disabled={busy} label="Disconnect" onChoose={() => disconnect(b)} />
				</RowList>
			))}
			{data.ready && here && active.length > 0 && (
				<RowList>
					<ActionRow label={`Connect another ${label} account`} disabled={busy} onChoose={link} />
				</RowList>
			)}
			{data.admin && (
				<>
					<RowHeading>Administration</RowHeading>
					<RowList>
						<ValueRow label="Provider settings" onChoose={() => go("provider")} />
					</RowList>
				</>
			)}
		</Stack>
	);
}
function CopyRow({ label, value }: { label: string; value: string }) {
	return (
		<ValueRow
			label={label}
			description={value}
			control={<CopyButton aria-label={`Copy ${label}`} copiedLabel="Copied" value={value} />}
		/>
	);
}
function Invitation({ settings }: { settings: Settings }) {
	const [input, setInput] = useState("");
	const url = invitationUrl(settings.origin, input);
	return (
		<>
			<RowHeading>Invite with {settings.label}</RowHeading>
			<RowNote>
				In the workspace’s Share menu, create a Pi invite link with the access you want to grant. Use a single-use
				link for one person.
			</RowNote>
			<RowList>
				<InputRow label="Pi invite link" value={input} onChange={setInput} />
			</RowList>
			{input && !url && <RowNote>Paste a Pi invite link from {settings.origin}.</RowNote>}
			{url && (
				<RowList>
					<CopyRow label="OIDC invitation" value={url} />
				</RowList>
			)}
			<RowNote>
				Share the OIDC invitation privately. It contains the original invitation, so OIDC is optional. Both links
				share the same expiration, use limits and revocation in Pi.
			</RowNote>
		</>
	);
}
function Mapping({ settings, busy, add }: { settings: Settings; busy: boolean; add: (b: Binding) => void }) {
	const [sub, setSub] = useState("");
	const [person, setPerson] = useState("");
	return (
		<>
			<RowHeading>Map an invited person</RowHeading>
			<RowList>
				<InputRow label="Subject (sub)" value={sub} onChange={setSub} />
				<InputRow label="Pi person ID" value={person} onChange={setPerson} />
				<ActionRow
					label="Save mapping"
					disabled={busy || !sub || sub.length > 255 || !person.trim()}
					onChoose={() => add({ issuer: settings.issuer, sub, person: person.trim() as PersonId })}
				/>
			</RowList>
			<RowNote>Use the exact subject from {settings.issuer}, not an email address.</RowNote>
		</>
	);
}
function parseUrl(value: string) {
	try {
		return new URL(value);
	} catch {
		return undefined;
	}
}
function Editor({
	initial,
	clientId,
	busy,
	save,
}: {
	initial: Settings;
	clientId: string;
	busy: boolean;
	save: (s: Save) => void;
}) {
	const [site, setSite] = useState(initial.origin || location.origin);
	const [name, setName] = useState(initial.label);
	const [url, setUrl] = useState(initial.issuer);
	const [id, setId] = useState(clientId);
	const [password, setPassword] = useState("");
	const issuer = url.trim(),
		origin = site.trim(),
		label = name.trim();
	const replace = !clientId || id.trim() !== clientId || issuer !== initial.issuer;
	const validOrigin =
		parseUrl(origin)?.protocol === "https:" && parseUrl(origin)?.origin === origin && origin.length <= 300;
	const provider = parseUrl(issuer);
	const validIssuer =
		provider?.protocol === "https:" &&
		!provider.username &&
		!provider.password &&
		!provider.search &&
		!provider.hash &&
		[provider.href, provider.origin].includes(issuer) &&
		issuer.length <= 512;
	const valid =
		validOrigin &&
		validIssuer &&
		label &&
		label.length <= 60 &&
		id.trim() &&
		id.trim().length <= 1024 &&
		(!replace || password);
	function submit() {
		if (!valid || busy) return;
		const secret = new TextEncoder().encode(password);
		setPassword("");
		save({ settings: { origin, issuer, label }, clientId: id.trim(), secret });
	}
	return (
		<>
			<RowHeading>Provider settings</RowHeading>
			<RowList>
				<InputRow label="Display name" placeholder="Pocket ID" value={name} onChange={setName} />
				<InputRow
					label="Issuer URL"
					placeholder="https://id.example.org"
					value={url}
					onChange={(value) => {
						setUrl(value);
						setPassword("");
					}}
				/>
				<InputRow label="Pi HTTPS origin" value={site} onChange={setSite} />
				{validOrigin && <CopyRow label="Callback URL" value={`${origin}${base}callback`} />}
			</RowList>
			<RowNote>
				{!validOrigin
					? "Enter the Pi HTTPS origin without a trailing slash."
					: issuer && !validIssuer
						? "Enter the exact HTTPS issuer URL."
						: "Register this callback URL with your provider. Only use a trusted issuer: its token endpoint receives the client secret."}
			</RowNote>
			<RowHeading>Client credentials</RowHeading>
			<RowList>
				<InputRow
					label="Client ID"
					value={id}
					onChange={(value) => {
						setId(value);
						setPassword("");
					}}
				/>
				<InputRow
					label="Client secret"
					secret
					value={password}
					placeholder={replace ? "Required" : "Saved in Vault"}
					onChange={setPassword}
					onSubmit={submit}
				/>
				<ActionRow label="Save configuration" disabled={busy || !valid} onChoose={submit} />
				{initial.issuer && (
					<ActionRow
						danger
						label="Disable OIDC"
						disabled={busy}
						onChoose={() => {
							if (
								confirm(
									"Disable OIDC and delete the saved secret? Mappings and existing sessions will be kept.",
								)
							) {
								setPassword("");
								save({
									settings: { origin: initial.origin, label: "", issuer: "" },
									clientId: "",
									secret: new Uint8Array(),
								});
							}
						}}
					/>
				)}
			</RowList>
			<RowNote>
				{replace
					? "Enter a secret for this issuer and client. Pi encrypts it in the vault."
					: "Leave the secret blank to keep it, or enter a replacement."}
			</RowNote>
		</>
	);
}
