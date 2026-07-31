import { describe, expect, it } from "vitest";
import {
	buildDonutSlices,
	donutGradientStops,
	buildTypeLegend,
} from "../../src/react-app/stats/donut";

describe("buildDonutSlices", () => {
	it("lays out proportional, edge-sharing slices in the given order, ending at 100", () => {
		expect(buildDonutSlices({ fire: 3, water: 1 }, ["water", "fire"])).toEqual([
			{ type: "water", count: 1, startPct: 0, endPct: 25 },
			{ type: "fire", count: 3, startPct: 25, endPct: 100 },
		]);
	});

	it("skips zero/absent types and returns [] when nothing is owned", () => {
		expect(buildDonutSlices({ fire: 0 }, ["fire", "water"])).toEqual([]);
		expect(buildDonutSlices({}, ["fire"])).toEqual([]);
	});

	it("treats dual types as a distribution and pins the final slice to 100", () => {
		const slices = buildDonutSlices({ water: 1, flying: 1 }, ["water", "flying"]);
		expect(slices.map((s) => s.type)).toEqual(["water", "flying"]);
		expect(slices[slices.length - 1].endPct).toBe(100);
	});
});

describe("donutGradientStops", () => {
	it("emits a color-per-slice stop list, and empty for no slices", () => {
		const slices = buildDonutSlices({ fire: 1, water: 1 }, ["fire", "water"]);
		expect(donutGradientStops(slices, (t) => (t === "fire" ? "#f00" : "#00f"))).toBe(
			"#f00 0% 50%, #00f 50% 100%",
		);
		expect(donutGradientStops([], () => "#000")).toBe("");
	});
});

describe("buildTypeLegend", () => {
	it("ranks by count desc, breaks ties by name asc, truncates to limit", () => {
		expect(buildTypeLegend({ fire: 3, water: 3, grass: 1, ice: 0 }, 2)).toEqual([
			{ type: "fire", count: 3 },
			{ type: "water", count: 3 },
		]);
	});
});
