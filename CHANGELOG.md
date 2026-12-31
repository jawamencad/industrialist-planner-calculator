# Changelog

## 0.5 (31 December 2026, 11:51 AM PST)

### Added

- **Copy, cut and paste in the calculator**, with buttons or Ctrl+C, Ctrl+X and Ctrl+V, also from one design to another. A pasted
  power plant is separate: the planner never joins its water loops to those of the original.
- **Paste linked** (Ctrl+Shift+V) also connects the copy to the machines that supply the original, without joining the loops.
- **Gas turbines are placed** by Generate, built from their parts in the right order, with pipes for fuel, oil and water.
- **HV Poles may hang over the map edge** too, with Past the map edge in Optimize. Up to 4 of their 10 tiles stick out, which is assumed.
- Outputs that give up to 240/s, such as the methane of the Gas Cryogenic Plant, start two pipes. This needs Quantum Piping.

### Changed

- No more note about the power of Large Fluid Pipe Conversions. It is still not counted.
- A machine that feeds itself, such as a Vertical Heat Exchanger, is connected directly with Quantum Piping off too. Optimize
  takes out pipes that only lead around such a machine, and can place these machines closer together.
- Large pipes with a passthrough look like in the game: one large pipe with two dark bars across it.
- HV Transformers that turn MV into HV stand near the generators that feed them.

### Fixed

- A single HV Transformer could end up without room for its HV Battery MK2.
- Both item inputs of the Coal Power Plant were one tile off. Older designs are corrected when they open.
- An HV Transformer that makes HV is no longer fed with HV by another one.

## 0.4.1 (29 December 2026, 11:23 PM PST)

### Fixed

- The visit counter stayed at 0 for hours. It is now at most about an hour behind.

## 0.4 (29 December 2026, 10:56 PM PST)

### Added

- **Paint** colors pipes: a whole pipe, every pipe with the same product, or one piece. Color every product does it all at
  once. Colors stay when pipes are laid again or optimized.
- **The tutorial goes on in the planner** with the factory you built, from Generate to the build guide. Help starts that part
  on its own.
- **Past the map edge**, in Optimize: Cooling Towers, Exhaust Stacks and a few other large structures may hang over the edge
  of the map, with only their pipe side inside. How far the game allows it is assumed.

## 0.3 (29 December 2026, 9:43 PM PST)

### Added

**Power plants (V1.1)**
- **Ready power plants**, under Open: a coal plant that makes its own coal, drill heads, acid and filters, a coal plant
  alone, and a nuclear plant.
- The Coal Power Plant comes with readings of a running V1.1 plant, and the Nuclear Power Plant with an estimate.
  Choose Custom to enter your own. Readings in existing designs are kept.
- Modular Turbines pick the most efficient V1.1 layout for their steam. Amounts between the wiki's numbers are marked
  as an estimate.
- The planner places a finished turbine, with all its parts in one row.
- A turbine gets an HV Battery MK2, as it makes more than one node of an HV Pole takes.
- Machines run on the power that the layout makes, with HV Transformers for the MV ones. Only the rest leaves.

**Pipes**
- Generate and Optimize run small pipes through large ones with passthroughs. Before, a small pipe could find no way
  past a large one, such as the acid for a Polisher.

**Site**
- **Info**, next to Help, shows the version, when the site was last updated, and this changelog, with times in PST.

### Fixed
- A part of a turbine is built as one turbine with less steam. 0.85 turbines for 12,000 steam/s become one for 10,200, with
  the battery and wires for what it really makes.
- Optimize kept machines that share one large pipe at a fixed distance. It now moves them freely, which makes layouts with
  large machines much smaller.
- The cooled water of a Heat Exchanger is 90% of the hot water's temperature, less what the steam takes, instead of 40 °C less.

## 0.2 (29 December 2026, 6:25 PM PST)

Apart from the visit counter, all changes are in the planner. The calculator works as before.

### Added

**Piping by hand**
- **Pipe** tool (C), next to Wire, in place of Connect. It works like piping in the game:
  - Drag from one node to another to connect them, or click one and then the other.
  - Draw the same connection again to delete it, or the other way round to reverse it.
  - Drag an arrow near one of its ends to move that end, and right click it to remove it.
- Valves show three nodes, as in the game: input, bypass and output.
- Select a pipe piece to see everything it connects to, with a button to disconnect each one.
- Buttons for a whole pipe: **Select all**, **Lay again** and **Remove pipe**. Pipes that cross it stay whole.
- A button that swaps the output and bypass of a valve.

**Build guide**
- Choose the corner of your ground to start from. All positions are then counted from that corner.
- Everything that isn't part of the current step is faded.

**Optimize**
- **Even split** replaces the Valves switch. It can split with junctions and 4-way pipes first, or with valves.
- With quantum piping, a machine that feeds itself, such as a Boiler, is connected directly instead of with a pipe around it.
  Generate does this too.
- With quantum piping, a valve can send the larger share through its bypass, so no second valve is needed in front of it.
- With clipping, Blast Furnaces can overlap by 1 tile side by side.

**Checks**
- One-click fixes for existing layouts: use junctions in place of valves that only split in half, connect a machine directly to
  itself, and swap output and bypass where a valve sends too much through its output.

**Site**
- The site now has a version number, shown in Help.
- A visit counter next to Help. It uses GoatCounter, without cookies. Your designs are never sent.

### Changed

- The build guide follows the production line: some machines, the machines nearby that they feed, then the pipes between them.
  Valves come with their pipe. Each step for machines says where they go, measured from one that already stands.
- The build guide keeps your step, and the grid keeps its view, while you look at the calculator.
- Optimize uses junctions instead of valves that only split in half.
- Rows of machines with valves are packed more tightly, most of all with quantum piping.
- Optimize is faster on large designs when the goal is the smallest area. One large test design went from about 340 to 100 seconds
  for each search.
- Up close, arrows, wires and highlights stay thin, nodes stay visible, and the information box moves to a corner.
- Valve settings are worded as in the game, for example "Set its bypass to 70/s (7/8)".

### Fixed

- **Item valves had their two limits the wrong way round.** The bypass carries up to 120/s and the output up to 60/s.
- **Plastic Refinery:** the output was one tile off.
- **Plastic Production Facility:** both inputs were one tile off.
- Pipes that only pass each other, for example at an intersection, were sometimes connected by Auto-connect or Join ends. They were then
  highlighted as one pipe, even with different products in them.
- Machines that need more MV power than one line can carry now get several lines.
- The checker no longer reports an error when the soft edge of a machine lies on a pipe, with clipping on.

### When you open an older design

- Pipes at the corrected ends of the two plastic machines are moved to fit, and wrong connections between passing pipes are removed.
  A message says what was changed.
- Item valves that send more than 60/s through their output now show as a problem. With quantum piping on, Checks can often fix them with
  **Swap output and bypass**.
- If you already built a Plastic Refinery or Plastic Production Facility from an older layout, check its pipes in the game.

## 0.1 (29 December 2026, 1:27 AM PST)

The first public release: the calculator with V1.0 and V1.1, and the experimental 2D planner.
