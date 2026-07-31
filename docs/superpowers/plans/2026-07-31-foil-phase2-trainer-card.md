# Foil Phase 2 — Trainer Card Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rebuild the public profile (`/u/:handle`) around a new reusable `TrainerCard` — a foil-edged card with a completion-ring hero, a 2×2 mono stat readout, a by-type "collection fingerprint" donut, and the existing trophy wall — backed by an additive by-type/completion data delta on the public-profile endpoint.

**Architecture:** Purely additive. The worker route `src/worker/routes/public-profile.ts` already builds `summary` + `ref`; this phase feeds them through the *already-tested* Phase H helpers `buildOwnedBreakdown` / `buildReferenceTotals` (`src/worker/ribbons/breakdown.ts`) to add `completion` / `byType` / `totalByType` to the response's `stats`. New DOM-free donut math lives beside `stats/statsDisplay.ts` (unit-tested, no React/DOM/color import). A new `TrainerCard` presentational component (reused later by the VS screen and the Phase K share-image renderer) composes existing pieces — `Avatar`, `RankBadge`, `RibbonIcon`, the Phase 1 `.foil-edge`/`.foil-text` utilities, and the Phase H `.progress-ring` — plus a new `ByTypeDonut`. `PublicProfileBody` is rewritten to render the card, keeping `FavoritesStrip` and the Trainer Wall as siblings and adding an owner-only 📷 edit-photo affordance over the avatar.

**Tech Stack:** Cloudflare Workers + Hono · Drizzle/D1 · Vite + React + TS. Fonts/tokens/foil utilities from Phase 1 (Hubot Sans display, `--foil`, `.foil-*`). Tests: Vitest via `@cloudflare/vitest-pool-workers` (single config, all tests under `tests/**`). **Verify of record, every task:** `npx tsc -b && npm run build && npx vitest run <relevant test files>`; the final task additionally runs the full `npx vitest run`.

## Global Constraints

- **Additive only.** No new D1 tables, no migration, no removed/renamed exports. The public-profile response gains fields; existing fields and their names are unchanged. Existing tests must keep passing untouched.
- **Never leak email.** The public route's field whitelist discipline holds — the delta adds only computed aggregates (`completion`, `byType`, `totalByType`), never `email` or any other `users` column. The Task 1 test asserts the serialized body does not contain the caller's email substring.
- **Reuse, don't duplicate.** By-type/gen counting lives ONLY in `src/worker/ribbons/breakdown.ts` (`buildOwnedBreakdown` / `buildReferenceTotals`) — call it, do not re-implement. The completion ring reuses the Phase H `.progress-ring` CSS (`styles.css:3138`). Trophy wall reuses `RibbonIcon` + `.trophy-wall__*` unchanged.
- **Foil only on hero surfaces.** Per the spec, foil is applied to the **card edge** (`.foil-edge` on the card container) and **gradient-clipped display text** (`.foil-text` on the trainer name) — never on body UI, stat tiles, the donut, or buttons. The donut is colored by the 18-type `TYPE_COLORS` palette, not foil.
- **Light + dark parity + reduced-motion.** All new CSS uses existing theme tokens (`--surface`, `--hairline`, `--muted`, `--ink`, `--font-mono`) so both themes work with no theme-specific rules. Foil motion is already disabled under `prefers-reduced-motion: reduce` by the Phase 1 utilities; add no new unguarded animation.
- **Pure, DOM-free math is unit-tested.** New donut math is a pure module (`src/react-app/stats/donut.ts`) with real Vitest coverage under `tests/react-app/`, importing no React/DOM/api.ts and no color/theme (colors are injected by the caller) — mirroring `stats/statsDisplay.ts` so it compiles under the no-DOM test tsconfig.
- **No component-test harness.** Components (`ByTypeDonut`, `TrainerCard`, the `PublicProfile` rewrite) are verified by `npx tsc -b && npm run build` plus the Task 5 visual pass — do not invent a component test runner. Extractable logic goes into `donut.ts` (tested); the rest is type-checked + built.
- **Values copied verbatim from Phase 1 / existing code.** `TYPE_COLORS` (`src/react-app/theme.ts:7`), `typeColor`/`typeIconUrl`/`getContrastText` (`theme.ts`), `TYPE_ORDER` (re-exported by `stats/statsDisplay.ts`), the foil gradient/tokens (Phase 1, already in `styles.css`).

