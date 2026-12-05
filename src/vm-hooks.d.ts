export interface AwayFLHookTarget {
  path: string;
  name: string;
  get(): unknown;
  set(value: unknown): unknown;
  lock(value: unknown): void;
  unlock(): void;
  isLocked(): boolean;
}

export interface AwayFLHookRow {
  id: string;
  path: string;
  name: string;
  value: string;
  rawValue: unknown;
  type: string;
  source: string;
  runtime: 'AVM1' | 'AVM2';
  operation: string;
  accessCount: number;
  candidate: boolean;
  target: AwayFLHookTarget;
}

export interface AwayFLHookManager {
  setCandidates(names: string[]): void;
  getRows(): AwayFLHookRow[];
  getTargets(): Map<string, AwayFLHookTarget>;
  instrumentObjects(objects: object[]): number;
  reset(): void;
  status(): Record<string, unknown>;
}

export function installAwayFLHooks(dependencies: {
  AVM1Object?: any;
  ASObject?: any;
  avm2Settings?: any;
}): AwayFLHookManager;
