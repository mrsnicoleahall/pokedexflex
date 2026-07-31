// DOM-free math for the by-type "collection fingerprint" donut (Foil Phase 2).
// Pure functions only — no React, no DOM, no api.ts, and no color/theme import
// (colors are injected by the caller) — so it runs under the no-DOM test
// tsconfig, mirroring stats/statsDisplay.ts.

export type DonutSlice = {
	type: string; // lowercase type key
	count: number; // owned distinct species with this type (dual-type counts under both)
	startPct: number; // cumulative arc start, 0..100
	endPct: number; // cumulative arc end, 0..100
};

export type TypeLegendRow = { type: string; count: number };

/**
 * Build the donut's slices from a sparse owned-by-type map, laid out in a stable
 * `order` so slice colors don't jump between renders. Slices are sized against the
 * SUM of counts — a distribution, not a partition, since a dual-type species is
 * counted under both of its types. Returns [] when nothing is owned. Consecutive
 * slices share an edge; the last slice is pinned to 100 to avoid float drift.
 */
export function buildDonutSlices(
	byType: Record<string, number>,
	order: readonly string[],
): DonutSlice[] {
	const present = order.filter((t) => (byType[t] ?? 0) > 0);
	const total = present.reduce((sum, t) => sum + byType[t], 0);
	if (total <= 0) return [];
	const slices: DonutSlice[] = [];
	let acc = 0;
	present.forEach((type, i) => {
		const count = byType[type];
		const startPct = (acc / total) * 100;
		acc += count;
		const endPct = i === present.length - 1 ? 100 : (acc / total) * 100;
		slices.push({ type, count, startPct, endPct });
	});
	return slices;
}

/**
 * Render the slices as a conic-gradient stop list (no wrapper), e.g.
 * "#f00 0% 50%, #00f 50% 100%". Color is injected to keep this theme/DOM-free.
 * Returns "" for an empty donut (the caller shows the empty state).
 */
export function donutGradientStops(
	slices: DonutSlice[],
	colorFor: (type: string) => string,
): string {
	return slices.map((s) => `${colorFor(s.type)} ${s.startPct}% ${s.endPct}%`).join(", ");
}

/**
 * The ranked legend: owned types sorted by count desc (ties broken by type name
 * asc for determinism), truncated to `limit`. Only owned types (count > 0) appear.
 */
export function buildTypeLegend(byType: Record<string, number>, limit: number): TypeLegendRow[] {
	return Object.entries(byType)
		.filter(([, count]) => count > 0)
		.map(([type, count]) => ({ type, count }))
		.sort((a, b) => b.count - a.count || a.type.localeCompare(b.type))
		.slice(0, limit);
}
