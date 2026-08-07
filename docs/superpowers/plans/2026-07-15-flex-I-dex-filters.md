# Flex Phase I — Dex Filters, Sort & "Missing Only" Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the Living Dex from a flat scrollable list into a completion tool — filter species by type and by owned/missing, sort by dex number or name, with pagination/"Showing X of Y" totals that stay correct under every filter.

**Architecture:** Two additive changes. (1) `GET /api/species` gains three optional query params — `type` (single slug), `owned` (`owned`|`missing`), `sort` (`dex`|`name`) — that combine with the existing `q`/`gen`/`limit`/`offset`. Type is matched in SQL via `LIKE` on the JSON `types` text column (`%"fire"%`), owned/missing via an `EXISTS`/`NOT EXISTS` correlated subquery over the caller's `specimens` (only when signed in), and sort via `ORDER BY`. All three go into the SAME `WHERE`/`ORDER BY` shared by the page query and the `count()` query, so `total` reflects the filtered set and infinite scroll stays correct. (2) A DOM-free pure module `src/react-app/species/speciesFilters.ts` owns query-string serialization + an "any-filters-active?" predicate (unit-tested); `fetchSpecies` delegates to it; `SpeciesCatalog` grows a filter bar (type icon-chips reusing `TypeIcon`, an owned/missing/all segmented control gated on auth, a sort `<select>`, a Clear button) whose state resets pagination to page 0 exactly like the existing `q`/`gen` reset effect. No new tables, no migration, no new deps.

**Tech Stack:** Cloudflare Workers + Hono + Drizzle (D1) — unchanged bindings; Vitest (`@cloudflare/vitest-pool-workers`) for the route test + the pure client-logic test. React 19 + Vite + TS for the client. No React component-test harness — the page is verified by `npx tsc -b` + `npm run build`; all extractable logic lives in the DOM-free `speciesFilters.ts` with real tests.

## Global Constraints

- **Verify of record, every task:** `npx tsc -b && npm run build && npx vitest run <relevant test files>`. The final task (I2) additionally runs the full `npx vitest run`.
- **No new DB tables or migrations — query-only.** Phase I reads existing tables (`species`, `forms`, `specimens`) only. The highest existing migration is `0010`; this phase adds none.
- **Additive only.** `GET /api/species` keeps every existing param and every existing response field (`items` with `owned`/`rarity`/`forms`, `total`). `api.ts` keeps `fetchSpecies`'s existing call sites working (its param object is widened, not narrowed). No new dependencies.
- **`total` MUST reflect the filtered set.** The type/owned filters are applied in SQL inside the shared `WHERE`, so the `count()` query and the page query see identical filters — never filter in-memory after the page query (that would desync `total` from `items` and break "Showing X of Y" + infinite scroll).
- **Owned filter requires auth; signed-out ignores it.** The `owned`/`missing` filter is only applied when a user is signed in (via `getCurrentUser`). A signed-out request that carries `owned=owned|missing` is treated as "all" (the client hides the toggle when signed out; the worker ignores it defensively). Signed-out `owned` on every row stays `false`, unchanged.
- **Type filtering on the JSON column** uses `LIKE species.types '%"<slug>"%'` (quoted slug). Imprecise in general, but SAFE here: the 18 canonical type tokens are mutually non-substring and stored lowercase-quoted in the JSON array, so `%"fire"%` cannot partial-match another type. Incoming `type` is lowercased.
- **The species route's `owned` boolean must stay correct under filtering.** Do NOT break the per-row `owned` flag: it is still computed from the caller's owned-species set (empty when signed out) and applied in the row mapper exactly as before.
- **Pure, unit-tested logic module.** All query-string/param logic lives in DOM-free `src/react-app/species/speciesFilters.ts` (no `fetch`, no DOM, no React). It reuses `TYPE_ORDER` from `src/react-app/versus/versusDisplay.ts` rather than redefining the type list.
- **BUILD-GATE split (respect it).** Root `tsc -b` compiles `tests/tsconfig.json` (Workers-only, excludes `react-app`) and `tests/tsconfig.react.json` (DOM-libbed, `react-app` only). A `tests/worker/**` test imports only worker/db code; a `tests/react-app/**` pure test imports only DOM-free modules under `src/react-app/**` (like `speciesFilters.ts`), never a component. (react-app tests MAY import `api.ts` types — the old gotcha is resolved — but this plan's pure test needs only `speciesFilters.ts`.)
- **No component-test harness.** `SpeciesCatalog` is verified by `npx tsc -b` + `npm run build`. Do NOT start a dev server; visual verification is a separate, out-of-band step. Reuse existing components/tokens (`TypeIcon`, `typeColor`, `.select`, `.button`, `.chip`, `--surface`/`--ink`/`--muted`/`--hairline`/`--radius-control`) — keep it consistent with the existing catalog, not a new design system; responsive; light + dark.
- **Worker test D1 state accumulates across `it()` blocks** (reset only between files). Use UNIQUE species ids and a UNIQUE email per case, and the real magic-link `signIn` helper (mirrored from `tests/worker/versus.test.ts`) for the authed owned/missing case. Assert filtered results exactly (specific ids present/absent, per-row `owned`); assert totals as exact deltas against a just-measured unfiltered total or as `>=` bounds — never assert an absolute reference total across cases.
- **Scope: the dex only.** Phase I filters/sorts the species catalog (`GET /api/species` + `SpeciesCatalog`). The collection view (`GET /api/collection` + `MyCollection`) is explicitly OUT of scope — see the Self-Review judgment call — because owned/missing is meaningless there and type filtering needs a join. Multi-type filtering, saved filter presets, and URL-persisted filter state are also out of scope.

---

### Task I1: `GET /api/species` gains `type` / `owned` / `sort` (SQL-side, `total` stays correct) + route tests

**Files:**
- Modify: `src/worker/routes/species.ts` (refactor the `ownedSpeciesIds` helper to take a user; add `type`/`owned`/`sort` to the list route)
- Test: `tests/worker/species.test.ts` (append auth helpers + new describe blocks)

**Interfaces:**
- Produces: `GET /api/species` now accepts, in addition to `q`/`gen`/`limit`/`offset`:
  - `type` — a single lowercase type slug (e.g. `fire`); returns only species whose `types` JSON array includes it.
  - `owned` — `"owned"` | `"missing"` (any other value, or absent, means "all"); applied only when signed in.
  - `sort` — `"name"` (alphabetical by `species.name`) | anything else / absent (default: `"dex"`, by `species.id` ascending).
  Response shape is unchanged: `{ items: SpeciesDto[]; total: number }`, `total` reflecting the FILTERED count.
- Consumes: `getCurrentUser` (`../auth/current-user`), the `species`/`forms`/`specimens` tables, `getRarityMap`, and drizzle's `like`/`and`/`eq`/`count`/`inArray`/`asc`/`exists`/`notExists`.
- Internal contract change: `ownedSpeciesIds` becomes `ownedSpeciesIds(db, user)` (was `(c, db)`); both list and detail routes now call `getCurrentUser(c)` once and pass the result.

- [ ] **Step 1: Write the failing route tests**

Append to `tests/worker/species.test.ts`. First widen the existing imports at the TOP of the file so the new cases can seed specimens and look up a user:

```ts
import { eq } from "drizzle-orm";
import { specimens, users } from "../../src/db/schema";
```

(The file already imports `env`/`createExecutionContext`/`waitOnExecutionContext`, `worker`, `getDb`, and `{ species, forms }`. Add `specimens`, `users`, and `eq` to those.)

Then add cookie-capable helpers just below the existing `const call = …` definition (leave the existing `call` untouched — the current tests use it):

```ts
const callWith = async (path: string, init?: RequestInit, cookie?: string) => {
  const ctx = createExecutionContext();
  const headers = new Headers(init?.headers);
  if (cookie) headers.set("Cookie", cookie);
  const res = await worker.fetch(new Request(`http://x${path}`, { ...init, headers }), env, ctx);
  await waitOnExecutionContext(ctx);
  return res;
};
const postJson = (path: string, body: unknown, cookie?: string) =>
  callWith(
    path,
    { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) },
    cookie,
  );
