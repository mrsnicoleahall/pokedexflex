# "Foil" — PokéDexFlex Visual Redesign (Design Spec)

**Date:** 2026-07-24
**Status:** Approved concept; umbrella design spec. Each phase below gets its own implementation plan (`docs/superpowers/plans/`), built and reviewed in sequence.
**Design board (visual reference):** rendered mockup of the direction — Trainer Card, VS screen, most-wanted board — published as an Artifact during brainstorming.

## Summary

PokéDexFlex works, but its hero surfaces read as neutral dashboard panels. The two features people actually come for — **showing off a collection** and **settling it against a rival** — plus the **wishlist**, are all about *pride in a collection*. This redesign renders those surfaces as **collectibles instead of dashboards**.

The single new signature device is an **iridescent "foil"** — the existing blue→teal→green brand gradient widened into a true holographic sheen, used *only* on hero surfaces (Trainer Card edge, VS burst, rank medal). Everything the app already owns visually is kept: HOME sprites, the 18 mask-recolored type-icon SVGs (`public/types/*.svg`), rosette ribbon medallions, and the brand gradient spine. The display typeface changes; body and data faces are kept and the mono face is promoted.

### The three pillars

- **Show** — the public profile (`/u/:handle`) becomes a **holo Trainer Card**: foil edge, a dex-completion ring as the hero number, a **by-type donut** ("collection fingerprint"), rank pill, showcase rosettes, a **share** action, and an **edit-photo** affordance on your own card. It doubles as the share image.
- **Settle** — Versus (`/versus/:a/:b`) becomes a **VS screen**: two cards clashing over a foil burst, the six scored rounds as a center-out tug-of-war, gold glow on round wins, a crown on the overall victor.
- **Chase** — Wanted (the wishlist) becomes a **most-wanted board**: chase targets rendered as glowing silhouettes ("Who's that Pokémon?") that light up in full color once caught.

## Goals

- Make the three hero surfaces feel distinctive and share-worthy, not templated.
- Keep the app's established visual DNA (sprites, type icons, rosettes, brand gradient, light+dark theming) intact.
- Add three requested capabilities: a **by-type pie/donut** on the Trainer Card; **share-to-social** (real generated share image + rich link previews); and a discoverable **profile-photo edit** affordance on the card (upload already exists).
- Ship in reviewable phases: design-system tokens first, then one surface at a time.

## Non-goals

- No change to collection-tracking mechanics, ribbon rules, scoring, rarity engine, import/export, boxes, or auth.
- No new database *tables* (all data deltas are additive fields over existing aggregation). One exception is possible only if share-image caching needs metadata — see Phase K; default is R2-object caching with no schema change.
- Not redrawing sprites, type icons, or ribbon art.
- No leaderboard/versus *logic* changes — visual only.

---

## Phase 1 — Design system: foil, type, tokens

The foundation every later phase builds on. Additive to `src/react-app/styles.css` `:root` tokens and the font setup; changes nothing structural.

### Color

Brand spine is unchanged (`styles.css:29-37`):

| Token | Hex | Role |
|---|---|---|
| `--brand-blue` | `#2f6fb0` | gradient start (kept) |
| `--brand-teal` | `#1f9a8a` | gradient mid (kept) |
| `--brand-green` | `#33b06a` | gradient end (kept) |
| `--brand-cyan` | `#4aa8dd` | accent highlight (kept) |

New **foil** tokens (the one new move — a widened iridescence used only on hero surfaces):

```css
--foil: linear-gradient(115deg,
  #4aa8dd 0%, #7b6cf6 22%, #f4a6c6 42%, #f4d06a 60%, #33b06a 82%, #4aa8dd 100%);
--foil-gold: #f4d06a;   /* medal / winner accent */
--foil-violet: #7b6cf6; /* iridescence mid-stop */
```

Neutrals (`--canvas`/`--surface`/`--ink`/`--muted`/`--hairline`) stay as defined for both themes (`styles.css:11-78`). Type colors stay in `theme.ts` `TYPE_COLORS` and continue to drive the type icons and the new donut.

### Type

Free rein granted by the user. Chosen pairing:

- **Display → Hubot Sans** (self-hosted `@font-face`), replacing Sora. A wider, more mechanical grotesque with more stance — suits card names, the "VS", and headings. Distinct from the Sora default without being kitsch. Applied via `--font-display`; the brand wordmark inherits it.
- **Body → Inter** (kept) — `--font-body`.
- **Data/readout → JetBrains Mono** (kept, *promoted*) — `--font-mono`. Now the deliberate voice for every number: dex numbers, percentages, counts, scores, IVs. Use `font-variant-numeric: tabular-nums` wherever digits align.

