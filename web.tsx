import { defineFacet, type PersonId, Translations } from "@earendil-works/pi-roam/v1";
import {
	appView,
	ErrorLine,
	type Held,
	PublicIcon,
	thingPage,
	useAction,
	useHeld,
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
	appView(self, { id: App, title: messages.message("title"), icon: PublicIcon, component: Screen });
});
const empty = [] as const;
function Screen() {
	const hold = useHeld(Account, {}, empty);
	if (hold.kind === "ready") return <Panel held={hold.held} />;
	return <p>{hold.kind === "loading" ? "Loading…" : "OpenID Connect unavailable."}</p>;
}
type Handle = Held<typeof Account, typeof empty>;
type Snapshot = Awaited<ReturnType<Handle["plain"]["read"]>>;
function Panel({ held }: { held: Handle }) {
	const action = useAction(held);
	const api = held.plain;
	const [data, set] = useState<Snapshot>();
	const [note, say] = useState("");
	const ticket = sessionStorage.getItem("oidc.confirm") ?? "";
	async function refresh(msg = "") {
		const r = await action.run((ctx) => api.read({ ticket }, ctx));
		if (r.kind === "done") {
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
	async function link() {
		const r = await action.run((ctx) => api.begin({ origin: location.origin }, ctx));
		if (r.kind === "done") {
			const a = r.value;
			sessionStorage.setItem(`oidc.${a.state}`, a.proof);
			location.assign(a.url);
		}
	}
	const settings = data?.data.settings;
	const pending = data?.pending[0];
	return (
		<div className={styles.view}>
			<main>
				<h1>OpenID Connect</h1>
				<ErrorLine text={action.error} />
				<output>{note}</output>
				{data && settings && (
					<fieldset disabled={action.pending}>
						<p>
							Your Pi person ID: <code>{data.person}</code>
						</p>
						{pending && (
							<section>
								<h2>Confirm this account</h2>
								<p>
									{pending.issuer} · {pending.sub}
								</p>
								<button type="button" onClick={() => write((ctx) => api.confirm({ ticket }, ctx))}>
									Link to my Pi account
								</button>
							</section>
						)}
						<h2>Invite-only sign-in</h2>
						{settings.issuer && (
							<p>
								Sign-in page: <a href={settings.origin + base}>{settings.origin + base}</a>
							</p>
						)}
						{!settings.issuer ? (
							<p>No provider configured.</p>
						) : (
							<p>
								<button
									type="button"
									disabled={!data.ready || settings.origin !== location.origin}
									onClick={link}
								>
									Link my {settings.label} account
								</button>{" "}
								{!data.ready
									? "Missing client credentials"
									: settings.origin !== location.origin
										? "Open this app at the configured Pi origin."
										: settings.issuer}
							</p>
						)}
						<h2>{data.admin ? "Account mappings" : "My linked accounts"}</h2>
						{data.data.links.map((b) => (
							<section key={JSON.stringify(b)}>
								<b>{b.issuer}</b>
								<p>
									Subject: {b.sub}
									<br />
									Pi: {b.person}
								</p>
								<button
									type="button"
									onClick={() => {
										if (confirm("Remove this mapping? Existing sessions stay active."))
											void write((ctx) => api.remove(b, ctx));
									}}
								>
									Unlink
								</button>
							</section>
						))}
						<p>Unlinking prevents future logins. Use Pi’s End sign-ins to revoke existing sessions.</p>
						{data.admin && (
							<>
								<Mapping settings={settings} add={(b) => write((ctx) => api.map(b, ctx))} />
								<Editor
									key={JSON.stringify([settings, data.clientId])}
									clientId={data.clientId}
									initial={settings}
									save={(s) => write((ctx) => api.save(s, ctx)).finally(() => s.secret.fill(0))}
								/>
							</>
						)}
					</fieldset>
				)}
				<button type="button" onClick={() => refresh()}>
					Refresh
				</button>
			</main>
		</div>
	);
}
function Mapping({ settings, add }: { settings: Settings; add: (b: Binding) => void }) {
	if (!settings.issuer) return null;
	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				const f = new FormData(e.currentTarget);
				add({
					issuer: settings.issuer,
					sub: String(f.get("subject")),
					person: String(f.get("person")) as PersonId,
				});
			}}
		>
			<h3>Map an invited person</h3>
			<p>Issuer: {settings.issuer}</p>
			<label>
				Exact OIDC subject (sub), not email
				<input required name="subject" />
			</label>
			<label>
				Existing Pi person ID
				<input required name="person" />
			</label>
			<button type="submit">Save mapping</button>
		</form>
	);
}
function Editor({ initial, clientId, save }: { initial: Settings; clientId: string; save: (s: Save) => void }) {
	const [issuer, setIssuer] = useState(initial.issuer);
	const [id, setId] = useState(clientId);
	const replace = !clientId || id.trim() !== clientId || issuer.trim() !== initial.issuer;
	const [origin, setOrigin] = useState(initial.origin || location.origin);

	return (
		<form
			onSubmit={(e) => {
				e.preventDefault();
				const label = e.currentTarget.elements.namedItem("label") as HTMLInputElement;
				const input = e.currentTarget.elements.namedItem("secret") as HTMLInputElement;
				const secret = new TextEncoder().encode(input.value);
				input.value = "";
				save({
					settings: { origin, label: label.value.trim(), issuer: issuer.trim() },
					clientId: id.trim(),
					secret,
				});
			}}
		>
			<h2>Provider settings</h2>
			<label>
				Pi HTTPS origin (no trailing slash)
				<input type="url" required value={origin} onChange={(e) => setOrigin(e.target.value)} />
			</label>
			<label>
				Display name
				<input required name="label" defaultValue={initial.label} maxLength={60} />
			</label>
			<label>
				Issuer URL
				<input required type="url" value={issuer} onChange={(e) => setIssuer(e.target.value)} maxLength={512} />
			</label>
			<p>Use only a trusted issuer. Its token endpoint receives your client secret.</p>
			<p>
				Callback:{" "}
				<code>
					{origin}
					{base}callback
				</code>
			</p>
			<label>
				Client ID
				<input required value={id} onChange={(e) => setId(e.target.value)} maxLength={1024} autoComplete="off" />
			</label>
			<label>
				Client secret
				<input
					key={JSON.stringify([issuer, id])}
					required={replace}
					type="password"
					name="secret"
					autoComplete="new-password"
				/>
			</label>
			<p>
				{replace
					? "Enter a secret for this issuer and client. Pi stores it in the vault."
					: "Secret saved in Pi’s vault. Leave blank to keep it, or enter a replacement."}
			</p>
			{initial.issuer && (
				<button
					type="button"
					onClick={() => {
						if (confirm("Disable OIDC and delete the saved secret? Mappings and existing sessions will be kept."))
							save({
								settings: { origin: initial.origin, label: "", issuer: "" },
								clientId: "",
								secret: new Uint8Array(),
							});
					}}
				>
					Disable OIDC
				</button>
			)}{" "}
			<button type="submit">Save configuration</button>
		</form>
	);
}