const signIn = async (email: string): Promise<string> => {
  const r1 = await postJson("/api/auth/request-link", { email });
  const { devLink } = (await r1.json()) as any;
  const path = new URL(devLink).pathname + new URL(devLink).search;
  const verify = await callWith(path, { redirect: "manual" } as any);
  return verify.headers.get("set-cookie")!.split(";")[0];
};
```

Then append these describe blocks at the END of the file:

```ts
describe("GET /api/species — type filter", () => {
  it("returns only species whose JSON types include the slug (charizard is fire, bulbasaur is not)", async () => {
    const res = await call("/api/species?type=fire&limit=200");
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    // Every returned species is a fire type…
    for (const item of body.items) expect(item.types).toContain("fire");
    const ids = body.items.map((i: any) => i.id);
    expect(ids).toContain(6); // charizard (fire/flying), seeded in beforeAll
    expect(ids).not.toContain(1); // bulbasaur (grass/poison)
    // total reflects the filtered set (page query + count query share the WHERE).
    expect(body.total).toBe(body.items.length);
  });
});

describe("GET /api/species — sort", () => {
  it("defaults to dex order (id ascending)", async () => {
    const res = await call("/api/species?limit=200");
    const body = (await res.json()) as any;
    const ids = body.items.map((i: any) => i.id);
    expect([...ids].sort((a: number, b: number) => a - b)).toEqual(ids);
  });

  it("sort=name orders alphabetically by name", async () => {
    const res = await call("/api/species?sort=name&limit=200");
    const body = (await res.json()) as any;
    const names = body.items.map((i: any) => i.name);
    expect([...names].sort()).toEqual(names);
  });
});

