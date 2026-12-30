import type { PartDef, Port, PowerPort, ProductPort, ProductType, Side } from '../engine/types';

/**
 * Pipes, poles and batteries.
 *
 * Names, prices, flow, sizes and pole values: Industrialist Wiki (Pipes, Transfer Poles and
 * Batteries pages, read 28 December 2026). Pipe end positions: read from the pipe pictures on the
 * same page. Pole ranges: measured from the
 * user's screenshots. Entries in `unconfirmed` could not be read exactly.
 */

const end = (
  id: string, x: number, y: number, side: Side, product_type: ProductType, lane = 'main', width = 1,
  direction: ProductPort['direction'] = 'both',
): ProductPort => ({ id, type: 'product', direction, x, y, width, side, product_type, lane });

const pipe = (
  id: string, name: string, tier: number, cost: number, x: number, y: number, ports: Port[],
  lanes: Record<string, number>, extra: Partial<PartDef> = {},
): PartDef => ({
  id, name, kind: 'pipe', tier, cost, size: { x, y }, ports, lanes, solidCore: null, dataStatus: 'from-wiki', ...extra,
});

/** Straight pipe lying left to right. */
const straight = (id: string, name: string, tier: number, cost: number, length: number, type: ProductType, flow: number, width = 1) =>
  pipe(id, name, tier, cost, length, width, [
    end('a', 0, 0, 'left', type, 'main', width),
    end('b', length - 1, 0, 'right', type, 'main', width),
  ], { main: flow });

/** Square piece with ends on the given sides. */
const square = (id: string, name: string, tier: number, cost: number, type: ProductType, flow: number, sides: Side[], size = 1) =>
  pipe(id, name, tier, cost, size, size, sides.map((side, i) =>
    end('abcd'[i]!, side === 'right' ? size - 1 : 0, side === 'bottom' ? size - 1 : 0, side, type, 'main', size)), { main: flow });

const TURN: Side[] = ['right', 'bottom'];
const JUNCTION: Side[] = ['left', 'right', 'bottom'];
const SECTION: Side[] = ['left', 'right', 'top', 'bottom'];

/** Two lanes crossing: red left to right, blue top to bottom. */
const cross = (id: string, name: string, tier: number, cost: number, size: number, at: number, red: ProductType, blue: ProductType, flow: number, width = 1) =>
  pipe(id, name, tier, cost, size, size, [
    end('red_a', 0, at, 'left', red, 'red', width),
    end('red_b', size - 1, at, 'right', red, 'red', width),
    end('blue_a', at, 0, 'top', blue, 'blue', width),
    end('blue_b', at, size - 1, 'bottom', blue, 'blue', width),
  ], { red: flow, blue: flow });

const UNSURE_ROW = 'Which of the two rows the ends are on is a guess';
// Rates from the user's screenshots: the bypass is one node for both sides together, 120/s. Straight on, items go at 60/s.
const valve = (id: string, name: string, type: ProductType, straight: number) =>
  pipe(id, name, 3, 5000, 3, 1, [
    end('in', 0, 0, 'left', type, 'main', 1, 'input'),
    end('out', 2, 0, 'right', type, 'straight', 1, 'output'),
    end('side_a', 1, 0, 'top', type, 'side', 1, 'output'),
    end('side_b', 1, 0, 'bottom', type, 'side', 1, 'output'),
  ], { main: 120, straight, side: 120 }, { joinedLanes: true });
const overflow = (id: string, name: string, type: ProductType) =>
  pipe(id, name, 3, 1000, 2, 1, [
    end('in', 0, 0, 'left', type, 'main', 1, 'input'),
    end('out', 1, 0, 'right', type, 'main', 1, 'output'),
    end('side_a', 1, 0, 'top', type, 'main', 1, 'output'),
    end('side_b', 1, 0, 'bottom', type, 'main', 1, 'output'),
  ], { main: 120 }, { unconfirmed: ['Which output fills first is not known'] });
