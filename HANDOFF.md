# Handoff: The Pauli Exclusion Principle

Written at the end of the cloud session, for whoever continues locally. Branch: `claude/talos-principle-tournament-elu73g`. Everything described here is committed and pushed.

**One-paragraph status.** The game runs end to end (lobby, training, synchronised 20-minute climb, live "X cleared station N" notices, sudden-death playoff, results). It was built and verified under the working title *Heliograph* with **generated** courts. The owner then changed direction: new name, **hand-designed courts only**, watertight geometry, and properly modelled objects. That second phase is **partly done**: the visual rebuild is in and booting, the authoring pipeline for hand-designed courts exists, but only 5 draft courts have been designed and the shipped vault still contains the old generated courts.

> **Spoiler rule.** The owner competes in the tournament and must not see the courts. Do not print court layouts or solutions to them, do not screenshot tournament courts for them, and tell them not to open `levels-wip.tar.gz`, `.levels/` or a decoded `server/vault.bin`. The three training courts in `shared/tutorial.js` and *The Lintel* in the design guide are public.

## Run it

```bash
npm install
npm start            # http://localhost:3000 ; other players use the printed network address
npm test             # 10 tests, all passing at handoff
```

No build step. Node 20+, three.js 0.180 via an import map, `ws` for the lobby. `/dev.html?t=0..2&q=low|medium|high` renders a training court with no lobby (use `window.dev` in the console).

Browser tooling (`tools/e2e.mjs`, `tour.mjs`, `smoke.mjs`, `shot.mjs`) loads Playwright with `createRequire('playwright')`. It is **not** in `package.json`; install it locally (`npm i -D playwright && npx playwright install chromium`). The scripts pass SwiftShader flags for the GPU-less cloud box; on a real GPU you can drop them.

## What the owner asked for (decisions already made)

1. A first-person puzzle segment for a "tournament of the mind", in the classic first-person logic-puzzle tradition, simple to learn, playable with a controller or with keyboard and trackpad.
2. Photoreal landscape; sleek dark-glass interface; a lot of attention to smoothness.
3. Browser / WebGL. Lobby with a join code; one player hosts, others join.
4. Untimed training first. The **20-minute** clock starts for everyone at once when all have finished training.
5. Score = stations cleared. No skipping. Others are told when someone clears a station.
6. Equal count at the top → **straight to a playoff** (no speed tiebreak).
7. The owner must not see the courts beforehand and must have no advantage.
8. **Latest direction (not finished):**
   - Name: **The Pauli Exclusion Principle**.
   - **No generated courts.** Hand-designed, professional quality, classic style, hard at the end, and a lot of them.
   - **No holes in the geometry, no overhangs, no glitched blocks.**
   - Objects must be properly built with real surface detail. The old mirror looked like "fake graphics mixed in with photo real".

Note: the game is an original design in that genre. Do not recreate another game's levels, name, art or look.

## Done and verified (before the change of direction)

- Rules engine, exhaustive solver, continuous movement sim, autopilot bot, server-side replay check (`shared/`).
- Lobby server and match state machine with playoffs, host handover grace, seat resume after reload (`server/`).
- Client: renderer, input (keyboard/mouse/trackpad/gamepad), glass UI, audio synth, training with coach steps, survey view, dead-end detector in a web worker (`client/`).
- CC0 landscape and textures from Poly Haven with a re-runnable fetch script (`tools/fetch-assets.mjs`, `client/assets/manifest.json`, `tuning.json`).
- Two-browser end-to-end run of a whole match passed (`tools/e2e.mjs`) **before** the visual rebuild.

Never verified in the cloud: frame rate on a real GPU, physical controllers, the sound by ear.

## In progress

### A. Visual rebuild (in, booting, not finished)

New and rewritten files: `client/src/materials.js`, `client/src/props.js`, `client/src/court.js`, plus small changes in `client/src/engine.js`.

What changed:
- **Watertight architecture.** Walls run exactly from pier face to pier face; a pier fills every junction; the dark coping has the same footprint as the wall (no overhang); walls, piers and coping are merged meshes with metric, continuous UVs. Instrument beds fill their whole tile (matches collision). The terrace is a stepped plinth. Tile joints and baked floor shading are done in the floor shader instead of extra geometry (no z-fighting strips).
- **Material library.** Procedural detail maps (turned, satin, cast, honed stone) so metals are not flat colour; all parts use metric UVs (`TILE = 0.3 m`).
- **Real reflections.** `PlanarMirror` renders the court from the mirrored viewpoint (512 px on medium, 1024 on high, panorama-only fallback on low). Water, glass and the splitter sample the 8k panorama sharply via the shared GLSL `pepEnv`.
- **Modelled objects.** Mirror (cast base, turned column, yoke, bevelled frame), block, splitter, emitter, receiver, gate (framed leaf, rivets, roundel), pane, veil, socket (dark stone inlay with brass rim), plate.

Checked by eye (medium quality, software GL): training court 1 in first person. Mirror, gate, pool, receiver, walls and sockets look right.

**Not yet checked:**
- Block, splitter, emitter, glass pane, veil and pressure plate up close.
- High quality tier; the low tier's look (it boots without errors, courts 1 to 3).
- A mirror while carried in the hand, and two mirrors facing each other.
- The survey view and menu orbit with the new geometry.
- Cost of planar mirrors on an integrated GPU (each visible mirror is one extra scene render).
- **`tools/e2e.mjs` has not been re-run since the rebuild.** Do this first.

