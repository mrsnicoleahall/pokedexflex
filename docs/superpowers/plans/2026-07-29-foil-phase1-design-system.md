# Foil Phase 1 — Design System (foil tokens · Hubot Sans · foil utilities) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Lay the "Foil" visual foundation — a new display typeface (Hubot Sans), the iridescent `--foil` token set, and a documented `.foil-*` CSS utility layer — that every later surface phase (Trainer Card, VS, Wanted, Homepage) consumes.

**Architecture:** Pure design-system groundwork in the existing stylesheet + font pipeline. Fonts are added through the established `@fontsource/*` import pattern in `main.tsx`; tokens and utilities are added to `src/react-app/styles.css`. No React components, routes, endpoints, or data change in this phase, so verification is the build gate plus a code/visual review against the approved mockup — there is no runtime logic to unit-test.

**Tech Stack:** Vite + React + TypeScript; `@fontsource/*` self-hosted fonts (bundled, no CDN); plain CSS custom properties in `src/react-app/styles.css`. Verify-of-record this phase: `npx tsc -b && npm run build`.

## Global Constraints

- **Additive only.** Do not remove or restyle any existing selector's rules except the two explicit edits named below (`--font-display` value; the one hardcoded `"Sora"` in `.page__title`). Existing pages must look identical except for the intended display-font swap.
- **Foil is theme-independent and fixed-hex** — like the existing `--brand-grad` (`styles.css:36`), the `--foil*` tokens are defined once on `:root` and NOT overridden in the dark/light blocks.
- **Foil is used only on hero surfaces** (later phases): card edge, VS burst, rank medal, and gradient-clip text. This phase only *defines* the utilities; it must not apply foil to any existing element.
- **No CDN fonts.** Hubot Sans is added via `@fontsource/hubot-sans` (v5.3.0, confirmed available), imported in `src/react-app/main.tsx` alongside the existing Inter / Sora / JetBrains Mono imports — never via a `<link>` to a font CDN.
- **Respect `prefers-reduced-motion: reduce`** — every foil animation must be disabled under it, mirroring the existing pattern in `styles.css` (e.g. `.button` reduced-motion block).
- **Real values, copied from the approved mockup** — the foil gradient is `linear-gradient(115deg, #4aa8dd 0%, #7b6cf6 22%, #f4a6c6 42%, #f4d06a 60%, #33b06a 82%, #4aa8dd 100%)`; gold `#f4d06a`; violet `#7b6cf6`. Brand spine hexes are unchanged: blue `#2f6fb0`, teal `#1f9a8a`, green `#33b06a`, cyan `#4aa8dd`.

---

### Task 1: Swap the display typeface to Hubot Sans

**Files:**
- Modify: `package.json` (add `@fontsource/hubot-sans` dependency)
- Modify: `src/react-app/main.tsx:5-9` (font imports)
- Modify: `src/react-app/styles.css:18` (`--font-display` token)
- Modify: `src/react-app/styles.css:384` (the one hardcoded `"Sora"` in `.page__title`)

**Interfaces:**
- Consumes: nothing (first task).
- Produces: `--font-display` now resolves to `"Hubot Sans", system-ui, sans-serif`. Every heading, `.wordmark`, `.brandmark__text`, `.page__title`, and card/hero title that already reads `var(--font-display)` picks up Hubot Sans automatically. Later phases rely on `--font-display` = Hubot Sans.

- [ ] **Step 1: Install the font package**

Run:
```bash
npm install @fontsource/hubot-sans
```
Expected: `@fontsource/hubot-sans@5.3.0` added to `package.json` dependencies and `package-lock.json`.

- [ ] **Step 2: Import the display weights, remove the Sora imports**

In `src/react-app/main.tsx`, replace the two Sora import lines (currently lines 7-8):
```ts
import "@fontsource/sora/600.css";
import "@fontsource/sora/700.css";
```
with the Hubot Sans weights the app uses for display (600 for card/section titles, 700 for headings, 800 for the hero):
```ts
import "@fontsource/hubot-sans/600.css";
import "@fontsource/hubot-sans/700.css";
import "@fontsource/hubot-sans/800.css";
```
Leave the Inter (400/500) and JetBrains Mono (500) imports untouched.

- [ ] **Step 3: Point `--font-display` at Hubot Sans**

In `src/react-app/styles.css`, change line 18 from:
```css
	--font-display: "Sora", system-ui, sans-serif;
```
to:
```css
	--font-display: "Hubot Sans", system-ui, sans-serif;
```

- [ ] **Step 4: Remove the last hardcoded Sora reference**

In `src/react-app/styles.css`, the `.page__title` rule (line ~384) hardcodes the family. Change:
```css
	font-family: "Sora", system-ui, sans-serif;
```
to:
```css
	font-family: var(--font-display);
```
(Grep to confirm no other literal `"Sora"` remains: `grep -n '"Sora"' src/react-app/styles.css` should return nothing.)

