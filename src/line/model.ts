import type { GameVersion } from '../data/catalog';

/** One recipe on the calculator canvas, run by `count` machines. */
export interface Step {
  id: string;
  recipeId: string;
  /** Exact number, before rounding up. */
  count: number;
  /** Matching the counts never goes below this one. */
  target?: true;
  limit?: { kind: 'locked' | 'capped'; value: number };
  settings: Record<string, unknown>;
  x: number;
  y: number;
}

/** Leads from an output of one step to an input of another, both counted from 0. */
export interface Flow { id: string; from: string; output: number; to: string; input: number }

export interface LineSettings {
  global_pollution: number;
  current_month: string;
  difficulty: string;
  oreNodesEnabled: boolean;
  unlockedResearchIds?: string[];
}

/** Data the user changed in the calculator's Data Manager. It comes with an imported save. */
export type CustomData = { id: string; data: Record<string, unknown> }[];

export interface Line { steps: Step[]; flows: Flow[]; settings: LineSettings; customData?: CustomData }

export const emptyLine = (): Line => ({ steps: [], flows: [], settings: { global_pollution: 10, current_month: 'January', difficulty: 'sandbox', oreNodesEnabled: false } });

export type Side = 'input' | 'output';
export interface PortResult {
  product: string;
  name: string;
  type: 'Item' | 'Fluid';
  /** Per second, for all machines of the step together. */
  rate: number;
  connected: number;
  /** Number of connections. */
  links: number;
  temperature?: number;
  /** The machine can get rid of it. */
  voidable?: true;
  /** The amount follows what is connected, so it cannot be set. */
  variable?: true;
  /** Pipe ends of the machine that carry it, best first. Missing when the data does not say. */
  ends?: string[];
  /** What goes in and comes out again shares a name here, such as `coolant`. */
  link?: string;
  short: boolean;
  spare: boolean;
}

export interface StepResult {
  recipe: string;
  machine: string;
  machineId: string;
  inputs: PortResult[];
  outputs: PortResult[];
  power: { mvUse: number; mvOutput: number; hvUse: number; hvOutput: number };
  whole: Whole;
  /** For a steam turbine: the parts it is built from. */
  turbine?: { hpt: number; lpt: number };
  /** For a gas turbine: the parts it is built from, besides the one Generator, Exhaust, Large Compressor and Air Intake1. */
  gas?: { blades: number; chambers: number; compressors: number; intakes: number; exchangers: number };
}

/** The step with its machines rounded up. */
export interface Whole {
  machines: number;
  /** Part of their capacity that is used, from 0 to 1. */
  used: number;
  /**
   * How the spare capacity is handled. `settings`: these settings are lowered to the ones given.
   * `flow`: the machine follows its flow by itself. `idle`: the machines wait part of the time.
   * `farm`: a tree farm is built with as many trees as needed, so `settings` has its parts.
   */
  by: 'exact' | 'settings' | 'flow' | 'idle' | 'farm';
  /** For `farm`: the farm that is built, and what all of them together take in and use at full power. */
  farm?: { name: string; inputs: number[]; mv: number };
  settings: Record<string, number>;
  /** For a steam turbine: how it is built for the steam it really gets, and the HV that all of them make. Its power does not follow the steam evenly. */
  turbine?: { name: string; hpt: number; lpt: number; hvOutput: number };
  /** Power used on top of the calculated amount, for machines that draw the same at any flow. */
  extraPower?: number;
}

export interface LineProblem { severity: 'error' | 'warning'; message: string; steps: string[]; flows?: string[] }

export interface ProductTotal { product: string; name: string; type: 'Item' | 'Fluid'; rate: number; steps: string[] }

export interface Solved {
  steps: Record<string, StepResult>;
  flows: Record<string, { rate: number; temperature?: number; ok: boolean }>;
  totals: { machines: number; mvUse: number; mvOutput: number; hvUse: number; hvOutput: number; pollution: number; cost: number; models: number };
  /** Inputs with nothing connected. */
  needed: ProductTotal[];
  /** Whatever no other step takes. */
  made: ProductTotal[];
  problems: LineProblem[];
  converged: boolean;
}

export interface SolveRequest { id: number; version: GameVersion; line: Line }
export interface SolveReply { id: number; solved?: Solved; error?: string }
