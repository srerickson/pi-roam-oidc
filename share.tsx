import { CopyButton, Stack } from "@earendil-works/elanor-react";
import { RUNGS, type Rung } from "@earendil-works/pi-roam/v1";
import {
	ActionRow,
	ErrorLine,
	InputRow,
	locatedThing,
	PickRow,
	RowList,
	RowNote,
	useAction,
	useHeld,
	useLocate,
	useWorkspace,
	ValueRow,
} from "@earendil-works/pi-roam/v1/web";
import type { SharePartProps } from "@earendil-works/pi-roam/v1/web/things";
import { useState } from "react";
import { InviteProvider } from "./contract.ts";
import { invitationUrl } from "./invitations.ts";

const none = [] as const;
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
function InviteForm({ workspace, thing, origin, label }: SharePartProps & { origin: string; label: string }) {
	const held = useWorkspace(workspace, none);
	const placed = locatedThing(useLocate(thing === undefined ? undefined : { kind: "thing", workspace, thing }));
	const share = held.kind === "ready" ? held.held.can.share : undefined;
	const action = useAction(share);
	const [open, setOpen] = useState(false);
	const [role, setRole] = useState<Rung>("viewer");
	const [hours, setHours] = useState("168");
	const [uses, setUses] = useState("1");
	const [note, setNote] = useState("");
	const [made, setMade] = useState<string>();
	if (!share || (thing !== undefined && !placed?.shares)) return null;
	const title = `Invite with ${label}`;
	if (!open)
		return (
			<RowList>
				<ActionRow label={title} onChoose={() => setOpen(true)} />
			</RowList>
		);
	const busy = action.pending;
	function close() {
		setMade(undefined);
		setRole("viewer");
		setHours("168");
		setUses("1");
		setNote("");
		setOpen(false);
	}
	if (made !== undefined)
		return (
			<Stack align="stretch" gap="small">
				<RowList>
					{made ? (
						<ValueRow
							label={`${label} invitation`}
							description="Copy this link before choosing Done."
							control={<CopyButton aria-label="Copy invitation link" copiedLabel="Copied" value={made} />}
						/>
					) : (
						<ValueRow
							label="Pi created a link, but its address is unsupported"
							description="Revoke it in Share before trying again."
						/>
					)}
					<ActionRow label="Done" onChoose={close} />
				</RowList>
				{made && (
					<RowNote>
						Share privately. Manage or revoke this invitation in Pi’s invite list. The underlying Pi link also
						works without {label}.
					</RowNote>
				)}
			</Stack>
		);
	return (
		<Stack align="stretch" gap="small">
			<RowList>
				<ValueRow label={title} description={thing === undefined ? "This workspace" : "This item only"} />
				<PickRow
					label="Role"
					presentation="dropdown"
					pending={busy}
					options={RUNGS.map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) }))}
					value={role}
					onPick={setRole}
				/>
				<PickRow
					label="Valid for"
					presentation="dropdown"
					pending={busy}
					options={durations}
					value={hours}
					onPick={setHours}
				/>
				<PickRow
					label="Uses"
					presentation="dropdown"
					pending={busy}
					options={counts}
					value={uses}
					onPick={setUses}
				/>
				<InputRow
					label="Note"
					placeholder="Optional"
					value={note}
					onChange={(value) => {
						if (!busy) setNote(value);
					}}
				/>
			</RowList>
			{role === "admin" && (
				<RowNote>Anyone who accepts this link gets Admin access. Share only with trusted recipients.</RowNote>
			)}
			{note.trim().length > 200 && <RowNote>Use at most 200 characters for the note.</RowNote>}
			<RowList>
				<ActionRow
					label="Create invitation"
					disabled={busy || note.trim().length > 200}
					onChoose={() =>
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
				/>
				<ActionRow label="Cancel" disabled={busy} onChoose={close} />
			</RowList>
			<ErrorLine text={action.error} />
		</Stack>
	);
}