- [ ] **Step 5: Verify the build**

Run:
```bash
npx tsc -b && npm run build
```
Expected: clean typecheck and a successful production build (Hubot Sans woff2 files emitted into the bundle).

- [ ] **Step 6: Visual check (manual, against the approved mockup)**

Run `npm run dev`, open http://localhost:5173. Confirm headings, the wordmark, and page titles now render in Hubot Sans (wider, more mechanical than Sora), body text is still Inter, and nothing else shifted. If the wordmark specifically looks worse in Hubot than Sora, note it for review (the spec permits keeping Sora for the wordmark only) — do not act on it without sign-off.

- [ ] **Step 7: Commit**

```bash
git add package.json package-lock.json src/react-app/main.tsx src/react-app/styles.css
git commit -m "feat(foil-1): swap display face to Hubot Sans"
```

---

### Task 2: Add the foil token set

**Files:**
- Modify: `src/react-app/styles.css:36-39` (add tokens beside `--brand-grad` / `--brand-glow` / `--accent`, inside the fixed-hex brand block that both themes share)

**Interfaces:**
- Consumes: the brand spine hexes already in `:root`.
- Produces: three new `:root` custom properties available app-wide, theme-independent:
  - `--foil` — the iridescent gradient.
  - `--foil-gold` (`#f4d06a`) — winner / medal accent.
  - `--foil-violet` (`#7b6cf6`) — iridescence mid-stop, for glows.

- [ ] **Step 1: Add the tokens**

In `src/react-app/styles.css`, immediately after the `--accent: #2f8fc9;` line (line ~39, still inside the shared fixed-hex brand block, before `color-scheme`), add:
```css
	/* Foil — the redesign signature: the brand gradient widened into a true
	   iridescence. Theme-independent (fixed hex, like --brand-grad). Applied
	   ONLY to hero surfaces (card edge, VS burst, rank medal, gradient text). */
	--foil: linear-gradient(115deg,
		#4aa8dd 0%, #7b6cf6 22%, #f4a6c6 42%, #f4d06a 60%, #33b06a 82%, #4aa8dd 100%);
	--foil-gold: #f4d06a;
	--foil-violet: #7b6cf6;
```

- [ ] **Step 2: Verify the build**

Run:
```bash
npx tsc -b && npm run build
```
Expected: clean typecheck and successful build (the tokens are valid CSS; nothing consumes them yet, so no visual change).

- [ ] **Step 3: Commit**

```bash
git add src/react-app/styles.css
git commit -m "feat(foil-1): add --foil token set"
```

---

### Task 3: Add the `.foil-*` utility layer + reduced-motion guards

**Files:**
- Modify: `src/react-app/styles.css` (append a new, clearly-commented "Foil utilities" block at the end of the file)

**Interfaces:**
- Consumes: `--foil`, `--foil-gold`, `--foil-violet` (Task 2); `--surface` (existing).
- Produces: reusable classes the surface phases apply directly:
  - `.foil-text` — gradient-clipped text with a slow ambient drift (used for hero/foil headings).
  - `.foil-edge` — a 1px iridescent border ring via mask-composite (the Trainer Card edge).
  - `.foil-surface` — a foil fill (the VS burst and rank medal).
  - `.foil-glare` — an absolutely-positioned glare-sweep overlay (place inside a `position:relative`, `overflow:hidden` parent).
  - keyframes `foil-drift`, `foil-glare`.
  - All animations disabled under `prefers-reduced-motion: reduce`.

- [ ] **Step 1: Append the foil utilities block**

