# Playing Crish Crash

## Starting a game

1. Open the server address in a browser.
2. Pick a difficulty: **Super Easy, Easy, Normal, Hard, Super Hard or Insane**
   (the line below the buttons summarises lives, moves and extra rules).
3. Press **Play** to start at level 1, or **Levels** to pick any level you
   have already unlocked on that difficulty.
4. Each level opens with its story and goals. Press **Play!**.

Sound starts after the first click or key press (browsers require a user
gesture before playing audio).

## Goal of a level

Reach every goal shown in the side panel before you run out of moves or
health: score targets, collecting a number of one kind of piece, breaking all
ice, smashing all stone blocks, opening all cages, defusing time bombs or
collecting treats. The star bar under the score shows the 1‑, 2‑ and 3‑star
thresholds.

When the goals are met, remaining moves are converted into fireworks and bonus
points. If you fail, you lose a life and may retry. With no lives left the
game is over and you can enter the top 10.

See [design.md](design.md) for all pieces, specials, obstacles, treats and
the difficulty table – or press **How to play** in the game.

## Controls

### Mouse and touch

* Drag a piece onto a neighbour to swap them, **or**
* tap a piece and then a neighbouring piece.
* Power‑up bar: **Hammer** (then tap the tile to smash), **Free swap**
  (your next swap needs no match), **Shuffle**, **Hint**, **Sound**, **Pause**.

### Keyboard (defaults, rebindable in Settings)

| Action | Keys |
|--------|------|
| Move cursor | Arrow keys / W A S D |
| Select, then swap in a direction | Space / Enter, then a direction |
| Hint | H |
| Hammer | 1 / Q |
| Free swap | 2 / E |
| Shuffle | 3 / R |
| Pause / close dialog | Esc / P |
| Mute everything | M |
| Music on/off | N |

### Phones and tablets

Crish Crash works in any orientation. Drag a piece onto a neighbour, or tap
two neighbouring pieces, to swap them. On a phone in landscape the power‑ups
sit in a vertical strip at the right edge and show icons only. On a phone or
tablet you can also add the game to your home screen. It then opens full
screen, like an app.

### Big screens

On a 1440p monitor or a 4K TV the board, the status panel, the menus and
the dialogs are enlarged to match the screen, up to twice the size on 4K.
If everything still looks tiny, check the browser's zoom: Ctrl+0 (Cmd+0 on
a Mac) resets it to 100 %.

## Top 10

**Top 10** on the title screen shows the best scores overall and per
difficulty. When a game ends with points you can enter your name; your entry
is highlighted if it made the list. Names are limited to 16 characters by
default and cleaned of control and markup characters.

The top list needs the server; the game itself also works if the API is
temporarily unreachable (the score just cannot be submitted).

## Settings

* **Player**: default name for the top list.
* **Sound**: music volume, effects volume, music on/off, mute.
* **Theme**: Midnight, Aurora, Candy, Ocean, Forest, Retro Arcade (pixel art and
  scan lines), High Contrast.
* **Graphics**: piece palette (Classic, Vivid, Pastel, Colour‑blind safe),
  symbols on pieces, animation speed (0.5×–2×), particles (low/medium/high),
  screen shake, reduced motion, automatic hints, FPS counter.
* **Keyboard**: click a binding, press the new key (Backspace clears). Every
  action has two slots. "Reset keys" restores the defaults.

Settings and level progress are stored in your browser only.

## Tips

* Matches near the bottom cause more cascades.
* Keep specials for the right moment – swapping two of them is much stronger
  than firing them one by one.
* On bomb levels watch the counters: red ones explode within three moves.
* A Lemon defuses all bombs, a Macaron shields the next hit.
* On Super Hard and Insane each move costs health; Apples, Oranges, Donuts and
  Golden Cookies keep you going.
