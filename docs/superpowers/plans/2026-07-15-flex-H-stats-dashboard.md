# Flex Phase H — Completion / Stats Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give signed-in trainers a "Progress" page that shows how close they are to a living dex — overall completion, per-generation and per-type owned/total breakdowns, and stat tiles (shiny species, events, specimens, boxes, mega/gmax forms, ribbons, Trainer Score + rank, rarity score) — served by one auth-scoped `GET /api/stats` endpoint that REUSES the existing per-user aggregation.

**Architecture:** Phases A–G already shipped the per-user aggregation this feature needs. `src/worker/ribbons/collection-summary.ts` (`buildCollectionSummary`/`buildReferenceData`/`computeRibbons`) does all per-user D1 work; `src/worker/ribbons/scoring.ts` (`trainerScoreFor`/`rankFor`/`pointsForRibbon`) does scoring; `src/worker/versus/stats.ts` already computes per-type/per-gen owned breakdowns inline for Versus and exports `RARITY_FLEX_CATEGORIES`. Phase H does NOT re-implement any of that. It (1) extracts the inline per-type/per-gen counting out of `versus/stats.ts` into ONE shared pure helper `src/worker/ribbons/breakdown.ts` that both Versus and the new stats endpoint call (plus a reference-totals helper for the "total per gen/type" denominators); (2) adds an auth-scoped `GET /api/stats` (`requireUser`) that builds `ReferenceData` once and assembles the response from the reused helpers; (3) adds a DOM-free client `src/react-app/stats/statsDisplay.ts` for percentage/row math (mirroring `incentiveDisplay.ts` / `versusDisplay.ts`), reusing `TYPE_ORDER`/`GEN_ORDER` from `versusDisplay.ts`; (4) wires a new gated `/progress` route (inside `AppLayout`), an AccountMenu "Progress" item, and a Home CTA; (5) builds the `Progress` page (completion-ring hero, per-gen bars, per-type grid, stat tiles) reusing `RankBadge`/`TypeIcon`, the `--brand-grad` token, and existing card/section CSS. No new DB tables, no migration.

**Tech Stack:** Cloudflare Workers + Hono + Drizzle (D1) — unchanged bindings; Vitest (`@cloudflare/vitest-pool-workers`) for pure-logic + route tests; React 19 + Vite + `react-router-dom@7.18.1` (already installed) for the client. No React component-test harness — React tasks extract logic into DOM-free unit-tested modules and are otherwise verified by `npx tsc -b` + `npm run build`.

## Global Constraints