---

### Task 1: Backend data delta — `completion` / `byType` / `totalByType` on the public-profile stats

**Files:**
- Modify: `src/worker/routes/public-profile.ts` (add the two breakdown imports; extend the `stats` object)
- Modify: `src/react-app/api.ts:723-728` (`PublicProfileStats` — add three fields)
- Test: `tests/worker/public-profile.test.ts` (add imports + one `it` block)

**Interfaces:**
- Consumes: `buildCollectionSummary`, `buildReferenceData` (already imported in the route); `buildOwnedBreakdown(ownedSpeciesIds: Iterable<number>, ref: ReferenceData): { byType: Record<string, number>; byGen: Record<string, number> }` and `buildReferenceTotals(ref: ReferenceData): { totalByType: Record<string, number>; totalByGen: Record<string, number> }` from `../ribbons/breakdown`.
- Produces: the public-profile response `stats` object now additionally carries `completion: { owned: number; total: number; pct: number }` (pct a 0..1 fraction, 0 when total is 0), `byType: Record<string, number>` (owned distinct species per lowercase type, sparse), `totalByType: Record<string, number>` (reference-dex species per type, sparse). Client `PublicProfileStats` mirrors these three fields. `TrainerCard` (Task 4) reads `profile.stats.completion` and `profile.stats.byType`.

- [ ] **Step 1: Write the failing test**

In `tests/worker/public-profile.test.ts`, add these imports below the existing `import worker from "../../src/worker/index";` line:
```ts
import { eq } from "drizzle-orm";
import { getDb } from "../../src/worker/db";
import { users, species, specimens } from "../../src/db/schema";
```
Then add this `it` block inside the existing `describe("GET /api/u/:handle", () => { ... })`:
```ts
  it("exposes completion + by-type breakdown in stats, still never leaking email", async () => {
    const db = getDb(env.DB);
    await db.insert(species).values([
      { id: 8101, name: "tc-a", generation: 1, types: JSON.stringify(["fire"]), homeId: 8101 },
      { id: 8102, name: "tc-b", generation: 2, types: JSON.stringify(["water", "flying"]), homeId: 8102 },
    ]);
    const email = "tc-breakdown@x.com";
    const cookie = await signIn(email);
    await putJson("/api/profile", { displayName: "Leaf", gender: "girl" }, cookie);
    await putJson("/api/profile/handle", { handle: "trainer-leaf" }, cookie);
    const [u] = await db.select().from(users).where(eq(users.email, email));
    const now = Date.now();
    await db.insert(specimens).values([
      { id: "tc-s1", userId: u.id, speciesId: 8101, isShiny: 0, isEvent: 0, source: "manual", createdAt: now, updatedAt: now },
      { id: "tc-s2", userId: u.id, speciesId: 8102, isShiny: 0, isEvent: 0, source: "manual", createdAt: now, updatedAt: now },
    ]);

    const res = await call("/api/u/trainer-leaf"); // public read, no cookie
    expect(res.status).toBe(200);
    const raw = await res.text();
    expect(raw).not.toContain(email);
    const { profile } = JSON.parse(raw) as any;
    expect(profile.stats.completion.owned).toBe(2);
    expect(profile.stats.completion.total).toBeGreaterThanOrEqual(2);
    expect(profile.stats.completion.pct).toBeGreaterThan(0);
    expect(profile.stats.completion.pct).toBeLessThanOrEqual(1);
    // fire from tc-a; water + flying from tc-b (a dual-type species counts under both)
    expect(profile.stats.byType).toEqual(expect.objectContaining({ fire: 1, water: 1, flying: 1 }));
    expect(profile.stats.totalByType.fire).toBeGreaterThanOrEqual(1);
  });
```
(Unique ids `8101/8102` + `tc-*` avoid collisions with other seeded rows — worker tests share D1 state within a file. Assertions use deltas / `objectContaining`, never absolute dex totals.)

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/worker/public-profile.test.ts`
Expected: the new case FAILS — `profile.stats.completion` is `undefined` (route doesn't emit it yet).

- [ ] **Step 3: Extend the route**

In `src/worker/routes/public-profile.ts`, add to the import block (beside the existing `collection-summary` import):
```ts
import { buildOwnedBreakdown, buildReferenceTotals } from "../ribbons/breakdown";
```
After `const favorites = await getFavoritesEnriched(db, user.id);` (line ~42), add:
```ts
  const { byType } = buildOwnedBreakdown(summary.speciesIds, ref);
  const { totalByType } = buildReferenceTotals(ref);
  const ownedCount = summary.speciesIds.size;
  const refTotal = ref.species.length;
