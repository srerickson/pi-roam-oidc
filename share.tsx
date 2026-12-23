import { Button, CopyButton, Heading, Input, Stack } from "@earendil-works/elanor-react";
import { RUNGS, type Rung } from "@earendil-works/pi-roam/v1";
import {
	ErrorLine,
	InputRow,
	LinkIcon,
	locatedThing,
	PickRow,
	RowList,
	RowNote,
	SheetFrame,
	useAction,
	useHeld,
	useLocate,
	useNames,
	useWorkspace,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import { useDialog } from "@earendil-works/pi-roam/v1/web/kit";
import { QrCode, type SharePartProps, SharePartsAt } from "@earendil-works/pi-roam/v1/web/things";
import { useState } from "react";
import { InviteProvider } from "./contract.ts";
import { invitationUrl } from "./invitations.ts";
import styles from "./screen.module.css";

const infoFields = ["info"] as const;
const providerFields = ["provider"] as const;
const durations = [
	{ value: "1", label: "1 hour" },
	{ value: "24", label: "1 day" },
	{ value: "168", label: "7 days" },
	{ value: "720", label: "30 days" },
];
const counts = [
	{ value: "1", label: "Single use" },
	{ value: "5", label: "5 uses" },
	{ value: "10", label: "10 uses" },
	{ value: "unlimited", label: "Unlimited" },
];

export function InvitePart(props: SharePartProps) {
	const hold = useHeld(InviteProvider, {}, providerFields);
	if (hold.kind !== "ready") return null;
	const { origin, label } = hold.held.data.provider;
	if (!origin || !label) return null;
	return (
		<InviteForm
			key={JSON.stringify([props.workspace, props.thing, origin, label])}
			{...props}
			origin={origin}
			label={label}
		/>
	);
}
type InviteProps = SharePartProps & { origin: string; label: string };
function InviteForm(props: InviteProps) {
	const { workspace, thing, label } = props;
	const [show, setShow] = useState(false);
	const names = useNames();
	const held = useWorkspace(workspace, infoFields);
	const placed = locatedThing(useLocate(thing === undefined ? undefined : { kind: "thing", workspace, thing }));
	const share = held.kind === "ready" ? held.held.can.share : undefined;
	if (held.kind !== "ready" || !share || (thing !== undefined && !placed?.shares)) return null;
	const { info } = held.held.data;
	const destination = placed ? names.thing(placed.kind, placed.name) : names.place(info.kind, info.name);
	return (
		<Stack className={styles.invite} align="stretch" gap="small">
			<Stack align="center" direction="row" gap="auto" wrap="wrap">
				<Heading level={3} size={5}>
					Invite with {label}
				</Heading>
				<Button hierarchy="secondary" iconStart={<LinkIcon />} onClick={() => setShow(true)}>
					Create link
				</Button>
			</Stack>
			<RowNote>
				For people who use {label}. They can join and sign back in with the same account. For guests without {label}
				, use Share by link.
			</RowNote>
			{show && <InviteSheet {...props} destination={destination} onClose={() => setShow(false)} />}
		</Stack>
	);
}
function InviteSheet({
	workspace,
	thing,
	origin,
	label,
	destination,
	onClose,
}: InviteProps & { destination: string; onClose: () => void }) {
	const { sheet, open } = useDialog(onClose);
	const held = useWorkspace(workspace, infoFields);
	const share = held.kind === "ready" ? held.held.can.share : undefined;
	const action = useAction(share);
	const [options, setOptions] = useState(false);
	const [role, setRole] = useState<Rung>("viewer");
	const [hours, setHours] = useState("168");
	const [uses, setUses] = useState("1");
	const [note, setNote] = useState("");
	const [made, setMade] = useState<string>();
	if (!open || !share) return null;
	const busy = action.pending;
	const summary = `${uses === "unlimited" ? "Unlimited uses" : counts.find((c) => c.value === uses)?.label} · valid for ${durations.find((d) => d.value === hours)?.label}`;
	return (
		<SheetFrame title={made === undefined ? `Invite with ${label}` : `${label} invitation`} onClose={sheet.close}>
			<Stack align="stretch" gap="xSmall">
				<div className={styles.destination}>{destination}</div>
				{made === undefined ? (
					<>
						<div className={styles.note}>
							<RowList>
								<InputRow
									autoFocus
									label="Name"
									placeholder="Optional"
									value={note}
									onChange={(value) => {
										if (!busy) setNote(value);
									}}
								/>
							</RowList>
							<RowNote>
								{note.trim().length > 200
									? "Use at most 200 characters."
									: "A name to help admins recognize this link. The recipient chooses their own name in Pi."}
							</RowNote>
						</div>
						<RowList>
							<PickRow
								label="Their role"
								presentation="dropdown"
								pending={busy}
								options={RUNGS.map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) }))}
								value={role}
								onPick={setRole}
							/>
							<ValueRow
								label={options ? "Hide options" : "Options"}
								description={options ? undefined : summary}
								onChoose={() => setOptions(!options)}
							/>
							{options && (
								<>
									<PickRow
										label="Uses"
										presentation="dropdown"
										pending={busy}
										options={counts}
										value={uses}
										onPick={setUses}
									/>
									<PickRow
										label="Valid for"
										presentation="dropdown"
										pending={busy}
										options={durations}
										value={hours}
										onPick={setHours}
									/>
								</>
							)}
						</RowList>
						{role === "admin" && (
							<RowNote>
								Anyone who accepts this link gets Admin access. Share only with trusted recipients.
							</RowNote>
						)}
						<SharePartsAt slot="invite" workspace={workspace} {...(thing === undefined ? {} : { thing })} />
						<ErrorLine text={action.error} />
						<Button
							className={styles.create}
							disabled={busy || note.trim().length > 200}
							onClick={() =>
								action.run(async (ctx) => {
									const { url } = await share.invite(
										{
											role,
											uses: uses === "unlimited" ? "unlimited" : Number(uses),
											expires: Number(hours) * 3600000,
											...(note.trim() ? { note: note.trim() } : {}),
											...(thing === undefined ? {} : { target: { thing } }),
										},
										ctx,
									);
									setMade(invitationUrl(origin, url) ?? "");
								})
							}
						>
							Create link
						</Button>
					</>
				) : made ? (
					<>
						<Input readOnly value={made} aria-label="Invitation link" />
						<Stack align="center" gap="small">
							<CopyButton value={made} copiedLabel="Copied">
								Copy link
							</CopyButton>
							<QrCode label="Invitation QR code" text={made} />
						</Stack>
						<RowNote>
							Share this link privately. You can revoke it in Share by link. The standard Pi link also works
							without {label}.
						</RowNote>
					</>
				) : (
					<RowNote>
						Pi created a link, but its address is unsupported. Revoke it in Share by link before trying again.
					</RowNote>
				)}
			</Stack>
		</SheetFrame>
	);
}
