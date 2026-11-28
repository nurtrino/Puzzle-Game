# Designing courts

Every court in The Pauli Exclusion Principle is drawn by hand around one idea. Nothing is generated. This guide is the brief for anyone (person or agent) who designs them.

The worked example at the end, *The Lintel*, is public and is not used in the tournament.

## 1. What the player can do

The player walks freely in first person, but the logic is on a grid of 3 m tiles.

- **Walls** stop the player, the player's reach, and light.
- **Glass** stops the player and reach. Light passes.
- **Veil**: light passes. The player passes only with empty hands. No reaching through it.
- **Gate**: closed, it is a wall. Open, it is open floor. A gate is open exactly while *all* the plates and receivers wired to it are active. Nothing latches: the moment a trigger stops, the gate shuts (the player is pushed to whichever side they are standing on).
- **Emitter**: fires a beam of one colour (amber, cyan, rose) along a row or column. It fills its tile; the tile cannot be walked on.
- **Receiver**: active while a beam *of its own colour* reaches it, from any side. Fills its tile. A beam stops at a receiver or an emitter.
- **Socket** (a brass ring in the floor): the only kind of place an object can be set down. One object per socket.
- **Pressure plate**: a socket that is also a trigger. Active while *any* object stands on it, or while the player stands on it.
- The player carries **one** object at a time.
  - **Mirror**: turns a beam 90°. Two facings: `/` sends east↔north and west↔south; `\` sends east↔south and west↔north. The player can turn a mirror that stands on a socket (it flips between the two).
  - **Block**: stops a beam.
  - **Splitter**: the beam continues straight *and* a copy is turned as a mirror would (`/` or `\`). Can be turned.
- Objects do not block walking (the player steps around them). The player does not block light. Beams of any colours cross freely.
- **Reach**: the player can take, set down or turn at a socket in the tile they stand in, or in a tile directly north/south/east/west of them if the edge between is open floor or an *open* gate. Never diagonally, never through wall, glass, veil or a closed gate.
- **Standing on a plate**: while standing on it the player still has that reach. So a player can hold a gate open with their own weight and hand an object through it. To walk anywhere they must step off, which releases the plate first.
- The player wins by walking onto the exit tile.

Three consequences worth knowing, because good courts are built from them:

1. *Doorstop grab.* A weight on a plate holds the gate beside it open. Walk through, turn round, and take the weight back through the open doorway. The gate shuts behind you and you have kept the weight.
2. *Hand-through.* Stand on a plate that opens the gate beside it. You cannot walk through (stepping off shuts it), but you can set an object down on, or take one from, a socket just beyond.
3. *Any object is a weight.* A mirror or splitter on a plate presses it, and still handles light.

## 2. Authoring

A court is a small JavaScript file using `shared/build.js`. Tiles are `(x, y)` with `(0,0)` in the north-west corner, x to the east, y to the south. The outer wall is automatic.

```js
import { court } from '../../shared/build.js';

export const meta = {
  name: 'The Lintel',
  idea: 'One sentence: what the player has to realise.',
  station: 8, // intended difficulty, 1 (first) to 24 (last)
};