```
Then extend the returned `stats` object (currently `dexCount`/`shinySpeciesCount`/`specimenCount`/`ribbonCount`) with:
```ts
        completion: { owned: ownedCount, total: refTotal, pct: refTotal > 0 ? ownedCount / refTotal : 0 },
        byType,
        totalByType,
```

- [ ] **Step 4: Mirror the DTO on the client**

In `src/react-app/api.ts`, replace the `PublicProfileStats` type (lines ~723-728) with:
```ts
export type PublicProfileStats = {
	dexCount: number;
	shinySpeciesCount: number;
	specimenCount: number;
	ribbonCount: number;
	completion: { owned: number; total: number; pct: number }; // pct is a 0..1 fraction
	byType: Record<string, number>;      // owned distinct species per lowercase type (sparse)
	totalByType: Record<string, number>; // reference-dex species per type (sparse)
};
```

- [ ] **Step 5: Run the verify-of-record**

Run: `npx tsc -b && npm run build && npx vitest run tests/worker/public-profile.test.ts tests/worker/breakdown.test.ts`
Expected: clean typecheck, successful build, all listed tests PASS (including the new case and the untouched breakdown tests).

- [ ] **Step 6: Commit**

```bash
git add src/worker/routes/public-profile.ts src/react-app/api.ts tests/worker/public-profile.test.ts
git commit -m "feat(foil-2): add completion + by-type breakdown to public-profile stats"
```

---

### Task 2: Pure by-type donut math (`stats/donut.ts`)

**Files:**
- Create: `src/react-app/stats/donut.ts`
- Test: `tests/react-app/donut.test.ts`

**Interfaces:**
- Consumes: nothing (pure; caller injects colors).
- Produces:
  - `type DonutSlice = { type: string; count: number; startPct: number; endPct: number }`
  - `type TypeLegendRow = { type: string; count: number }`
  - `buildDonutSlices(byType: Record<string, number>, order: readonly string[]): DonutSlice[]` — one slice per owned type (count > 0), laid out in `order` (stable colors), sized proportionally to the SUM of counts (a distribution — dual-type species counted twice); consecutive slices share an edge; the last slice ends exactly at 100; `[]` when nothing is owned.
  - `donutGradientStops(slices: DonutSlice[], colorFor: (type: string) => string): string` — a conic-gradient stop list (no wrapper), `""` for no slices.
  - `buildTypeLegend(byType: Record<string, number>, limit: number): TypeLegendRow[]` — owned types ranked by count desc, ties by type name asc, truncated to `limit`.
- `ByTypeDonut` (Task 3) consumes all three.

- [ ] **Step 1: Write the failing test**

Create `tests/react-app/donut.test.ts`:
```ts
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
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/react-app/donut.test.ts`
Expected: FAIL — cannot resolve `../../src/react-app/stats/donut` (module not created yet).

- [ ] **Step 3: Write the implementation**

Create `src/react-app/stats/donut.ts`:
```ts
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
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/react-app/donut.test.ts`
Expected: PASS (all four cases).

- [ ] **Step 5: Commit**

```bash
git add src/react-app/stats/donut.ts tests/react-app/donut.test.ts
git commit -m "feat(foil-2): pure by-type donut math (slices, gradient stops, legend)"
```

---

### Task 3: `ByTypeDonut` component + fingerprint CSS

**Files:**
- Create: `src/react-app/components/ByTypeDonut.tsx`
- Modify: `src/react-app/styles.css` (append a "Collection fingerprint" block)

**Interfaces:**
- Consumes: `buildDonutSlices` / `donutGradientStops` / `buildTypeLegend` (Task 2); `TYPE_ORDER` (re-exported from `stats/statsDisplay`); `typeColor` / `getContrastText` (`theme.ts`); `TypeIcon` (`components/TypeIcon`, props `{ type: string; color: string; size?: number }`).
- Produces: `export function ByTypeDonut({ byType }: { byType: Record<string, number> })` — a `<section className="fingerprint">` with a conic-gradient ring (its stops passed via a `--stops` CSS var) + centered owned-type count + a ranked legend of up to 6 types (swatch + type-icon + name + count), or an empty state. Consumed by `TrainerCard` (Task 4).

- [ ] **Step 1: Create the component**

Create `src/react-app/components/ByTypeDonut.tsx`:
```tsx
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

	if (slices.length === 0) {
		return (
			<section className="fingerprint" aria-label="Collection fingerprint">
				<h2 className="ribbon-section__title">Collection fingerprint</h2>
				<p className="state__hint">No types yet — catch something to grow your fingerprint.</p>
			</section>
		);
	}

	const stops = donutGradientStops(slices, typeColor);

	return (
		<section className="fingerprint" aria-label="Collection fingerprint">
			<h2 className="ribbon-section__title">Collection fingerprint</h2>
			<div className="fingerprint__body">
				<div
					className="fingerprint__donut"
					style={{ ["--stops" as string]: stops }}
					role="img"
					aria-label={`Owned species across ${slices.length} types`}
				>
					<div className="fingerprint__hole">
						<span className="fingerprint__hole-value">{slices.length}</span>
						<span className="fingerprint__hole-label">types</span>
					</div>
				</div>
				<ul className="fingerprint__legend">
					{legend.map((row) => (
						<li className="fingerprint__legend-row" key={row.type}>
							<span className="fingerprint__swatch" style={{ background: typeColor(row.type) }}>
								<TypeIcon type={row.type} color={getContrastText(typeColor(row.type))} size={12} />
							</span>
							<span className="fingerprint__legend-type">{row.type}</span>
							<span className="fingerprint__legend-count">{row.count}</span>
						</li>
					))}
				</ul>
			</div>
			<p className="fingerprint__note">
				Distribution, not a total — dual-type species count under both types.
			</p>
		</section>
	);
}
```

- [ ] **Step 2: Append the fingerprint CSS**

At the END of `src/react-app/styles.css`, append:
```css
/* ---------- Collection fingerprint donut (Foil Phase 2) ---------- */

