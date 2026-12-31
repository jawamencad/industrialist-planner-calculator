export type Side = 'top' | 'right' | 'bottom' | 'left';
export type Rotation = 0 | 1 | 2 | 3;
export type ProductType = 'Item' | 'Fluid';
export type PowerType = 'MV' | 'HV' | 'Logic' | 'Data';
export type Direction = 'input' | 'output' | 'both';
/** `edited`: changed by the user in the port editor. */
export type DataStatus = 'verified' | 'from-wiki' | 'incomplete' | 'edited';

/** A tile, or a point in tiles, from the top-left corner seen from above. */
export interface Point {
  x: number;
  y: number;
}

export interface Rect extends Point {
  width: number;
  height: number;
}

/** A pipe end. `x`, `y` is its first tile; a width of 2 is large fluid and runs right or down. */
export interface ProductPort extends Point {
  id: string;
  type: 'product';
  direction: Direction;
  width: number;
  side: Side;
  product_type: ProductType;
  /** Pipe parts: ends sharing a lane share its contents and its flow limit. */
  lane?: string;
  /** From the label in game: what the end holds, and so how much it can pass in a second. */
  capacityL?: number;
  /** Another port that is the same input in a different pipe size. */
  alternativeTo?: string;
}

/** A power node. Its centre is half a tile right and down of `x`, `y`, which can be fractional. */
export interface PowerPort extends Point {
  id: string;
  type: 'power';
  direction: Direction;
  power_type: PowerType;
  /** Transfer poles only: nodes connect to the same colour. */
  color?: string;
}

export type Port = ProductPort | PowerPort;

export interface PoleInfo {
  /** Tiles, or null while unknown. */
  range: number | null;
  /** MF/s through each node. */
  nodeCapacity: number;
  /** The Small MV Pole connects to every colour. */
  anyColor?: boolean;
}

/** Anything that can be placed: a machine, pipe, pole or battery. */
export interface PartDef {
  id: string;
  name: string;
  kind: 'machine' | 'pipe' | 'pole' | 'battery';
  tier: number;
  cost: number;
  /** Used for colour and search. */
  category?: string;
  size: { x: number; y: number };
  ports: Port[];
  dataStatus: DataStatus;
  unconfirmed?: string[];
  /** Something known about the part that its ports do not show. */
  note?: string;
  /** Tiles that can never be shared. Null means unknown, which counts as fully solid. */
  solidCore: Point[] | null;
  /** Rectangles that make up a base that is not a full rectangle. */
  footprint?: Rect[];
  /** Parts of the model standing outside the listed size. */
  extraFootprint?: Rect[];
  /** Flow limit per second for each lane of a pipe part. */
  lanes?: Record<string, number>;
  /** Contents pass between the lanes, as in a valve. Lanes are separate otherwise. */
  joinedLanes?: boolean;
  pole?: PoleInfo;
  /** No other one of this machine may stand within this many tiles. Null: there is a limit, but its size is unknown. */
  spacing?: number | null;
  /** Groups of inputs that take the same things, so that one can stand in for another. */
  twins?: string[][];
  /** What the part does in a tree farm. */
  farm?: 'controller' | 'tree' | 'sprinkler' | 'harvester' | 'output' | 'tank';
  /** How far it reaches, in tiles from its middle to the nearest edge of another part. */
  reach?: number;
  /** Needs a gamepass or a special game mode. */
  restricted?: string;
}

export interface PlacedPart {
  id: string;
  partId: string;
  /** Top-left tile of the rotated size. */
  x: number;
  y: number;
  /** Quarter turns clockwise. */
  rotation: Rotation;
  /** The step of the production line it works for. */
  step?: string;
  /** Ends its recipe does not need. */
  unused?: string[];
  /** Automatic tools leave it alone. */
  locked?: true;
  /** It may stick out past the edge of the map, across, down or both. See `border.ts`. */
  out?: 'x' | 'y' | 'xy';
  /** Colors of a pipe by lane, only for looks. See `laneKey`. */
  paint?: Record<string, string>;
}

export interface PortRef {
  part: string;
  port: string;
}

export interface Connection {
  id: string;
  from: PortRef;
  to: PortRef;
  productId?: string;
  /** Units or litres per second. */
  flow?: number;
}

export interface Wire {
  id: string;
  from: PortRef;
  to: PortRef;
  /** MF/s. */
  power?: number;
}

/** A pipe end or power node where something enters or leaves the layout. */
export interface Outside {
  id: string;
  at: PortRef;
  way: 'in' | 'out';
  /** What it is, in words. */
  name: string;
  productId?: string;
  /** Units, litres or MF per second. */
  amount: number;
  power?: 'MV' | 'HV';
}

/** Something the layout generator could not do. */
export interface Report { message: string; parts: string[] }

export type QuantumLevel = 'off' | 'simple' | 'extreme';

export interface LayoutSettings {
  quantum: QuantumLevel;
  clipping: boolean;
}

/** Tiles that automatic tools leave alone, with everything on them. */
export interface Area { x: number; y: number; width: number; height: number }

export interface Layout {
  parts: PlacedPart[];
  connections: Connection[];
  wires: Wire[];
  outside?: Outside[];
  report?: Report[];
  areas?: Area[];
  /** Colors of pipes by the product in them, only for looks. */
  colors?: Record<string, string>;
  settings: LayoutSettings;
}
