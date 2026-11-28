# Heliograph

A first-person light-and-logic puzzle climb for tournament play, set on a stone terrace in a photographed highland landscape. Bend beams with mirrors, weigh down plates, pass through gates, and clear as many stations as you can before the clock runs out.

Runs in a browser. One player creates a lobby, the others join with a four-letter code.

## Run it

```bash
npm install
npm start
```

The server prints the address for this computer and for other devices on the same network:

```
HELIOGRAPH is running  (288 sealed courts in the vault)
  On this computer:   http://localhost:3000
  On your network:    http://192.168.1.20:3000
```

Everyone opens that address in Chrome, Edge, Firefox or Safari. `PORT=8080 npm start` changes the port.

**Controllers over a network:** some browsers only expose game controllers on secure pages. `localhost` always counts as secure. For other computers, either serve over HTTPS (`HTTPS_KEY=key.pem HTTPS_CERT=cert.pem npm start`) or put the server behind any HTTPS tunnel or host. Keyboard and trackpad work everywhere.

## How a match runs

1. **Lobby.** The host picks the round length (default 20 minutes) and presses Begin.
2. **Training, untimed.** Three short guided courts teach every rule. Returning players can hold *skip*.
3. **Synchronised start.** When every connected player has finished training, a countdown runs and the clock starts for all at the same instant (the server owns the clock).
4. **The climb.** 24 stations, each harder than the last. No skipping: if you are stuck, you stay there. When anyone clears a station, everyone else is told.
5. **Time.** Most stations cleared wins.
6. **Playoff.** If the lead is level, the tied players go straight to sudden death: one fresh court, first to clear it wins. The host can also break ties further down the table.

A dropped connection or a page reload puts you back in your seat with your progress intact.

## Controls

| | Keyboard + mouse / trackpad | Controller |
|---|---|---|
| Walk | `W` `A` `S` `D` | Left stick |
| Look | Mouse or trackpad, or `←` `→` `↑` `↓` | Right stick |
| Take / set down | `E`, `Space` or click | `A` (also `RB`, `RT`) |
| Turn a mirror | `R`, `Q`, `F` or right-click | `X` (also `LB`) |
| Survey from above (hold) | `Tab`, `M` or `Shift` | `Y` (also `LT`) |
| Reset the court (hold) | `T` or `Backspace` | `Back` / `Select` |
| Menu | `Esc` or `P` | `Start` |

You never need to aim precisely: the nearest socket roughly in front of you is targeted and highlighted, and looking up or down does not matter. Everything can be played with the keyboard alone.

## The rules of a court

- **Emitters** fire a beam of amber, cyan or rose light. **Receivers** light up when a beam of their own colour reaches them.
- **Gates** open while every plate or receiver wired to them is active. Matching symbols show what opens what.
- **Pressure plates** are held down by any object, or by you while you stand on them.
- Objects can only be set down on **brass rings** (sockets). You carry one at a time.
  - **Mirror:** turns a beam 90°. Two orientations.
  - **Block:** stops a beam. Good weight.
  - **Splitter:** lets the beam pass and sends a copy sideways.
- **Walls** stop everything. **Glass** stops you but not light. A **veil** lets light through, and lets you through only with empty hands.
- You can reach a socket in your own tile or the next tile over, through open floor or an open gate. Not through walls, glass, veils or closed gates.
- A court can become unsolvable (for example by sealing an object away). The game notices and tells you to reset.

## Fairness: nobody has seen the courts

The courts are not designed by hand and are not in the repository in readable form.

- `npm run forge` generates a **vault**: several courts for each of the 24 stations, written compressed to `server/vault.bin`. The shipped vault was forged from a random seed that was never printed or stored.
- When the host presses Begin, the server deals one court per station using cryptographic randomness, then mirrors or rotates it and shuffles its beam colours. Courts already dealt are remembered (`server/state.json`) and not reused until a station's pool runs out.
- A browser is only ever sent the court its player is standing in. The next one is sent after the server has checked the solve.
- Want courts that not even this repository has seen? Run `npm run forge` yourself before the tournament (about 18 minutes on four cores; `npm run forge -- --per 6` is quicker).

