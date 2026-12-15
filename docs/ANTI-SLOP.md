# Anti-slop rules: websites and apps

Read before writing or refactoring any UI, frontend code, or product copy.
Pass to any subagent doing that work. The goal: output that looks designed by
a person with taste, not generated. These are strong defaults: break one only
when the project's own design system or the user says so, and say why.

## 1. Code

- **Flat, semantic DOM.** No wrapper `div`s or container components that do
  nothing. Use `header`, `nav`, `main`, `section`, `button`, `a` correctly.
- **No speculative engineering.** No state library, abstraction layer, or
  micro-optimization before it's needed.
- **No comment bloat.** No `// set the state` narration. Comment only
  non-obvious business logic.
- **No hallucinated APIs.** Check the installed version (package.json, lockfile)
  and its docs (vendor docs via Exa or the Firecrawl developer index) before
  using a hook, prop, or method.
- **Tokens only.** Use the project's design tokens (Tailwind scale, CSS
  variables, shadcn defaults). No `h-[432px]`, no one-off hex codes in
  components. A value that isn't a token becomes one first.

## 2. Visual: banned by default

- Color: saturated purple/blue mesh or harsh gradients, purple-to-blue anything,
  gradient hero text, radial glow orbs, neon, rainbow text, purple-on-black "AI"
  palette, washed-out generic pastels, grain texture laid over a gradient.
- Cards: glowing or floating borders, liquid glass, glassmorphism, colored-border
  cards, colored left-stripe callouts, heavy drop shadows, cursor-following glow
  beams.
- Layout: three feature cards in a row; bento grids; three pricing tiers by
  reflex; checkmark bullet lists; dot-grid backgrounds; same soft corner radius
  on everything; inconsistent spacing (every gap comes from the spacing scale).
- Decoration: terminal windows; sparkle ✨ icons; emojis as UI; the default Lucide
  set dropped in everywhere unchanged; animated arrows on every CTA; a pill
  badge above every headline ("v2 just shipped →") by reflex.
- Type: Inter / Geist / Space Grotesk chosen by default (pick type on purpose);
  serif italic "accent" words in headlines; the Space Grotesk + Instrument Serif
  pairing.
- Motion: long page-load sweeps or multi-second entrance animations; hover
  effects on every element; fade-in-on-scroll on every section; buttons that only
  fade on hover (give real pressed/hover states instead).
- Pure `#fff` backgrounds with no warmth or hierarchy.
- Untouched shadcn/ui (default radius, slate, everything): restyle it to the
  project's tokens.
- Low-contrast dark mode (grey on grey). Dark mode still needs AA contrast.

## 3. Visual: do instead

- **Editorial typography first.** Strict type scale, deliberate weights and
  line lengths, real hierarchy. Layout serves the words.
- **Whitespace and asymmetry** over uniform grids. High contrast where it
  matters.
- **Restrained color.** One accent, used rarely. Neutrals with character.
- **Micro-interactions only.** Snappy (≤200ms), understated state changes.
  Respect `prefers-reduced-motion`.
- **Real product.** Actual screenshots, demos, or working UI, not stock
  illustrations or mock dashboards.
- **Every state designed.** Loading (skeletons, not spinners, for content),
  empty, error, and success. Missing skeleton loaders reads as unfinished.
- **Accessible by default.** Contrast AA or better, visible focus, keyboard
  paths, alt text, labels on inputs.

## 4. Copy

- Prose rules (em dashes, banlist) live in STYLE_GUIDE.md. No "It's not X, it's Y".
  No "unlock", "elevate", "seamless", "supercharge", "game-changer", "in today's fast-paced world".
- No fake testimonials, fake logos, fake user counts. Real or none.
- Specific over clever: say what it does, for whom, in plain words.
- Headlines under ~8 words. No triple-adjective stacks.

## 5. Trust basics

- Real Terms of Service and Privacy Policy pages when the product collects
  anything. Real contact.
- Favicon, page titles, meta description, OG image: set, not defaults.

## 6. Process

1. Before building: find the project's design system (tokens, DESIGN.md,
   Tailwind config). If none, propose a small one first (type scale, color,
   spacing, radius), use it, and show it to the user with the first screenshot.
2. For a brand look, start from a real DESIGN.md (for example from
   github.com/VoltAgent/awesome-design-md: stripe, linear.app, vercel, apple,
   notion…) rather than inventing one. Copy it into the project root.
3. After building: screenshot it (the tool's built-in browser, or Playwright headless),
   run the `web-design-guidelines` audit, check it against this file, and fix
   what is on the banned list before calling it done. `reviewer` checks this
   file too.