.fingerprint {
	margin-top: 1.25rem;
}
.fingerprint__body {
	display: flex;
	align-items: center;
	gap: 1.5rem;
	flex-wrap: wrap;
}
/* Multi-slice type donut. The per-type stop list is injected as --stops by the
   component; a centered surface disc punches the hole so it reads as a ring. */
.fingerprint__donut {
	--stops: transparent 0% 100%;
	position: relative;
	width: 160px;
	height: 160px;
	border-radius: 50%;
	background: conic-gradient(from -90deg, var(--stops));
	flex: 0 0 auto;
}
.fingerprint__hole {
	position: absolute;
	inset: 22px;
	border-radius: 50%;
	background: var(--surface);
	display: grid;
	place-items: center;
	text-align: center;
}
.fingerprint__hole-value {
	font-size: 1.6rem;
	font-weight: 800;
	line-height: 1;
}
.fingerprint__hole-label {
	font-size: 0.75rem;
	color: var(--muted);
}
.fingerprint__legend {
	list-style: none;
	margin: 0;
	padding: 0;
	display: flex;
	flex-direction: column;
	gap: 0.35rem;
	min-width: 160px;
}
.fingerprint__legend-row {
	display: flex;
	align-items: center;
	gap: 0.5rem;
}
.fingerprint__swatch {
	display: inline-grid;
	place-items: center;
	width: 20px;
	height: 20px;
	border-radius: 6px;
	flex: 0 0 auto;
}
.fingerprint__legend-type {
	text-transform: capitalize;
	font-size: 0.9rem;
}
.fingerprint__legend-count {
	margin-left: auto;
	font-family: var(--font-mono);
	font-size: 0.85rem;
	color: var(--muted);
}
.fingerprint__note {
	margin-top: 0.6rem;
	font-size: 0.78rem;
	color: var(--muted);
}
```

- [ ] **Step 3: Run the verify-of-record**

Run: `npx tsc -b && npm run build && npx vitest run tests/react-app/donut.test.ts`
Expected: clean typecheck (the component type-checks against Task 2's exports and `TypeIcon`/`theme`), successful build, donut tests still PASS. No page consumes `ByTypeDonut` yet, so no visual change.

- [ ] **Step 4: Commit**

```bash
git add src/react-app/components/ByTypeDonut.tsx src/react-app/styles.css
git commit -m "feat(foil-2): ByTypeDonut collection-fingerprint component + CSS"
```

---

### Task 4: `TrainerCard` component (+ Avatar cache-bust prop) + card CSS

**Files:**
- Create: `src/react-app/components/TrainerCard.tsx`
- Modify: `src/react-app/components/Avatar.tsx` (add optional `version?: number` for cache-busting a re-uploaded photo)
- Modify: `src/react-app/styles.css` (append a "Trainer Card" block)

**Interfaces:**
- Consumes: `Avatar` (now `{ userId; displayName; hasAvatar; size?; version? }`); `RankBadge` (`{ trainerScore; rank; size? }`); `RibbonIcon` (`{ ribbon: { id; category }; hidden?; size? }`); `ByTypeDonut` (Task 3); `formatPct` (`stats/statsDisplay`); `PublicProfileStats`/`PublicShowcaseRibbon` types (`api.ts`); Phase 1 `.foil-edge`/`.foil-text` utilities; Phase H `.progress-ring` CSS.
- Produces:
  - `Avatar` gains an optional `version?: number`; when set and `hasAvatar`, its `src` is `avatarUrl(userId)?v=<version>` (cache-bust after re-upload). Default/omitted → unchanged behavior.
  - `export function TrainerCard(props: TrainerCardProps)` where
    ```ts
    type TrainerCardProps = {
      profile: Pick<PublicProfileDto,
        "userId" | "handle" | "displayName" | "hasAvatar" | "trainerScore" | "rank" | "stats" | "showcase">;
      editable?: boolean;               // owner viewing own card → show 📷 badge
      avatarVersion?: number;           // bump to cache-bust after re-upload
      onPhotoSelected?: (file: File) => void; // owner picked a new photo
    };
    ```
    Renders a foil-edged `<section className="trainer-card foil-edge">`: header (avatar + optional 📷 edit badge + `@handle` + foil-text name + `RankBadge`), hero row (`.progress-ring` completion ring + 2×2 mono stat readout), `ByTypeDonut`, and the trophy wall (when `showcase` non-empty). Consumed by `PublicProfileBody` (Task 5); reused later by VS + the Phase K share renderer.

- [ ] **Step 1: Add the cache-bust prop to `Avatar`**

In `src/react-app/components/Avatar.tsx`, change the `AvatarProps` type to add `version`, and use it in the `src`:
```tsx
type AvatarProps = {
	userId: string;
	displayName: string | null;
	hasAvatar: boolean;
	size?: "sm" | "md" | "lg";
	version?: number;
};

