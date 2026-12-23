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
import { useEffect, useRef, useState } from "react";
import { Account, App, type Binding, base, Connection, messages, type Save, type Settings } from "./contract.ts";
import styles from "./screen.module.css";
export default defineFacet((_, self) => {
	self.contribute(Translations, messages.translations);
	thingPage(self, Connection, {
		title: messages.message("title"),
		icon: PublicIcon,
		views: [],
		configuration: true,
		settings: { component: Screen },
	});
	appView(self, { id: App, title: messages.message("title"), icon: PublicIcon, component: AppScreen });
});
const empty = [] as const;
function AppScreen() {
	return (
		<div className={styles.view}>
			<div className={styles.content}>
				<RowList>
					<ValueRow Icon={PublicIcon} label="OpenID Connect" description="Invite-only sign-in" />
				</RowList>
				<Screen />
			</div>
		</div>
	);
}
function Screen() {
	const hold = useHeld(Account, {}, empty);
	if (hold.kind === "ready") return <Panel held={hold.held} />;
	return <RowNote>{hold.kind === "loading" ? "Loading…" : "OpenID Connect unavailable."}</RowNote>;
}
type Handle = Held<typeof Account, typeof empty>;
type Snapshot = Awaited<ReturnType<Handle["plain"]["read"]>>;
function Panel({ held }: { held: Handle }) {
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
		if (result.kind === "done") await refresh("Saved.");
	}
	async function confirmLink() {
		const result = await action.run((ctx) => api.confirm({ ticket }, ctx));
		if (result.kind === "done") {
			sessionStorage.removeItem("oidc.confirm");
			await refresh("Account linked. Test sign-in in a private window before signing out here.");
		} else {
			say("Couldn’t confirm the link. Refresh to check its status, or start linking again.");
		}
	}
	async function link() {
		const r = await action.run((ctx) => api.begin({ origin: location.origin }, ctx));
		if (r.kind === "done") {
			const a = r.value;
			sessionStorage.removeItem("oidc.confirm");
			sessionStorage.setItem(`oidc.${a.state}`, a.proof);
			location.assign(a.url);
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
	const pending = data.pending[0];
	const busy = action.pending;
	const here = settings.origin === location.origin;
	const mine = links.some((b) => b.person === data.person && b.issuer === settings.issuer);
	const label = settings.label || "OpenID Connect";
	return (
		<Stack align="stretch" gap="small">
			{pending && (
				<>
					<RowHeading>Confirm this account</RowHeading>
					<RowNote>
						Check the issuer and subject below. Confirm within five minutes of returning from your provider.
					</RowNote>
					<RowList>
						<ValueRow label={pending.issuer} description={pending.sub} />
						<ActionRow label="Link to my Pi account" disabled={busy} onChoose={confirmLink} />
					</RowList>
				</>
			)}
			{expired && (
				<RowNote>The confirmation expired or is no longer available. Start linking again in this tab.</RowNote>
			)}
			<RowList>
				<ValueRow label="Sign-in provider" value={settings.label || "Not configured"} />
				{mine && <ValueRow label="Your Pi account" value="Linked" />}
				<ActionRow
					label={
						pending
							? "Restart account linking"
							: mine
								? `Link another ${label} account`
								: `Link my ${label} account`
					}
					disabled={busy || !data.ready || !here}
					onChoose={link}
				/>
				{data.ready && !here && <ActionRow label={`Open Pi at ${settings.origin}`} href={`${settings.origin}/`} />}
				{data.ready && (
					<ValueRow label="Sign-in page" description={settings.origin + base} href={settings.origin + base} />
				)}
			</RowList>
			{data.ready && !here && (
				<RowNote>
					You’re at {location.origin}. To link, open Pi at {settings.origin}, sign in as the same person and reopen
					OpenID Connect. The address and port must match the saved Pi origin.
				</RowNote>
			)}
			{data.ready && here && !pending && (
				<RowNote>
					After signing in with {label}, return to Pi and reopen OpenID Connect in this same tab to confirm within
					five minutes.
				</RowNote>
			)}
			<ErrorLine text={action.error} />
			{note && (
				<RowNote>
					<output>{note}</output>
				</RowNote>
			)}
			{!data.ready && (
				<RowNote>
					{data.admin
						? "Save your provider credentials to enable invite-only sign-in."
						: "The owner hasn’t finished setting up sign-in."}
				</RowNote>
			)}
			{data.admin && (
				<Editor
					key={JSON.stringify([settings, data.clientId])}
					busy={busy}
					initial={settings}
					clientId={data.clientId}
					save={(s) => write((ctx) => api.save(s, ctx)).finally(() => s.secret.fill(0))}
				/>
			)}
			<RowHeading>{data.admin ? "Account mappings" : "My linked accounts"}</RowHeading>
			<RowList>
				<CopyRow label="Your Pi person ID" value={data.person} />
			</RowList>
			{links.map((b) => (
				<RowList key={JSON.stringify(b)}>
					<ValueRow label={b.issuer} description={`Subject: ${b.sub}`} />
					{data.admin && <ValueRow label="Pi person ID" description={b.person} />}
					<ActionRow
						danger
						label="Unlink account"
						disabled={busy}
						onChoose={() => {
							if (confirm("Remove this mapping? Existing sessions stay active."))
								void write((ctx) => api.remove(b, ctx));
						}}
					/>
				</RowList>
			))}
			{links.length > 0 && (
				<RowNote>Unlinking prevents future logins. Use Pi’s End sign-ins to revoke existing sessions.</RowNote>
			)}
			{data.admin && data.ready && (
				<Mapping
					key={settings.issuer}
					settings={settings}
					busy={busy}
					add={(b) => write((ctx) => api.map(b, ctx))}
				/>
			)}
			<RowList>
				<ActionRow label="Refresh" disabled={busy} onChoose={() => refresh()} />
			</RowList>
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
