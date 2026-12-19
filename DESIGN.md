---
version: alpha
name: Lamplit Masonry
description: "A dark, gallery-like iOS style for visual inspiration apps: a blue-black canvas, a staggered two-column masonry of warmly lit room tiles that sinks into a bottom scrim, heavy tight-tracked white grotesque headlines, and one electric-blue capsule button with a darker 'lip' under it so it reads as a physical key. Colour comes from the rooms; chrome stays monochrome."
colors:
  primary: "#1E8BFF"
  accent: "#1E8BFF"
  dark:
    canvas: "#0B0F14"
    surface: "#141A22"
    raised: "#1D2530"
    well: "#243040"
    hairline: "#FFFFFF14"
    ink: "#FFFFFF"
    secondary: "#9AA4B2"
    tertiary: "#5E6876"
    blue: "#1E8BFF"
    blue-highlight: "#3D9DFF"
    blue-lip: "#0F5FC2"
    mix-moody: "#7B61D9"
    mix-coastal: "#2FA3A3"
    mix-japandi: "#D9B26A"
    mix-parisian: "#D9788A"
    lamp-glow: "#FFB868"
typography:
  display: { fontFamily: SF Pro, fontSize: 38px, fontWeight: 800, lineHeight: 1.05, letterSpacing: -1.0px }
  title: { fontFamily: SF Pro, fontSize: 34px, fontWeight: 800, lineHeight: 1.08, letterSpacing: -0.9px }
  figure: { fontFamily: SF Pro, fontSize: 62px, fontWeight: 800, lineHeight: 1.0, letterSpacing: -2.0px }
  headline: { fontFamily: SF Pro, fontSize: 29px, fontWeight: 800, lineHeight: 1.1, letterSpacing: -0.8px }
  wordmark: { fontFamily: SF Pro, fontSize: 22px, fontWeight: 800, lineHeight: 1.0, letterSpacing: -0.4px }
  button: { fontFamily: SF Pro, fontSize: 17px, fontWeight: 800, lineHeight: 1.0, letterSpacing: 0.6px }
  card-title: { fontFamily: SF Pro, fontSize: 16px, fontWeight: 700, lineHeight: 1.2 }
  tile-title: { fontFamily: SF Pro, fontSize: 14.5px, fontWeight: 700, lineHeight: 1.2 }
  body: { fontFamily: SF Pro, fontSize: 15px, fontWeight: 500, lineHeight: 1.35 }
  meta: { fontFamily: SF Pro, fontSize: 12.5px, fontWeight: 500, lineHeight: 1.3 }
  eyebrow: { fontFamily: SF Pro, fontSize: 11.5px, fontWeight: 800, lineHeight: 1.0, letterSpacing: 1.0px }
  tab: { fontFamily: SF Pro, fontSize: 10.5px, fontWeight: 600, lineHeight: 1.0 }
rounded:
  tile: 16px
  feed-tile: 18px
  card: 24px
  hero-bottom: 30px
  icon-tile: 12px
  segment: 7px
  pill: 9999px
spacing:
  margin: 20px
  masonry-edge: 9px
  masonry-gap: 10px
  card-padding: 18px
  card-gap: 12px
  button-height: 56px
  button-lip: 4px
  tab-height: 68px
---

# Design System: Lamplit Masonry (iOS)

All dimensions are iOS points (front matter writes `px`; 1px = 1pt). Reference device: iPhone 17 Pro, 402pt wide. Dark mode only.

## 1. Visual Theme & Atmosphere

Lamplit Masonry is a dark showroom at night with the lamps left on. The canvas is a blue-leaning near-black (`#0B0F14`) — never neutral grey, never pure black — and on it hangs a **staggered two-column wall of room tiles**. The columns start at different heights and bleed off the top edge, so the wall feels endless and mid-scroll rather than composed. Each tile is a small warm world — coastal lounges, plum bedrooms, ink-blue libraries — and all the colour in the product lives there.