export function Avatar({ userId, displayName, hasAvatar, size = "md", version }: AvatarProps) {
	if (hasAvatar) {
		const src = version ? `${avatarUrl(userId)}?v=${version}` : avatarUrl(userId);
		return (
			<img
				className={`avatar avatar--${size}`}
				src={src}
				alt={displayName ? `${displayName}'s avatar` : "Trainer avatar"}
			/>
		);
	}
	return (
		<span className={`avatar avatar--${size} avatar--placeholder`} aria-hidden="true">
			{initials(displayName)}
		</span>
	);
}
```
(Additive — every existing `<Avatar>` call omits `version` and is unchanged.)

- [ ] **Step 2: Create `TrainerCard`**

Create `src/react-app/components/TrainerCard.tsx`:
```tsx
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
```

- [ ] **Step 3: Append the Trainer Card CSS**

At the END of `src/react-app/styles.css`, append:
```css
/* ---------- Trainer Card (Foil Phase 2) ---------- */

/* .foil-edge (Phase 1) draws the iridescent 1px ring; this styles the fill. */
.trainer-card {
	background: var(--surface);
	border-radius: 20px;
	padding: 1.5rem;
	display: flex;
	flex-direction: column;
	gap: 0.5rem;
}
.trainer-card__header {
	display: flex;
	align-items: center;
	gap: 1rem;
	flex-wrap: wrap;
}
.trainer-card__avatar {
	position: relative;
	flex: 0 0 auto;
}
/* Owner-only 📷 badge overlapping the avatar; the file input is visually hidden. */
.trainer-card__edit-photo {
	position: absolute;
	right: -4px;
	bottom: -4px;
	width: 30px;
	height: 30px;
	border-radius: 50%;
	background: var(--surface);
	border: 1px solid var(--hairline);
	display: grid;
	place-items: center;
	cursor: pointer;
	font-size: 0.9rem;
	line-height: 1;
}
.trainer-card__edit-photo input {
	position: absolute;
	width: 1px;
	height: 1px;
	opacity: 0;
	pointer-events: none;
}
.trainer-card__id {
	display: flex;
	flex-direction: column;
	gap: 0.35rem;
}
.trainer-card__name {
	font-family: var(--font-display);
	font-size: 2rem;
	font-weight: 800;
	line-height: 1.05;
	margin: 0;
}
.trainer-card__hero {
	display: flex;
	align-items: center;
	gap: 1.5rem;
	flex-wrap: wrap;
	padding: 0.75rem 0;
}
.trainer-card__stats {
	display: grid;
	grid-template-columns: repeat(2, minmax(96px, 1fr));
	gap: 0.75rem;
	margin: 0;
	flex: 1 1 200px;
}
.trainer-card__stat {
	background: color-mix(in srgb, var(--ink) 4%, transparent);
	border: 1px solid var(--hairline);
	border-radius: 12px;
	padding: 0.6rem 0.8rem;
	display: flex;
	flex-direction: column;
	gap: 0.1rem;
}
.trainer-card__stat-value {
	font-family: var(--font-mono);
	font-size: 1.4rem;
	font-weight: 700;
	line-height: 1;
	margin: 0;
}
.trainer-card__stat-label {
	font-size: 0.75rem;
	color: var(--muted);
	text-transform: uppercase;
	letter-spacing: 0.04em;
}
.trainer-card__trophies {
	margin-top: 1rem;
}
```

- [ ] **Step 4: Run the verify-of-record**

Run: `npx tsc -b && npm run build && npx vitest run tests/react-app/donut.test.ts`
Expected: clean typecheck, successful build, donut tests PASS. `TrainerCard` isn't mounted anywhere yet — no visual change.

- [ ] **Step 5: Commit**

```bash
git add src/react-app/components/TrainerCard.tsx src/react-app/components/Avatar.tsx src/react-app/styles.css
git commit -m "feat(foil-2): TrainerCard component (foil edge, ring hero, mono stats, donut, trophies)"
```

---

### Task 5: Rewrite `PublicProfileBody` onto `TrainerCard` + owner edit-photo + share row

**Files:**
- Modify: `src/react-app/pages/PublicProfile.tsx` (rewrite `PublicProfileBody`; add a `ShareRow` + owner photo handling)
- Modify: `src/react-app/styles.css` (append a small "Trainer share row" block)

**Interfaces:**
- Consumes: `TrainerCard` (Task 4); `uploadAvatar(file: File): Promise<{ hasAvatar: boolean }>` (`api.ts`); `fetchPublicProfile(handle)` (`api.ts`); `useAuth().refresh` (`AuthProvider`, `() => Promise<void>`); `FavoritesStrip` ({ favorites }); `versusPath` (`../routes`); the existing `TrainerWall` in this file (unchanged).
- Produces: `PublicProfileBody` renders `TrainerCard` (with owner edit affordance when the signed-in viewer owns the handle), a `Compare with me` CTA for other signed-in trainers, `FavoritesStrip`, a `ShareRow` (Copy link — the Phase K "Share card" image is out of scope here), and the `TrainerWall`. No change to `PublicProfile`'s load/`not_found`/`error` states.

- [ ] **Step 1: Rewrite `PublicProfileBody`**

In `src/react-app/pages/PublicProfile.tsx`, update imports: add `uploadAvatar` and `fetchPublicProfile` is already imported; add `TrainerCard`:
```ts
import { TrainerCard } from "../components/TrainerCard";
```
and add `uploadAvatar` to the existing `../api` import list. Then replace the whole `PublicProfileBody` function (lines ~86-132) with:
```tsx
function PublicProfileBody({ profile: initial }: { profile: PublicProfileDto }) {
	const { user, refresh } = useAuth();
	const [profile, setProfile] = useState(initial);
	const [avatarVersion, setAvatarVersion] = useState(0);
	const isOwner = user?.handle != null && user.handle === profile.handle;
	const canCompare = user?.handle != null && user.handle !== profile.handle;

	// Keep in sync if the route/profile prop changes (navigating between handles).
	useEffect(() => {
		setProfile(initial);
		setAvatarVersion(0);
	}, [initial]);

	async function onPhotoSelected(file: File) {
		try {
			await uploadAvatar(file);
			// Re-fetch so hasAvatar flips true on first upload; bump the version to
			// cache-bust the <img> when replacing an existing photo.
			const fresh = await fetchPublicProfile(profile.handle);
			if (fresh) setProfile(fresh);
			setAvatarVersion((v) => v + 1);
			await refresh(); // update the signed-in chrome (AccountMenu / Home)
		} catch {
			/* keep the current card; the picker can be retried */
		}
	}

	return (
		<>
			<TrainerCard
				profile={profile}
				editable={isOwner}
				avatarVersion={avatarVersion}
				onPhotoSelected={onPhotoSelected}
			/>

			{canCompare && (
				<Link
					className="button button--primary public-profile__compare"
					to={versusPath(user!.handle!, profile.handle)}
				>
					Compare with me
				</Link>
			)}

			<FavoritesStrip favorites={profile.favorites} />

			<ShareRow handle={profile.handle} />

			<TrainerWall handle={profile.handle} trainerName={profile.displayName ?? `@${profile.handle}`} />
		</>
	);
}