Fonts are self-hosted (no CDN). Add Hubot Sans woff2 to `public/` and an `@font-face` block; keep a `system-ui` fallback.

### Signature device — foil, applied with restraint

Foil appears on exactly three things: the **Trainer Card edge** (a 1px gradient border via mask-composite), the **VS burst**, and the **rank medal**. A slow ambient sheen animation (`background-position` drift) plus a light glare sweep. Everything else stays quiet — no foil on body UI, buttons, or lists.

### Motion & accessibility (applies to all phases)

- Page-load: hero surfaces (Trainer Card, VS card) do a single subtle reveal, not scattered effects.
- Hover: the Trainer Card tilts slightly (`transform: perspective(...) rotateX/Y`) and the foil shifts — "tilt a holo card to the light."
- **`prefers-reduced-motion: reduce` disables all foil drift, glare, tilt, and reveals** (mirror the existing pattern in `styles.css`).
- Keep visible keyboard focus (`:focus-visible`, already defined).
- Full light + dark parity — style through tokens, never hard-code a theme except the deliberately-dark share image.
- Responsive to mobile for every surface.

**Deliverable:** tokens + font setup + a documented `.foil-*` utility layer, verified by build. No visual regressions on existing pages (they don't consume the new tokens).

---

## Phase 2 — Trainer Card (public profile, `/u/:handle`)

Rebuild `PublicProfile.tsx`'s `PublicProfileBody` as a Trainer Card. Component structure (new `TrainerCard` component, reused later by the share-image renderer):

- **Header:** avatar + `@handle` + display name + rank pill (rank + Trainer Score, gold medal glyph). On the *viewer's own* card, a **📷 edit-photo badge** overlays the avatar → opens the existing avatar upload (`POST /api/profile/avatar`). Non-owners never see it.
- **Hero row:** dex-completion **ring** (`completion.pct`) as the big number, beside a 2×2 stat readout (Dex / Shiny / Specimens / Ribbons) in mono.
- **By-type donut ("collection fingerprint"):** a conic-gradient donut with one slice per owned type, colored by `TYPE_COLORS`, plus a ranked legend (top ~6 types with swatch + count). Dual-type mons count toward both types → it's a distribution, labeled as such. Uses the 18-type palette; the type-icon SVGs may annotate legend rows.
- **Trophy wall:** existing showcase rosettes (`RibbonIcon`), unchanged.
- **Share row:** "Share card" (native share sheet on mobile / copy-link + X on desktop) + "Copy link". Wired to Phase K.
- **Trainer Wall (guestbook):** kept as-is below the card.

### Data delta (additive, no new tables)

`GET /api/u/:handle` (`src/worker/routes/public-profile.ts`) already builds `summary` + `ref`. Add to the `stats` payload (or a sibling field) using the existing Phase H helpers:

- `completion: { owned, total, pct }` — from `summary.speciesIds.size` / `ref.species.length`.
- `byType: Record<string, number>` — `buildOwnedBreakdown(summary.speciesIds, ref).byType`.
- `totalByType: Record<string, number>` — `buildReferenceTotals(ref).totalByType`.

Mirror the additions in `PublicProfileDto` / `PublicProfileStats` (`src/react-app/api.ts`). Never expose email or other `users` columns — the existing whitelist discipline holds. The DOM-free donut math lives in a unit-tested module alongside `statsDisplay.ts`.

---

## Phase 3 — VS screen (`/versus/:a/:b`)

Restyle `Versus.tsx`'s `VersusBody` (no data change — `VersusDto` already carries both sides' `byType`/`byGen`, rounds, outcome, verdict):

- **VS card:** two mini trainer cards (reuse Phase 2 `TrainerCard` in a compact variant) facing a central **foil VS burst**; crown glyph on the overall winner; verdict in italic below.
- **Rounds:** the six rounds as a **center-out tug-of-war** — each round's bars grow from the middle; the winning side glows `--foil-gold`; values in mono.
- **Breakdowns:** by-type / by-gen bars kept, restyled to match; type rows keep `TypeIcon`.
- **Save rivalry / Compare** actions kept.
- Share (Phase K) produces the VS result image.

---

## Phase 4 — Wanted board (wishlist)

Restyle `Wanted.tsx` into a most-wanted board:

- Each tile shows the **full big HOME sprite** (`Sprite` / `spriteUrl(homeId)` → the `/sprites/home/:id` proxy — the large modern renders the user specifically likes), plus dex number, ★ remove control, and the **real type-icon SVGs** (`TypeIcon` / `TypeChip`, mask-recolored from `public/types/*.svg`) — not letter placeholders.
- **Uncaught** targets render that same sprite as a **silhouette** (the existing `brightness(0) invert(...)` treatment, cf. `.form-img--silhouette`); **caught** species show the sprite in **full color**. So the tile is one sprite element with a silhouette/color toggle keyed on ownership.
- **Both states get a white rim** (stacked `drop-shadow(±1.4px …  #fff)` filters) so the sprite reads clearly against the dark/foil tile; the silhouette fill is lightened slightly for contrast.
- On a foil-tinged tile. Empty state reframed as anticipation ("the hunt"), still pointing to the Living Dex ☆ toggle.
- Reward moment: when a wanted species becomes owned, its tile "lights up" from silhouette to full color.

Data note: `GET /api/wanted` returns `homeId` + `types` today; add an `owned` flag per item (additive, derived from the existing per-user collection summary) so the tile knows silhouette vs. color.

No backend change — `GET /api/wanted` already returns species + types + homeId.

---

## Phase 5 — Homepage reframe

Reframe `Home.tsx` around **Show / Settle / Chase**:

- Signed-in hero leads with a compact **live Trainer Card** (reuse Phase 2) instead of the current welcome block.
- The three pillars become the primary navigation affordances; Rivals/Versus, Favorites, Trophy Wall, Nudges kept.
- Signed-out landing keeps its marketing structure but adopts foil accents and the pillar framing; the existing `.hero--brand` collage treatment is retained/retuned.

---

## Phase K — Share image + rich link previews

Chosen scope: **real generated share image + OG tags.** Matches the previously-planned Phase K.

- **Image generation:** render a share PNG from a template that mirrors the Trainer Card (and a VS variant) using a Workers-compatible path — **Satori (HTML/JSX → SVG) + resvg-wasm (SVG → PNG)**. Sprites/type-icons/rosettes embedded as needed. Cache the rendered PNG in **R2** keyed by handle (or matchup) + a version/etag; regenerate on demand. No new D1 table required for the default caching approach.
- **Endpoints:** `GET /api/share/u/:handle.png` and `GET /api/share/versus/:a/:b.png` (public, respect the same private→404 rule as the profile/versus reads).
- **Link previews:** the Worker serves the SPA; for crawler requests to `/u/:handle` and `/versus/:a/:b` it must inject per-route **OpenGraph/Twitter meta tags** (title, description, `og:image` → the share PNG). This is the one genuinely new server behavior (server-side meta injection into the HTML shell).
- **Client share:** "Share card" uses the Web Share API where available, else copy-link + X/Discord intents, all pointing at the canonical URL that unfurls via the OG tags.

---

## Sequencing

Per the user's choice — **tokens first, then surfaces**, each its own spec→plan→build with review between:

1. **Phase 1** — design-system tokens (foil, Hubot Sans, mono promotion). *This spec → its own plan next.*
2. **Phase 2** — Trainer Card (+ by-type donut, + avatar edit affordance, + data delta).
3. **Phase 3** — VS screen.
4. **Phase 4** — Wanted board.
5. **Phase 5** — Homepage reframe.
6. **Phase K** — Share image + OG previews. *Can run in parallel with 3–5 once the Phase 2 `TrainerCard` component exists, since the image template reuses it.*

Each phase's plan states its own verify-of-record (`npx tsc -b && npm run build && npx vitest run <files>`), keeps changes additive, and preserves light+dark + reduced-motion.

## Open risks / judgment calls

- **Donut with 18 slices** can look busy; the ranked legend + "distribution not partition" framing mitigates it. If a full 18-slice ring reads as noise in review, fall back to top-N types + an "other" slice.
- **Hubot Sans** must be auditioned in-app at real sizes; if it underperforms Sora for the wordmark, we keep Sora for the wordmark only and use Hubot for card/heading display. (Decide during Phase 1.)
- **Satori/resvg-wasm bundle size + cold-start** on Workers — validate early in Phase K; Cloudflare Browser Rendering (Puppeteer) is the fallback if the wasm path is too heavy.
- **Server-side OG meta injection** changes how the Worker serves the SPA shell for `/u` and `/versus` routes — must not break the normal SPA client render for real users.
- **Separate, pre-existing bug (not part of this redesign):** `POST /api/import/photo/preview` returns a raw **500** on localhost because the Workers-AI binding error shape isn't matched by `isVisionUnavailable()` (`src/worker/routes/photo-import.ts:78-80`), so it never reaches the intended graceful `503 "vision_unavailable"`. Works when deployed. Fix tracked separately.
