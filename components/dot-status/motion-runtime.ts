import { createDotStatus, type DotStatusOptions, type DotStatusInstance } from './DotStatusEngine.js';
/** Called only by framework mount hooks. Updating never recreates the shadow tree. */
export function mountDotStatus(element: HTMLElement, options: DotStatusOptions = {}) {
  let instance: DotStatusInstance | null = createDotStatus(element, options);
  return {
    get instance() { return instance; },
    update(next: DotStatusOptions) { instance?.setOptions(next); },
    destroy() { instance?.destroy(); instance = null; }
  };
}
export type DotRuntime = ReturnType<typeof mountDotStatus>;
