# Game design

Crish Crash is a match‑three game: swap two neighbouring pieces so that three
or more pieces of the same kind line up. Matched pieces vanish, the pieces
above fall down and new ones drop in from the top, which can trigger cascades.

## Pieces

| Kind | Family | Shape | Default colour |
|------|--------|-------|----------------|
| Ruby | gem | octagon cut | red |
| Amber Boulder | coloured boulder | rough rounded rock | orange |
| Gold Ingot | metal | stamped bar | yellow |
| Emerald | gem | step cut | green |
| Turquoise Stone | stone | polished pebble with veins | cyan |
| Sapphire | gem | brilliant cut | blue |
| Amethyst Crystal | gem | crystal cluster | purple |
| Silver Orb | metal | chrome sphere | silver |

Each kind has a unique **shape** as well as a colour, and an optional symbol
overlay, so the game stays playable with the colour‑blind palette or the high
contrast theme. A level uses 4–8 kinds depending on the level and difficulty.

## Special pieces

| Created by | Special | Effect |
|------------|---------|--------|
| 4 in a row | Row / Column Blaster | clears its whole row or column |
| L, T or + shape | Gem Bomb | explodes the surrounding 3×3 area |
| 5 in a row | Prism | swap with any piece: clears every piece of that kind |

Specials hit by other blasts fire too (chain reactions). Swapping two
specials creates combos:

| Combo | Effect |
|-------|--------|
| Blaster + Blaster | row **and** column (cross) |
| Blaster + Bomb | three rows and three columns |
| Bomb + Bomb | 5×5 explosion |
| Prism + Blaster/Bomb | every piece of that kind turns into that special and fires |
| Prism + Prism | clears the entire board |

## Obstacles

* **Ice** (1 or 2 layers) – a match or blast on the cell removes a layer.
* **Stone blocks** (1, 2 or 3 hits, granite is darker) – cannot move; cracked
  by matches next to them and by blasts.
* **Cages** – the caged piece cannot move or fall; matching it (or blasting it)
  opens the cage.
* **Time bombs** – ordinary pieces with a counter that drops each move. Match
  or blast them before they reach zero ("Defused!"), otherwise they explode and
  damage your health.
* **Holes** – some levels have irregular shapes; pieces fall past holes.

Pieces fall straight down; where a stone block or cage blocks the column they
slide in diagonally from the neighbouring columns.

## Fruits, candy and cookies

Bonus treats drop in with the new pieces from time to time (more often on
easier difficulties, at most two on the board). Make a match right next to a
treat, or hit it with a blast, to collect it.

| Treat | Category | Effect |
|-------|----------|--------|
| Cherries | fruit | +300 points |
| Strawberry | fruit | +600 points |
| Apple | fruit | +20 health |
| Banana | fruit | +3 moves |
| Grapes | fruit | double points for 3 moves |
| Watermelon | fruit | +1000 points and blasts a row |
| Orange | fruit | +2 moves, +10 health |
| Pineapple | fruit | +1 shuffle charge, +200 points |
| Lemon | fruit | defuses every time bomb |
| Lollipop | candy | +1 hammer charge |
| Candy Cane | candy | blasts a column |
| Gummy Bear | candy | turns 3 pieces into blasters |
| Chocolate Bar | candy | plants a gem bomb |
| Rainbow Swirl | candy | creates a prism |
| Jelly Beans | candy | +1 free swap charge |
| Cotton Candy | candy | melts one layer of all ice |
| Chocolate Chip Cookie | cookie | +1 life |
| Golden Cookie | cookie | +1 life, +50 health (rare) |
| Fortune Cookie | cookie | a random surprise |
| Macaron | cookie | shield: blocks the next damage |
| Gingerbread Man | cookie | +5 moves |
| Donut | cookie | full health |
| Star Cookie | cookie | triple points for 2 moves |
| Rock Cracker | cookie | cracks every stone block once |

Treats only spawn when they can be useful (no lemons without bombs, no
cotton candy without ice, no crackers without stones).

## Lives, health and power‑ups

* **Lives** – losing a level (out of moves or out of health) costs a life; the
  level can be retried while lives remain. Restarting from the pause menu also
  costs a life.
* **Health** – starts full each level. It drops when a time bomb explodes, on
  invalid swaps (normal and harder) and, on Super Hard and Insane, a little
  every move. A Macaron shield absorbs one hit.
* **Power‑ups** – every game starts with one of each; treats give more:
  *Hammer* (smash any tile, also stones and cages, costs no move),
  *Free swap* (the next swap needs no match), *Shuffle* (mix the board).

## Scoring

* match: 60 points per piece × chain multiplier (1, 1.5, 2, … for cascades)
* creating a special: blaster 120, bomb 200, prism 400
* piece destroyed by a blast: 40 × chain multiplier
* ice layer 50, stone hit 80 / destroyed 150, cage 100, defused bomb 250
* level complete: each remaining move turns a random piece into a blaster and
  fires it (+250 each, up to 12), any further moves give +500
