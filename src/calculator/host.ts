/** What the planner page offers to the calculator inside it. Saves travel as text. */
export interface CalculatorHost {
  open(design: string): Promise<string>;
  ready(design: string, calculator: CalculatorPage): void;
  changed(design: string, save: string): void;
  failed(message: string): void;
  /** A new visitor finished or skipped the first tutorial. */
  welcome(): void;
  /** The first tutorial was finished, not left. The planner goes on from there. */
  tutorialDone(): void;
}

/** What the calculator offers to the planner page. */
export interface CalculatorPage {
  /** Hands over changes that are still waiting. */
  flush(): void;
  switchVersion(version: string): Promise<void>;
}

declare global { interface Window { industrialistPlanner?: CalculatorHost } }
