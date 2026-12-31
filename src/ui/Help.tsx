import { startWithExample } from '../state/tour';
import { Credits } from './Credits';
import { Dialog } from './Dialog';

const KEYS: [string, string][] = [
  ['Drag empty space, or right or middle drag', 'Move the view'], ['Scroll', 'Zoom'], ['F', 'Show the selection, or everything'],
  ['Shift + drag', 'Select an area'], ['Shift + click', 'Add to the selection'], ['Middle click a part', 'Place another one'],
  ['R, Shift + R', 'Turn. While drawing pipes: bend the other way'], ['Arrow keys', 'Move by 1 tile, with Shift by 5'],
  ['Delete or X', 'Delete'], ['Ctrl + C, X, V, D', 'Copy, cut, paste, duplicate'], ['Ctrl + Z, Ctrl + Y', 'Undo, redo'],
  ['V, P, C, W, L, B', 'Select, draw pipe, pipe, wire, lock area, paint'], ['Ctrl or Shift while wiring', 'Continue from the second end, or keep the first'], ['Right click an arrow while piping', 'Take it out'], ['Esc or right click', 'Stop'],
];

export const Help = ({ onClose }: { onClose: () => void }) => (
  <Dialog title="Help" onClose={onClose}>
    <h3>Calculator</h3>
    <p>This is the Industrialist Calculator by Pollywrath. Its own Help button explains how to use it. Your work there is saved in the open design. Its Saves menu is extra, for keeping copies.</p>
    <p>Build list shows how many whole machines to build and what to set on each one, so that the total flow stays the same.</p>
    <p>The Theme menu of the calculator changes the colours of the planner too.</p>
    <p>Import opens planner files and saves exported from the calculator.</p>
    <h3>Planner</h3>
    <p><button className="primary" onClick={() => { onClose(); void startWithExample(); }}>Start the planner tutorial</button> It opens a finished Gearbox factory in a new design and shows every tool, from Generate to the build guide. The calculator's first tutorial goes on into it by itself.</p>
    <p>Point at a pipe to light up its whole line and see what flows through it. Point at a machine to see what goes in and out at each end.</p>
    <p>Generate layout turns the line in the calculator into whole machines, pipes and poles. It replaces the layout, and Undo brings the old one back. What it could not do is listed on the right. Yellow arrows show what has to come in, purple arrows what goes out.</p>
    <p>Optimize makes the layout smaller, cheaper, or lighter on models. It works in the background, and you can stop at any time and apply the best result so far. Pick a goal, and choose whether equal machines have to stand together. With Clipping on, it may push machines into each other's soft edges. With Quantum piping on, it may join machines without pipes and let two pipes share the same tiles (dual piping). Extreme also uses places that need the free camera. Even split divides what machines share: with junctions and 4-way pipes where the numbers allow it, or with a valve for each machine. The build guide tells you what to set the valves to. With Quantum piping on, a machine that feeds itself, such as a Boiler with its own water, is connected directly without a pipe. Lock what has to stay where it is: select it and press Lock, or drag over an area with Lock area.</p>
    <p>Past the map edge, in Optimize, lets a few large structures hang over the edge of the map with only their pipe side inside: Cooling Towers, Exhaust Stacks, Underground Waste Facilities, HV Poles and, if you choose it, Coal Power Plants. The red frame shows the edge, and Area counts only what is inside it. You can also move such a structure yourself and tick May stick out past the map edge. How far the game lets them out is assumed.</p>
    <p>Blocks, on the left, keeps an arrangement you like, so you can place it again and again in any design.</p>
    <p>With Reroute on, moving a machine lays its own pipes and wires again and leaves the rest alone. Pipes you drew by hand stay, unless the move breaks them.</p>
    <p>A Tree Farm step in the calculator becomes a whole farm: trees, harvesters, sprinklers, water tanks, outputs and a controller. It gets only the trees it needs: 0.01 of a 600 tree farm is a farm of 6 trees. Optimize moves a farm as one block. Water goes to one tank only.</p>
    <p>With Clipping on, machines may overlap where both have a darker edge. Two furnaces can stand so that their inputs lie on the same tile. One pipe end then feeds both, and Optimize looks for such places.</p>
    <p>Layers, under Totals, hides wires, pipes or machines, or fades the machines. It only changes the view.</p>
    <p>Build guide lists what to place, where, and what to connect, step by step. Pick the corner of your ground where you want to start. From there it follows the line: some machines, the machines nearby that they feed, and then the pipes between them. When the next machines are far away, the pipe comes first and leads you there. Valves come with their pipe. Everything that does not belong to the step on show is faded.</p>
    <p>Pick a part on the left and click the grid to place it. Yellow ends are inputs, purple ends are outputs.</p>
    <p>Pipe ends that face each other connect by themselves once the line reaches a machine output. Pipes that only pass each other stay apart. Click a piece of a pipe to select all of that pipe, lay it again, or remove it. Pipes that cross it stay whole. Pipe is for changing what is connected to what, as in the game: drag from one node to another to lead an arrow there, or click one and then the other. The same once more takes the arrow out. Drag an arrow near one of its ends to move that end, and right click it to take it out. It does not matter how far apart the nodes are, so this is also how quantum piping is done. A valve has three nodes: its input, its bypass in the middle, and its output. Scroll in to see them well. Wires are hidden meanwhile. A glow behind the arrow marks it: orange is Simple, pink is Extreme, and a wide red one breaks a rule.</p>
    <p>Pipes look like in the game: square ones carry items and round ones fluids. Item pipes are bronze and fluid pipes are light blue, to tell them apart. Each piece has a node, and the arrows go from node to node in the colour of the node they leave. Where items and fluids cross, red is the item and blue is the fluid.</p>
    <p>Paint colors pipes, to tell them apart. Pick a color, then click a pipe to color all of it, every pipe with the same product, or one piece. Color every product does it all at once. Colors stay when pipes are laid again or optimized, and change nothing else.</p>
    <table><tbody>{KEYS.map(([k, what]) => <tr key={k}><th>{k}</th><td>{what}</td></tr>)}</tbody></table>
    <h3>Good to know</h3>
    <p>Your designs are saved in this browser only, and are not sent anywhere. The public site counts visits, see Credits. Clearing the browser's data deletes them, so use Export to keep a copy.</p>
    <p>The planner is very experimental. Some game rules in it are assumed, and its designs, optimizations, clipping and quantum piping are not all tested in the game. V1.1 machines and recipes are experimental too. Try a small part first.</p>
    <Credits />
  </Dialog>
);