const meter = (id: string, name: string, type: ProductType) =>
  pipe(id, name, 3, 2560, 2, 2, [end('a', 0, 0, 'left', type), end('b', 1, 0, 'right', type)], { main: 120 },
    { restricted: 'Gamepass', unconfirmed: [UNSURE_ROW] });
const passthrough = (id: string, name: string, type: ProductType) =>
  pipe(id, name, 4, 50_000, 4, 2, [
    end('a', 0, 0, 'left', 'Fluid', 'main', 2),
    end('b', 3, 0, 'right', 'Fluid', 'main', 2),
    end('small_1a', 1, 0, 'top', type, 'small_1'),
    end('small_1b', 1, 1, 'bottom', type, 'small_1'),
    end('small_2a', 2, 0, 'top', type, 'small_2'),
    end('small_2b', 2, 1, 'bottom', type, 'small_2'),
  ], { main: 12_000, small_1: 120, small_2: 120 }, {});

export const PIPES: PartDef[] = [
  straight('pipe_item_1_short', 'Short Pipe', 1, 2, 1, 'Item', 6),
  square('pipe_item_1_turn', 'Pipe Turn', 1, 2, 'Item', 6, TURN),
  square('pipe_item_1_junction', 'Pipe Junction', 1, 2, 'Item', 6, JUNCTION),
  square('pipe_item_1_section', 'Pipe Section', 1, 2, 'Item', 6, SECTION),
  straight('pipe_fluid_1_short', 'Short Fluid Pipe', 1, 2, 1, 'Fluid', 6),
  square('pipe_fluid_1_turn', 'Fluid Pipe Turn', 1, 2, 'Fluid', 6, TURN),
  square('pipe_fluid_1_junction', 'Fluid Pipe Junction', 1, 2, 'Fluid', 6, JUNCTION),
  square('pipe_fluid_1_section', 'Fluid Pipe Section', 1, 2, 'Fluid', 6, SECTION),

  straight('pipe_item_3_short', 'Short Pipe2', 3, 100, 1, 'Item', 120),
  straight('pipe_item_3_medium', 'Pipe2', 3, 250, 2, 'Item', 120),
  straight('pipe_item_3_long', 'Long Pipe2', 3, 650, 4, 'Item', 120),
  square('pipe_item_3_turn', 'Pipe Turn2', 3, 100, 'Item', 120, TURN),
  square('pipe_item_3_junction', 'Pipe Junction2', 3, 100, 'Item', 120, JUNCTION),
  square('pipe_item_3_section', 'Pipe Section2', 3, 100, 'Item', 120, SECTION),
  straight('pipe_fluid_3_short', 'Short Fluid Pipe2', 3, 50, 1, 'Fluid', 120),
  straight('pipe_fluid_3_medium', 'Fluid Pipe2', 3, 150, 2, 'Fluid', 120),
  straight('pipe_fluid_3_long', 'Long Fluid Pipe2', 3, 500, 4, 'Fluid', 120),
  square('pipe_fluid_3_turn', 'Pipe Fluid Turn2', 3, 100, 'Fluid', 120, TURN),
  square('pipe_fluid_3_junction', 'Pipe Fluid Junction2', 3, 100, 'Fluid', 120, JUNCTION),
  square('pipe_fluid_3_section', 'Pipe Fluid Section2', 3, 100, 'Fluid', 120, SECTION),

  straight('pipe_large_4_short', 'Short Large Fluid Pipe', 4, 12_500, 1, 'Fluid', 12_000, 2),
  straight('pipe_large_4_medium', 'Large Fluid Pipe', 4, 25_000, 2, 'Fluid', 12_000, 2),
  straight('pipe_large_4_long', 'Long Large Fluid Pipe', 4, 50_000, 4, 'Fluid', 12_000, 2),
  square('pipe_large_4_turn', 'Large Fluid Pipe Turn', 4, 25_000, 'Fluid', 12_000, TURN, 2),
  square('pipe_large_4_junction', 'Large Fluid Pipe Junction', 4, 25_000, 'Fluid', 12_000, JUNCTION, 2),
  square('pipe_large_4_section', 'Large Fluid Pipe Section', 4, 25_000, 'Fluid', 12_000, SECTION, 2),
  passthrough('pipe_large_4_item_passthrough', 'Large Fluid Pipe Item Passthrough', 'Item'),
  passthrough('pipe_large_4_fluid_passthrough', 'Large Fluid Pipe Fluid Passthrough', 'Fluid'),

  valve('pipe_item_3_valve_control', 'Item Valve Control', 'Item', 60),
  overflow('pipe_item_3_overflow', 'Item Overflow Gate', 'Item'),
  meter('pipe_item_3_meter', 'Item Rate Meter', 'Item'),
  valve('pipe_fluid_3_valve_control', 'Valve Control', 'Fluid', 120),
  valve('pipe_fluid_3_cold_bypass', 'Cold Bypass Pipe', 'Fluid', 120),
  overflow('pipe_fluid_3_overflow', 'Overflow Gate', 'Fluid'),
  meter('pipe_fluid_3_meter', 'Fluid Rate Meter', 'Fluid'),
  pipe('pipe_fluid_3_valve', 'Pipe Valve', 3, 4000, 2, 2, [
    end('in', 0, 0, 'left', 'Fluid', 'main', 1, 'input'),
    end('out', 1, 0, 'right', 'Fluid', 'main', 1, 'output'),
  ], { main: 120 }, { unconfirmed: [UNSURE_ROW] }),
  pipe('pipe_large_4_converter', 'Large Fluid Pipe Conversion', 4, 125_000, 4, 4, [
    end('large', 1, 0, 'top', 'Fluid', 'main', 2),
    end('small_a', 3, 2, 'right', 'Fluid', 'small_a'),
    end('small_b', 3, 3, 'right', 'Fluid', 'small_b'),
    { id: 'power', type: 'power', direction: 'input', x: 3, y: 0, power_type: 'MV' },
  ], { main: 12_000, small_a: 120, small_b: 120 }, {
    joinedLanes: true,
    unconfirmed: ['The exact tiles of the ends are read from an angled picture', 'The other side may have small ends too', 'Voltage and power use are not known'],
  }),
  pipe('pipe_large_4_valve_control', 'Large Fluid Valve Control', 4, 100_000, 4, 6, [
    end('in', 1, 0, 'top', 'Fluid', 'main', 2, 'input'),
    end('out', 1, 5, 'bottom', 'Fluid', 'main', 2, 'output'),
    end('side_a', 0, 2, 'left', 'Fluid', 'side', 2, 'output'),
    end('side_b', 3, 2, 'right', 'Fluid', 'side', 2, 'output'),
  ], { main: 12_000, side: 12_000 }, { joinedLanes: true }),

  cross('pipe_item_1_intersection', 'Rusty Pipe Intersection', 1, 250, 2, 0, 'Item', 'Item', 6),
  cross('pipe_fluid_1_intersection', 'Rusty Fluid Pipe Intersection', 1, 250, 2, 0, 'Fluid', 'Fluid', 6),
  cross('pipe_mixed_1_intersection', 'Rusty Fluid Pipe and Item Intersection', 1, 250, 3, 1, 'Item', 'Fluid', 6),
  cross('pipe_item_3_intersection', 'Pipe Intersection', 3, 4000, 1, 0, 'Item', 'Item', 120),
  cross('pipe_fluid_3_intersection', 'Fluid Pipe Intersection', 3, 5000, 1, 0, 'Fluid', 'Fluid', 120),
  cross('pipe_mixed_3_intersection', 'Fluid Pipe and Item Intersection', 3, 5000, 1, 0, 'Item', 'Fluid', 120),
  cross('pipe_large_4_intersection', 'Large Fluid Pipe Intersection', 4, 200_000, 2, 0, 'Fluid', 'Fluid', 12_000, 2),
];