At the END of `src/react-app/styles.css`, append (these rules are lifted verbatim from the approved mockup, retargeted to the tokens):
```css
/* ============================================================
   Foil utilities (Redesign Phase 1) — the redesign signature.
   Apply ONLY to hero surfaces: Trainer Card edge, VS burst, rank
   medal, and gradient-clipped hero text. Never on body UI/buttons.
   ============================================================ */

/* Gradient-clipped text with a slow iridescent drift. */
.foil-text {
	background: var(--foil);
	background-size: 220% 100%;
	-webkit-background-clip: text;
	background-clip: text;
	color: transparent;
	animation: foil-drift 9s ease-in-out infinite;
}

/* 1px iridescent border ring. Put on an element with border-radius; the ring
   traces that radius. Uses mask-composite so only the border shows. */
.foil-edge {
	position: relative;
}
.foil-edge::before {
	content: "";
	position: absolute;
	inset: 0;
	border-radius: inherit;
	padding: 1px;
	background: var(--foil);
	background-size: 220% 100%;
	-webkit-mask: linear-gradient(#000 0 0) content-box, linear-gradient(#000 0 0);
	-webkit-mask-composite: xor;
	mask-composite: exclude;
	animation: foil-drift 8s ease-in-out infinite;
	pointer-events: none;
}

/* Solid foil fill — the VS burst and the rank medal sit on this. */
.foil-surface {
	background: var(--foil);
	background-size: 200% 100%;
	animation: foil-drift 5s ease-in-out infinite;
}

/* Diagonal light glare that sweeps across. Requires a positioned,
   overflow-hidden parent; the glare is a non-interactive overlay. */
.foil-glare {
	position: absolute;
	inset: 0;
	pointer-events: none;
	background: linear-gradient(
		115deg,
		transparent 38%,
		rgba(255, 255, 255, 0.14) 48%,
		rgba(180, 220, 255, 0.05) 54%,
		transparent 64%
	);
	background-size: 250% 100%;
	animation: foil-glare 7s ease-in-out infinite;
}

@keyframes foil-drift {
	0%, 100% { background-position: 0% 0; }
	50% { background-position: 100% 0; }
}

@keyframes foil-glare {
	0%, 100% { background-position: 130% 0; }
	50% { background-position: -30% 0; }
}

/* Motion is decorative — hold everything still when the user opts out. */
@media (prefers-reduced-motion: reduce) {
	.foil-text,
	.foil-edge::before,
	.foil-surface,
	.foil-glare {
		animation: none;
	}
}
```

- [ ] **Step 2: Verify the build**

Run:
```bash
npx tsc -b && npm run build
```
Expected: clean typecheck and successful build. No visual change yet — nothing applies these classes until Phase 2.

- [ ] **Step 3: Sanity-check the utilities render (temporary probe, then revert)**

To confirm the utilities actually paint before Phase 2 consumes them, temporarily add a probe to the signed-in Home hero title in `src/react-app/pages/Home.tsx` — add `foil-text` to the `<h1 className="hero__title hero__title--slim">` welcome heading — run `npm run dev`, confirm the name renders as drifting iridescent text on http://localhost:5173, then **revert the probe** (`git checkout src/react-app/pages/Home.tsx`). Do not commit the probe.

- [ ] **Step 4: Commit**

```bash
git add src/react-app/styles.css
git commit -m "feat(foil-1): add .foil-* utility layer (edge, surface, text, glare) + reduced-motion guards"
```

---

## Self-Review

**1. Spec coverage (against the Phase 1 section of `2026-07-24-foil-redesign-design.md`):**
- Foil color tokens (`--foil`, `--foil-gold`, `--foil-violet`) → Task 2.
- Display face → Hubot Sans; Inter kept; mono kept → Task 1 (mono "promotion" is a usage convention applied in later surface phases, not a token change — no Phase 1 task needed).
- Signature device applied with restraint (edge / burst / medal / text only) → Task 3 defines exactly those four utilities and the Global Constraints forbid applying them to body UI.
- Motion + reduced-motion → Task 3's `@media (prefers-reduced-motion: reduce)` block.
- Light + dark parity → foil tokens are theme-independent fixed hex (Constraint), and the utilities are gradients over transparent, so they work on both grounds; no theme-specific rules needed.
- No visual regression on existing pages → Global Constraints + Task 1 visual check.

**2. Placeholder scan:** No TBD / "handle edge cases" / "similar to Task N". Every CSS/import step shows the exact code. The one manual step (Task 1 Step 6 visual check, Task 3 Step 3 probe) is a genuine visual verification with explicit revert instructions, not a placeholder — Phase 1 has no runtime logic to unit-test, matching the repo's established "no component-test harness; verify via tsc + build + visual" convention (Phase H).

**3. Type consistency:** Token names are identical across tasks and match the mockup and spec: `--foil`, `--foil-gold`, `--foil-violet`, `--font-display`. Utility class names (`.foil-text`, `.foil-edge`, `.foil-surface`, `.foil-glare`) and keyframes (`foil-drift`, `foil-glare`) are defined once in Task 3 and are the exact names Phase 2's plan will consume.

**Risks / judgment calls:**
- **Hubot Sans wordmark:** swapping `--font-display` globally also restyles the wordmark. The spec allows keeping Sora for the wordmark only if Hubot underperforms; Task 1 Step 6 flags this for a review decision rather than pre-deciding. Sora is removed from imports — if the fallback is chosen, re-add `@fontsource/sora/700.css` and set `.brandmark__text`/`.wordmark` to `"Sora"` explicitly (a one-line follow-up).
- **`mask-composite` support:** used for `.foil-edge`; broadly supported in current evergreen browsers (the codebase already relies on `color-mix` and `backdrop-filter`), so it's consistent with the app's baseline. If a target browser lacks it, the fallback is a plain 1px `--foil` border (no ring cutout) — decide only if it surfaces in review.