function ShareRow({ handle }: { handle: string }) {
	const [copied, setCopied] = useState(false);
	async function copy() {
		try {
			await navigator.clipboard.writeText(`${window.location.origin}${publicProfilePath(handle)}`);
			setCopied(true);
			window.setTimeout(() => setCopied(false), 1500);
		} catch {
			/* clipboard unavailable; no-op */
		}
	}
	return (
		<div className="trainer-share">
			<button type="button" className="button" onClick={copy}>
				{copied ? "Copied!" : "Copy link"}
			</button>
		</div>
	);
}
```
Notes for the implementer:
- `publicProfilePath` is already imported in this file (used by `TrainerWall`); `versusPath`, `FavoritesStrip`, `useState`, `useEffect`, `Link`, `useAuth` are all already imported at the top. Add only `TrainerCard` + `uploadAvatar`.
- Delete the now-unused local `Stat` helper (lines ~260-267) and the `Avatar`/`RankBadge`/`RibbonIcon` imports **only if** they are no longer referenced elsewhere in the file. `RibbonIcon`, `RankBadge`, and the standalone `Avatar` header markup moved into `TrainerCard`; `Avatar` is still used by `TrainerWall`, so keep the `Avatar` import. Remove the `RankBadge` and `RibbonIcon` imports and the `Stat` function if `tsc` flags them as unused.

- [ ] **Step 2: Append the share-row CSS**

At the END of `src/react-app/styles.css`, append:
```css
/* ---------- Trainer share row (Foil Phase 2; share image is Phase K) ---------- */
.trainer-share {
	display: flex;
	gap: 0.5rem;
	margin-top: 1rem;
}
```

- [ ] **Step 3: Run the full verify-of-record**

Run: `npx tsc -b && npm run build && npx vitest run`
Expected: clean typecheck (no unused-symbol errors — confirm the `Stat`/`RankBadge`/`RibbonIcon` cleanup from Step 1), successful build, and the **entire** suite passes (Task 1 added a case; nothing else changed behavior).

- [ ] **Step 4: Visual check (manual, both themes, signed-in + signed-out)**

Run `npm run db:local && npm run dev`, open http://localhost:5173. Sign in (enter any email; click the on-screen magic link), set a handle in Settings if needed, then:
- Visit `/u/<your-handle>`: confirm the foil-edged Trainer Card renders — Hubot Sans foil-text name, `@handle`, rank pill; the completion ring shows your dex %; the 2×2 mono stat readout; the by-type donut with a ranked legend; trophy wall if you have showcased ribbons. As the owner you see the 📷 badge over the avatar — pick a photo and confirm it uploads and the avatar refreshes.
- Visit another public trainer (e.g. `/u/ash-ketchum` from seed) while signed in: no 📷 badge, but a `Compare with me` button. `Copy link` copies the URL.
- Toggle light/dark (header theme toggle): the card, ring, donut, and legend all read correctly in both.
- Confirm the not-found path still works (`/u/nobody`) and the Trainer Wall still posts.
Reduced-motion: with OS "reduce motion" on, the foil edge/text hold still (Phase 1 guard).

- [ ] **Step 5: Commit**

```bash
git add src/react-app/pages/PublicProfile.tsx src/react-app/styles.css
git commit -m "feat(foil-2): rebuild public profile on TrainerCard + owner edit-photo + share row"
```

---

## Self-Review

**1. Spec coverage** (against `docs/superpowers/specs/2026-07-24-foil-redesign-design.md` Phase 2):
- Rebuild `PublicProfileBody` as a Trainer Card, new reusable `TrainerCard` → Tasks 4 + 5.
- Header: avatar + `@handle` + name + rank pill; owner-only 📷 edit-photo → Task 4 (markup) + Task 5 (upload wiring). Non-owners never see it (`editable={isOwner}`).
- Hero row: completion ring big number + 2×2 mono stat readout → Task 4 (`.progress-ring` reuse + `.trainer-card__stats` mono).
- By-type donut ("collection fingerprint") colored by `TYPE_COLORS` + ranked legend (top ~6) + "distribution" label + type-icon annotations → Tasks 2 (math) + 3 (component). `LEGEND_LIMIT = 6`.
- Trophy wall unchanged (`RibbonIcon` + `.trophy-wall__*`) → Task 4.
- Share row (Copy link now; Share-card image explicitly Phase K) → Task 5.
- Trainer Wall kept as-is below the card → Task 5 (untouched `TrainerWall`).
- Data delta: `completion` / `byType` / `totalByType` via the Phase H helpers, mirrored in `PublicProfileDto`/`PublicProfileStats`, never leaking email, donut math in a unit-tested DOM-free module beside `statsDisplay.ts` → Tasks 1 + 2.
- Light+dark + reduced-motion + foil-restraint → Global Constraints; all new CSS is token-based; foil only on edge + name.

**2. Placeholder scan:** No TBD/"handle edge cases"/"similar to Task N". Every code step shows exact code. The two manual steps (Task 5 Step 4 visual pass) are genuine verification with concrete routes to visit — Phase 2 has no component-test harness by repo convention (matches Phase H).

**3. Type consistency:** `completion: { owned; total; pct }`, `byType`/`totalByType: Record<string,number>` are identical across the route (Task 1), the DTO (Task 1), and `TrainerCard`'s reads (Task 4). `DonutSlice`/`TypeLegendRow` and the three donut functions are defined once (Task 2) and consumed by `ByTypeDonut` (Task 3) with matching signatures. `Avatar`'s new `version?: number` (Task 4) is consumed by `TrainerCard` (Task 4) and driven by `avatarVersion` (Task 5). `TrainerCardProps.profile` is a `Pick<PublicProfileDto, …>` that the real `PublicProfileDto` satisfies (Task 5 passes the whole DTO).

**Risks / judgment calls:**
- **`totalByType` is added to the payload but the Phase 2 donut only uses `byType`.** It's carried per the spec's explicit data delta (cheap — one `buildReferenceTotals` call already needed) and is forward-looking for a per-type owned/total legend or Phase K. If a reviewer objects to an unused field, it can be dropped from Task 1 without touching Tasks 2–5.
- **18-slice donut busyness** (spec open risk): mitigated by the ranked 6-row legend + "distribution" note. If a full ring still reads as noise in review, fall back to top-N slices + an "other" slice — a localized change in `buildDonutSlices`/`ByTypeDonut` only.
- **Avatar cache-busting:** replacing an existing photo reuses a stable URL, so `avatarVersion` appends `?v=N` to force a fresh fetch; first-upload (hasAvatar false→true) relies on the re-fetch. Both paths covered in Task 5's `onPhotoSelected`.
- **Owner-edit on a public, ungated page:** the affordance shows only when the signed-in `user.handle === profile.handle`; the upload endpoint (`POST /api/profile/avatar`) is itself auth-scoped, so a non-owner can't drive it even if the UI were forced.
```