## How the courts were tested

Every court in the vault passes three machine checks, and the difficulty ladder was calibrated with blind agent playtests.

1. **Exhaustive solver** (`shared/solver.js`). Breadth-first search over every reachable state proves the court solvable and finds a shortest solution.
2. **Autopilot in the real movement simulation** (`shared/bot.js`). A bot walks that solution with the same collision, targeting and two buttons a player has. A court is only kept if the bot physically finishes it.
3. **Server replay** (`shared/logic.js#replay`). The bot's action log must be accepted by the same validator the server uses on players' solves.
4. **Blind agent playtests**, two rounds, through a text harness (`tools/play-cli.js`) with no access to the solver or the source.
   - *Calibration* (development vault, since discarded): three agents, 24 courts, 21 solved. Their ratings fitted the difficulty model, and their complaints changed the design: long "shuffle" solutions are now capped, mid and late stations must mix light and weight, and the game detects dead ends.
   - *Validation* (the shipped vault): three fresh agents, one court from each of the 24 stations, 23 solved. Rated difficulty rises with station number at r = 0.95 (rank correlation 0.96), from 1/10 at station 1 to 8 or 9 at the top. Individual courts in the last six stations vary by a point or two either way.
5. **End-to-end in real browsers** (`tools/e2e.mjs`). Two headless Chromium players run a whole match against the shipped vault: lobby, training (walked by the autopilot inside the real client), synchronised start, solves, rival notifications, a mid-match page reload, time-up, tie, playoff, results, rematch.

```bash
npm test                      # rules, solver/symmetry invariants, bot + replay, full match incl. playoff, host handover
PORT=3100 ROUND_MS=150000 COUNTDOWN_MS=3000 npm start &
PORT=3100 npm run e2e          # needs Playwright + Chromium available
```

**Integrity note.** The server verifies that a reported solve is a legal sequence of moves that reaches the exit, and flags it in the results if not. It cannot prove a human found it: a browser game can be scripted by a determined player. For anything beyond a friendly tournament, have players share a room or a screen.

## Replacing the art

The game is built so another person (or agent) can upgrade the visuals without touching game logic.

| What | Where | How to change it |
|---|---|---|
| Landscape panorama, stone textures, scanned rocks and plants | `client/assets/`, listed in `manifest.json` | Edit the ids in the `CONFIG` block of `tools/fetch-assets.mjs` and run `npm run assets` (all current assets are CC0 from Poly Haven, see `client/assets/CREDITS.md`). Or drop files in and edit `manifest.json`. |
| Exposure, sun strength, ground tint, panorama camera height | `client/assets/tuning.json` | Hand-edited; layered over the manifest at load. The sun direction is detected from the HDR automatically. |
| Walls, gates, glass, veils, pools, instruments, mirror, block, splitter, beacon | `client/src/court.js` | All procedural today. Each object is one small `make*` / `_gate` / `_bed` function that returns a group with its origin on the floor; swap its contents for a loaded glTF. Dimensions that matter to gameplay are at the top of the file and in `shared/sim.js` (`TUNE`). |
| Sounds | `client/src/audio.js` | Synthesised with WebAudio. Replace `play(name)` with sample playback using the same names. |
| Interface look | `client/styles.css` | Design tokens are CSS variables at the top. |

`/dev.html` renders a court with no lobby or HUD for art work (`?t=0..2` picks a training court, `?q=low|medium|high` the quality tier; `window.dev` has camera helpers).

The repository copies of the large images were re-encoded to keep the checkout small. `npm run assets -- --force` pulls the originals.

## Project layout

```
shared/     rules engine, solver, generator, movement sim, autopilot, ladder, tutorial  (runs in browser and Node)
server/     static file server, lobby + match state machine, vault dealing
client/     three.js renderer, court builder, input, interface, audio
tools/      forge (vault builder), asset fetcher, text-mode playtest harness, e2e test
tests/      node:test suites
```

Graphics settings: *High* adds 4x MSAA, 4K shadows and refractive glass; *Medium* is the default for integrated GPUs; *Low* drops post-processing and scenery. Resolution scales down automatically if the frame rate drops.