const c = court(7, 3); // width, height
c.wallE(3, 0, 2); // north-south wall on the EAST side of column 3, rows 0..2
c.wallS(1, 0, 4); // east-west wall on the SOUTH side of row 1, columns 0..4
c.glassE(x, y0, y1);
c.glassS(y, x0, x1);
c.veilE(x, y);
c.veilS(x, y); // one tile wide
c.openE(x, y);
c.openS(x, y); // cut an open doorway into a wall line
const p = c.plate(x, y); // returns a handle
const s = c.socket(x, y); // returns a handle
c.emitter(x, y, 'E', 'amber'); // direction E|S|W|N, colour amber|cyan|rose
const r = c.receiver(x, y, 'amber'); // returns a handle
c.gateE(x, y, p); // gate on the east edge of (x,y), opened by p
c.gateS(x, y, p, r); // two triggers: needs both at once
c.mirror(s, '/');
c.block(s);
c.splitter(s, '\\');
c.start(x, y, 'E');
c.exit(x, y);
export default c.done();
```

Each plate and each receiver drives exactly one gate. A gate replaces one tile-wide stretch of a wall line.

## 3. The referee

```bash
node tools/level-check.js path/to/court.js
node tools/level-check.js --all path/to/folder
```

It prints the court as text, then tells you:

- **The shortest solution**, move by move, found by exhaustive search. *This is the truth.* If it is shorter than, or different from, what you intended, your court has a hole. Fix the court.
- **Difficulty score** and the station it corresponds to.
- **Which techniques are truly required**: whether the court can be solved without reaching through a doorway, and without standing on a plate.
- **NOTES**: any object, socket, gate, emitter, pane or veil that could be removed without changing the solution. A NOTE means that part of your court does nothing.
- **Dead ends**: how many reachable situations can no longer be finished.
- **WARNINGS / ERRORS**: architectural faults (unframed doors, sealed pockets, a door opening onto an instrument, a beam fired into a wall).
- Whether the autopilot could physically walk it.

A court is acceptable only at `VERDICT: PASS` with no NOTES (one exception below).

## 4. The craft

**One idea.** Each court exists to make the player realise one thing. Write that sentence first (`meta.idea`). If you cannot, there is no court yet. Harder courts may ask for two or three realisations that depend on each other, but each must be nameable.

**Economy.** Every wall, object, socket, gate and pane earns its place. The referee's NOTES are failures. The only exception: from station 13 upward you may keep *one* spare socket if it makes a tempting wrong plan possible, and you say so in `meta.decoy`.

**The intended solution is the shortest solution.** Players find shortcuts. The referee finds them first.

**Difficulty comes from thought, not length.** A court that needs twenty obvious moves is worse than one that needs seven surprising ones. Stay within the move cap for your station (table below). Prefer plans where a move *undoes* something that looked finished, where the obvious first move is wrong, or where an object has to do two jobs.

**Fair.** Everything is visible; nothing is hidden or timed. A player who knows the rules can reason the whole solution out before touching anything. In stations 1 to 8 the first natural move should never ruin the court. Later, dead ends are allowed (the game detects them and offers a reset), but a court that is mostly dead ends is a trap, not a puzzle.

**Legible architecture.** These are built places, not mazes.

- As small as the idea allows. Typical sizes run from 4×3 to 8×7. Never above 9×9.
- Rooms are rectangles. Doors, panes and veils sit *in* wall lines, framed by wall on both sides.
- No free-standing wall stubs, no one-tile pockets, no corridors that go nowhere.
- Instruments stand with their backs to a wall. Beams should cross open space where the player can see them.
- The player should see the heart of the problem from the start tile, or within a few steps.
- Symmetry and alignment are welcome. If a wall could be one tile shorter, make it shorter.

**Variety.** Within your set, no two courts rest on the same realisation. Vary size, shape, which objects appear, which colours, and how many rooms.

**Original.** Every design is your own. Do not reproduce a puzzle from any published game.

### A vocabulary of ideas

Starting points, not a checklist. The best courts combine two in a way that surprises.

| | Idea | The realisation |
|---|---|---|
| a | Turn the beam | The mirror belongs where the emitter's line meets the receiver's line. |
| b | Clear the path | Something stands in the beam, and where you put it instead matters. |
| c | Any object is a weight | The mirror can hold the plate. |
| d | Two jobs, one object | The thing holding the gate is the thing you need elsewhere. Find a stand-in, or an order. |
| e | Doorstop grab | Take the weight back through the doorway it is holding open. |
| f | Hand-through | Your own weight opens the gate just long enough to pass something across. |
| g | Light as a doorstop | A lit receiver holds a gate with nothing left on your side of it. |
| h | Beam through the doorway | The beam's path runs through a gate, so the gate's state decides the light. |
| i | Window shot | Glass lets you light something in a room you cannot carry a mirror into. |
| j | Veil logistics | You can cross, your objects cannot. What is on which side, and what other way round is there? |
| k | One beam, two targets | The splitter feeds two receivers, or weighs a plate without cutting the beam. |
| l | Colour discipline | Two beams, receivers that care which one. One mirror cannot serve both the way you first hope. |
| m | Both at once | A gate with two triggers. |
| n | Self-sealing | The move that opens one gate shuts another. |
| o | Leapfrog | Two objects take turns holding consecutive gates. |
| p | The return trip | You have to come back out with something. Plan the way out before going in. |
| q | Mirror as a switch | One mirror, two receivers at right angles. Turning it chooses the gate, and you need both. |

### Difficulty targets

| Stations | Score band | Object moves (cap) | Character |
|---|---|---|---|
| 1–2 | 1.5–3.8 | 2–3 (4) | One object, one obvious idea. |
| 3–4 | 3.8–6.4 | 3–5 (5) | One idea with a small wrinkle. |
| 5–6 | 6.2–8.8 | 4–6 (7) | Two ideas in a row. |
| 7–8 | 8.6–11.2 | 5–7 (8) | First real "that is not what that object is for". |
| 9–10 | 11.0–13.6 | 6–8 (9) | A trick is required (reach or hand-through) or order matters. |
| 11–12 | 13.4–16.0 | 7–9 (10) | Two dependent realisations. |
| 13–14 | 15.8–18.4 | 8–10 (11) | Three rooms of consequence; something must be undone. |
| 15–16 | 18.2–20.8 | 9–11 (12) | The obvious plan fails late. |
| 17–18 | 20.6–23.2 | 10–12 (13) | Several objects each with two jobs. |
| 19–20 | 23.0–25.8 | 11–13 (14) | Summit approach: a chain where every link is forced. |
| 21–22 | 25.6–28.8 | 12–14 (15) | Summit. |
| 23–24 | 28.6–34 | 13–15 (16) | The hardest things you can make that are still fair. |

The score is a guide; your judgement of how hard the *realisation* is matters as much. A court can sit a station or two away from where its score points if you can say why.

## 5. Worked example: The Lintel (station 8)

> *The mirror you need for the beam is the very thing holding the first gate open. Fetch a stand-in before you move it.*

```
    x0  x1  x2  x3  x4  x5  x6
   +───+───+───+───+───+───+───+
