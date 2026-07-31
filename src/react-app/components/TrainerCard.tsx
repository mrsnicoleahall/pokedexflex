// The Trainer Card (Foil Phase 2) — the redesign's signature hero surface, shared
// by the public profile, the VS screen (later), and the Phase K share image. Foil
// is applied only to the card edge (.foil-edge) and the display name (.foil-text);
// everything else uses the neutral theme tokens + the type palette.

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

export function TrainerCard({ profile, editable = false, avatarVersion, onPhotoSelected }: TrainerCardProps) {
	const { stats } = profile;
	const name = profile.displayName ?? "Trainer";
	const ringPct = Math.round(stats.completion.pct * 100);

	return (
		<section className="trainer-card foil-edge" aria-label={`${name}'s trainer card`}>
			<header className="trainer-card__header">
				<div className="trainer-card__avatar">
					<Avatar
						userId={profile.userId}
						displayName={profile.displayName}
						hasAvatar={profile.hasAvatar}
						size="lg"
						version={avatarVersion}
					/>
					{editable && onPhotoSelected && (
						<label className="trainer-card__edit-photo" aria-label="Change profile photo" title="Change photo">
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
				<div className="trainer-card__id">
					<p className="hero__eyebrow">@{profile.handle}</p>
					<h1 className="trainer-card__name foil-text">{name}</h1>
					<RankBadge trainerScore={profile.trainerScore} rank={profile.rank} size="sm" />
				</div>
			</header>

			<div className="trainer-card__hero">
				<div
					className="progress-ring trainer-card__ring"
					style={{ ["--pct" as string]: String(ringPct) }}
					role="img"
					aria-label={`Living dex ${formatPct(stats.completion.pct)} complete`}
				>
					<div className="progress-ring__center">
						<span className="progress-ring__pct">{formatPct(stats.completion.pct)}</span>
						<span className="progress-ring__label">complete</span>
					</div>
				</div>
				<dl className="trainer-card__stats">
					<CardStat label="Dex" value={stats.dexCount} />
					<CardStat label="Shiny" value={stats.shinySpeciesCount} />
					<CardStat label="Specimens" value={stats.specimenCount} />
					<CardStat label="Ribbons" value={stats.ribbonCount} />
				</dl>
			</div>

			<ByTypeDonut byType={stats.byType} />

			{profile.showcase.length > 0 && (
				<section className="trainer-card__trophies" aria-label="Ribbon showcase">
					<h2 className="ribbon-section__title">Trophy Wall</h2>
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

function CardStat({ label, value }: { label: string; value: number }) {
	return (
		<div className="trainer-card__stat">
			<dd className="trainer-card__stat-value">{value.toLocaleString()}</dd>
			<dt className="trainer-card__stat-label">{label}</dt>
		</div>
	);
}