- **Read-only aggregation — NO new DB tables or migrations.** Phase H reads existing tables only. If a migration somehow seems needed, STOP and re-check the design — it should not be. (The highest existing migration is `0010`; the next index would be `0011`, but this phase adds none.)
- **`GET /api/stats` is auth-scoped.** It uses `requireUser` (`src/worker/auth/current-user.ts`), so an unauthenticated request gets `401 {error:"auth required"}` (the app's `onError` maps the thrown `HTTPException(401)`).
- **Reuse, don't duplicate — ONE per-type/per-gen counting implementation.** After Task H1, the per-type/per-gen OWNED counting lives ONLY in `src/worker/ribbons/breakdown.ts` (`buildOwnedBreakdown`); `versus/stats.ts` is refactored to call it and MUST keep passing its existing tests unchanged (behavior-preserving). The stats endpoint reuses `buildCollectionSummary`/`buildReferenceData`/`computeRibbons`, `trainerScoreFor`/`rankFor`/`pointsForRibbon`, `buildOwnedBreakdown`, the new `buildReferenceTotals`, and the existing `RARITY_FLEX_CATEGORIES` (imported from `versus/stats.ts`). The route builds `ReferenceData` ONCE.
- **"Total per gen/type" comes from the reference dex.** Denominators are counts over `ReferenceData.species` (`buildReferenceTotals`): species per generation, and species whose `types` include each type. Owned counts come from the user's `summary.speciesIds` resolved against the reference (`buildOwnedBreakdown`). Overall completion is `summary.speciesIds.size / ref.species.length`.
- **NEVER leak email.** Although `/api/stats` returns the caller's OWN data, keep the response shape clean: it exposes only the stat fields listed in Task H2 — never `email` or any other `users` column. Task H2's test asserts the serialized body does not contain the caller's email substring.
- **Pure, unit-tested math modules.** All counting/percentage logic lives in DOM-free modules with real Vitest coverage: worker-side `src/worker/ribbons/breakdown.ts` (no DB, no DOM), client-side `src/react-app/stats/statsDisplay.ts` (no fetch, no DOM, no `api.ts` import). `statsDisplay.ts` reuses `TYPE_ORDER`/`GEN_ORDER` from `src/react-app/versus/versusDisplay.ts` rather than redefining them.
- **BUILD-GATE split (respect it).** Root `tsc -b` compiles `tests/tsconfig.json` (no DOM, Workers-only, excludes `react-app`) and `tests/tsconfig.react.json` (DOM-libbed, `react-app` only). A `tests/worker/**` test imports only worker/db code (never a component, never `api.ts`); a `tests/react-app/**` pure test imports only DOM-free modules under `src/react-app/**` (like `statsDisplay.ts`), never a component or `api.ts`.
- **No component-test harness.** The `Progress` page (H4) extracts extractable logic into `statsDisplay.ts` (real tests) and is otherwise verified by `npx tsc -b` + `npm run build`. Do NOT start a dev server; visual verification is a separate, out-of-band step. Follow the frontend-design skill's principles but reuse existing components/tokens (`RankBadge`, `TypeIcon`, `--brand-grad`, `.container.page`, `.hero`, `.ribbon-section__title`) — keep it consistent with `PublicProfile`/`Home`, not a new design system; responsive; light + dark.
- **Additive only.** Every existing endpoint, DTO, and route helper keeps every existing field. `routes.ts` gains `PATHS.progress` and a `"progress"` `AccountView` without changing existing entries. `api.ts` gains `StatsDto`/`fetchStats` without touching existing exports.
- **Worker test D1 state accumulates across `it()` blocks** (reset only between files). Use UNIQUE emails/handles and unique species ids per case, and the real magic-link `signIn` helper (see `tests/worker/versus.test.ts` / `tests/worker/profile.test.ts`) for authed cases. Never assert absolute reference totals across cases — assert owned counts exactly and totals only as `>=`/bounds.
- **Verify of record, every task:** `npx tsc -b && npm run build && npx vitest run <relevant test files>`. The final task (H4) additionally runs the full `npx vitest run`.
- **Scope discipline.** This phase does NOT build a global leaderboard, historical/time-series charts, per-box or per-form drilldowns, or any share/export of the progress page. Read-only, single-user, current-state only.

---

### Task H1: Shared per-type/per-gen aggregation helper (`ribbons/breakdown.ts`) + refactor `versus/stats.ts` onto it + client `stats/statsDisplay.ts` math

**Files:**
- Create: `src/worker/ribbons/breakdown.ts` (pure — owned + reference type/gen counting)
- Test: `tests/worker/breakdown.test.ts`
- Modify: `src/worker/versus/stats.ts:67-84` (replace the inline byType/byGen loop with `buildOwnedBreakdown`)
- Create: `src/react-app/stats/statsDisplay.ts` (pure — percent/bar/row math; re-uses `TYPE_ORDER`/`GEN_ORDER`)
- Test: `tests/react-app/statsDisplay.test.ts`

**Interfaces:**
- Produces (`ribbons/breakdown.ts`): `buildOwnedBreakdown(ownedSpeciesIds: Iterable<number>, ref: ReferenceData): { byType: Record<string, number>; byGen: Record<string, number> }` (distinct-species counts per lowercase type / per generation string-key, sparse, over owned ids resolved against the reference); `buildReferenceTotals(ref: ReferenceData): { totalByType: Record<string, number>; totalByGen: Record<string, number> }` (the same counts over the ENTIRE reference dex — the denominators).
- Produces (`stats/statsDisplay.ts`): re-exports `TYPE_ORDER`, `GEN_ORDER` (from `versusDisplay.ts`); `formatPct(fraction: number): string` (0..1 → whole `"%"`); `barPct(owned: number, total: number): number` (0..100, clamped, 0 when total ≤ 0); `type CompletionRow = { key: string; label: string; owned: number; total: number; pct: number }`; `buildCompletionRows(order: readonly (string | number)[], owned: Record<string, number>, total: Record<string, number>): CompletionRow[]` (one row per key whose `total > 0`, in `order`, `owned` defaulting to 0, `pct = owned/total`).
- Consumes: `type ReferenceData` (`../ribbons/catalog` — worker side); `TYPE_ORDER`/`GEN_ORDER` (`../versus/versusDisplay` — client side).

- [ ] **Step 1: Write the failing worker breakdown tests**

Create `tests/worker/breakdown.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import { buildOwnedBreakdown, buildReferenceTotals } from "../../src/worker/ribbons/breakdown";
import type { ReferenceData } from "../../src/worker/ribbons/catalog";

// Pure fixture — no DB. Four reference species across two gens and several types.
const ref: ReferenceData = {
  species: [
    { id: 1, generation: 1, types: ["fire"] },
    { id: 2, generation: 1, types: ["water", "flying"] },
    { id: 3, generation: 2, types: ["grass"] },
    { id: 4, generation: 2, types: ["fire", "flying"] },
  ],
  forms: [],
  speciesNames: new Map(),
};

describe("buildOwnedBreakdown", () => {
  it("counts owned distinct species per lowercase type and per generation (sparse)", () => {
    const { byType, byGen } = buildOwnedBreakdown([1, 2], ref);
    expect(byType).toEqual({ fire: 1, water: 1, flying: 1 });
    expect(byGen).toEqual({ "1": 2 });
  });

  it("ignores owned ids missing from the reference", () => {
    const { byType, byGen } = buildOwnedBreakdown([1, 999], ref);
    expect(byType).toEqual({ fire: 1 });
    expect(byGen).toEqual({ "1": 1 });
  });

  it("accepts a Set (Iterable) of owned ids", () => {
    const { byGen } = buildOwnedBreakdown(new Set([3, 4]), ref);
    expect(byGen).toEqual({ "2": 2 });
  });
});

describe("buildReferenceTotals", () => {
  it("counts every reference species per type and per generation", () => {
    const { totalByType, totalByGen } = buildReferenceTotals(ref);
    expect(totalByType).toEqual({ fire: 2, water: 1, flying: 2, grass: 1 });
    expect(totalByGen).toEqual({ "1": 2, "2": 2 });
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/worker/breakdown.test.ts`
Expected: FAIL — module `src/worker/ribbons/breakdown` not found.

- [ ] **Step 3: Implement `src/worker/ribbons/breakdown.ts`**

```ts
/**
 * Pure per-type / per-generation species counting for the flex layer (Flex
 * Phase H). Extracted from `versus/stats.ts` so Versus and the Progress stats
 * endpoint share ONE implementation of "count distinct species by type / by
 * generation" (no duplicated counting). No I/O — takes plain data, returns
 * plain sparse maps. Keyed by lowercase type name and by generation number as
 * a string, matching what the client `versusDisplay.ts`/`statsDisplay.ts`
 * order helpers expect.
 */
import type { ReferenceData } from "./catalog";

/**
 * Owned distinct-species counts, per lowercase type and per generation, over a
 * set/iterable of owned species ids resolved against the reference dex. Sparse
 * — only keys the user actually owns appear. Owned ids not present in the
 * reference are ignored.
 */
export function buildOwnedBreakdown(
  ownedSpeciesIds: Iterable<number>,
  ref: ReferenceData,
): { byType: Record<string, number>; byGen: Record<string, number> } {
  const speciesById = new Map(ref.species.map((s) => [s.id, s] as const));
  const byType: Record<string, number> = {};
  const byGen: Record<string, number> = {};
  for (const speciesId of ownedSpeciesIds) {
    const meta = speciesById.get(speciesId);
    if (!meta) continue;
    const genKey = String(meta.generation);
    byGen[genKey] = (byGen[genKey] ?? 0) + 1;
    for (const type of meta.types) {
      const key = type.toLowerCase();
      byType[key] = (byType[key] ?? 0) + 1;
    }
  }
  return { byType, byGen };
}

/**
 * Total distinct-species counts across the ENTIRE reference dex — the
 * denominators for completion percentages. Same shape/keys as
 * `buildOwnedBreakdown`.
 */
export function buildReferenceTotals(
  ref: ReferenceData,
): { totalByType: Record<string, number>; totalByGen: Record<string, number> } {
  const totalByType: Record<string, number> = {};
  const totalByGen: Record<string, number> = {};
  for (const s of ref.species) {
    const genKey = String(s.generation);
    totalByGen[genKey] = (totalByGen[genKey] ?? 0) + 1;
    for (const type of s.types) {
      const key = type.toLowerCase();
      totalByType[key] = (totalByType[key] ?? 0) + 1;
    }
  }
  return { totalByType, totalByGen };
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run tests/worker/breakdown.test.ts`
Expected: PASS.

- [ ] **Step 5: Refactor `versus/stats.ts` onto the shared helper (behavior-preserving)**

In `src/worker/versus/stats.ts`, add the import alongside the existing imports:

```ts
import { buildOwnedBreakdown } from "../ribbons/breakdown";
```

Then REPLACE this inline block (currently lines ~67–84):

```ts
  // Per-type / per-generation breakdown over the user's OWNED species,
  // resolved against the shared reference data.
  const speciesById = new Map(ref.species.map((s) => [s.id, s] as const));
  const byType: Record<string, number> = {};
  const byGen: Record<string, number> = {};
  for (const speciesId of summary.speciesIds) {
    const meta = speciesById.get(speciesId);
    if (!meta) continue;
    const genKey = String(meta.generation);
    byGen[genKey] = (byGen[genKey] ?? 0) + 1;
    for (const type of meta.types) {
      const key = type.toLowerCase();
      byType[key] = (byType[key] ?? 0) + 1;
    }
  }
  const distinctTypes = Object.keys(byType).length;
  const distinctGens = Object.keys(byGen).length;
  const totalSpecies = ref.species.length;
```

with:

```ts
  // Per-type / per-generation breakdown over the user's OWNED species, via the
  // shared helper (Flex Phase H) so Versus and the stats dashboard count the
  // same way. `ref` is still shared across both sides by the caller.
  const { byType, byGen } = buildOwnedBreakdown(summary.speciesIds, ref);
  const distinctTypes = Object.keys(byType).length;
  const distinctGens = Object.keys(byGen).length;
  const totalSpecies = ref.species.length;
```

Leave everything else in `versus/stats.ts` (the `rounds` object, `RARITY_FLEX_CATEGORIES`, the return value) exactly as-is.

- [ ] **Step 6: Run to verify the refactor is behavior-preserving**

Run: `npx vitest run tests/worker/versus-stats.test.ts tests/worker/versus.test.ts`
Expected: PASS (unchanged) — the extraction changed no behavior.

- [ ] **Step 7: Write the failing client statsDisplay tests**

Create `tests/react-app/statsDisplay.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  TYPE_ORDER,
  GEN_ORDER,
  formatPct,
  barPct,
  buildCompletionRows,
} from "../../src/react-app/stats/statsDisplay";

describe("re-exported order constants", () => {
  it("exposes all 18 types and 9 generations", () => {
    expect(TYPE_ORDER).toHaveLength(18);
    expect(GEN_ORDER).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
  });
});

describe("formatPct", () => {
  it("renders a 0..1 fraction as a whole percent", () => {
    expect(formatPct(0)).toBe("0%");
    expect(formatPct(0.5)).toBe("50%");
    expect(formatPct(1)).toBe("100%");
    expect(formatPct(0.126)).toBe("13%"); // rounds
  });
});

describe("barPct", () => {
  it("is a clamped 0..100 percentage; 0 when there is no total", () => {
    expect(barPct(3, 4)).toBe(75);
    expect(barPct(0, 10)).toBe(0);
    expect(barPct(0, 0)).toBe(0);
    expect(barPct(5, 4)).toBe(100); // clamp
  });
});

describe("buildCompletionRows", () => {
  it("builds one row per key with a positive total, in order, defaulting owned to 0", () => {
    const rows = buildCompletionRows(GEN_ORDER, { "1": 2 }, { "1": 5, "2": 10 });
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({ key: "1", label: "1", owned: 2, total: 5, pct: 2 / 5 });
    expect(rows[1]).toEqual({ key: "2", label: "2", owned: 0, total: 10, pct: 0 });
  });

  it("drops keys whose total is 0 or missing", () => {
    const rows = buildCompletionRows(["fire", "water"], { fire: 1 }, { fire: 3 });
    expect(rows.map((r) => r.key)).toEqual(["fire"]);
  });
});
```

- [ ] **Step 8: Run to verify it fails**

Run: `npx vitest run tests/react-app/statsDisplay.test.ts`
Expected: FAIL — module `src/react-app/stats/statsDisplay` not found.

- [ ] **Step 9: Implement `src/react-app/stats/statsDisplay.ts`**

```ts
// src/react-app/stats/statsDisplay.ts
//
// DOM-free display/math helpers for the Progress page (Flex Phase H). Kept
// free of React/DOM/api.ts imports so it's unit-testable the same way
// incentiveDisplay.ts / versusDisplay.ts are (see the BUILD-GATE split — tests
// import this, never a component). Reuses TYPE_ORDER/GEN_ORDER from
// versusDisplay.ts rather than redefining the palette/gen order.

import { TYPE_ORDER, GEN_ORDER } from "../versus/versusDisplay";

export { TYPE_ORDER, GEN_ORDER };

/** Renders a 0..1 completion fraction as a whole percent, e.g. 0.5 → "50%". */
export function formatPct(fraction: number): string {
	return `${Math.round(fraction * 100)}%`;
}

/** Progress-bar width (0..100), clamped; 0 when there is nothing to complete. */
export function barPct(owned: number, total: number): number {
	if (total <= 0) return 0;
	return Math.min(100, Math.round((owned / total) * 100));
}

export type CompletionRow = { key: string; label: string; owned: number; total: number; pct: number };

/**
 * Builds owned/total completion rows over a fixed key order (types or gens),
 * reading each side's sparse count map (missing owned = 0) and dropping any key
 * with no reference total (so, e.g., a type absent from the dex never renders).
 */
export function buildCompletionRows(
	order: readonly (string | number)[],
	owned: Record<string, number>,
	total: Record<string, number>,
): CompletionRow[] {
	const rows: CompletionRow[] = [];
	for (const k of order) {
		const key = String(k);
		const t = total[key] ?? 0;
		if (t <= 0) continue;
		const o = owned[key] ?? 0;
		rows.push({ key, label: key, owned: o, total: t, pct: t > 0 ? o / t : 0 });
	}
	return rows;
}
```

- [ ] **Step 10: Run to verify it passes**

Run: `npx vitest run tests/react-app/statsDisplay.test.ts`
Expected: PASS.

- [ ] **Step 11: Verify + commit**

Run: `npx tsc -b && npm run build && npx vitest run tests/worker/breakdown.test.ts tests/worker/versus-stats.test.ts tests/worker/versus.test.ts tests/react-app/statsDisplay.test.ts`
Expected: clean typecheck, successful build, all green.

```bash
git add src/worker/ribbons/breakdown.ts tests/worker/breakdown.test.ts src/worker/versus/stats.ts src/react-app/stats/statsDisplay.ts tests/react-app/statsDisplay.test.ts
git commit -m "feat(flex-H): shared type/gen breakdown helper + statsDisplay math; refactor versus/stats onto it"
```

---

### Task H2: Auth-scoped `GET /api/stats` endpoint (reuses aggregation, builds ReferenceData once) + client `StatsDto`/`fetchStats`

**Files:**
- Create: `src/worker/routes/stats.ts` (`requireUser` `GET /`)
- Modify: `src/worker/index.ts` (import + mount `app.route("/api/stats", statsRoutes)`)
- Test: `tests/worker/stats.test.ts`
- Modify: `src/react-app/api.ts` (append `StatsCompletion`, `StatsDto`, `fetchStats`)

**Interfaces:**
- Produces (route): `GET /api/stats` — `requireUser`. `200 { stats: StatsResponse }`; `401 {error:"auth required"}` when unauthenticated. Never returns email or any non-stat `users` column.
- `StatsResponse` shape (the value under `stats`):
  ```ts
  {
    completion: { owned: number; total: number; pct: number }; // pct is a 0..1 fraction
    byType: Record<string, number>;      // owned distinct species per lowercase type (sparse)
    totalByType: Record<string, number>; // reference dex species per type (sparse)
    byGen: Record<string, number>;       // owned distinct species per generation, string key (sparse)
    totalByGen: Record<string, number>;  // reference dex species per generation (sparse)
    shinySpeciesCount: number;
    eventCount: number;
    specimenCount: number;
    boxCount: number;
    megaFormCount: number;
    gmaxFormCount: number;
    ribbonCount: number;                 // earned ribbons
    trainerScore: number;
    rank: string;
    rarityScore: number;                 // Σ points of earned ribbons in RARITY_FLEX_CATEGORIES
  }
  ```
- Produces (client): `StatsCompletion`, `StatsDto` (identical to `StatsResponse`), `fetchStats(): Promise<StatsDto>`.
- Consumes: `requireUser` (`../auth/current-user`); `buildCollectionSummary`, `buildReferenceData`, `computeRibbons` (`../ribbons/collection-summary`); `trainerScoreFor`, `rankFor`, `pointsForRibbon` (`../ribbons/scoring`); `buildOwnedBreakdown`, `buildReferenceTotals` (`../ribbons/breakdown`); `RARITY_FLEX_CATEGORIES` (`../versus/stats`); `handleJson` (already in `api.ts`).

- [ ] **Step 1: Write the failing endpoint tests**

Create `tests/worker/stats.test.ts`:

```ts
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import worker from "../../src/worker/index";
import { getDb } from "../../src/worker/db";
import { users, species, specimens } from "../../src/db/schema";

const call = async (path: string, init?: RequestInit, cookie?: string) => {
  const ctx = createExecutionContext();
  const headers = new Headers(init?.headers);
  if (cookie) headers.set("Cookie", cookie);
  const res = await worker.fetch(new Request(`http://x${path}`, { ...init, headers }), env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
};
const postJson = (path: string, body: unknown, cookie?: string) =>
  call(path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, cookie);