const COLORS = ['red', 'blue', 'green', 'yellow'];
const pole = (
  id: string, name: string, tier: number, cost: number, x: number, y: number, power_type: PowerPort['power_type'],
  nodes: number, nodeCapacity: number, range: number | null, extra: Partial<PartDef> = {}, anyColor = false,
): PartDef => ({
  id, name, kind: 'pole', tier, cost, size: { x, y }, solidCore: null, dataStatus: range === null ? 'incomplete' : 'from-wiki',
  ports: Array.from({ length: nodes }, (_, i) => ({
    id: `node_${i + 1}`, type: 'power', direction: 'both', power_type, x: x / 2 - 0.5, y: y / 2 - 0.5,
    color: nodes > 4 ? `${COLORS[i % 4]}_${i < 4 ? 'outer' : 'inner'}` : COLORS[i]!,
  })),
  pole: { range, nodeCapacity, ...(anyColor ? { anyColor } : {}) },
  unconfirmed: ['Node positions are not measured: the centre of the pole is used', ...(nodes > 4 ? ['Which node of a pair is the outer one is a placeholder'] : id === 'pole_mv' || id === 'pole_hmvt' ? ['Colour names are placeholders'] : []), ...(range === null ? ['Range is not known'] : [])],
  ...extra,
});