y0 │E>a --- -0- ---│.B.    │   │
   +   +   +   +   +   +   +   +
y1 │@   _M\        a       B X │
   +   +   +   +   +   +   +   +
y2 │.2.     (a)    │       │   │
   +───+───+───+───+───+───+───+
gate A opens when the plate at (1,1) is held
gate B opens when the receiver at (2,2) is lit
```

```js
const c = court(7, 3);
c.wallE(3, 0, 2);
c.wallE(5, 0, 2);
c.emitter(0, 0, 'E', 'amber');
const turn = c.socket(2, 0);
const eye = c.receiver(2, 2, 'amber');
const plate = c.plate(1, 1);
const shelf = c.socket(0, 2);
const store = c.socket(4, 0);
c.gateE(3, 1, plate);
c.gateE(5, 1, eye);
c.mirror(plate, '\\');
c.block(store);
c.start(0, 1, 'E');
c.exit(6, 1);
```

Why it works as a court:

- The player sees a beam going nowhere, a receiver below an empty ring, and a mirror. The first thought is "move the mirror to the ring". Doing so shuts gate A, which was the way to the exit.
- The stand-in (the block) is visible through the open gate. The spare ring at (0,2) is needed because hands hold one thing.
- Six moves, one of which undoes progress. Nothing can be removed: the referee reports no NOTES and no dead ends.