const signIn = async (email: string): Promise<string> => {
  const r1 = await postJson("/api/auth/request-link", { email });
  const { devLink } = (await r1.json()) as any;
  const path = new URL(devLink).pathname + new URL(devLink).search;
  const verify = await call(path, { redirect: "manual" } as any);
  return verify.headers.get("set-cookie")!.split(";")[0];
};

describe("GET /api/stats", () => {
  it("401s when unauthenticated", async () => {
    const res = await call("/api/stats");
    expect(res.status).toBe(401);
  });

  it("returns completion, breakdowns, and tiles for the signed-in user without leaking email", async () => {
    const db = getDb(env.DB);
    // Reference species with unique ids for this file.
    await db.insert(species).values([
      { id: 8001, name: "stat-a", generation: 1, types: JSON.stringify(["fire"]), homeId: 8001 },
      { id: 8002, name: "stat-b", generation: 2, types: JSON.stringify(["water", "flying"]), homeId: 8002 },
    ]);
    const email = "stats-user@x.com";
    const cookie = await signIn(email);
    const [u] = await db.select().from(users).where(eq(users.email, email));
    const now = Date.now();
    await db.insert(specimens).values([
      { id: "st-s1", userId: u.id, speciesId: 8001, isShiny: 1, isEvent: 0, level: 100, source: "manual", createdAt: now, updatedAt: now },
      { id: "st-s2", userId: u.id, speciesId: 8002, isShiny: 0, isEvent: 0, source: "manual", createdAt: now, updatedAt: now },
    ]);

    const res = await call("/api/stats", undefined, cookie);
    expect(res.status).toBe(200);
    const raw = await res.text();
    expect(raw).not.toContain(email);
    const { stats } = JSON.parse(raw) as any;

    // Overall completion: owned exactly 2; total is the whole reference dex (>= 2).
    expect(stats.completion.owned).toBe(2);
    expect(stats.completion.total).toBeGreaterThanOrEqual(2);
    expect(stats.completion.pct).toBeGreaterThan(0);
    expect(stats.completion.pct).toBeLessThanOrEqual(1);

    // Owned breakdown (exact); totals are >= owned.
    expect(stats.byGen["1"]).toBe(1);
    expect(stats.byGen["2"]).toBe(1);
    expect(stats.byType.fire).toBe(1);
    expect(stats.byType.water).toBe(1);
    expect(stats.byType.flying).toBe(1);
    expect(stats.totalByGen["1"]).toBeGreaterThanOrEqual(1);
    expect(stats.totalByType.fire).toBeGreaterThanOrEqual(1);

    // Tiles.
    expect(stats.shinySpeciesCount).toBe(1);
    expect(stats.specimenCount).toBe(2);
    expect(typeof stats.eventCount).toBe("number");
    expect(typeof stats.boxCount).toBe("number");
    expect(typeof stats.megaFormCount).toBe("number");
    expect(typeof stats.gmaxFormCount).toBe("number");
    expect(typeof stats.ribbonCount).toBe("number");
    expect(typeof stats.trainerScore).toBe("number");
    expect(typeof stats.rank).toBe("string");
    expect(typeof stats.rarityScore).toBe("number");

    // No email/private column leaks.
    expect(stats).not.toHaveProperty("email");
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/worker/stats.test.ts`
Expected: FAIL — no `/api/stats` route yet.

- [ ] **Step 3: Implement `src/worker/routes/stats.ts`**

```ts
import { Hono } from "hono";
import { getDb } from "../db";
import { requireUser } from "../auth/current-user";
import { computeRibbons, buildCollectionSummary, buildReferenceData } from "../ribbons/collection-summary";
import { trainerScoreFor, rankFor, pointsForRibbon } from "../ribbons/scoring";
import { buildOwnedBreakdown, buildReferenceTotals } from "../ribbons/breakdown";
import { RARITY_FLEX_CATEGORIES } from "../versus/stats";

export const statsRoutes = new Hono<{ Bindings: Env }>();

/**
 * Auth-scoped progress dashboard for the signed-in user (Flex Phase H). Reuses
 * the SAME per-user aggregation the ribbons page and public profile use
 * (`buildCollectionSummary`/`computeRibbons`/`trainerScoreFor`/`rankFor`) and
 * the shared per-type/per-gen counting (`buildOwnedBreakdown`), builds
 * `ReferenceData` ONCE, and returns ONLY the stat fields below — never email or
 * any other `users` column.
 */
statsRoutes.get("/", async (c) => {
  const user = await requireUser(c);
  const db = getDb(c.env.DB);

  const summary = await buildCollectionSummary(db, user.id);
  const ref = await buildReferenceData(db);
  const ribbons = computeRibbons(summary, ref);
  const earned = ribbons.filter((r) => r.earned);
  const trainerScore = trainerScoreFor(earned);
  const rank = rankFor(trainerScore);
  const rarityScore = earned.reduce(
    (sum, r) => (RARITY_FLEX_CATEGORIES.has(r.category) ? sum + pointsForRibbon(r) : sum),
    0,
  );

  const { byType, byGen } = buildOwnedBreakdown(summary.speciesIds, ref);
  const { totalByType, totalByGen } = buildReferenceTotals(ref);

  const owned = summary.speciesIds.size;
  const total = ref.species.length;

  return c.json({
    stats: {
      completion: { owned, total, pct: total > 0 ? owned / total : 0 },
      byType,
      totalByType,
      byGen,
      totalByGen,
      shinySpeciesCount: summary.shinySpeciesIds.size,
      eventCount: summary.eventCount,
      specimenCount: summary.specimenCount,
      boxCount: summary.boxCount,
      megaFormCount: summary.megaFormCount,
      gmaxFormCount: summary.gmaxFormCount,
      ribbonCount: earned.length,
      trainerScore,
      rank,
      rarityScore,
    },
  });
});
```

Mount it in `src/worker/index.ts` — add the import alongside the other route imports:

```ts
import { statsRoutes } from "./routes/stats";
```

and the mount directly after the `/api/ribbons` mount:

```ts
app.route("/api/stats", statsRoutes);
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run tests/worker/stats.test.ts && npx tsc -b`
Expected: PASS (both cases), clean typecheck.

- [ ] **Step 5: Add the client `StatsDto` + `fetchStats` in `src/react-app/api.ts`**

Append a new section at the END of `src/react-app/api.ts` (reuses `handleJson` already defined near the top of the file):

```ts
/* ---------- Progress / Stats (Flex Phase H) ---------- */

export type StatsCompletion = {
	owned: number;
	total: number;
	/** 0..1 fraction — the client formats it as a whole percent (statsDisplay.formatPct). */
	pct: number;
};

export type StatsDto = {
	completion: StatsCompletion;
	/** Owned distinct-species count per lowercase type (sparse — only present types). */
	byType: Record<string, number>;
	/** Reference-dex species count per lowercase type (the completion denominators). */
	totalByType: Record<string, number>;
	/** Owned distinct-species count per generation, keyed by the number as a string (sparse). */
	byGen: Record<string, number>;
	/** Reference-dex species count per generation. */
	totalByGen: Record<string, number>;
	shinySpeciesCount: number;
	eventCount: number;
	specimenCount: number;
	boxCount: number;
	megaFormCount: number;
	gmaxFormCount: number;
	/** Earned ribbon count. */
	ribbonCount: number;
	trainerScore: number;
	rank: string;
	/** Sum of points from earned rare-flex ribbons (Rarity Class / Grand / Collector). */
	rarityScore: number;
};

/**
 * Fetches the signed-in trainer's progress stats. Auth-scoped — sends the
 * session cookie; a signed-out caller gets a 401 that `handleJson` surfaces as
 * an error (the Progress page only calls this when a user is present).
 */
export async function fetchStats(): Promise<StatsDto> {
	const res = await fetch("/api/stats", { credentials: "include" });
	const body = await handleJson<{ stats: StatsDto }>(res, "fetch stats");
	return body.stats;
}
```

- [ ] **Step 6: Verify + commit**

Run: `npx tsc -b && npm run build && npx vitest run tests/worker/stats.test.ts tests/worker/ribbons.test.ts tests/worker/public-profile.test.ts`
Expected: all green (ribbons + public-profile confirm the shared aggregation path is untouched).

```bash
git add src/worker/routes/stats.ts src/worker/index.ts tests/worker/stats.test.ts src/react-app/api.ts
git commit -m "feat(flex-H): auth-scoped GET /api/stats (reuses aggregation, ReferenceData once) + client fetchStats"
```

---

### Task H3: `/progress` route wiring — `routes.ts` path/view, `App.tsx` gated route, AccountMenu item, Home CTA

**Files:**
- Modify: `src/react-app/routes.ts` (add `PATHS.progress`, `"progress"` to `AccountView`, `ACCOUNT_VIEW_PATHS`)
- Test: `tests/react-app/routes.test.ts` (append coverage)
- Modify: `src/react-app/App.tsx` (import `Progress`, add gated `<Route path="progress">`)
- Modify: `src/react-app/components/AccountMenu.tsx` (add a "Progress" menu item)
- Modify: `src/react-app/pages/Home.tsx` (add a "Progress" CTA button for signed-in users)

**Interfaces:**
- Consumes: `PATHS`, `AccountView`, `pathForAccountView` (existing, from `routes.ts`); the `Progress` page component (created in Task H4).
- Produces: `PATHS.progress = "/progress"`; `AccountView` now includes `"progress"`; `ACCOUNT_VIEW_PATHS.progress = PATHS.progress`. No signature changes to existing helpers.

> NOTE: Task H4 creates `src/react-app/pages/Progress.tsx`. H3 imports it, so `npx tsc -b`/`npm run build` will fail until H4 lands. Implement H3 and H4 together (or H4 first) before running the build gate; the unit test in this task (`routes.test.ts`) passes independently. If executing strictly one task at a time, create a one-line placeholder `export function Progress() { return null; }` at `src/react-app/pages/Progress.tsx` during H3 and replace it in H4 — H4's Step 1 overwrites the file wholesale.

- [ ] **Step 1: Write the failing routes tests**

Append to `tests/react-app/routes.test.ts` (the file already imports from `../../src/react-app/routes`; add `PATHS` and `pathForAccountView` to that import if not already present):

```ts
describe("progress path", () => {
	it("exposes PATHS.progress", () => {
		expect(PATHS.progress).toBe("/progress");
	});

	it("maps the 'progress' account view to /progress", () => {
		expect(pathForAccountView("progress")).toBe("/progress");
	});
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/react-app/routes.test.ts`
Expected: FAIL — `PATHS.progress` is undefined / `"progress"` is not assignable to `AccountView`.

- [ ] **Step 3: Add the path + view to `src/react-app/routes.ts`**

Add `progress` to `PATHS` (after `ribbons`):

```ts
export const PATHS = {
	home: "/",
	species: "/species",
	events: "/events",
	collection: "/collection",
	ribbons: "/ribbons",
	progress: "/progress",
	importExport: "/import-export",
	settings: "/settings",
} as const;
```

Add `"progress"` to the `AccountView` union:

```ts
export type AccountView = "collection" | "ribbons" | "progress" | "importExport" | "settings";
```

Add the mapping to `ACCOUNT_VIEW_PATHS`:

```ts
const ACCOUNT_VIEW_PATHS: Record<AccountView, string> = {
	collection: PATHS.collection,
	ribbons: PATHS.ribbons,
	progress: PATHS.progress,
	importExport: PATHS.importExport,
	settings: PATHS.settings,
};
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run tests/react-app/routes.test.ts`
Expected: PASS.

- [ ] **Step 5: Register the gated route in `src/react-app/App.tsx`**

Add the import alongside the other page imports:

```ts
import { Progress } from "./pages/Progress";
```

Add the route as a child of the `AppLayout` route (after the `ribbons` route):

```tsx
				<Route path="ribbons" element={<Ribbons />} />
				<Route path="progress" element={<Progress />} />
				<Route path="import-export" element={<ImportExport />} />
```

- [ ] **Step 6: Add the AccountMenu "Progress" item**

In `src/react-app/components/AccountMenu.tsx`, add a menu item as the FIRST item in the dropdown (before "My Collection"):

```tsx
				<div className="account-menu__dropdown" role="menu">
					<button type="button" role="menuitem" className="account-menu__item" onClick={() => go("progress")}>
						Progress
					</button>
					<button type="button" role="menuitem" className="account-menu__item" onClick={() => go("collection")}>
						My Collection
					</button>
```

(`go` already accepts any `AccountView`; `"progress"` is now valid — no other change needed.)

- [ ] **Step 7: Add the Home CTA for signed-in users**

In `src/react-app/pages/Home.tsx`, inside the signed-in `hero__actions` cluster, add a Progress button after the "Ribbons" button:

```tsx
							<button type="button" className="button" onClick={() => onNavigate("ribbons")}>
								Ribbons
							</button>
							<button type="button" className="button" onClick={() => onNavigate("progress")}>
								Progress
							</button>
```

- [ ] **Step 8: Verify + commit** (run WITH Task H4's page present, or the placeholder from the NOTE above)

Run: `npx tsc -b && npm run build && npx vitest run tests/react-app/routes.test.ts`
Expected: clean typecheck, successful build, green test.

```bash
git add src/react-app/routes.ts tests/react-app/routes.test.ts src/react-app/App.tsx src/react-app/components/AccountMenu.tsx src/react-app/pages/Home.tsx
git commit -m "feat(flex-H): wire /progress route, AccountMenu item, and Home CTA"
```

---

### Task H4: The `Progress` page — completion-ring hero, per-gen bars, per-type grid, stat tiles + CSS

**Files:**
- Create: `src/react-app/pages/Progress.tsx` (the page; overwrites any H3 placeholder)
- Modify: `src/react-app/styles.css` (append the `.progress-*` block)

**Interfaces:**
- Consumes: `useAuth` (`../auth/AuthProvider`); `fetchStats`, `type StatsDto` (`../api`); `formatPct`, `barPct`, `buildCompletionRows`, `TYPE_ORDER`, `GEN_ORDER` (`../stats/statsDisplay`); `RankBadge` (`../components/RankBadge`); `TypeIcon` (`../components/TypeIcon`); `typeColor` (`../theme`); `PATHS` (`../routes`); `Link` (`react-router-dom`).
- Produces: `export function Progress()` — the gated page component registered in Task H3.

- [ ] **Step 1: Implement `src/react-app/pages/Progress.tsx`** (write the file in full — overwrites any placeholder)

```tsx
// src/react-app/pages/Progress.tsx
//
// Signed-in "Progress" dashboard (Flex Phase H): how close the trainer is to a
// living dex. Gated route inside AppLayout — a signed-out visitor sees a
// sign-in prompt (the same pattern other account pages use). Data comes from
// the auth-scoped GET /api/stats; all counting/percentage logic lives in the
// DOM-free stats/statsDisplay.ts. Reuses RankBadge, TypeIcon, the type palette,
// and the --brand-grad token for a brand-consistent completion hero.

import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";
import { fetchStats, type StatsDto } from "../api";
import { RankBadge } from "../components/RankBadge";
import { TypeIcon } from "../components/TypeIcon";
import { PATHS } from "../routes";
import { typeColor } from "../theme";
import {
	TYPE_ORDER,
	GEN_ORDER,
	formatPct,
	barPct,
	buildCompletionRows,
} from "../stats/statsDisplay";

type LoadState =
	| { status: "loading" }
	| { status: "error" }
	| { status: "ok"; stats: StatsDto };

export function Progress() {
	const { user } = useAuth();
	const [state, setState] = useState<LoadState>({ status: "loading" });

	useEffect(() => {
		if (!user) return;
		let cancelled = false;
		setState({ status: "loading" });
		fetchStats()
			.then((stats) => {
				if (!cancelled) setState({ status: "ok", stats });
			})
			.catch(() => {
				if (!cancelled) setState({ status: "error" });
			});
		return () => {
			cancelled = true;
		};
	}, [user]);

	if (!user) {
		return (
			<div className="container page">
				<div className="state">
					<p className="state__title">Sign in to see your progress</p>
					<p className="state__hint">
						Track your living dex, per-type and per-generation completion, and every stat.{" "}
						<Link to={PATHS.home}>Back home</Link>
					</p>
				</div>
			</div>
		);
	}

	return (
		<div className="container page">
			<h1 className="hero__title hero__title--slim">Your Progress</h1>

			{state.status === "loading" && <p className="state__title">Loading…</p>}

			{state.status === "error" && (
				<div className="state">
					<p className="state__title">Couldn't load your stats</p>
					<p className="state__hint">Please try again in a moment.</p>
				</div>
			)}

			{state.status === "ok" && <ProgressBody stats={state.stats} />}
		</div>
	);
}

function ProgressBody({ stats }: { stats: StatsDto }) {
	const genRows = buildCompletionRows(GEN_ORDER, stats.byGen, stats.totalByGen);
	const typeRows = buildCompletionRows(TYPE_ORDER, stats.byType, stats.totalByType);
	const ringPct = Math.round(stats.completion.pct * 100);

	return (
		<>
			<section className="progress-hero" aria-label="Overall completion">
				<div
					className="progress-ring"
					style={{ ["--pct" as string]: String(ringPct) }}
					role="img"
					aria-label={`Living dex ${formatPct(stats.completion.pct)} complete`}
				>
					<div className="progress-ring__center">
						<span className="progress-ring__pct">{formatPct(stats.completion.pct)}</span>
						<span className="progress-ring__label">complete</span>
					</div>
				</div>
				<div className="progress-hero__meta">
					<p className="progress-hero__count">
						{stats.completion.owned.toLocaleString()} / {stats.completion.total.toLocaleString()} species
					</p>
					<RankBadge trainerScore={stats.trainerScore} rank={stats.rank} size="sm" />
				</div>
			</section>

			<section className="progress-section" aria-label="Stat totals">
				<div className="progress-tiles">
					<Tile label="Shiny species" value={stats.shinySpeciesCount} />
					<Tile label="Events" value={stats.eventCount} />
					<Tile label="Specimens" value={stats.specimenCount} />
					<Tile label="Boxes" value={stats.boxCount} />
					<Tile label="Mega forms" value={stats.megaFormCount} />
					<Tile label="Gigantamax" value={stats.gmaxFormCount} />
					<Tile label="Ribbons" value={stats.ribbonCount} />
					<Tile label="Rarity score" value={stats.rarityScore} />
				</div>
			</section>

			<section className="progress-section" aria-label="Completion by generation">
				<h2 className="ribbon-section__title">By generation</h2>
				{genRows.length === 0 ? (
					<p className="state__hint">No species owned yet.</p>
				) : (
					<div className="progress-bars">
						{genRows.map((row) => (
							<div className="progress-bar-row" key={row.key}>
								<span className="progress-bar-row__label">Gen {row.label}</span>
								<span className="progress-bar-row__track">
									<span className="progress-bar-row__fill" style={{ width: `${barPct(row.owned, row.total)}%` }} />
								</span>
								<span className="progress-bar-row__count">
									{row.owned} / {row.total}
								</span>
							</div>
						))}
					</div>
				)}
			</section>

			<section className="progress-section" aria-label="Completion by type">
				<h2 className="ribbon-section__title">By type</h2>
				{typeRows.length === 0 ? (
					<p className="state__hint">No species owned yet.</p>
				) : (
					<div className="progress-type-grid">
						{typeRows.map((row) => (
							<div className="progress-type" key={row.key}>
								<TypeIcon type={row.key} color={typeColor(row.key)} size={22} />
								<span className="progress-type__track">
									<span className="progress-type__fill" style={{ width: `${barPct(row.owned, row.total)}%` }} />
								</span>
								<span className="progress-type__count">
									{row.owned} / {row.total}
								</span>
							</div>
						))}
					</div>
				)}
			</section>
		</>
	);
}

function Tile({ label, value }: { label: string; value: number }) {
	return (
		<div className="progress-tile">
			<span className="progress-tile__value">{value.toLocaleString()}</span>
			<span className="progress-tile__label">{label}</span>
		</div>
	);
}
```

- [ ] **Step 2: Append the Progress CSS to `src/react-app/styles.css`**

Add at the end of `src/react-app/styles.css`:

```css
/* ---------- Progress dashboard (Flex Phase H) ---------- */

.progress-hero {
	display: flex;
	align-items: center;
	gap: 1.5rem;
	flex-wrap: wrap;
	padding: 1.25rem 0 0.5rem;
}

/* Brand-gradient completion ring: the filled arc sweeps the --brand-grad
   endpoints (blue -> green) across --pct of the circle; the rest is a neutral
   track. A centered surface disc punches the hole so it reads as a ring. */
.progress-ring {
	--pct: 0;
	position: relative;
	width: 168px;
	height: 168px;
	border-radius: 50%;
	background: conic-gradient(
		from -90deg,
		#2f6fb0 0%,
		#33b06a calc(var(--pct) * 1%),
		color-mix(in srgb, var(--ink) 12%, transparent) 0
	);
	flex: 0 0 auto;
}
.progress-ring__center {
	position: absolute;
	inset: 16px;
	border-radius: 50%;
	background: var(--surface);
	display: grid;
	place-items: center;
	text-align: center;
}
.progress-ring__pct {
	font-size: 2rem;
	font-weight: 800;
	line-height: 1;
}
.progress-ring__label {
	font-size: 0.8rem;
	color: var(--muted);
}
.progress-hero__meta {
	display: flex;
	flex-direction: column;
	gap: 0.5rem;
}
.progress-hero__count {
	font-size: 1.1rem;
	font-weight: 600;
}

.progress-section {
	margin-top: 1.5rem;
}

.progress-tiles {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(120px, 1fr));
	gap: 0.75rem;
}
.progress-tile {
	background: var(--surface);
	border: 1px solid var(--hairline);
	border-radius: 12px;
	padding: 0.85rem 1rem;
	display: flex;
	flex-direction: column;
	gap: 0.15rem;
}
.progress-tile__value {
	font-size: 1.5rem;
	font-weight: 800;
	line-height: 1;
}
.progress-tile__label {
	font-size: 0.8rem;
	color: var(--muted);
}

.progress-bars {
	display: flex;
	flex-direction: column;
	gap: 0.5rem;
}
.progress-bar-row {
	display: grid;
	grid-template-columns: 4.5rem 1fr 4.5rem;
	align-items: center;
	gap: 0.6rem;
}
.progress-bar-row__label {
	font-size: 0.85rem;
	font-weight: 600;
}
.progress-bar-row__track,
.progress-type__track {
	position: relative;
	height: 10px;
	border-radius: 999px;
	background: color-mix(in srgb, var(--ink) 10%, transparent);
	overflow: hidden;
}
.progress-bar-row__fill,
.progress-type__fill {
	display: block;
	height: 100%;
	border-radius: 999px;
	background: var(--brand-grad);
}
.progress-bar-row__count,
.progress-type__count {
	font-size: 0.8rem;
	color: var(--muted);
	text-align: right;
	font-variant-numeric: tabular-nums;
}

.progress-type-grid {
	display: grid;
	grid-template-columns: repeat(auto-fit, minmax(200px, 1fr));
	gap: 0.6rem 1rem;
}
.progress-type {
	display: grid;
	grid-template-columns: 22px 1fr 4rem;
	align-items: center;
	gap: 0.5rem;
}
```

> The CSS custom properties referenced here are the repo's actual tokens (confirmed in `styles.css`): `--surface`, `--hairline` (borders), `--ink` (text), `--muted` (secondary text), and `--brand-grad` (`styles.css:36`). Do NOT introduce `--border`/`--text`/`--text-muted` — they don't exist in this codebase.

- [ ] **Step 3: Verify (build gate + full suite)**

Run: `npx tsc -b && npm run build && npx vitest run`
Expected: clean typecheck, successful build, ALL tests green (existing suite + `breakdown`, `statsDisplay`, `stats`, and the appended `routes` cases).

- [ ] **Step 4: Commit**

```bash
git add src/react-app/pages/Progress.tsx src/react-app/styles.css
git commit -m "feat(flex-H): Progress page — completion-ring hero, per-gen bars, per-type grid, stat tiles"
```

---

## Self-Review

**1. Spec coverage:**
- Auth-scoped `GET /api/stats` (`requireUser`) → H2 (route + `401` test).
- Overall completion (count + pct) → H2 `completion { owned, total, pct }`; hero ring in H4.
- Per-generation owned/total (gens 1–9) → `byGen`/`totalByGen` (H2), `buildCompletionRows(GEN_ORDER,…)` bars (H4).
- Per-type owned/total (18 types) → `byType`/`totalByType` (H2), `buildCompletionRows(TYPE_ORDER,…)` grid with `TypeIcon` (H4).
- shinySpeciesCount, eventCount, specimenCount, boxCount → H2 tiles fields (H4 tiles).
- formsOwned (mega/gmax) → `megaFormCount`/`gmaxFormCount` (H2/H4).
- ribbon count (earned) + trainerScore + rank → `ribbonCount`/`trainerScore`/`rank` (H2), `RankBadge` (H4).
- rarity summary (cheap) → `rarityScore` reusing `RARITY_FLEX_CATEGORIES` + `pointsForRibbon` (H2).
- Reuse, no duplicate counting → H1 extracts `buildOwnedBreakdown`, refactors `versus/stats.ts` onto it (behavior-preserving, verified by its existing tests), stats route consumes it.
- `ReferenceData` built once → H2 route builds `ref` a single time.
- Pure DOM-free unit-tested math → `breakdown.ts` (worker) + `statsDisplay.ts` (client), both with tests.
- No email leak → H2 asserts the serialized body lacks the caller's email; response whitelist only.
- New gated `/progress` route + AccountMenu item + Home CTA → H3.
- Page hero/bars/grid/tiles, brand `--brand-grad`, responsive, light+dark, reuse components → H4.
- No new tables/migrations → honored throughout (Global Constraints).

**2. Placeholder scan:** No "TBD"/"handle edge cases"/"similar to Task N" — every code step shows complete code. The one intentional cross-task dependency (H3 imports the H4 page) is called out with an explicit placeholder-file mitigation and the build gate deferred to when both are present.

**3. Type consistency:** `buildOwnedBreakdown`/`buildReferenceTotals` signatures match between H1 (definition), H1 refactor of `versus/stats.ts`, and H2 (route). `StatsDto` (client) mirrors `StatsResponse` (route) field-for-field, including `pct` as a 0..1 fraction consumed by `formatPct`. `AccountView` gains `"progress"` consistently across the union, `ACCOUNT_VIEW_PATHS`, AccountMenu `go("progress")`, and Home `onNavigate("progress")`. `CompletionRow` produced by `buildCompletionRows` is consumed by H4's `.map`. `RARITY_FLEX_CATEGORIES` is imported (not redefined) from `versus/stats.ts`.

**Risks / judgment calls (flagged for the controller):**
- **Completion ring implementation** uses a `conic-gradient` with the two `--brand-grad` endpoint hexes (`#2f6fb0`→`#33b06a`) hard-coded, because CSS can't sweep a `linear-gradient` token around a cone. If the brand palette shifts, these two stops must track it. A plain `--brand-grad` horizontal bar is the fallback if a ring proves finicky in review.
- **`color-mix` for track colors** is used for theme-adaptive neutral tracks; it's widely supported but if the repo targets older browsers, swap for an existing neutral token.
- **`RESERVED_HANDLES` unchanged:** `"progress"` is NOT added to the reserved-handle blocklist because handles live under `/u/:handle`, so `/u/progress` cannot shadow the top-level `/progress` route — no conflict. Flag if you'd prefer it reserved for consistency with the other view names already in that list.
- **Signed-out `/progress`** renders a sign-in prompt (route is gated only by `AppLayout`'s onboarding gate, which does not block signed-out users). This matches "signed-out → the existing pattern." Confirm that's the desired UX vs. a hard redirect.
