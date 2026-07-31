// The Trainer Card (Foil Phase 2) — modeled on the in-game Pokémon Trainer Card:
// a holofoil license with a live-foil header band, a 5-digit ID No., a framed
// portrait, the trainer name in holo, a Living Dex meter, and a device-style stat
// readout. Reused later by the VS screen + the Phase K share image. The foil is the
// signature — the drifting band (.foil-surface), the edge ring (.foil-edge), the
// name (.foil-text), and the portrait rim — everything else stays quiet.

import type { PublicProfileDto } from "../api";
import { formatPct } from "../stats/statsDisplay";
import { Avatar } from "./Avatar";
import { RankBadge } from "./RankBadge";
import { ByTypeDonut } from "./ByTypeDonut";
import { RibbonIcon } from "../ribbons/RibbonIcon";

type TrainerCardProps = {
	profile: Pick<
		PublicProfileDto,
		"userId" | "handle" | "displayName" | "hasAvatar" | "trainerScore" | "rank" | "stats" | "showcase"
	>;
	editable?: boolean;
	avatarVersion?: number;
	onPhotoSelected?: (file: File) => void;
};

// The stable 5-digit "ID No." every in-game Trainer Card carries, derived from the
// opaque account id. Deterministic, exposes no PII (it's a hash, not the id).
function trainerIdNo(userId: string): string {
	let h = 0;
	for (let i = 0; i < userId.length; i++) h = (Math.imul(h, 31) + userId.charCodeAt(i)) >>> 0;
	return String(h % 100000).padStart(5, "0");
}

export function TrainerCard({ profile, editable = false, avatarVersion, onPhotoSelected }: TrainerCardProps) {
	const { stats } = profile;
	const name = profile.displayName ?? "Trainer";
	const ringPct = Math.round(stats.completion.pct * 100);

	return (
		<section className="trainer-card foil-edge" aria-label={`${name}'s trainer card`}>
			<header className="trainer-card__band foil-surface">
				<span className="trainer-card__band-label">Trainer Card</span>
				<span className="trainer-card__idno">
					ID<b>{trainerIdNo(profile.userId)}</b>
				</span>
			</header>

			<div className="trainer-card__main">
				<div className="trainer-card__photo">
					<Avatar
						userId={profile.userId}
						displayName={profile.displayName}
						hasAvatar={profile.hasAvatar}
						size="lg"
						version={avatarVersion}
					/>
					{editable && onPhotoSelected && (
						<label className="trainer-card__edit-photo" aria-label="Change profile photo">
							<span aria-hidden="true">📷</span>
							<input
								type="file"
								accept="image/png,image/jpeg,image/webp"
								onChange={(e) => {
									const file = e.target.files?.[0];
									if (file) onPhotoSelected(file);
									e.target.value = "";
								}}
							/>
						</label>
					)}
				</div>

				<div className="trainer-card__identity">
					<p className="trainer-card__handle">@{profile.handle}</p>
					<h1 className="trainer-card__name foil-text">{name}</h1>
					<RankBadge trainerScore={profile.trainerScore} rank={profile.rank} size="sm" />
				</div>

				<div className="trainer-card__meter">
					<div
						className="progress-ring trainer-card__ring"
						style={{ ["--pct" as string]: String(ringPct) }}
						role="img"
						aria-label={`Living Dex ${formatPct(stats.completion.pct)} complete`}
					>
						<div className="progress-ring__center">
							<span className="progress-ring__pct">{formatPct(stats.completion.pct)}</span>
							<span className="progress-ring__label">Living Dex</span>
						</div>
					</div>
				</div>
			</div>

			<dl className="trainer-card__readout">
				<ReadoutField label="Pokédex" value={stats.dexCount} />
				<ReadoutField label="Shiny" value={stats.shinySpeciesCount} />
				<ReadoutField label="Specimens" value={stats.specimenCount} />
				<ReadoutField label="Ribbons" value={stats.ribbonCount} />
			</dl>

			<ByTypeDonut byType={stats.byType} />

			{profile.showcase.length > 0 && (
				<section className="trainer-card__trophies" aria-label="Ribbon showcase">
					<h2 className="ribbon-section__title">Hall of Fame</h2>
					<div className="trophy-wall__grid">
						{profile.showcase.map((r) => (
							<div className="trophy-wall__slot" key={r.id}>
								<RibbonIcon ribbon={{ id: r.id, category: r.category }} size={64} />
								<span className="trophy-wall__name">{r.name}</span>
							</div>
						))}
					</div>
				</section>
			)}
		</section>
	);
}

function ReadoutField({ label, value }: { label: string; value: number }) {
	return (
		<div className="trainer-card__field">
			<dt className="trainer-card__field-label">{label}</dt>
			<dd className="trainer-card__field-value">{value.toLocaleString()}</dd>
		</div>
	);
}