describe("GET /api/species — owned / missing filter", () => {
  it("filters to owned when signed in, to missing otherwise, keeps total correct, and ignores the filter when signed out", async () => {
    const db = getDb(env.DB);
    // Unique species for this case (D1 state accumulates across it() blocks).
    await db.insert(species).values([
      { id: 9101, name: "filter-fire", generation: 3, types: JSON.stringify(["fire"]), homeId: 9101 },
      { id: 9102, name: "filter-water", generation: 3, types: JSON.stringify(["water"]), homeId: 9102 },
    ]);
    const email = "dexfilter-owned@x.com";
    const cookie = await signIn(email);
    const [u] = await db.select().from(users).where(eq(users.email, email));
    const now = Date.now();
    // This user owns exactly ONE species (9101).
    await db.insert(specimens).values({
      id: "df-s1",
      userId: u.id,
      speciesId: 9101,
      source: "manual",
      createdAt: now,
      updatedAt: now,
    });

    // Baseline unfiltered total, so we can assert the missing delta exactly.
    const baseRes = await call("/api/species?limit=1");
    const baseTotal = ((await baseRes.json()) as any).total as number;

    // owned=owned → exactly the one owned species.
    const ownedRes = await callWith("/api/species?owned=owned&limit=200", undefined, cookie);
    const ownedBody = (await ownedRes.json()) as any;
    expect(ownedBody.total).toBe(1);
    expect(ownedBody.items).toHaveLength(1);
    expect(ownedBody.items[0].id).toBe(9101);
    expect(ownedBody.items[0].owned).toBe(true);

    // owned=missing → everything EXCEPT the one owned species.
    const missingRes = await callWith("/api/species?owned=missing&limit=200", undefined, cookie);
    const missingBody = (await missingRes.json()) as any;
    expect(missingBody.total).toBe(baseTotal - 1);
    const missingIds = missingBody.items.map((i: any) => i.id);
    expect(missingIds).not.toContain(9101);
    expect(missingIds).toContain(9102);

    // Signed OUT + owned=owned → filter ignored (treated as "all"); the missing
    // species 9102 still comes back (an empty-owned-set filter would drop it).
    const outRes = await call("/api/species?owned=owned&q=filter-water&limit=200");
    const outBody = (await outRes.json()) as any;
    const outIds = outBody.items.map((i: any) => i.id);
    expect(outIds).toContain(9102);
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/worker/species.test.ts`
Expected: the type/sort/owned cases FAIL (the params are ignored today — `type`/`owned` don't filter, so `total !== items.length` for the type case, bulbasaur isn't excluded, and the owned totals are wrong). The three pre-existing cases still pass.

- [ ] **Step 3: Refactor the `ownedSpeciesIds` helper to take a user**

In `src/worker/routes/species.ts`, REPLACE the existing helper (lines ~19–28):

```ts
/** Fetches the current user's owned species-id set, once per request. Empty set for logged-out users. */
const ownedSpeciesIds = async (c: any, db: ReturnType<typeof getDb>): Promise<Set<number>> => {
  const user = await getCurrentUser(c);
  if (!user) return new Set();
  const rows = await db
    .selectDistinct({ speciesId: specimens.speciesId })
    .from(specimens)
    .where(eq(specimens.userId, user.id));
  return new Set(rows.map((r) => r.speciesId));
};
```

with (the caller now resolves the user, so the helper is pure-ish and reusable alongside the owned/missing subquery):

```ts
/** The given user's owned species-id set. Empty for a logged-out (null) user. */
const ownedSpeciesIds = async (
  db: ReturnType<typeof getDb>,
  user: { id: string } | null,
): Promise<Set<number>> => {
  if (!user) return new Set();
  const rows = await db
    .selectDistinct({ speciesId: specimens.speciesId })
    .from(specimens)
    .where(eq(specimens.userId, user.id));
  return new Set(rows.map((r) => r.speciesId));
};
```

- [ ] **Step 4: Add the drizzle imports**

At the top of `src/worker/routes/species.ts`, extend the existing drizzle import to add `asc`, `exists`, `notExists`:

```ts
import { eq, like, and, count, inArray, asc, exists, notExists } from "drizzle-orm";
```

- [ ] **Step 5: Add `type` / `owned` / `sort` to the list route**

REPLACE the whole list handler body (`speciesRoutes.get("/species", …)`, lines ~30–48) with:

```ts
speciesRoutes.get("/species", async (c) => {
  const db = getDb(c.env.DB);
  const q = c.req.query("q");
  const gen = c.req.query("gen");
  const type = c.req.query("type");
  const ownedFilter = c.req.query("owned"); // "owned" | "missing" | (else = all)
  const sort = c.req.query("sort"); // "name" | (else = "dex", id asc)
  const limit = Math.min(Number(c.req.query("limit") ?? 60), 200);
  const offset = Number(c.req.query("offset") ?? 0);

  // Resolve the caller once: needed both for the per-row `owned` flag and for
  // the owned/missing filter's correlated subquery.
  const user = await getCurrentUser(c);

  const conds = [];
  if (q) conds.push(like(species.name, `%${q.toLowerCase()}%`));
  if (gen) conds.push(eq(species.generation, Number(gen)));
  // `types` is a JSON text array like ["fire","flying"]. Match the QUOTED slug
  // so a type can't partial-match another; the 18 type tokens are mutually
  // non-substring, so this LIKE is exact enough. Part of the shared WHERE, so
  // `total` (the count query below) stays consistent with the page.
  if (type) conds.push(like(species.types, `%"${type.toLowerCase()}"%`));
  // owned/missing only when signed in; a signed-out request is treated as "all".
  if (user && (ownedFilter === "owned" || ownedFilter === "missing")) {
    const ownedSub = db
      .select({ id: specimens.id })
      .from(specimens)
      .where(and(eq(specimens.userId, user.id), eq(specimens.speciesId, species.id)));
    conds.push(ownedFilter === "owned" ? exists(ownedSub) : notExists(ownedSub));
  }
  const where = conds.length ? and(...conds) : undefined;

  const orderBy = sort === "name" ? asc(species.name) : asc(species.id);
  const rows = await db.select().from(species).where(where).orderBy(orderBy).limit(limit).offset(offset);
  const [{ value: total }] = await db.select({ value: count() }).from(species).where(where);
  const ids = rows.map((r) => r.id);
  const allForms = ids.length ? await db.select().from(forms).where(inArray(forms.speciesId, ids)) : [];
  const owned = await ownedSpeciesIds(db, user);
  const rarityMap = await getRarityMap(db);
  const items = rows.map((s) =>
    shape(s, allForms.filter((f) => f.speciesId === s.id), owned.has(s.id), rarityMap.get(s.id) ?? "common"),
  );
  return c.json({ items, total });
});
```

- [ ] **Step 6: Update the detail route to the new helper signature**

In `speciesRoutes.get("/species/:id", …)`, REPLACE:

```ts
  const owned = await ownedSpeciesIds(c, db);
```

with:

```ts
  const user = await getCurrentUser(c);
  const owned = await ownedSpeciesIds(db, user);
```

- [ ] **Step 7: Run to verify it passes**

Run: `npx vitest run tests/worker/species.test.ts`
Expected: PASS — all pre-existing cases plus the new type/sort/owned cases.

- [ ] **Step 8: Verify + commit**

Run: `npx tsc -b && npm run build && npx vitest run tests/worker/species.test.ts`
Expected: clean typecheck, successful build, all green.

```bash
git add src/worker/routes/species.ts tests/worker/species.test.ts
git commit -m "feat(flex-I): GET /api/species type/owned/sort filters (SQL-side, total stays correct)"
```

---

### Task I2: Client — pure `speciesFilters.ts` + `fetchSpecies` params + `SpeciesCatalog` filter bar (type chips, owned toggle, sort, clear) + CSS

**Files:**
- Create: `src/react-app/species/speciesFilters.ts` (pure — query-string builder + active-filter predicate; re-exports `TYPE_ORDER`)
- Test: `tests/react-app/speciesFilters.test.ts`
- Modify: `src/react-app/api.ts` (widen `fetchSpecies` to `SpeciesQuery`, delegate serialization to `speciesFilters.ts`)
- Modify: `src/react-app/pages/SpeciesCatalog.tsx` (filter-bar UI + state, integrated with infinite scroll)
- Modify: `src/react-app/styles.css` (append the `.dex-filters` block)

**Interfaces:**
- Produces (`species/speciesFilters.ts`):
  - `type OwnedFilter = "all" | "owned" | "missing"`
  - `type SpeciesSort = "dex" | "name"`
  - `type SpeciesQuery = { q?: string; gen?: number; type?: string; owned?: OwnedFilter; sort?: SpeciesSort; limit?: number; offset?: number }`
  - `buildSpeciesQueryString(params: SpeciesQuery): string` — a `URLSearchParams` string that OMITS empty `type`, `owned==="all"`, and `sort==="dex"` (so the URL only carries active filters; `owned` is emitted only for `"owned"`/`"missing"`, `sort` only for `"name"`).
  - `hasActiveDexFilters(f: { type: string; owned: OwnedFilter; sort: SpeciesSort }): boolean`
  - re-export `TYPE_ORDER` (from `../versus/versusDisplay`).
- Consumes: `TYPE_ORDER` (`../versus/versusDisplay`).
- Produces (`api.ts`): `fetchSpecies(params?: SpeciesQuery)` (widened; existing `{q,gen,limit,offset}` calls still compile); re-exports `type { OwnedFilter, SpeciesSort, SpeciesQuery }`.
- Consumes (page): `fetchSpecies`, `type SpeciesDto` (`../api`); `TYPE_ORDER`, `hasActiveDexFilters`, `type OwnedFilter`, `type SpeciesSort` (`../species/speciesFilters`); `TypeIcon` (`../components/TypeIcon`); `typeColor` (`../theme`); `useAuth` (`../auth/AuthProvider`).

- [ ] **Step 1: Write the failing pure tests**

Create `tests/react-app/speciesFilters.test.ts`:

```ts
import { describe, expect, it } from "vitest";
import {
  buildSpeciesQueryString,
  hasActiveDexFilters,
  TYPE_ORDER,
} from "../../src/react-app/species/speciesFilters";

describe("buildSpeciesQueryString", () => {
  it("omits defaults (all / dex) and empty type", () => {
    expect(buildSpeciesQueryString({ owned: "all", sort: "dex" })).toBe("");
    expect(buildSpeciesQueryString({ type: "" })).toBe("");
    expect(buildSpeciesQueryString({})).toBe("");
  });

  it("serializes active filters + pagination", () => {
    const p = new URLSearchParams(
      buildSpeciesQueryString({ q: "char", gen: 1, type: "fire", owned: "missing", sort: "name", limit: 60, offset: 120 }),
    );
    expect(p.get("q")).toBe("char");
    expect(p.get("gen")).toBe("1");
    expect(p.get("type")).toBe("fire");
    expect(p.get("owned")).toBe("missing");
    expect(p.get("sort")).toBe("name");
    expect(p.get("limit")).toBe("60");
    expect(p.get("offset")).toBe("120");
  });

  it("emits owned only for owned|missing and sort only for name", () => {
    expect(buildSpeciesQueryString({ owned: "owned" })).toBe("owned=owned");
    expect(new URLSearchParams(buildSpeciesQueryString({ sort: "name" })).get("sort")).toBe("name");
    expect(buildSpeciesQueryString({ sort: "dex", owned: "all" })).toBe("");
  });
});

describe("hasActiveDexFilters", () => {
  it("is false only for the default type/owned/sort", () => {
    expect(hasActiveDexFilters({ type: "", owned: "all", sort: "dex" })).toBe(false);
    expect(hasActiveDexFilters({ type: "fire", owned: "all", sort: "dex" })).toBe(true);
    expect(hasActiveDexFilters({ type: "", owned: "missing", sort: "dex" })).toBe(true);
    expect(hasActiveDexFilters({ type: "", owned: "all", sort: "name" })).toBe(true);
  });
});

describe("TYPE_ORDER re-export", () => {
  it("exposes all 18 canonical types", () => {
    expect(TYPE_ORDER).toHaveLength(18);
    expect(TYPE_ORDER).toContain("fire");
  });
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npx vitest run tests/react-app/speciesFilters.test.ts`
Expected: FAIL — module `src/react-app/species/speciesFilters` not found.

- [ ] **Step 3: Implement `src/react-app/species/speciesFilters.ts`**

```ts
// src/react-app/species/speciesFilters.ts
//
// DOM-free filter/sort helpers for the Living Dex (Flex Phase I). Kept free of
// React/DOM/fetch so it's unit-testable the same way versusDisplay.ts /
// statsDisplay.ts are (see the BUILD-GATE split — tests import this, never a
// component). Reuses TYPE_ORDER from versusDisplay.ts rather than redefining
// the 18-type list. `fetchSpecies` (api.ts) delegates its query-string
// building here so the serialization has one tested home.

import { TYPE_ORDER } from "../versus/versusDisplay";

export { TYPE_ORDER };

/** Owned/missing/all catalog filter. Only owned|missing are meaningful server-side. */
export type OwnedFilter = "all" | "owned" | "missing";

/** Catalog sort order. "dex" (id asc) is the server default and never serialized. */
export type SpeciesSort = "dex" | "name";

/** Every param `GET /api/species` understands. `q`/`gen`/`limit`/`offset` are the pre-Phase-I set. */
export type SpeciesQuery = {
	q?: string;
	gen?: number;
	type?: string;
	owned?: OwnedFilter;
	sort?: SpeciesSort;
	limit?: number;
	offset?: number;
};

/**
 * Serializes a species query to a URLSearchParams string, OMITTING inert values
 * so the request URL only carries active filters: empty `type`, `owned==="all"`,
 * and `sort==="dex"` (the server default) are dropped. `owned` is emitted only
 * for "owned"/"missing"; `sort` only for "name".
 */
export function buildSpeciesQueryString(params: SpeciesQuery): string {
	const qs = new URLSearchParams();
	if (params.q) qs.set("q", params.q);
	if (params.gen) qs.set("gen", String(params.gen));
	if (params.type) qs.set("type", params.type);
	if (params.owned === "owned" || params.owned === "missing") qs.set("owned", params.owned);
	if (params.sort === "name") qs.set("sort", params.sort);
	if (params.limit != null) qs.set("limit", String(params.limit));
	if (params.offset != null) qs.set("offset", String(params.offset));
	return qs.toString();
}

/** True when any catalog filter differs from its default — drives the "Clear filters" affordance. */
export function hasActiveDexFilters(f: { type: string; owned: OwnedFilter; sort: SpeciesSort }): boolean {
	return f.type !== "" || f.owned !== "all" || f.sort !== "dex";
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npx vitest run tests/react-app/speciesFilters.test.ts`
Expected: PASS.

- [ ] **Step 5: Widen `fetchSpecies` in `src/react-app/api.ts` to delegate serialization**

At the TOP of `src/react-app/api.ts` (after the opening comment, before `FormDto`), add the import + type re-export:

```ts
import { buildSpeciesQueryString, type SpeciesQuery } from "./species/speciesFilters";

export type { OwnedFilter, SpeciesSort, SpeciesQuery } from "./species/speciesFilters";
```

Then REPLACE the existing `fetchSpecies` (lines ~22–33):

```ts
export async function fetchSpecies(
	params: { q?: string; gen?: number; limit?: number; offset?: number } = {},
): Promise<{ items: SpeciesDto[]; total: number }> {
	const qs = new URLSearchParams();
	if (params.q) qs.set("q", params.q);
	if (params.gen) qs.set("gen", String(params.gen));
	if (params.limit != null) qs.set("limit", String(params.limit));
	if (params.offset != null) qs.set("offset", String(params.offset));
	const res = await fetch(`/api/species?${qs}`);
	if (!res.ok) throw new Error(`species fetch failed: ${res.status}`);
	return res.json() as Promise<{ items: SpeciesDto[]; total: number }>;
}
```

with (the param object is now the widened `SpeciesQuery`; existing `{q,gen,limit,offset}` callers still typecheck):

```ts
export async function fetchSpecies(
	params: SpeciesQuery = {},
): Promise<{ items: SpeciesDto[]; total: number }> {
	const qs = buildSpeciesQueryString(params);
	const res = await fetch(`/api/species?${qs}`);
	if (!res.ok) throw new Error(`species fetch failed: ${res.status}`);
	return res.json() as Promise<{ items: SpeciesDto[]; total: number }>;
}
```

- [ ] **Step 6: Rewrite `src/react-app/pages/SpeciesCatalog.tsx` with the filter bar** (write the file in full — it interleaves the new filter state through the existing pagination effects)

```tsx
// src/react-app/pages/SpeciesCatalog.tsx

import { useCallback, useEffect, useRef, useState } from "react";
import { fetchSpecies, type SpeciesDto } from "../api";
import { useAuth } from "../auth/AuthProvider";
import { PokemonCard } from "../components/PokemonCard";
import { SignInPanel } from "../components/SignInPanel";
import { SpecimenEditor } from "../collection/SpecimenEditor";
import { TypeIcon } from "../components/TypeIcon";
import { typeColor } from "../theme";
import {
	TYPE_ORDER,
	hasActiveDexFilters,
	type OwnedFilter,
	type SpeciesSort,
} from "../species/speciesFilters";

type SpeciesCatalogProps = {
	q: string;
	gen: number | undefined;
};

/** Page size for the living-dex grid. The worker caps a single page at 200. */
const PAGE_SIZE = 60;

export function SpeciesCatalog({ q, gen }: SpeciesCatalogProps) {
	const { user } = useAuth();
	const [items, setItems] = useState<SpeciesDto[]>([]);
	const [total, setTotal] = useState<number | null>(null);
	const [error, setError] = useState<string | null>(null);
	const [loading, setLoading] = useState(true);
	const [loadingMore, setLoadingMore] = useState(false);
	const [refreshKey, setRefreshKey] = useState(0);
	const [signInOpen, setSignInOpen] = useState(false);
	const [addTarget, setAddTarget] = useState<SpeciesDto | null>(null);

	// Catalog-specific filters (species-only, so they live here, not in the TopBar).
	const [type, setType] = useState("");
	const [owned, setOwned] = useState<OwnedFilter>("all");
	const [sort, setSort] = useState<SpeciesSort>("dex");

	const loadingMoreRef = useRef(false);
	const sentinelRef = useRef<HTMLDivElement>(null);

	// The owned/missing filter is only meaningful signed in; never send it signed out.
	const effectiveOwned: OwnedFilter = user ? owned : "all";

	// First page — resets whenever any filter changes (debounced) or a specimen
	// is added (refreshKey). Adding type/owned/sort here is the pagination reset.
	useEffect(() => {
		let cancelled = false;
		const t = setTimeout(() => {
			setLoading(true);
			fetchSpecies({ q, gen, type, owned: effectiveOwned, sort, limit: PAGE_SIZE, offset: 0 })
				.then((r) => {
					if (cancelled) return;
					setItems(r.items);
					setTotal(r.total);
					setError(null);
				})
				.catch((err: unknown) => {
					if (cancelled) return;
					setError(err instanceof Error ? err.message : String(err));
				})
				.finally(() => {
					if (!cancelled) setLoading(false);
				});
		}, 250);
		return () => {
			cancelled = true;
			clearTimeout(t);
		};
	}, [q, gen, type, effectiveOwned, sort, refreshKey]);

	const hasMore = total !== null && items.length < total;

	const loadMore = useCallback(() => {
		if (loadingMoreRef.current || total === null || items.length >= total) return;
		loadingMoreRef.current = true;
		setLoadingMore(true);
		fetchSpecies({ q, gen, type, owned: effectiveOwned, sort, limit: PAGE_SIZE, offset: items.length })
			.then((r) => setItems((prev) => [...prev, ...r.items]))
			.catch(() => {
				/* keep what's loaded; the sentinel stays and can retry on next scroll */
			})
			.finally(() => {
				loadingMoreRef.current = false;
				setLoadingMore(false);
			});
	}, [q, gen, type, effectiveOwned, sort, items.length, total]);

	// Auto-load the next page when the sentinel scrolls into view.
	useEffect(() => {
		if (!hasMore) return;
		const el = sentinelRef.current;
		if (!el) return;
		const io = new IntersectionObserver(
			(entries) => {
				if (entries[0]?.isIntersecting) loadMore();
			},
			{ rootMargin: "600px" },
		);
		io.observe(el);
		return () => io.disconnect();
	}, [hasMore, loadMore]);

	function handleAddClick(species: SpeciesDto) {
		if (!user) {
			setSignInOpen(true);
			return;
		}
		setAddTarget(species);
	}

	const filtersActive = hasActiveDexFilters({ type, owned, sort });
	function clearFilters() {
		setType("");
		setOwned("all");
		setSort("dex");
	}

	return (
		<div className="container page">
			<div className="page__meta">
				<h1 className="page__title">Living Dex</h1>
				{total !== null && !error && (
					<span>
						{items.length < total ? `Showing ${items.length} of ${total}` : `${total} Pokémon`}
					</span>
				)}
			</div>

			<div className="dex-filters" role="group" aria-label="Dex filters">
				<div className="dex-filters__types" role="group" aria-label="Filter by type">
					<button
						type="button"
						className="dex-type-chip"
						aria-pressed={type === ""}
						onClick={() => setType("")}
					>
						All
					</button>
					{TYPE_ORDER.map((t) => (
						<button
							key={t}
							type="button"
							className="dex-type-chip dex-type-chip--icon"
							aria-pressed={type === t}
							aria-label={t}
							title={t}
							onClick={() => setType((cur) => (cur === t ? "" : t))}
						>
							<TypeIcon type={t} color={typeColor(t)} size={20} />
						</button>
					))}
				</div>

				<div className="dex-filters__row">
					{user && (
						<div className="dex-segment" role="group" aria-label="Owned filter">
							{(["all", "owned", "missing"] as const).map((value) => (
								<button
									key={value}
									type="button"
									className="dex-segment__btn"
									aria-pressed={owned === value}
									onClick={() => setOwned(value)}
								>
									{value === "all" ? "All" : value === "owned" ? "Owned" : "Missing"}
								</button>
							))}
						</div>
					)}

					<label className="dex-sort">
						<span className="dex-sort__label">Sort</span>
						<select
							className="select"
							value={sort}
							onChange={(e) => setSort(e.target.value as SpeciesSort)}
							aria-label="Sort species"
						>
							<option value="dex">Dex number</option>
							<option value="name">Name (A–Z)</option>
						</select>
					</label>

					{filtersActive && (
						<button type="button" className="button dex-filters__clear" onClick={clearFilters}>
							Clear filters
						</button>
					)}
				</div>
			</div>

			{error && <p className="error-banner" role="alert">Error: {error}</p>}

			{loading && items.length === 0 && !error && (
				<div className="state">
					<span className="state__title">Loading the dex…</span>
				</div>
			)}

			{!loading && !error && items.length === 0 && (
				<div className="state">
					<span className="state__title">
						{filtersActive ? "No Pokémon match these filters." : "No Pokémon match — try another name."}
					</span>
				</div>
			)}

			{items.length > 0 && (
				<div className="grid">
					{items.map((species) => (
						<PokemonCard key={species.id} species={species} onAdd={() => handleAddClick(species)} />
					))}
				</div>
			)}

			{/* Infinite-scroll sentinel + manual fallback (keyboard/reduced-motion accessible). */}
			{hasMore && (
				<div ref={sentinelRef} className="load-more">
					<button type="button" className="button" onClick={loadMore} disabled={loadingMore}>
						{loadingMore ? "Loading…" : `Load more (${items.length} of ${total})`}
					</button>
				</div>
			)}

			{signInOpen && <SignInPanel onClose={() => setSignInOpen(false)} />}

			{addTarget && (
				<SpecimenEditor
					key={`create-species-${addTarget.id}`}
					mode="create"
					initial={{
						speciesId: addTarget.id,
						speciesName: addTarget.name,
						homeId: addTarget.homeId,
						forms: addTarget.forms,
					}}
					onClose={() => setAddTarget(null)}
					onSaved={() => {
						setAddTarget(null);
						setRefreshKey((k) => k + 1);
					}}
				/>
			)}
		</div>
	);
}
```

- [ ] **Step 7: Append the filter-bar CSS to `src/react-app/styles.css`**

Add at the END of `src/react-app/styles.css` (uses only tokens confirmed present: `--surface`, `--ink`, `--muted`, `--hairline`, `--radius-control`, `--accent`):

```css
/* ---------- Dex filters (Flex Phase I) ---------- */

.dex-filters {
	display: flex;
	flex-direction: column;
	gap: 12px;
	margin-bottom: 16px;
}

.dex-filters__types {
	display: flex;
	flex-wrap: wrap;
	gap: 6px;
}

.dex-type-chip {
	appearance: none;
	display: inline-flex;
	align-items: center;
	justify-content: center;
	gap: 6px;
	min-width: 36px;
	height: 36px;
	padding: 0 12px;
	border: 1px solid var(--hairline);
	background: var(--surface);
	color: var(--ink);
	border-radius: var(--radius-control);
	font-size: 0.8rem;
	cursor: pointer;
}

.dex-type-chip--icon {
	padding: 0;
	width: 36px;
}

.dex-type-chip[aria-pressed="true"] {
	border-color: var(--accent, #ff7a3c);
	box-shadow: inset 0 0 0 1px var(--accent, #ff7a3c);
}

.dex-filters__row {
	display: flex;
	flex-wrap: wrap;
	align-items: center;
	gap: 12px;
}

.dex-segment {
	display: inline-flex;
	border: 1px solid var(--hairline);
	border-radius: var(--radius-control);
	overflow: hidden;
}

.dex-segment__btn {
	appearance: none;
	border: 0;
	background: var(--surface);
	color: var(--ink);
	padding: 7px 14px;
	font-size: 0.85rem;
	cursor: pointer;
}

.dex-segment__btn + .dex-segment__btn {
	border-left: 1px solid var(--hairline);
}

.dex-segment__btn[aria-pressed="true"] {
	background: var(--accent, #ff7a3c);
	color: #fff;
}

.dex-sort {
	display: inline-flex;
	align-items: center;
	gap: 8px;
}

.dex-sort__label {
	font-size: 0.85rem;
	color: var(--muted);
}

.dex-filters__clear {
	margin-left: auto;
}
```

- [ ] **Step 8: Verify (build gate + full suite)**

Run: `npx tsc -b && npm run build && npx vitest run`
Expected: clean typecheck, successful build, ALL tests green (existing suite + `species` route cases from I1 + the new `speciesFilters` pure test).

- [ ] **Step 9: Commit**

```bash
git add src/react-app/species/speciesFilters.ts tests/react-app/speciesFilters.test.ts src/react-app/api.ts src/react-app/pages/SpeciesCatalog.tsx src/react-app/styles.css
git commit -m "feat(flex-I): SpeciesCatalog filter bar (type chips, owned/missing, sort, clear) + pure speciesFilters"
```

---

## Self-Review

**1. Spec coverage:**
- Worker `type` filter (single slug, species whose `types` include it) → I1 (`LIKE '%"<slug>"%'`), tested (charizard in, bulbasaur out, `total === items.length`).
- Worker `owned`/`missing`/all filter, auth-required, signed-out behavior documented → I1 (`EXISTS`/`NOT EXISTS` only when signed in; signed-out treated as "all"), tested for all three (owned exact total 1, missing exact `baseTotal-1`, signed-out ignored).
- Worker `sort` = `dex` (default id asc) | `name` → I1 (`ORDER BY`), tested (default ascending ids, `sort=name` alphabetical).
- Combines with existing `q`/`gen`/`limit`/`offset` → I1 (all conditions share one `WHERE`; `limit`/`offset`/`orderBy` unchanged path).
- `total` reflects filtered set → I1 (count query uses the same `where`; asserted `total === items.length` and exact deltas).
- Client `fetchSpecies` param extension → I2 (widened to `SpeciesQuery`, delegates to `buildSpeciesQueryString`).
- Client filter bar: type filter (icon chips reusing `TypeIcon`), owned/missing/all toggle gated on auth, sort control, Clear → I2 (`SpeciesCatalog`).
- Filter change resets pagination to page 0 → I2 (first-page effect deps now include `type`/`effectiveOwned`/`sort`; `loadMore` closure + deps include them).
- "Showing X of Y" reflects filtered total → I2 (unchanged `page__meta` reads the now-filtered `total`).
- Keep infinite scroll working → I2 (sentinel/IntersectionObserver/load-more untouched; only the fetch params widened).
- Pure logic unit-tested in a DOM-free module → I2 (`speciesFilters.ts` + `speciesFilters.test.ts`); worker filtering tested via the route test (I1).
- No new tables/migrations, additive, no new deps → honored throughout (Global Constraints).

**2. Placeholder scan:** No "TBD"/"handle edge cases"/"similar to Task N". Every code step shows complete code (both full-file rewrites and exact replace-this-with-that blocks with surrounding context). Test steps show the actual assertions.

**3. Type consistency:** `SpeciesQuery`/`OwnedFilter`/`SpeciesSort` are defined once in `speciesFilters.ts` (I2 Step 3), re-exported from `api.ts` (Step 5), and consumed by `SpeciesCatalog` (Step 6) and `fetchSpecies` (Step 5) with matching names. `buildSpeciesQueryString`'s emitted keys (`type`, `owned`, `sort`) exactly match the query params the worker reads in I1 Step 5 (`c.req.query("type"|"owned"|"sort")`), and the client only ever emits `owned` as `"owned"`/`"missing"` and `sort` as `"name"` — the exact values the worker branches on. `ownedSpeciesIds(db, user)`'s new signature is updated at both call sites (list route Step 5, detail route Step 6).

**Risks / judgment calls (flagged for the controller):**
- **Type filter is single-select, not multi.** Chosen for simplicity (spec explicitly allows single). A dual-type "AND" filter would need two `LIKE`s; deferred.
- **`LIKE` on the JSON `types` column** is exact enough because the 18 type tokens are mutually non-substring when quoted, but it IS coupled to the storage format (`["fire","flying"]`). If `types` storage ever changes (e.g. spaces after commas, or a normalized join table), revisit. The alternative — in-memory filtering after the page query — was rejected because it desyncs `total` from the page and breaks pagination.
- **Owned/missing via correlated `EXISTS` subquery** (not `inArray` over the owned-id Set) deliberately avoids SQLite/D1 bound-parameter limits when a user owns a near-complete dex (~1000+ ids). It also keeps `total` correct with no in-memory work.
- **Signed-out `owned` is silently ignored** (treated as "all") rather than erroring. The UI hides the toggle when signed out, so this is defensive; confirm that's preferred over a 400.
- **Type filter rendered as icon chips (reusing `TypeIcon`)** to match the app's established Phase-A "icon-only type chips everywhere" pattern, rather than a `<select>`. It adds a chip row + CSS but no new logic (logic is in the tested pure module). A `<select>` is the low-effort fallback if the chip row proves visually heavy in review.
- **Collection view (`MyCollection`) intentionally OUT of scope.** owned/missing is meaningless for a list that is by definition owned, and type filtering there needs a `species` join `GET /api/collection` doesn't currently do — not the "low-effort" bar the spec set for the stretch. Recommended as a separate follow-up (a `type` param on `GET /api/collection` joining `species`, plus a type chip row on `MyCollection`).
- **Filter state is component-local and not URL-persisted** (mirrors how `q`/`gen` live in `AppLayout` state, not the URL). A deep-linkable `?type=…&owned=…` on `/species` is a possible follow-up but was not in scope.
