/**
 * Every game rule the checker uses, with where it came from.
 *   wiki     stated on the Industrialist wiki
 *   seen     seen in game
 *   assumed  worked out and not tested in game yet: correct it here, nowhere else
 */
export type RuleSource = 'wiki' | 'seen' | 'assumed';

const rule = <T>(value: T, source: RuleSource, note: string) => ({ value, source, note });

export const RULES = {
  studsPerTile: rule(2, 'wiki', 'The Large Fluid Valve Control is 12x8 studs in the pipe list and 6x4 tiles in its clipping drawing.'),
  outputRange: rule(3, 'wiki', 'The output end must be within about 3 tiles (6 studs) of any pipe end on the receiving model.'),
  outputRangeMeasure: rule('nearest tile centres, straight line' as const, 'assumed', 'The wiki does not say where the range is measured from.'),
  touchAnyEnd: rule(true, 'wiki', 'The two models may touch at any of their pipe ends.'),
  partialTouch: rule(true, 'wiki', 'It does not matter how much the ends overlap, as long as they touch.'),
  touchByOverlap: rule(true, 'seen', 'With clipping, two ends sharing a tile connect without a pipe. Confirmed by the user.'),
  clippedNeighbours: rule(1, 'seen', 'When two models are clipped together, ends this many tiles apart join directly and need no quantum piping. The wiki shows it for the Large Turbine and Boiler, and the user confirmed it.'),
  sameMachineFree: rule(true, 'wiki', 'Ports on the same model connect at any distance. That works with Quantum Piping switched off too. The user showed it with a Vertical Heat Exchanger.'),
  clipSoftOnly: rule(true, 'seen', 'Models may only overlap where both have a soft edge. From the user: two machines with a soft edge of 1 tile go 1 tile into each other, not 2.'),
  clipMinSize: rule(3, 'wiki', 'Only structures of 6 studs or larger can clip.'),
  clipOverPipes: rule(true, 'seen', 'The soft edge of a machine may lie on top of a pipe, although the wiki says that small structures cannot clip. Seen in the video "1u/s Gearbox Factory Tutorial" by Fizzy Gamer: the backs of Coal Drills (6:20) and a Natural Gas Well (34:55).'),
  clipSizeMeasure: rule('longest side' as const, 'assumed', 'The wiki does not say which side the 6 studs refers to.'),
  simpleQuantumDistance: rule(8, 'assumed', 'Longer or hidden connections count as Extreme.'),
  poleRangeMeasure: rule('pole centre to node centre, straight line' as const, 'assumed', 'The game shows a circle centred on the pole. Which point of the other model has to be inside is not tested.'),
  polePairRange: rule('shorter range' as const, 'assumed', 'Two poles with different ranges use the shorter one.'),
  spacingMeasure: rule('centre to centre, same machine' as const, 'assumed', 'While placing a Mineshaft Drill the game shows a circle of 60 tiles around its middle. That the middle of the next drill has to stay outside, and that only the same machine counts, is not tested.'),
  farmMeasure: rule('centre to nearest edge' as const, 'assumed', 'Where the ranges of tree farm parts are measured from. The circles are measured in the game. That touching one is enough follows from wiki pictures of a sprinkler and a harvester, and is assumed for the controller. The distances are in `data/confirmed.ts`.'),
  sprinklersPerTank: rule(3, 'wiki', 'One Tree Farm Water Tank serves up to 3 sprinklers. More tanks raise this without needing water themselves.'),
  sharedInput: rule(true, 'seen', 'Two clipped furnaces whose inputs lie on the same tile are both fed by one pipe. Confirmed by the user.'),
  lvIsMediumVoltage: rule(true, 'assumed', 'The wiki says LV Poles connect to all types of machines. HV is still treated as separate.'),
  borderInside: rule(8, 'assumed', 'How many tiles of a large structure stay inside when the rest sticks out past the edge of the map. The user says that a Cooling Tower can be clipped out like this, and about 8 of its 50 tiles are inside in their picture. The smallest possible number is not tested.'),
  borderInsidePole: rule(6, 'assumed', 'The same for an HV Pole, 10 tiles wide. The user says that it can be clipped out too, but not how far. Its wires are taken to meet in the middle, which stays inside.'),
  modelsPerPart: rule(1, 'wiki', 'Each building or pipe.'),
  modelsPerConnection: rule(2, 'wiki', 'Each pipe connection.'),
  modelsPerWire: rule(2, 'wiki', 'Each wire.'),
  modelLimit: rule(100_000, 'wiki', 'World limit. It can be raised to 150,000.'),
} as const;