export const POLES: PartDef[] = [
  pole('pole_lv', 'LV Pole', 1, 5, 2, 2, 'MV', 2, 2400, 20, { restricted: 'Not available in Impossible and harder modes' }),
  pole('pole_mv_small', 'Small MV Pole', 2, 40, 2, 2, 'MV', 1, 24_000, 20, {}, true),
  pole('pole_mv', 'MV Pole', 2, 80, 2, 2, 'MV', 2, 30_000, 20),
  pole('pole_mv_advanced', 'Advanced MV Pole', 2, 2000, 4, 2, 'MV', 4, 270_000, 20),
  pole('pole_hmvt', 'HMVT', 3, 10_000, 4, 2, 'MV', 4, 1_500_000, 45),
  pole('pole_hv', 'HV Pole', 4, 2_500_000, 10, 10, 'HV', 8, 120_000_000, 150),
];

const battery = (id: string, name: string, tier: number, cost: number, x: number, y: number, restricted?: string): PartDef => ({
  id, name, kind: 'battery', tier, cost, size: { x, y }, ports: [], solidCore: null, dataStatus: 'incomplete',
  unconfirmed: ['Power node positions are not known'], ...(restricted ? { restricted } : {}),
});

export const BATTERIES: PartDef[] = [
  battery('battery_rusty', 'Rusty Battery', 1, 100, 2, 2),
  battery('battery_mv', 'MV Battery', 2, 240, 4, 2),
  battery('battery_mv_double', 'Double MV Battery', 2, 900, 4, 4),
  battery('battery_hv', 'HV Battery', 3, 17_500, 8, 6),
  // A turbine makes more than an HV Pole takes from one node. The battery takes it all and gives 180 MMF/s on, from the wiki.
  {
    ...battery('battery_hv_mk2', 'HV Battery MK2', 4, 20_000_000, 15, 15), dataStatus: 'from-wiki',
    ports: [{ id: 'node_1', type: 'power', direction: 'both', power_type: 'HV', x: 7, y: 7 }], pole: { range: 40, nodeCapacity: 180_000_000, anyColor: true },
    unconfirmed: ['The position of its power node is not measured: the centre is used', 'How long its wires can be is not known: 40 tiles are assumed'],
  },
  battery('battery_gold', 'Gold Battery', 3, 30_000, 4, 2, 'Limited'),
  battery('battery_hv_industrial', 'Industrial HV Battery', 3, 25_000, 9, 8, 'Limited'),
];

export const PARTS: PartDef[] = [...PIPES, ...POLES, ...BATTERIES];