Everything outside the tiles is deliberately mute: white heavy grotesque type, cool grey secondary copy, navy surfaces a few percent lighter than the canvas. Against that quiet there is exactly **one loud object — the electric-blue capsule** (`#1E8BFF`). It sits on a 4pt darker lip (`#0F5FC2`) like a pressable key and casts a blue haze below it. The lip recurs on the tab-bar wand button and the peak chart bar.

On the cover a tall canvas-coloured scrim swallows the lower half of the wall, so tiles dissolve into darkness beneath the headline.

**Key Characteristics:**
- Blue-black canvas `#0B0F14`; surfaces `#141A22` / `#1D2530` with a 0.5pt white-8% hairline, no drop shadows on cards
- Staggered two-column masonry, 9pt edge / 10pt gap, columns offset 34pt, tiles 16–18pt continuous radius, heights 120–236pt
- Heavy (800) SF Pro headlines, tight tracking (−0.8 to −2.0), centred on the cover, left-aligned elsewhere
- Lipped blue capsule: 56pt tall, top-lit gradient, 4pt darker lip, uppercase heavy label tracked +0.6
- Bottom scrim on any screen with floating chrome: canvas 0% → 92% → 100%
- Text over room art always sits on a scrim: feed tiles get a black 0% → 62% → 88% fade over their lower 60%, the stats hero a leading canvas veil (96% → 80% → 22%), the cover a 62% canvas wash behind the status bar and wordmark; tile titles stay on one line, shrinking to 85% before truncating
- Palette swatches carry a 1pt white-22% inner ring so near-canvas colours stay visible on the surface
- Before/after split on the detail hero: desaturated left third, 2pt white rule, 44pt white handle

## 2. Color Palette & Roles

### Ground
- **Canvas** `#0B0F14` — the only background; also the scrim colour and the stroke that "cuts" notification dots.
- **Surface** `#141A22` — cards, the tab capsule, the palette strip.
- **Raised** `#1D2530` — circular icon buttons, unselected chips, item icon tiles.
- **Well** `#243040` — inactive chart bars, compact menu pills.
- **Hairline** white 8% (0.5pt) — card borders and row separators; white 9–10% on tiles and the tab capsule.

### Type
- **Ink** `#FFFFFF` — headlines, figures, tile captions, selected tab.
- **Secondary** `#9AA4B2` — supporting lines, legends, vendor names.
- **Tertiary** `#5E6876` — legal copy, unselected tabs, inactive bar values. Metadata only.

### The one accent
- **Blue** `#1E8BFF` (gradient top `#3D9DFF`, lip `#0F5FC2`) — primary capsule, wand button, peak bar, delta pill, `TRENDING`/`AFTER` tags, liked hearts, the category eyebrow. No other chrome hue exists.

### Content colours
- **Style mix** (categorical, data only): Moody `#7B61D9`, Coastal `#2FA3A3`, Japandi `#D9B26A`, Parisian `#D9788A`. Always paired with a text label and percentage.

Contrast: Ink on Canvas 19.2:1; Secondary on Surface 6.9:1; white on Blue 3.5:1, which is why button labels are heavy 17pt and never smaller than heavy 10pt on tags.

## 3. Typography & Hierarchy

| Role | Font | Size | Weight | Tracking | Use |
|---|---|---|---|---|---|
| Display | SF Pro | 38pt | 800 | −1.0 | Cover headline, centred, two lines |
| Title | SF Pro | 34–36pt | 800 | −0.9 | Screen titles, left aligned |
| Figure | SF Pro | 62pt | 800 | −2.0 | Hero numeral, monospaced digits |
| Headline | SF Pro | 29pt | 800 | −0.8 | Detail room name |
| Button | SF Pro | 17pt | 800 | +0.6 | Uppercase capsule label |
| Card title | SF Pro | 15–16pt | 700 | 0 | Card and section heads |
| Tile title | SF Pro | 14.5pt | 700 | 0 | Caption over a room tile |
| Meta | SF Pro | 12–13.5pt | 500–600 | 0 | Saves, vendors, legends |
| Eyebrow / Tag | SF Pro | 10–11.5pt | 800 | +0.5–1.0 | Uppercase labels and tags |

