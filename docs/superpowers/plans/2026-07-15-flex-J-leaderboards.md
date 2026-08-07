# Flex Phase J — Leaderboards Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship a public, unauthenticated leaderboard that ranks PUBLIC trainers (`isPublic = 1` AND non-null `handle`) by a switchable metric — Trainer Score (primary), Completion, Shiny, and Rarity — served by one efficient `GET /api/leaderboard?metric=…` endpoint that computes every metric with a fixed, small number of aggregate queries (NEVER a per-user recompute), plus a top-level ungated `/leaderboard` route + page with the same minimal public header the profile/versus pages use.

**Architecture:** Phases A–H already shipped every building block. The leaderboard does NOT run `buildCollectionSummary`/`computeRibbons` per user (the "full N-user recompute" the spec forbids). Instead the route (1) loads the set of PUBLIC trainers once (`isPublic = 1 AND handle IS NOT NULL`); (2) builds `ReferenceData` ONCE (`buildReferenceData`) for the completion denominator and, via a single `computeRibbons(EMPTY_SUMMARY, ref)` call, a static `ribbonId → category` map so ribbon points are derivable from a persisted `user_ribbons` row without recomputing anything; (3) derives **Trainer Score** and **Rarity** from ONE query over `user_ribbons` (`SELECT user_id, ribbon_id`), grouped in JS through `pointsForRibbon`; (4) derives **Completion** (distinct owned species) and **Shiny** (distinct shiny species) each from ONE `GROUP BY user_id` aggregate over `specimens`; (5) assembles candidate rows and ranks/caps them through a pure `src/worker/leaderboard/ranking.ts` helper (metric desc, tie-broken by trainerScore then userId, positions assigned, top-N cap). The response carries only public fields (position, userId for the avatar, handle, displayName, hasAvatar, the four metric values, rank label, and the ranked `value`) — NEVER email. The client adds `fetchLeaderboard` to `api.ts`, a DOM-free `src/react-app/leaderboard/leaderboardDisplay.ts` for metric metadata/formatting, a `PATHS.leaderboard` + `leaderboardPath()` in `routes.ts`, a top-level `<Route path="/leaderboard">` in `App.tsx` (sibling of `/u/:handle` and `/versus/:a/:b`), Home nav entries, and the `Leaderboard` page (metric tabs, ranked rows with `Avatar` + handle link to `/u/:handle` + `RankBadge` + metric value, and the signed-in user's own row highlighted). No new DB tables, no migration.

**Tech Stack:** Cloudflare Workers + Hono + Drizzle (D1) — unchanged bindings; Vitest (`@cloudflare/vitest-pool-workers`) for pure-logic + route tests; React 19 + Vite + `react-router-dom@7.18.1` (already installed) for the client. No React component-test harness — React tasks extract logic into DOM-free unit-tested modules and are otherwise verified by `npx tsc -b` + `npm run build`.

## Global Constraints

- **PUBLIC leaderboard of PUBLIC trainers only.** Include a user in the ranking **iff** `users.isPublic = 1` AND `users.handle IS NOT NULL`. A private or handle-less user (including a signed-in user who never set a handle) is NEVER ranked and NEVER appears in the response. `GET /api/leaderboard` is a **public, unauthenticated READ** — no `requireUser`, no cookie required; a logged-out caller gets the same 200 as anyone else.
- **Top-level ungated route.** `/leaderboard` is registered in `App.tsx` OUTSIDE `AppLayout`, exactly like `/u/:handle` and `/versus/:a/:b`. The page renders its OWN minimal public header — wordmark link home + `ThemeToggle`, **no `AccountMenu`, no `TopBar`** — mirroring `PublicProfile`'s `PublicHeader`. It is NOT an `AccountView` and is NOT added to `ACCOUNT_VIEW_PATHS`.
- **NEVER leak email or any private field.** Every response row exposes ONLY: `position`, `userId` (solely to build the public avatar URL, exactly as `PublicProfile`/`Versus` already do), `handle`, `displayName`, `hasAvatar`, `trainerScore`, `rank`, `completionOwned`, `completionTotal`, `completionPct`, `shinySpeciesCount`, `rarityScore`, and `value`. Never `email` or any other `users` column. Task J2's test asserts the serialized body contains none of the seeded email substrings and no `email` property.
- **Efficiency — NO per-user recompute; a fixed, small query count independent of N.** The endpoint issues a constant number of queries regardless of how many users exist: (a) public users; (b) `buildReferenceData` (its 2 queries — species + forms); (c) ONE `SELECT user_id, ribbon_id FROM user_ribbons`; (d) ONE `GROUP BY user_id` completion aggregate over `specimens`; (e) ONE `GROUP BY user_id` shiny aggregate over `specimens`. It calls `computeRibbons` EXACTLY ONCE — with `EMPTY_SUMMARY` — only to enumerate the catalog for the `ribbonId → category` map. It NEVER calls `buildCollectionSummary` or `computeRibbons` in a loop over users. Do not add per-user `await`s inside a users loop.
- **Metric derivation (per the real schema):**
  - **Trainer Score (primary/default)** and **Rarity** are derived from persisted `user_ribbons`. `user_ribbons` stores only `ribbon_id` (NOT points), so points are NOT a stored column and cannot be `SUM`'d in SQL — instead each row's points come from `pointsForRibbon({ id, category })` where `category` is looked up in the one-time `ribbonId → category` map. `rarityScore` sums points only for rows whose category is in `RARITY_FLEX_CATEGORIES` (`Rarity Class`, `Grand`, `Collector` — imported from `versus/stats.ts`). `rank = rankFor(trainerScore)`. **Rarity is INCLUDED, not deferred** — it is the same single `user_ribbons` pass, so it costs nothing extra.
  - **Completion** = distinct owned species per user via `COUNT(DISTINCT species_id) GROUP BY user_id`; denominator = `ref.species.length`; `completionPct = owned / total` (0..1). **Shiny** = distinct shiny species per user via `COUNT(DISTINCT species_id) WHERE is_shiny = 1 GROUP BY user_id`. These two are computed LIVE from `specimens` — always exactly consistent with what the profile/stats pages show (same distinct-species counting).
- **Trainer-Score staleness caveat (document, don't fix).** The profile, versus, and stats pages compute Trainer Score LIVE (`trainerScoreFor(computeRibbons(...).filter(earned))`). The leaderboard derives it from persisted `user_ribbons`, which is (a) only synced when a user loads `GET /api/ribbons` (`syncEarnedRibbons`), and (b) additive-only (`onConflictDoNothing` — a ribbon row is never removed if a collection later shrinks below threshold). So the leaderboard's `trainerScore`/`rarityScore`/`rank` reflect **each user's last ribbons-page sync**, and may differ from their live profile score. This is the accepted launch tradeoff (the alternative — a live per-user recompute — is the forbidden N-user recompute). **Completion and Shiny do NOT carry this caveat** (they are live aggregates). Document it in the endpoint doc-comment and surface it as a one-line footnote on the page.
- **Cap at top-N, no silent truncation.** `LEADERBOARD_LIMIT = 100`. `entries` is capped to the first 100 after ranking; the response also returns `limit` and `total` (the full count of ranked public trainers) so the client can show "Top 100 of N". Pagination + response caching are noted as follow-ups, not built.
- **Consistent tie-breaking.** Rank by the chosen metric descending, then `trainerScore` descending, then `userId` ascending (a fully deterministic, stable order). Positions are sequential 1-based after this sort.
- **No new DB tables or migrations.** Phase J reads existing tables only (`users`, `user_ribbons`, `specimens`, `species`, `forms`). The highest existing migration is `0010`; Phase J adds NONE. If a migration seems needed, STOP and re-check the design.
- **Pure, DOM-free, unit-tested logic modules.** Ranking/parse/format logic lives in DOM-free modules with real Vitest coverage: worker-side `src/worker/leaderboard/ranking.ts` (no DB, no DOM), client-side `src/react-app/leaderboard/leaderboardDisplay.ts` (no fetch, no DOM, no `api.ts` import — it OWNS the `LeaderboardMetric` type; `api.ts` imports that type from it).
- **BUILD-GATE split (respect it).** Root `tsc -b` compiles `tests/tsconfig.json` (no DOM, Workers-only, excludes `react-app`) and `tests/tsconfig.react.json` (DOM-libbed, `react-app` only). A `tests/worker/**` test imports only worker/db code; a `tests/react-app/**` pure test imports only DOM-free modules under `src/react-app/**` (like `leaderboardDisplay.ts`), never a component.
- **No component-test harness.** The `Leaderboard` page (J4) extracts extractable logic into `leaderboardDisplay.ts` (real tests) and is otherwise verified by `npx tsc -b` + `npm run build`. Do NOT start a dev server; visual verification is out-of-band. Follow the frontend-design principles but reuse existing components/tokens (`Avatar`, `RankBadge`, `ThemeToggle`, `--brand-grad`, `.container.page`, `.state`, `.ribbon-section__title`, the `.toolbar`/`.wordmark` public header) — consistent with `PublicProfile`/`Versus`; responsive; light + dark.
- **Worker test D1 state accumulates across `it()` blocks** (reset only between files). Use UNIQUE emails/handles and unique species ids per case; seed `user_ribbons` rows DIRECTLY (deterministic points) rather than round-tripping through the ribbons page; use the real magic-link `signIn`/`makeTrainer` helpers (see `tests/worker/versus.test.ts`). Assert owned/score values exactly and reference totals only as `>=`/bounds.
- **Additive only.** Every existing endpoint, DTO, route, and helper keeps every existing field. `routes.ts` gains `PATHS.leaderboard` + `leaderboardPath()` without touching existing entries or `AccountView`. `api.ts` gains the leaderboard types + `fetchLeaderboard` at the end without touching existing exports.
- **No new dependencies.** Everything here uses packages already installed.
- **Verify of record, every task:** `npx tsc -b && npm run build && npx vitest run <relevant test files>`. The final task (J4) additionally runs the full `npx vitest run`.

---

### Task J1: Pure leaderboard ranking module (`worker/leaderboard/ranking.ts`)

**Files:**
- Create: `src/worker/leaderboard/ranking.ts` (pure — metric parsing, metric value selection, ranking + cap)
- Test: `tests/worker/leaderboard-ranking.test.ts`

**Interfaces:**
- Produces: `type LeaderboardMetric = "score" | "completion" | "shiny" | "rarity"`; `const LEADERBOARD_METRICS: readonly LeaderboardMetric[]`; `const DEFAULT_METRIC: LeaderboardMetric` (`"score"`); `const LEADERBOARD_LIMIT: number` (`100`); `parseMetric(raw: string | undefined | null): LeaderboardMetric` (unknown/missing → `DEFAULT_METRIC`); `type LeaderboardCandidate` (all metric values, no `position`/`value`); `type LeaderboardEntry = LeaderboardCandidate & { position: number; value: number }`; `metricValue(c: LeaderboardCandidate, metric: LeaderboardMetric): number`; `rankLeaderboard(candidates: readonly LeaderboardCandidate[], metric: LeaderboardMetric, limit?: number): LeaderboardEntry[]`.
- Consumes: nothing (fully pure — no imports).

- [ ] **Step 1: Write the failing ranking tests**

Create `tests/worker/leaderboard-ranking.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  parseMetric,
  metricValue,
  rankLeaderboard,
  LEADERBOARD_METRICS,
  DEFAULT_METRIC,
  LEADERBOARD_LIMIT,
  type LeaderboardCandidate,
} from "../../src/worker/leaderboard/ranking";

const cand = (over: Partial<LeaderboardCandidate>): LeaderboardCandidate => ({
  userId: "u",
  handle: "h",
  displayName: null,
  hasAvatar: false,
  trainerScore: 0,
  rank: "Novice",
  completionOwned: 0,
  completionTotal: 100,
  completionPct: 0,
  shinySpeciesCount: 0,
  rarityScore: 0,
  ...over,
});

describe("parseMetric", () => {
  it("accepts every known metric", () => {
    for (const m of LEADERBOARD_METRICS) expect(parseMetric(m)).toBe(m);
  });
  it("falls back to the default for missing/unknown values", () => {
    expect(parseMetric(undefined)).toBe(DEFAULT_METRIC);
    expect(parseMetric(null)).toBe(DEFAULT_METRIC);
    expect(parseMetric("garbage")).toBe(DEFAULT_METRIC);
    expect(DEFAULT_METRIC).toBe("score");
  });
});

describe("metricValue", () => {
  const c = cand({ trainerScore: 140, completionOwned: 30, shinySpeciesCount: 7, rarityScore: 40 });
  it("selects the field the metric ranks by", () => {
    expect(metricValue(c, "score")).toBe(140);
    expect(metricValue(c, "completion")).toBe(30); // owned count, not pct
    expect(metricValue(c, "shiny")).toBe(7);
    expect(metricValue(c, "rarity")).toBe(40);
  });
});

describe("rankLeaderboard", () => {
  it("ranks by the chosen metric descending and assigns 1-based positions + value", () => {
    const rows = rankLeaderboard(
      [
        cand({ userId: "a", trainerScore: 5 }),
        cand({ userId: "b", trainerScore: 140 }),
        cand({ userId: "c", trainerScore: 60 }),
      ],
      "score",
    );
    expect(rows.map((r) => r.userId)).toEqual(["b", "c", "a"]);
    expect(rows.map((r) => r.position)).toEqual([1, 2, 3]);
    expect(rows.map((r) => r.value)).toEqual([140, 60, 5]);
  });

  it("re-ranks when the metric changes", () => {
    const input = [
      cand({ userId: "a", trainerScore: 200, shinySpeciesCount: 1 }),
      cand({ userId: "b", trainerScore: 10, shinySpeciesCount: 50 }),
    ];
    expect(rankLeaderboard(input, "score").map((r) => r.userId)).toEqual(["a", "b"]);
    expect(rankLeaderboard(input, "shiny").map((r) => r.userId)).toEqual(["b", "a"]);
  });

  it("breaks ties by trainerScore then userId (deterministic)", () => {
    const rows = rankLeaderboard(
      [
        cand({ userId: "zzz", shinySpeciesCount: 5, trainerScore: 10 }),
        cand({ userId: "aaa", shinySpeciesCount: 5, trainerScore: 10 }),
        cand({ userId: "mmm", shinySpeciesCount: 5, trainerScore: 99 }),
      ],
      "shiny",
    );
    // equal shiny → higher trainerScore first, then userId ascending
    expect(rows.map((r) => r.userId)).toEqual(["mmm", "aaa", "zzz"]);
  });

  it("caps at the limit without mutating the input", () => {
    const input = Array.from({ length: 5 }, (_, i) => cand({ userId: `u${i}`, trainerScore: i }));
    const rows = rankLeaderboard(input, "score", 2);
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.userId)).toEqual(["u4", "u3"]);
    expect(input).toHaveLength(5); // pure — original untouched
  });

  it("defaults the cap to LEADERBOARD_LIMIT (100)", () => {
    const input = Array.from({ length: 150 }, (_, i) => cand({ userId: `u${i}`, trainerScore: i }));
    expect(rankLeaderboard(input, "score")).toHaveLength(LEADERBOARD_LIMIT);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/worker/leaderboard-ranking.test.ts`
Expected: FAIL — module `src/worker/leaderboard/ranking` not found.

- [ ] **Step 3: Implement `src/worker/leaderboard/ranking.ts`**

```ts
/**
 * Pure leaderboard ranking for the flex layer (Flex Phase J). Turns a flat list
 * of candidate rows (one per PUBLIC trainer, already carrying every metric
 * value) into a ranked, position-numbered, top-N-capped list for the chosen
 * metric. No I/O — takes plain data, returns plain data — so the route can stay
 * a thin data-assembler and this stays trivially unit-testable. Rank order is
 * fully deterministic: chosen metric desc, then trainerScore desc, then userId
 * asc, so ties never depend on DB row order.
 */

/** The metrics the public leaderboard can be ranked by. Trainer Score is primary/default. */
export type LeaderboardMetric = "score" | "completion" | "shiny" | "rarity";

export const LEADERBOARD_METRICS: readonly LeaderboardMetric[] = ["score", "completion", "shiny", "rarity"];

export const DEFAULT_METRIC: LeaderboardMetric = "score";

/** Max ranked rows returned. Pagination/caching beyond this is a documented follow-up. */
export const LEADERBOARD_LIMIT = 100;

/** Coerces a raw query-string metric to a known value, defaulting unknown/missing to Trainer Score. */
export function parseMetric(raw: string | undefined | null): LeaderboardMetric {
  return LEADERBOARD_METRICS.includes(raw as LeaderboardMetric) ? (raw as LeaderboardMetric) : DEFAULT_METRIC;
}

/** One public trainer's metric values, before ranking. */
export type LeaderboardCandidate = {
  userId: string;
  handle: string;
  displayName: string | null;
  hasAvatar: boolean;
  trainerScore: number;
  rank: string;
  /** Distinct owned species. */
  completionOwned: number;
  /** Total species in the reference dex (the completion denominator; same for every row). */
  completionTotal: number;
  /** completionOwned / completionTotal, 0..1. */
  completionPct: number;
  /** Distinct species for which the user owns at least one shiny. */
  shinySpeciesCount: number;
  /** Sum of points from earned rare-flex ribbons (Rarity Class / Grand / Collector). */
  rarityScore: number;
};

/** A ranked candidate: its 1-based `position` and the `value` of the metric it was ranked by. */
export type LeaderboardEntry = LeaderboardCandidate & { position: number; value: number };

/** The numeric value a candidate is ranked by for a metric (completion ranks by owned count). */
export function metricValue(c: LeaderboardCandidate, metric: LeaderboardMetric): number {
  switch (metric) {
    case "completion":
      return c.completionOwned;
    case "shiny":
      return c.shinySpeciesCount;
    case "rarity":
      return c.rarityScore;
    case "score":
    default:
      return c.trainerScore;
  }
}

/**
 * Ranks candidates by the chosen metric (desc), tie-broken by trainerScore
 * (desc) then userId (asc), assigns sequential 1-based positions, and caps at
 * `limit`. Pure: does not mutate `candidates`.
 */
export function rankLeaderboard(
  candidates: readonly LeaderboardCandidate[],
  metric: LeaderboardMetric,
  limit = LEADERBOARD_LIMIT,
): LeaderboardEntry[] {
  return [...candidates]
    .sort(
      (a, b) =>
        metricValue(b, metric) - metricValue(a, metric) ||
        b.trainerScore - a.trainerScore ||
        a.userId.localeCompare(b.userId),
    )
    .slice(0, limit)
    .map((c, i) => ({ ...c, position: i + 1, value: metricValue(c, metric) }));
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run tests/worker/leaderboard-ranking.test.ts`
Expected: PASS.

- [ ] **Step 5: Verify + commit**

Run: `npx tsc -b && npm run build && npx vitest run tests/worker/leaderboard-ranking.test.ts`
Expected: clean typecheck, successful build, all green.

```bash
git add src/worker/leaderboard/ranking.ts tests/worker/leaderboard-ranking.test.ts
git commit -m "feat(flex-J): pure leaderboard ranking helper (metric parse/select/rank/cap)"
```

---

### Task J2: Public `GET /api/leaderboard` endpoint (efficient aggregate) + client `fetchLeaderboard`

**Files:**
- Create: `src/worker/routes/leaderboard.ts` (public `GET /`)
- Modify: `src/worker/index.ts` (import + mount `app.route("/api/leaderboard", leaderboardRoutes)`)
- Test: `tests/worker/leaderboard.test.ts`
- Modify: `src/react-app/leaderboard/leaderboardDisplay.ts` — **see NOTE below** (the `LeaderboardMetric` type `api.ts` imports lands in J3; to keep J2 self-verifying, this task defines the type inline in `api.ts` is NOT allowed — instead J2 creates a minimal `leaderboardDisplay.ts` stub owning the type, which J3 fleshes out)
- Modify: `src/react-app/api.ts` (append `LeaderboardEntryDto`, `LeaderboardResponse`, `fetchLeaderboard`)

> NOTE (cross-task type ownership): the `LeaderboardMetric` union is owned by the pure client module `src/react-app/leaderboard/leaderboardDisplay.ts` (J3) and imported as a type by `api.ts`. So this task (J2) creates that file with JUST the type + metric constants it needs; J3 appends the tabs/format helpers and its test. If executing strictly one task at a time, J2's Step 5 creates the minimal `leaderboardDisplay.ts` shown below and J3 EXTENDS it (does not overwrite the type). This keeps `api.ts` type-clean while the worker keeps its own identical union in `ranking.ts` (the worker cannot import from `react-app`).

**Interfaces:**
- Produces (route): `GET /api/leaderboard?metric=score|completion|shiny|rarity` — PUBLIC, no auth. `200 { metric, limit, total, entries }`. `metric` echoes the parsed metric (unknown → `"score"`). `total` = count of ranked public trainers (pre-cap). `limit` = `LEADERBOARD_LIMIT`. `entries` = `LeaderboardEntry[]` (see J1), capped to `limit`. Never returns email or any non-whitelisted `users` column.
- `LeaderboardEntry` row shape (each element of `entries`):
  ```ts
  {
    position: number;          // 1-based rank for the chosen metric
    userId: string;            // ONLY to build the public avatar URL
    handle: string;
    displayName: string | null;
    hasAvatar: boolean;
    trainerScore: number;
    rank: string;              // trainer rank label (rankFor(trainerScore))
    completionOwned: number;
    completionTotal: number;   // = ref.species.length
    completionPct: number;     // 0..1
    shinySpeciesCount: number;
    rarityScore: number;
    value: number;             // the ranked metric's value
  }
  ```
- Produces (client): `type LeaderboardMetric` (from `leaderboardDisplay.ts`); `type LeaderboardEntryDto` (mirrors the row above); `type LeaderboardResponse = { metric: LeaderboardMetric; limit: number; total: number; entries: LeaderboardEntryDto[] }`; `fetchLeaderboard(metric: LeaderboardMetric): Promise<LeaderboardResponse>`.
- Consumes (route): `getDb` (`../db`); `users`, `userRibbons`, `specimens` (`../../db/schema`); `and`, `eq`, `isNotNull`, `countDistinct` (`drizzle-orm`); `buildReferenceData`, `computeRibbons`, `EMPTY_SUMMARY` (`../ribbons/collection-summary`); `pointsForRibbon`, `rankFor` (`../ribbons/scoring`); `RARITY_FLEX_CATEGORIES` (`../versus/stats`); `parseMetric`, `rankLeaderboard`, `LEADERBOARD_LIMIT`, `type LeaderboardCandidate` (`../leaderboard/ranking`).

- [ ] **Step 1: Write the failing endpoint tests**

Create `tests/worker/leaderboard.test.ts`:

```ts
import { env, createExecutionContext, waitOnExecutionContext } from "cloudflare:test";
import { describe, it, expect } from "vitest";
import { eq } from "drizzle-orm";
import worker from "../../src/worker/index";
import { getDb } from "../../src/worker/db";
import { users, species, specimens, userRibbons } from "../../src/db/schema";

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
const putJson = (path: string, body: unknown, cookie?: string) =>
  call(path, { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }, cookie);

const signIn = async (email: string): Promise<string> => {
  const r1 = await postJson("/api/auth/request-link", { email });
  const { devLink } = (await r1.json()) as any;
  const path = new URL(devLink).pathname + new URL(devLink).search;
  const verify = await call(path, { redirect: "manual" } as any);
  return verify.headers.get("set-cookie")!.split(";")[0];
};
const makeTrainer = async (email: string, handle: string, name: string): Promise<string> => {
  const cookie = await signIn(email);
  await putJson("/api/profile", { displayName: name, gender: "boy" }, cookie);
  await putJson("/api/profile/handle", { handle }, cookie);
  return cookie;
};

const uid = async (email: string): Promise<string> => {
  const db = getDb(env.DB);
  const [u] = await db.select().from(users).where(eq(users.email, email));
  return u.id;
};
const addRibbon = async (userId: string, ribbonId: string) => {
  const db = getDb(env.DB);
  await db.insert(userRibbons).values({ id: crypto.randomUUID(), userId, ribbonId, earnedAt: Date.now(), seenAt: null });
};
const addSpecimen = async (userId: string, speciesId: number, isShiny: 0 | 1) => {
  const db = getDb(env.DB);
  const now = Date.now();
  await db.insert(specimens).values({
    id: crypto.randomUUID(), userId, speciesId, isShiny, isEvent: 0, source: "manual", createdAt: now, updatedAt: now,
  });
};

describe("GET /api/leaderboard", () => {
  it("ranks public trainers by every metric, excludes private + handle-less, and never leaks email", async () => {
    const db = getDb(env.DB);
    // Reference species (unique ids for this file) — completion denominator.
    await db.insert(species).values([
      { id: 9001, name: "lb-a", generation: 1, types: JSON.stringify(["fire"]), homeId: 9001 },
      { id: 9002, name: "lb-b", generation: 2, types: JSON.stringify(["water"]), homeId: 9002 },
    ]);

    await makeTrainer("lb-alpha@x.com", "lb-alpha", "Alpha");
    await makeTrainer("lb-beta@x.com", "lb-beta", "Beta");
    const ghost = await makeTrainer("lb-ghost@x.com", "lb-ghost", "Ghost");
    await putJson("/api/profile/visibility", { isPublic: false }, ghost); // private → excluded
    await signIn("lb-nohandle@x.com"); // public default but no handle → excluded

    const alpha = await uid("lb-alpha@x.com");
    const beta = await uid("lb-beta@x.com");

    // Alpha: 2 owned species (1 shiny); ribbons living-dex (Grand=100) + rarity-legendaries (Rarity Class=40) → score 140, rarity 40.
    await addSpecimen(alpha, 9001, 1);
    await addSpecimen(alpha, 9002, 0);
    await addRibbon(alpha, "living-dex");
    await addRibbon(alpha, "rarity-legendaries");
    // Beta: 1 owned species (0 shiny); ribbon fun-pikachu (Fun=5) → score 5, rarity 0.
    await addSpecimen(beta, 9001, 0);
    await addRibbon(beta, "fun-pikachu");

    // Default metric = score.
    const res = await call("/api/leaderboard");
    expect(res.status).toBe(200);
    const raw = await res.text();
    for (const e of ["lb-alpha@x.com", "lb-beta@x.com", "lb-ghost@x.com", "lb-nohandle@x.com"]) {
      expect(raw).not.toContain(e);
    }
    const body = JSON.parse(raw) as any;
    expect(body.metric).toBe("score");
    expect(body.limit).toBe(100);

    const handles = body.entries.map((r: any) => r.handle);
    expect(handles).toContain("lb-alpha");
    expect(handles).toContain("lb-beta");
    expect(handles).not.toContain("lb-ghost"); // private
    // handle-less user never appears (it has no handle at all)
    expect(body.entries.every((r: any) => typeof r.handle === "string" && r.handle.length > 0)).toBe(true);

    const alphaRow = body.entries.find((r: any) => r.handle === "lb-alpha");
    const betaRow = body.entries.find((r: any) => r.handle === "lb-beta");
    expect(alphaRow.position).toBeLessThan(betaRow.position); // 140 > 5
    expect(alphaRow).not.toHaveProperty("email");
    expect(alphaRow.trainerScore).toBe(140);
    expect(alphaRow.rarityScore).toBe(40);
    expect(alphaRow.rank).toBe("Collector"); // rankFor(140)
    expect(alphaRow.completionOwned).toBe(2);
    expect(alphaRow.completionTotal).toBeGreaterThanOrEqual(2);
    expect(alphaRow.completionPct).toBeGreaterThan(0);
    expect(alphaRow.completionPct).toBeLessThanOrEqual(1);
    expect(alphaRow.shinySpeciesCount).toBe(1);
    expect(alphaRow.value).toBe(140); // ranked-by-score value
    expect(betaRow.trainerScore).toBe(5);

    // Completion metric: Alpha (2) before Beta (1); value = owned count.
    const compBody = (await (await call("/api/leaderboard?metric=completion")).json()) as any;
    expect(compBody.metric).toBe("completion");
    const compAlpha = compBody.entries.find((r: any) => r.handle === "lb-alpha");
    const compBeta = compBody.entries.find((r: any) => r.handle === "lb-beta");
    expect(compAlpha.position).toBeLessThan(compBeta.position);
    expect(compAlpha.value).toBe(2);

    // Shiny metric: Alpha (1) before Beta (0).
    const shinyBody = (await (await call("/api/leaderboard?metric=shiny")).json()) as any;
    expect(shinyBody.entries.find((r: any) => r.handle === "lb-alpha").position)
      .toBeLessThan(shinyBody.entries.find((r: any) => r.handle === "lb-beta").position);

    // Rarity metric: Alpha (40) before Beta (0).
    const rarBody = (await (await call("/api/leaderboard?metric=rarity")).json()) as any;
    expect(rarBody.metric).toBe("rarity");
    expect(rarBody.entries.find((r: any) => r.handle === "lb-alpha").value).toBe(40);

    // Unknown metric falls back to score.
    const junk = (await (await call("/api/leaderboard?metric=bogus")).json()) as any;
    expect(junk.metric).toBe("score");
  });

  it("is readable without a cookie (public) and returns a well-formed shape", async () => {
    const res = await call("/api/leaderboard");
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(typeof body.total).toBe("number");
    expect(Array.isArray(body.entries)).toBe(true);
    expect(body.entries.length).toBeLessThanOrEqual(body.limit);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/worker/leaderboard.test.ts`
Expected: FAIL — no `/api/leaderboard` route yet.

- [ ] **Step 3: Implement `src/worker/routes/leaderboard.ts`**

```ts
import { Hono } from "hono";
import { and, eq, isNotNull, countDistinct } from "drizzle-orm";
import { getDb } from "../db";
import { users, userRibbons, specimens } from "../../db/schema";
import { buildReferenceData, computeRibbons, EMPTY_SUMMARY } from "../ribbons/collection-summary";
import { pointsForRibbon, rankFor } from "../ribbons/scoring";
import { RARITY_FLEX_CATEGORIES } from "../versus/stats";
import { parseMetric, rankLeaderboard, LEADERBOARD_LIMIT, type LeaderboardCandidate } from "../leaderboard/ranking";

export const leaderboardRoutes = new Hono<{ Bindings: Env }>();

/**
 * Public, unauthenticated leaderboard of PUBLIC trainers (`isPublic = 1` AND a
 * non-null handle) — Flex Phase J. Ranks by `?metric=score|completion|shiny|
 * rarity` (default score) and returns the top `LEADERBOARD_LIMIT`, never email
 * or any private field.
 *
 * EFFICIENCY: a fixed, small number of queries regardless of user count — NO
 * per-user recompute. `computeRibbons` runs EXACTLY ONCE (with EMPTY_SUMMARY)
 * only to enumerate the catalog for the `ribbonId → category` map;
 * `buildCollectionSummary` is never called here. Trainer Score + Rarity come
 * from ONE `user_ribbons` scan (points derived per row via `pointsForRibbon`,
 * since points are NOT a stored column); Completion + Shiny come from ONE
 * `GROUP BY user_id` aggregate over `specimens` each.
 *
 * STALENESS CAVEAT: Trainer Score / Rarity / rank are derived from persisted
 * `user_ribbons`, which is only synced when a user loads GET /api/ribbons and
 * is additive-only — so they reflect each user's LAST ribbons-page sync and may
 * lag the live score their profile shows. Completion + Shiny are live
 * aggregates and carry no such caveat. Accepted launch tradeoff (the
 * alternative is a forbidden per-user recompute).
 */
leaderboardRoutes.get("/", async (c) => {
  const metric = parseMetric(c.req.query("metric"));
  const db = getDb(c.env.DB);

  // 1. PUBLIC trainers only (public AND has a handle).
  const publicUsers = await db
    .select({ id: users.id, handle: users.handle, displayName: users.displayName, avatarKey: users.avatarKey })
    .from(users)
    .where(and(eq(users.isPublic, 1), isNotNull(users.handle)));

  if (publicUsers.length === 0) {
    return c.json({ metric, limit: LEADERBOARD_LIMIT, total: 0, entries: [] });
  }
  const publicIds = new Set(publicUsers.map((u) => u.id));

  // 2. Reference ONCE — completion denominator + a static ribbonId → category map.
  const ref = await buildReferenceData(db);
  const totalSpecies = ref.species.length;
  const categoryById = new Map(computeRibbons(EMPTY_SUMMARY, ref).map((r) => [r.id, r.category] as const));

  // 3. Trainer Score + Rarity from ONE user_ribbons scan (points derived per row).
  const ribbonRows = await db
    .select({ userId: userRibbons.userId, ribbonId: userRibbons.ribbonId })
    .from(userRibbons);
  const scoreByUser = new Map<string, number>();
  const rarityByUser = new Map<string, number>();
  for (const row of ribbonRows) {
    if (!publicIds.has(row.userId)) continue;
    const category = categoryById.get(row.ribbonId) ?? "";
    const points = pointsForRibbon({ id: row.ribbonId, category });
    scoreByUser.set(row.userId, (scoreByUser.get(row.userId) ?? 0) + points);
    if (RARITY_FLEX_CATEGORIES.has(category)) {
      rarityByUser.set(row.userId, (rarityByUser.get(row.userId) ?? 0) + points);
    }
  }

  // 4. Completion (distinct owned species) — ONE grouped aggregate.
  const completionRows = await db
    .select({ userId: specimens.userId, value: countDistinct(specimens.speciesId) })
    .from(specimens)
    .groupBy(specimens.userId);
  const ownedByUser = new Map(completionRows.map((r) => [r.userId, Number(r.value)]));

  // 5. Shiny (distinct shiny species) — ONE grouped aggregate.
  const shinyRows = await db
    .select({ userId: specimens.userId, value: countDistinct(specimens.speciesId) })
    .from(specimens)
    .where(eq(specimens.isShiny, 1))
    .groupBy(specimens.userId);
  const shinyByUser = new Map(shinyRows.map((r) => [r.userId, Number(r.value)]));

  // 6. Assemble candidates (one per public trainer), then rank + cap.
  const candidates: LeaderboardCandidate[] = publicUsers.map((u) => {
    const trainerScore = scoreByUser.get(u.id) ?? 0;
    const owned = ownedByUser.get(u.id) ?? 0;
    return {
      userId: u.id,
      handle: u.handle as string,
      displayName: u.displayName,
      hasAvatar: u.avatarKey !== null,
      trainerScore,
      rank: rankFor(trainerScore),
      completionOwned: owned,
      completionTotal: totalSpecies,
      completionPct: totalSpecies > 0 ? owned / totalSpecies : 0,
      shinySpeciesCount: shinyByUser.get(u.id) ?? 0,
      rarityScore: rarityByUser.get(u.id) ?? 0,
    };
  });

  const entries = rankLeaderboard(candidates, metric, LEADERBOARD_LIMIT);
  return c.json({ metric, limit: LEADERBOARD_LIMIT, total: candidates.length, entries });
});
```

Mount it in `src/worker/index.ts` — add the import alongside the other route imports:

```ts
import { leaderboardRoutes } from "./routes/leaderboard";
```

and the mount directly after the `/api/stats` mount:

```ts
app.route("/api/leaderboard", leaderboardRoutes);
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run tests/worker/leaderboard.test.ts && npx tsc -b`
Expected: PASS (both cases), clean typecheck.

- [ ] **Step 5: Create the minimal client `leaderboardDisplay.ts` (owns the metric type) + add the client DTOs/fetch**

First create `src/react-app/leaderboard/leaderboardDisplay.ts` with JUST what `api.ts` needs to import (J3 EXTENDS this file — do NOT overwrite the type there):

```ts
// src/react-app/leaderboard/leaderboardDisplay.ts
//
// DOM-free display metadata + formatting for the public Leaderboard page (Flex
// Phase J). Kept free of React/DOM/api.ts imports so it's unit-testable the
// same way statsDisplay.ts / versusDisplay.ts are (tests import this, never a
// component). OWNS the `LeaderboardMetric` union for the client — api.ts
// imports the type from here. (The worker keeps its own identical union in
// leaderboard/ranking.ts; it cannot import across the worker/client boundary.)

/** The metrics the public leaderboard can be ranked by. Trainer Score is primary/default. */
export type LeaderboardMetric = "score" | "completion" | "shiny" | "rarity";

export const LEADERBOARD_METRICS: readonly LeaderboardMetric[] = ["score", "completion", "shiny", "rarity"];

export const DEFAULT_METRIC: LeaderboardMetric = "score";
```

Then append to the END of `src/react-app/api.ts` (reuses `handleJson` from the top of the file):

```ts
/* ---------- Leaderboard (Flex Phase J) ---------- */

import type { LeaderboardMetric } from "./leaderboard/leaderboardDisplay";
export type { LeaderboardMetric };

export type LeaderboardEntryDto = {
	/** 1-based rank for the chosen metric. */
	position: number;
	/** ONLY used to build the public avatar URL (`avatarUrl(userId)`); no other user id is exposed. */
	userId: string;
	handle: string;
	displayName: string | null;
	hasAvatar: boolean;
	trainerScore: number;
	/** Trainer rank label derived from trainerScore. */
	rank: string;
	/** Distinct owned species. */
	completionOwned: number;
	/** Total species in the reference dex (completion denominator; same for every row). */
	completionTotal: number;
	/** completionOwned / completionTotal, 0..1. */
	completionPct: number;
	/** Distinct species the trainer owns at least one shiny of. */
	shinySpeciesCount: number;
	/** Sum of points from earned rare-flex ribbons (Rarity Class / Grand / Collector). */
	rarityScore: number;
	/** The value of the metric this row was ranked by. */
	value: number;
};

export type LeaderboardResponse = {
	metric: LeaderboardMetric;
	/** Max rows returned (top-N cap). */
	limit: number;
	/** Total ranked public trainers before the cap — for a "Top N of TOTAL" label. */
	total: number;
	entries: LeaderboardEntryDto[];
};

/**
 * Fetches the public leaderboard ranked by `metric`. Public read — no
 * credentials sent; only PUBLIC trainers are ever included and no private
 * field (email etc.) is returned.
 */
export async function fetchLeaderboard(metric: LeaderboardMetric): Promise<LeaderboardResponse> {
	const res = await fetch(`/api/leaderboard?metric=${encodeURIComponent(metric)}`);
	return handleJson<LeaderboardResponse>(res, "fetch leaderboard");
}
```

- [ ] **Step 6: Verify + commit**

Run: `npx tsc -b && npm run build && npx vitest run tests/worker/leaderboard.test.ts tests/worker/leaderboard-ranking.test.ts tests/worker/ribbons.test.ts tests/worker/versus.test.ts`
Expected: all green (ribbons + versus confirm the shared aggregation/scoring path is untouched).

```bash
git add src/worker/routes/leaderboard.ts src/worker/index.ts tests/worker/leaderboard.test.ts src/react-app/leaderboard/leaderboardDisplay.ts src/react-app/api.ts
git commit -m "feat(flex-J): public GET /api/leaderboard (efficient aggregate, public-only, no email) + client fetchLeaderboard"
```

---

### Task J3: Client display helpers + `/leaderboard` route wiring (`routes.ts`, `App.tsx`, Home nav)

**Files:**
- Modify: `src/react-app/leaderboard/leaderboardDisplay.ts` (append tabs + formatting; keep the J2 type)
- Test: `tests/react-app/leaderboardDisplay.test.ts`
- Modify: `src/react-app/routes.ts` (add `PATHS.leaderboard` + `leaderboardPath()`)
- Test: `tests/react-app/routes.test.ts` (append coverage)
- Modify: `src/react-app/App.tsx` (import `Leaderboard`, add top-level ungated `<Route path="/leaderboard">`)
- Modify: `src/react-app/pages/Home.tsx` (add a "Leaderboard" link in both hero action clusters)

**Interfaces:**
- Consumes: `LeaderboardMetric`, `LEADERBOARD_METRICS`, `DEFAULT_METRIC` (existing, from J2's `leaderboardDisplay.ts`); the `Leaderboard` page component (created in Task J4); `PATHS`, `Link` (existing).
- Produces (`leaderboardDisplay.ts`): `type LeaderboardTab = { metric: LeaderboardMetric; label: string }`; `const LEADERBOARD_TABS: readonly LeaderboardTab[]`; `parseLeaderboardMetric(raw: string | null | undefined): LeaderboardMetric`; `type MetricValues` (structural — the fields `formatMetricValue` reads); `formatMetricValue(v: MetricValues, metric: LeaderboardMetric): string`.
- Produces (`routes.ts`): `PATHS.leaderboard = "/leaderboard"`; `leaderboardPath(): string`. No change to `AccountView`/`ACCOUNT_VIEW_PATHS`.

> NOTE: Task J4 creates `src/react-app/pages/Leaderboard.tsx`. J3 imports it, so `npx tsc -b`/`npm run build` fail until J4 lands. Implement J3 and J4 together (or J4 first) before running the build gate; the unit tests in this task (`leaderboardDisplay`, `routes`) pass independently. If executing strictly one task at a time, create a one-line placeholder `export function Leaderboard() { return null; }` at `src/react-app/pages/Leaderboard.tsx` during J3 and replace it in J4 (J4's Step 1 overwrites the file wholesale).

- [ ] **Step 1: Write the failing display tests**

Create `tests/react-app/leaderboardDisplay.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  LEADERBOARD_TABS,
  LEADERBOARD_METRICS,
  DEFAULT_METRIC,
  parseLeaderboardMetric,
  formatMetricValue,
  type MetricValues,
} from "../../src/react-app/leaderboard/leaderboardDisplay";

const v: MetricValues = {
  trainerScore: 140,
  completionOwned: 30,
  completionTotal: 120,
  completionPct: 0.25,
  shinySpeciesCount: 7,
  rarityScore: 40,
};

describe("LEADERBOARD_TABS", () => {
  it("has a labeled tab for every metric, in metric order, score first", () => {
    expect(LEADERBOARD_TABS.map((t) => t.metric)).toEqual([...LEADERBOARD_METRICS]);
    expect(LEADERBOARD_TABS[0].metric).toBe("score");
    for (const t of LEADERBOARD_TABS) expect(t.label.length).toBeGreaterThan(0);
  });
});

describe("parseLeaderboardMetric", () => {
  it("passes known metrics through and defaults everything else", () => {
    expect(parseLeaderboardMetric("shiny")).toBe("shiny");
    expect(parseLeaderboardMetric(null)).toBe(DEFAULT_METRIC);
    expect(parseLeaderboardMetric("nope")).toBe(DEFAULT_METRIC);
  });
});

describe("formatMetricValue", () => {
  it("formats each metric for display", () => {
    expect(formatMetricValue(v, "score")).toBe("140 pts");
    expect(formatMetricValue(v, "completion")).toBe("30 (25%)");
    expect(formatMetricValue(v, "shiny")).toBe("7");
    expect(formatMetricValue(v, "rarity")).toBe("40");
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/react-app/leaderboardDisplay.test.ts`
Expected: FAIL — `LEADERBOARD_TABS`/`formatMetricValue` not exported.

- [ ] **Step 3: Append the tabs + formatting to `src/react-app/leaderboard/leaderboardDisplay.ts`**

Append below the existing (J2) type + constants — do NOT remove them:

```ts
export type LeaderboardTab = { metric: LeaderboardMetric; label: string };

/** Metric switcher tabs, in metric order (Trainer Score first). */
export const LEADERBOARD_TABS: readonly LeaderboardTab[] = [
	{ metric: "score", label: "Trainer Score" },
	{ metric: "completion", label: "Completion" },
	{ metric: "shiny", label: "Shiny" },
	{ metric: "rarity", label: "Rarity" },
];

/** Coerces a raw string to a known metric, defaulting unknown/missing to Trainer Score. */
export function parseLeaderboardMetric(raw: string | null | undefined): LeaderboardMetric {
	return LEADERBOARD_METRICS.includes(raw as LeaderboardMetric) ? (raw as LeaderboardMetric) : DEFAULT_METRIC;
}

/** The subset of a leaderboard row `formatMetricValue` reads (a leaderboard entry satisfies this structurally). */
export type MetricValues = {
	trainerScore: number;
	completionOwned: number;
	completionTotal: number;
	completionPct: number;
	shinySpeciesCount: number;
	rarityScore: number;
};

/** The primary display string for a row under the chosen metric. */
export function formatMetricValue(v: MetricValues, metric: LeaderboardMetric): string {
	switch (metric) {
		case "completion":
			return `${v.completionOwned} (${Math.round(v.completionPct * 100)}%)`;
		case "shiny":
			return `${v.shinySpeciesCount}`;
		case "rarity":
			return `${v.rarityScore}`;
		case "score":
		default:
			return `${v.trainerScore} pts`;
	}
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run tests/react-app/leaderboardDisplay.test.ts`
Expected: PASS.

- [ ] **Step 5: Write the failing routes test**

Append to `tests/react-app/routes.test.ts` (add `PATHS` and `leaderboardPath` to the existing import from `../../src/react-app/routes` if not already present):

```ts
describe("leaderboard path", () => {
	it("exposes PATHS.leaderboard", () => {
		expect(PATHS.leaderboard).toBe("/leaderboard");
	});

	it("leaderboardPath() returns the leaderboard route", () => {
		expect(leaderboardPath()).toBe("/leaderboard");
	});
});
```

- [ ] **Step 6: Run to verify it fails**

Run: `npx vitest run tests/react-app/routes.test.ts`
Expected: FAIL — `PATHS.leaderboard` undefined / `leaderboardPath` not exported.

- [ ] **Step 7: Add the path + helper to `src/react-app/routes.ts`**

Add `leaderboard` to `PATHS` (after `settings`):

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
	leaderboard: "/leaderboard",
} as const;
```

Add the helper alongside `versusPath` (leaderboard is a public top-level route, NOT an `AccountView`):

```ts
/** Public leaderboard path. */
export function leaderboardPath(): string {
	return PATHS.leaderboard;
}
```

- [ ] **Step 8: Run to verify it passes**

Run: `npx vitest run tests/react-app/routes.test.ts`
Expected: PASS.

- [ ] **Step 9: Register the top-level ungated route in `src/react-app/App.tsx`**

Add the import alongside the other page imports:

```ts
import { Leaderboard } from "./pages/Leaderboard";
```

Add the route as a top-level sibling of `/u/:handle` and `/versus/:a/:b` (BEFORE the `AppLayout` route), so it is ungated:

```tsx
			<Route path="/u/:handle" element={<PublicProfile />} />
			<Route path="/versus/:a/:b" element={<Versus />} />
			<Route path="/leaderboard" element={<Leaderboard />} />
			<Route element={<AppLayout />}>
```

- [ ] **Step 10: Add Home nav entries in `src/react-app/pages/Home.tsx`**

`Home.tsx` already imports `Link` from `react-router-dom` and `PATHS` is available via `../routes` (it already imports `publicProfilePath, versusPath` from there — add `PATHS` to that import):

```ts
import { PATHS, publicProfilePath, versusPath } from "../routes";
```

In the SIGNED-IN `hero__actions` cluster, add a Leaderboard link after the "Progress" button:

```tsx
							<button type="button" className="button" onClick={() => onNavigate("progress")}>
								Progress
							</button>
							<Link className="button" to={PATHS.leaderboard}>
								Leaderboard
							</Link>
```

In the SIGNED-OUT `hero__actions` cluster (it's a public page — logged-out visitors can browse it), add a Leaderboard link after the "Sign in" button:

```tsx
								<button type="button" className="button" onClick={() => setSignInOpen(true)}>
									Sign in
								</button>
								<Link className="button" to={PATHS.leaderboard}>
									Leaderboard
								</Link>
```

- [ ] **Step 11: Verify + commit** (run WITH Task J4's page present, or the placeholder from the NOTE above)

Run: `npx tsc -b && npm run build && npx vitest run tests/react-app/leaderboardDisplay.test.ts tests/react-app/routes.test.ts`
Expected: clean typecheck, successful build, green tests.

```bash
git add src/react-app/leaderboard/leaderboardDisplay.ts tests/react-app/leaderboardDisplay.test.ts src/react-app/routes.ts tests/react-app/routes.test.ts src/react-app/App.tsx src/react-app/pages/Home.tsx
git commit -m "feat(flex-J): leaderboard display helpers + /leaderboard route wiring + Home nav entries"
```

---

### Task J4: The `Leaderboard` page — public header, metric tabs, ranked rows, own-row highlight + CSS

**Files:**
- Create: `src/react-app/pages/Leaderboard.tsx` (the page; overwrites any J3 placeholder)
- Modify: `src/react-app/styles.css` (append the `.leaderboard-*` block)

**Interfaces:**
- Consumes: `useAuth` (`../auth/AuthProvider`); `fetchLeaderboard`, `type LeaderboardEntryDto`, `type LeaderboardResponse` (`../api`); `LEADERBOARD_TABS`, `DEFAULT_METRIC`, `formatMetricValue`, `type LeaderboardMetric` (`../leaderboard/leaderboardDisplay`); `Avatar` (`../components/Avatar`); `RankBadge` (`../components/RankBadge`); `ThemeToggle` (`../components/ThemeToggle`); `PATHS`, `publicProfilePath` (`../routes`); `Link` (`react-router-dom`).
- Produces: `export function Leaderboard()` — the top-level ungated page registered in Task J3.

- [ ] **Step 1: Implement `src/react-app/pages/Leaderboard.tsx`** (write the file in full — overwrites any placeholder)

```tsx
// src/react-app/pages/Leaderboard.tsx
//
// Public leaderboard at /leaderboard (Flex Phase J). Ungated +
// unauthenticated: registered outside AppLayout, fetched via the public
// GET /api/leaderboard endpoint, which ranks ONLY public trainers and never
// returns email or private data. Its own minimal header (wordmark link home +
// theme toggle) — deliberately NO AccountMenu, matching PublicProfile. A metric
// switcher re-ranks by refetching. If the viewer is signed in, their own row is
// highlighted. All ranking/formatting lives in the DOM-free
// leaderboard/leaderboardDisplay.ts + the server; this page is presentation.

import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../auth/AuthProvider";
import { fetchLeaderboard, type LeaderboardEntryDto, type LeaderboardResponse } from "../api";
import { Avatar } from "../components/Avatar";
import { RankBadge } from "../components/RankBadge";
import { ThemeToggle } from "../components/ThemeToggle";
import { PATHS, publicProfilePath } from "../routes";
import {
	LEADERBOARD_TABS,
	DEFAULT_METRIC,
	formatMetricValue,
	type LeaderboardMetric,
} from "../leaderboard/leaderboardDisplay";

type LoadState =
	| { status: "loading" }
	| { status: "error" }
	| { status: "ok"; data: LeaderboardResponse };

function PublicHeader() {
	return (
		<header className="toolbar public-profile__bar">
			<div className="toolbar__inner container">
				<Link className="wordmark" to={PATHS.home}>
					PokeDexFlex
				</Link>
				<div className="toolbar__controls">
					<ThemeToggle />
				</div>
			</div>
		</header>
	);
}

export function Leaderboard() {
	const { user } = useAuth();
	const [metric, setMetric] = useState<LeaderboardMetric>(DEFAULT_METRIC);
	const [state, setState] = useState<LoadState>({ status: "loading" });

	useEffect(() => {
		let cancelled = false;
		setState({ status: "loading" });
		fetchLeaderboard(metric)
			.then((data) => {
				if (!cancelled) setState({ status: "ok", data });
			})
			.catch(() => {
				if (!cancelled) setState({ status: "error" });
			});
		return () => {
			cancelled = true;
		};
	}, [metric]);

	return (
		<div className="app">
			<PublicHeader />
			<div className="container page">
				<h1 className="hero__title hero__title--slim">Leaderboard</h1>
				<p className="state__hint leaderboard__intro">
					The top public trainers, ranked. Set a public handle in Settings to appear here.
				</p>

				<nav className="leaderboard-tabs" role="tablist" aria-label="Rank by">
					{LEADERBOARD_TABS.map((t) => (
						<button
							key={t.metric}
							type="button"
							role="tab"
							aria-selected={metric === t.metric}
							className="leaderboard-tab"
							onClick={() => setMetric(t.metric)}
						>
							{t.label}
						</button>
					))}
				</nav>

				{state.status === "loading" && <p className="state__title">Loading…</p>}

				{state.status === "error" && (
					<div className="state">
						<p className="state__title">Couldn't load the leaderboard</p>
						<p className="state__hint">Please try again in a moment.</p>
					</div>
				)}

				{state.status === "ok" && state.data.entries.length === 0 && (
					<div className="state">
						<p className="state__title">No trainers yet</p>
						<p className="state__hint">
							Be the first — set a public handle in Settings. <Link to={PATHS.home}>Back home</Link>
						</p>
					</div>
				)}

				{state.status === "ok" && state.data.entries.length > 0 && (
					<LeaderboardTable data={state.data} metric={metric} youId={user?.id ?? null} />
				)}
			</div>
		</div>
	);
}

function LeaderboardTable({
	data,
	metric,
	youId,
}: {
	data: LeaderboardResponse;
	metric: LeaderboardMetric;
	youId: string | null;
}) {
	return (
		<>
			<p className="leaderboard__count">
				Top {Math.min(data.entries.length, data.limit)} of {data.total.toLocaleString()} public trainers
			</p>
			<div className="leaderboard__scroll">
				<ol className="leaderboard-list">
					{data.entries.map((entry) => (
						<Row key={entry.userId} entry={entry} metric={metric} isYou={entry.userId === youId} />
					))}
				</ol>
			</div>
			<p className="state__hint leaderboard__note">
				Trainer Score and Rarity reflect each trainer's last visit to their Ribbons page; Completion and
				Shiny are live.
			</p>
		</>
	);
}

function Row({
	entry,
	metric,
	isYou,
}: {
	entry: LeaderboardEntryDto;
	metric: LeaderboardMetric;
	isYou: boolean;
}) {
	return (
		<li className={`leaderboard-row${isYou ? " leaderboard-row--you" : ""}`}>
			<span className="leaderboard-row__pos">{entry.position}</span>
			<Avatar userId={entry.userId} displayName={entry.displayName} hasAvatar={entry.hasAvatar} size="sm" />
			<span className="leaderboard-row__id">
				<Link className="leaderboard-row__name" to={publicProfilePath(entry.handle)}>
					{entry.displayName ?? `@${entry.handle}`}
				</Link>
				<span className="leaderboard-row__handle">@{entry.handle}</span>
			</span>
			<span className="leaderboard-row__rank">
				<RankBadge trainerScore={entry.trainerScore} rank={entry.rank} size="sm" />
			</span>
			<span className="leaderboard-row__value">{formatMetricValue(entry, metric)}</span>
		</li>
	);
}
```

- [ ] **Step 2: Append the Leaderboard CSS to `src/react-app/styles.css`**

Add at the end of `src/react-app/styles.css`:

```css
/* ---------- Leaderboard (Flex Phase J) ---------- */

.leaderboard__intro {
	margin-top: -0.25rem;
}

.leaderboard-tabs {
	display: flex;
	flex-wrap: wrap;
	gap: 0.4rem;
	margin: 1rem 0 1.25rem;
}
.leaderboard-tab {
	appearance: none;
	border: 1px solid var(--hairline);
	background: var(--surface);
	color: var(--muted);
	border-radius: 999px;
	padding: 0.4rem 0.9rem;
	font-size: 0.85rem;
	font-weight: 600;
	cursor: pointer;
}
.leaderboard-tab[aria-selected="true"] {
	color: #fff;
	border-color: transparent;
	background: var(--brand-grad);
}

.leaderboard__count {
	font-size: 0.85rem;
	color: var(--muted);
	margin-bottom: 0.5rem;
}

.leaderboard__scroll {
	overflow-x: auto;
}

.leaderboard-list {
	list-style: none;
	margin: 0;
	padding: 0;
	display: flex;
	flex-direction: column;
	gap: 0.4rem;
	min-width: 320px;
}

.leaderboard-row {
	display: grid;
	grid-template-columns: 2.25rem auto 1fr auto auto;
	align-items: center;
	gap: 0.75rem;
	padding: 0.55rem 0.75rem;
	background: var(--surface);
	border: 1px solid var(--hairline);
	border-radius: 12px;
}
.leaderboard-row--you {
	border-color: transparent;
	box-shadow: 0 0 0 2px #2f6fb0;
}
.leaderboard-row__pos {
	font-weight: 800;
	font-variant-numeric: tabular-nums;
	text-align: right;
	color: var(--muted);
}
.leaderboard-row__id {
	display: flex;
	flex-direction: column;
	min-width: 0;
}
.leaderboard-row__name {
	font-weight: 700;
	color: var(--ink);
	text-decoration: none;
	white-space: nowrap;
	overflow: hidden;
	text-overflow: ellipsis;
}
.leaderboard-row__name:hover {
	text-decoration: underline;
}
.leaderboard-row__handle {
	font-size: 0.75rem;
	color: var(--muted);
}
.leaderboard-row__value {
	font-weight: 800;
	font-variant-numeric: tabular-nums;
	text-align: right;
	white-space: nowrap;
}

.leaderboard__note {
	margin-top: 1rem;
	font-size: 0.75rem;
}
```

> The CSS custom properties used here are the repo's actual tokens (confirmed in `styles.css`): `--surface`, `--hairline`, `--ink`, `--muted`, `--brand-grad`. Do NOT introduce `--border`/`--text`/`--text-muted` — they don't exist in this codebase.

- [ ] **Step 3: Verify (build gate + full suite)**

Run: `npx tsc -b && npm run build && npx vitest run`
Expected: clean typecheck, successful build, ALL tests green (existing suite + `leaderboard-ranking`, `leaderboard`, `leaderboardDisplay`, and the appended `routes` cases).

- [ ] **Step 4: Commit**

```bash
git add src/react-app/pages/Leaderboard.tsx src/react-app/styles.css
git commit -m "feat(flex-J): Leaderboard page — public header, metric tabs, ranked rows, own-row highlight"
```

---

## Self-Review

**1. Spec coverage:**
- Public leaderboard of PUBLIC trainers only (`isPublic = 1 AND handle NOT NULL`) → J2 route `where(and(eq(isPublic,1), isNotNull(handle)))`; test asserts private + handle-less both excluded.
- Public unauthenticated read endpoint → J2 route has no `requireUser`; test reads it with no cookie.
- Top-level ungated `/leaderboard` route with the minimal public header (wordmark + ThemeToggle, no AccountMenu) → J3 registers it as a sibling of `/u` and `/versus`; J4's `PublicHeader` mirrors `PublicProfile`.
- Row exposes only rank position, userId, handle, displayName, hasAvatar, metric value(s) + rank label; never email → J2 whitelist + email-substring / no-`email`-property assertions.
- Primary metric Trainer Score + Completion + Shiny + Rarity, switchable, ties broken by trainerScore then userId → J1 `metricValue`/`rankLeaderboard`; J2 returns all four per row; J3 `LEADERBOARD_TABS`; J4 tabs.
- Efficiency: aggregate queries, no per-user recompute → J2 uses one `user_ribbons` scan + two `GROUP BY` aggregates + one `computeRibbons(EMPTY_SUMMARY)` for the category map; `buildCollectionSummary`/per-user `computeRibbons` never called.
- Points derivable (not stored per row) → confirmed against schema: `user_ribbons` has only `ribbon_id`; points come from `pointsForRibbon({id, category})` via the one-time `ribbonId → category` map. Documented in Global Constraints + route doc-comment.
- Completion/Shiny as single grouped queries → J2 steps 4–5.
- Rarity included (not deferred) → J2 same `user_ribbons` pass, filtered by `RARITY_FLEX_CATEGORIES`.
- Cap at top-N, no silent truncation → `LEADERBOARD_LIMIT = 100`; response returns `limit` + `total`; page shows "Top N of TOTAL".
- Consistency + staleness caveat → documented in Global Constraints, the route doc-comment, and a page footnote; Completion/Shiny explicitly live/consistent.
- Own-row highlight if signed in → J4 `entry.userId === user?.id` → `.leaderboard-row--you`.
- Nav entry → J3 adds Leaderboard links to both Home hero clusters.
- No new tables/migrations; additive; no new deps → honored throughout.

**2. Placeholder scan:** No "TBD"/"handle edge cases"/"similar to Task N" — every code step shows complete code. The one intentional cross-task dependency (J3 imports the J4 page) is called out with an explicit placeholder-file mitigation and the build gate deferred to when both are present. The J2→J3 `leaderboardDisplay.ts` split (J2 creates the type-owning stub, J3 appends) is called out so neither task overwrites the other.

**3. Type consistency:** The worker `LeaderboardCandidate`/`LeaderboardEntry` (J1) match the row assembled in J2 and the client `LeaderboardEntryDto` (J2) field-for-field, including `value` and `completionPct` (0..1). `LeaderboardMetric` has one client source of truth (`leaderboardDisplay.ts`, imported as a type by `api.ts`) and an intentional identical worker copy in `ranking.ts` (worker cannot import from `react-app`) — noted in Global Constraints. `formatMetricValue`'s `MetricValues` is structurally satisfied by `LeaderboardEntryDto`, so J4 passes an `entry` directly. `parseMetric` (worker) and `parseLeaderboardMetric` (client) apply the same fallback rule. `metricValue`'s completion branch returns `completionOwned`, matching the client `value`/format expectations.

**Efficiency approach chosen (per metric):**
- **Trainer Score (primary):** persisted `user_ribbons`, ONE `SELECT user_id, ribbon_id` scan, points derived per row via `pointsForRibbon` against a single `computeRibbons(EMPTY_SUMMARY, ref)` category map. No per-user recompute.
- **Rarity:** same `user_ribbons` pass, summing points for `RARITY_FLEX_CATEGORIES` categories. INCLUDED (not deferred) — it's free given the Trainer Score pass.
- **Completion:** ONE `COUNT(DISTINCT species_id) GROUP BY user_id` over `specimens`; denominator `ref.species.length`. Live/exact.
- **Shiny:** ONE `COUNT(DISTINCT species_id) WHERE is_shiny = 1 GROUP BY user_id`. Live/exact.
- Total query count is constant (~6) regardless of user count.

**Trainer-Score staleness caveat:** Profile/versus/stats compute Trainer Score LIVE; the leaderboard derives it from `user_ribbons`, which only syncs on a ribbons-page load and is additive-only. So leaderboard `trainerScore`/`rarityScore`/`rank` reflect each trainer's last ribbons-page sync and can lag their live profile score — accepted launch tradeoff vs. the forbidden per-user recompute. Completion + Shiny are live aggregates and carry no such caveat. Documented in Global Constraints, the endpoint doc-comment, and a page footnote.

**Risks / judgment calls (flagged for the controller):**
- **Persisted vs. live Trainer Score** is the central tension. This plan follows the spec's LOCKED efficiency decision (persisted aggregate) and documents the divergence rather than "fixing" it with a per-user recompute. If exact live consistency is later required, the mitigation is a background/queue resync of `user_ribbons` (or a nightly recompute) — out of scope for launch.
- **Zero-activity public trainers are ranked** (score 0, bottom of the board) since the spec's inclusion rule is only `isPublic + handle`. The top-N cap hides them in practice. A minimum-activity filter is a possible follow-up — flag if you'd prefer to exclude 0-score users.
- **Own-row highlight only when the signed-in user is in the returned top-100** (and public with a handle). A signed-in user outside the top-100 gets no highlight; a dedicated "your rank: #N" callout is a noted follow-up.
- **Metric lives in component state, not the URL.** Switching tabs refetches but does not change the URL, so a specific metric view isn't deep-linkable/shareable yet. Adding `?metric=` to the route (via `leaderboardPath(metric?)` + a search param) is a small follow-up — flag if shareable metric links are wanted for launch.
- **`.leaderboard-row--you` highlight** uses a hard-coded `#2f6fb0` (a `--brand-grad` endpoint) for the focus ring since there's no single brand-accent token; if the palette shifts, track it (same pattern H used for the completion ring).
