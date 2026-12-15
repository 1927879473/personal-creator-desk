export type DotPhase = 'dots' | 'earth' | 'rocket' | 'moon-phase' | 'moon-face' | 'saturn' | 'ufo' | 'alien' | 'wave';
export interface DotState { time: number; phase: DotPhase; paused: boolean }
export interface DotStatusOptions {
  height?: number; compact?: boolean; integrated?: boolean; reducedMotion?: boolean; paused?: boolean; loop?: boolean; speed?: number; time?: number;
  onStateChange?: (state: DotState) => void; onPausedChange?: (paused: boolean) => void;
}
export interface DotStatusInstance {
  readonly host: HTMLDivElement; getState(): DotState; update(time: number): void;
  setOptions(options: DotStatusOptions): void; replay(): void; next(): void; previous(): void;
  setPaused(paused: boolean): void; destroy(): void;
}
export declare const DURATION: number;
export declare const PHASES: ReadonlyArray<{time: number; id: DotPhase; label: string}>;
export declare function createDotStatus(container: HTMLElement, options?: DotStatusOptions): DotStatusInstance;
export declare function smoother(time: number): number;
export declare function normalizeOptions(options?: DotStatusOptions, base?: DotStatusOptions): DotStatusOptions;
export declare function advance(time: number, delta: number, speed: number, loop: boolean): {time:number; ended:boolean};
export declare function sample(time: number, reduced?: boolean): {time:number; phase:DotPhase; label:string; expansion:number; breath:number; dots:number[]; layers:Array<{frame:number; weight:number; scale:number; rotation:number; blur:number; dy:number}>};