Principles: one family, two voices — heavy for anything you should feel, medium grey for anything you should merely know. Uppercase is reserved for buttons, tags and eyebrows. All numerals use `.monospacedDigit()`.

## 4. Component & Surface Craft

- **Room tile**: illustrated interior clipped to a 16pt (cover) or 18pt (feed) continuous radius with a 0.5pt white-9% inner stroke. Feed tiles add a clear → black-72% gradient on the lower half, a two-line caption (title + style · saves) at 12pt inset, a 32pt black-45% heart circle top-right, and optionally a 22pt blue tag top-left.
- **Lipped capsule**: 56pt capsule, vertical gradient `#3D9DFF → #1E8BFF`, 0.5pt white-18% rim, identical capsule in `#0F5FC2` offset 4pt down, shadow `blue 35% / r18 / y10`. Pressed: face translates 3pt onto the lip.
- **Circular icon button**: 40–42pt; Raised on canvas, black 45% over imagery; white-10% ring.
- **Chips**: 38pt capsules, 16pt horizontal padding, bold 14; selected = white, others Raised.
- **Cards**: Surface, 24pt radius, hairline, 18pt padding, no shadow.
- **Tab capsule**: floating, 20pt side margins, 68pt tall, Surface with hairline and shadow `black 55% / r24 / y12`; four icon+label items and a centred 50pt lipped blue wand button.
- **Split handle**: 2pt white vertical rule at 36% width; 44pt white circle with paired canvas-coloured chevrons; `BEFORE` (black 55%) and `AFTER` (blue) tags pinned to the bottom corners.
- **Item rows**: 56pt tall; 40pt Raised icon tile (12pt radius), semibold name over grey vendor, bold price right; hairline separator inset to the text edge.

## 5. Layout, Spacing & Rhythm

- Screen margin 20pt for text and cards; masonry runs wider at 9–12pt edges so imagery feels edge-to-edge.
- Masonry gap 10pt on both axes; the two columns must never share a row line — offset them by at least 30pt.
- Cover: wall fills the top ~60%; headline, capsule and legal lines stack below over the scrim.
- Card gap 12pt; chart area 140pt; detail hero 384pt with 30pt bottom-corner radius, bleeding under the status bar.
- Bottom content inset ≥ 130pt wherever the tab capsule or a floating capsule sits; a 130–150pt scrim always backs them.

## 6. Data, Media & Interactive States

- **Bars**: 26pt-wide capsules on a 140pt stage, values above (semibold 12 tertiary), weekday initials below. Only the peak bar is blue and lipped; the rest are Well. No gridlines, no axis.
- **Style mix**: one 18pt-high row of 7pt-radius segments separated by 3pt canvas gaps, widths proportional to share; legend below as dot + label + heavy percentage.
- **Delta**: 24pt blue capsule with an up-right arrow and a bold 12 label. No red/green.
- **Room renders**: flat, softly lit local illustrations — panelled wall, plank floor, a window or arched niche, one hero piece of furniture, a rug, a warm `#FFB868` lamp glow and a 34% vignette.
- **Liked**: heart fills blue. **Selected tab**: white glyph and label; others tertiary. **Disabled capsule**: Well fill, tertiary label, no lip.

## 7. Do's & Don'ts

**Do**
- Let the wall bleed off the top and stagger the columns; a tidy grid kills the mood.
- Keep every piece of chrome white, grey or blue and let the rooms supply the colour.
- Give the primary action its lip and its glow — one per screen.

**Don't**
- Don't use neutral grey or pure black backgrounds; the canvas always leans blue.
- Don't introduce a second accent hue in chrome, or tint cards with room colours.
- Don't put more than one lipped capsule on a screen (the tab wand excepted).
- Don't use system `List`/`Form` grouped styles, large nav bars, or drop shadows on cards.
