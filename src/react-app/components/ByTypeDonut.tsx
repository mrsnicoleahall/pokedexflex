// The "collection fingerprint" — a conic-gradient donut with one slice per owned
// type (colored by the 18-type TYPE_COLORS palette) plus a ranked legend. It is a
// distribution, not a partition: a dual-type species counts under both types.
// All arc/legend math lives in the pure stats/donut.ts (unit-tested); this file
// only maps that data to DOM + injects the type colors.

import { TYPE_ORDER } from "../stats/statsDisplay";
import { getContrastText, typeColor } from "../theme";
import { TypeIcon } from "./TypeIcon";
import { buildDonutSlices, buildTypeLegend, donutGradientStops } from "../stats/donut";

const LEGEND_LIMIT = 6;

export function ByTypeDonut({ byType }: { byType: Record<string, number> }) {
	const slices = buildDonutSlices(byType, TYPE_ORDER);
	const legend = buildTypeLegend(byType, LEGEND_LIMIT);
	const extra = slices.length - legend.length;

	if (slices.length === 0) {
		return (
			<section className="fingerprint" aria-label="Collection fingerprint">
				<h2 className="ribbon-section__title">Collection fingerprint</h2>
				<p className="state__hint">No types yet — catch something to grow your fingerprint.</p>
			</section>
		);
	}

	const stops = donutGradientStops(slices, typeColor);
	const donutAriaLabel = `Owned species by type. Leading: ${legend.map((r) => `${r.type} ${r.count}`).join(", ")}${extra > 0 ? `, and ${extra} more type${extra === 1 ? "" : "s"}` : ""}.`;

	return (
		<section className="fingerprint" aria-label="Collection fingerprint">
			<h2 className="ribbon-section__title">Collection fingerprint</h2>
			<div className="fingerprint__body">
				<div
					className="fingerprint__donut"
					style={{ ["--stops" as string]: stops }}
					role="img"
					aria-label={donutAriaLabel}
				>
					<div className="fingerprint__hole">
						<span className="fingerprint__hole-value">{slices.length}</span>
						<span className="fingerprint__hole-label">types</span>
					</div>
				</div>
				<ul className="fingerprint__legend">
					{legend.map((row) => {
						const color = typeColor(row.type);
						return (
							<li className="fingerprint__legend-row" key={row.type}>
								<span className="fingerprint__swatch" style={{ background: color }} aria-hidden="true">
									<TypeIcon type={row.type} color={getContrastText(color)} size={12} />
								</span>
								<span className="fingerprint__legend-type">{row.type}</span>
								<span className="fingerprint__legend-count">{row.count}</span>
							</li>
						);
					})}
				</ul>
			</div>
			<p className="fingerprint__note">
				Distribution, not a total — dual-type species count under both types.{extra > 0 && ` +${extra} more type${extra === 1 ? "" : "s"} in the ring.`}
			</p>
		</section>
	);
}