### B. Hand-designed courts (pipeline ready, almost no courts yet)

- `shared/build.js`: the authoring kit (`court(w,h)`, `wallE`, `gateE`, `plate`, `mirror`, ...).
- `tools/level-check.js`: the referee. Prints the court, the proven shortest solution, difficulty score and station, which tricks are truly required, any part that does not matter, dead ends, architectural faults, and whether the bot can walk it. `--all <dir>` gives a table.
- `docs/DESIGNING-COURTS.md`: the design brief (rules, API, quality bar, idea vocabulary, difficulty targets per station, worked example).
- Drafts: `levels-wip.tar.gz` (unpack with `tar xzf levels-wip.tar.gz`, it restores `.levels/`, which is git-ignored). Six designer agents were started and then stopped early, so there are only **5 drafts**:

| File | Station | Referee |
|---|---|---|
| `d4/s13-the-fork.js` | 13 | pass |
| `d4/s13-the-threshold.js` | 13 | pass |
| `d4/s13-the-turnkey.js` | 13 | pass |
| `d5/s17-no-shadow.js` | 17 | pass |
| `d6/s21-own-shadow.js` | 21 | **fail**: bot "cannot target socket 4" at step 13 |

None of these has been reviewed for quality by a second pair of eyes.

**Still to do for courts:**
1. Design the set. The plan was about 75 courts: six designers, four stations each (1–4, 5–8, 9–12, 13–16, 17–20, 21–24), about 13 courts each. The exact briefs used are in the session history; the gist is in the design guide plus: no tricks before station 8, doorstop grab and hand-through introduced at 9–12, splitter and two-trigger gates at 13–16.
2. Curate and grade them into 24 stations (about 3 per station).
3. Blind-playtest them through `tools/play-cli.js` (agents with no solver access), as was done for the generated set.
4. **Write a seal tool** (it does not exist yet): load `.levels/**`, run the referee, write `server/vault.bin` in the existing format (`{ v, created, per, slots: [24 arrays of level JSON with meta] }`, gzipped).
5. Remove the generator pipeline: `shared/generator.js`, `shared/ladder.js` bands (keep `STATIONS`), `tools/forge.js`, `tools/forge-worker.js`, `tools/gen-sample.js`, `tools/bot-check.js`, the `forge` script. `tests/core.test.js` uses the generator for sample courts and needs fixtures instead. Keep `shared/rng.js` (the scenery scatter uses it).
6. `server/vault.js` currently mirrors/rotates and recolours each dealt court at random. For hand-designed courts, deal them as authored and only mirror on a repeat.
7. Port `shared/tutorial.js` to `shared/build.js` (it has its own small builder).

**The shipped `server/vault.bin` is still the old generated vault (288 courts).** The game works with it, but it is not what the owner wants.

### C. Rename (not applied yet)

New file headers and the design guide use the new name. Everything user-visible still says Heliograph:
- `client/index.html` (title, boot name), `client/src/ui.js` (home heading and tagline), `server/index.js` (banner), `package.json`, `README.md`.
- Storage keys `heliograph.settings` / `heliograph.seat` and the debug handle `window.__heliograph` (used by `tools/e2e.mjs` and `tools/tour.mjs`: rename both sides together).
- Header comments across `shared/`, `server/`, `client/`.

## Known issues

- **Bot or targeting edge case.** `d6/s21-own-shadow.js` solves, but the autopilot cannot target a socket while standing on a plate (step 13). Either the bot stands in the wrong spot or `Sim._updateTarget` in `shared/sim.js` prefers the socket underfoot too strongly. A human may hit the same thing, so fix it in the sim rather than rejecting the court.
- README still describes generated courts, the forge and the old name. Rewrite once the hand-designed vault exists.
- `tools/play-cli.js` reads the vault by station and variant; fine for the new vault as long as the format is kept.
- Integrity: the server checks that a reported solve is a legal move sequence, but a browser game can be scripted. For serious play keep players in one room.

## Suggested order of work

1. `tar xzf levels-wip.tar.gz`; run `node tools/level-check.js --all .levels`.
2. Re-run the browser end-to-end test; fix anything the visual rebuild broke.
3. Finish checking the remaining objects by eye on a real GPU; tune materials; confirm there are no gaps, overhangs or flicker anywhere.
4. Apply the rename.
5. Design, curate, playtest and seal the hand-designed courts; then remove the generator.
6. Rewrite the README; run the full test pass again.

## File map

```
shared/   logic.js (rules)  solver.js  sim.js (movement)  bot.js  build.js (authoring)  tutorial.js
          generator.js, ladder.js, rng.js (generator: to be removed, see B5)
server/   index.js (http + ws)  lobby.js (match state machine)  vault.js  vault.bin
client/   index.html  styles.css  dev.html
          src/main.js (app flow)  play.js (camera, sim loop)  court.js (architecture)
              props.js (objects)  materials.js (materials, PlanarMirror)  engine.js (renderer, landscape)
              ui.js  input.js  net.js  audio.js  assets.js  deadend.worker.js
          assets/ manifest.json  tuning.json  CREDITS.md  env/ textures/ models/
tools/    level-check.js (referee)  play-cli.js (text play for agent tests)  fetch-assets.mjs
          e2e.mjs  tour.mjs  smoke.mjs  shot.mjs  (+ forge*, gen-sample, bot-check: to be removed)
docs/     DESIGNING-COURTS.md
tests/    core.test.js  lobby.test.js
```