* everything × difficulty multiplier × active treat multiplier

Each level has three star thresholds; the stars are saved per difficulty.

## Levels

| # | Name | Board | Goals |
|---|------|-------|-------|
| 1 | Crystal Meadow | 8×8 | score |
| 2 | Ruby Caverns | 8×8, ice core | ice, score |
| 3 | Sapphire Lagoon | 9×9 rounded | collect sapphires |
| 4 | Emerald Forest | 8×8, stone blocks | stones, score |
| 5 | Golden Mine | 8×8, cages, few bombs | cages, collect gold |
| 6 | Amethyst Peaks | 8×8 with holes, many time bombs | defuse bombs, score |
| 7 | Lava Forge | 9×9, granite, ice belts | stones, ice |
| 8 | Frozen Abyss | 9×9, thick ice rings | ice |
| 9 | Starfall Desert | 9×9 hourglass, many treats | collect treats, score |
| 10 | Clockwork Citadel | 9×9, cages and stones, bombs | cages, stones, score |
| 11 | Nebula Garden | 9×9, ice, stones, cage | collect silver orbs, ice |
| 12 | Dragon's Hoard | 9×9, everything | ice, stones, cages, score |

Each level has its own background (palette, animated particles such as
fireflies, bubbles, embers, snow, gears or nebulae, light rays) and its own
music track. Levels are unlocked one by one per difficulty; completing level 12
wins the game.

## Difficulty levels

| | Super Easy | Easy | Normal | Hard | Super Hard | Insane |
|---|---|---|---|---|---|---|
| Lives | 5 | 4 | 3 | 3 | 2 | 1 |
| Max health | 100 | 100 | 100 | 100 | 100 | 80 |
| Moves | 160 % | 130 % | 100 % | 85 % | 75 % | 65 % |
| Kinds of pieces | −2 | −1 | ±0 | ±0 | +1 | +1 |
| Score targets | 55 % | 80 % | 100 % | 115 % | 130 % | 150 % |
| Treat chance / move | 16 % | 12 % | 9 % | 7 % | 5.5 % | 4.5 % |
| Damage taken | 25 % | 50 % | 100 % | 125 % | 160 % | 200 % |
| Invalid swap penalty | – | – | 3 | 5 | 8 | 12 |
| Health drain / move | – | – | – | – | 1 | 2 |
| Bomb timers | +6 | +3 | ±0 | −1 | −2 | −3 |
| Extra bombs | none | half | – | +0.4 % | +0.8 % | +1.2 % |
| Automatic hint after | 3 s | 5 s | 8 s | 12 s | 20 s | never |
| Score multiplier | 0.5× | 0.75× | 1× | 1.25× | 1.6× | 2.2× |

## Audio‑visual design

* **Graphics** are generated procedurally at the exact device resolution:
  faceted gems with light‑dependent facet shading and specular highlights,
  stamped metal ingots, chrome orbs, speckled boulders, veined stones, 24
  hand‑drawn‑style treats, cracked stone blocks, metal cages with padlocks and
  frosted ice. Nothing is pixelated or blurry on high DPI screens.
* **Animations**: elastic swaps, gravity with squash‑and‑stretch landing,
  staggered spawns, clear flashes, additive particles and shards, beams for
  blasters, shock waves for bombs, prism colour storms, screen shake, damage
  flashes, floating score and combo texts, star rating, confetti, board drop‑in
  and shuffle gathering.
* **Music**: 14 procedurally sequenced tracks (menu + 12 levels + jingles),
  with intro → theme A → theme B (+arpeggio) → theme A′ sections.
* **Sound effects**: select, swap, invalid, rising pentatonic match chain,
  special creation, line zap, bomb, prism shimmer, treat sparkle, life, heal,
  shield, damage, explosion, ice, stone, cage, bomb tick, defuse, shuffle,
  hammer, star and coin sounds.
* **Responsive layout**: the board canvas fills whatever space is left and
  sizes its cells to fit. Landscape screens at least 700 px wide get a
  sidebar for the status panel and power‑ups. Portrait screens get a compact
  status bar on top and a six‑button power‑up row at the bottom. Tablets in
  portrait get larger text. Short landscape screens (phones) get a slim
  status column and a vertical, icon‑only power‑up strip, so the board keeps
  the full height. The title screen gets compact spacing on short screens and
  scrolls if it still doesn't fit. The layout respects the safe‑area insets
  (notch, home indicator). From 2200 × 1100 px the interface is enlarged
  with CSS `zoom` in the same steps as the arcade launcher (1.25 up to 2 on
  4K, the `--ui` variable). The canvas is not zoomed: the renderer reads
  `--ui` and raises the cell size cap (96 px) by the same factor, so the
  board is drawn sharp at its full size.
* **Accessibility**: colour‑blind palette, symbol overlay, high contrast
  theme, reduced motion (honours `prefers-reduced-motion`), adjustable
  animation speed and particle amount, full keyboard control with rebindable
  keys.
