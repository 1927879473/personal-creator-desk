import { createEffect, onMount, onCleanup } from 'solid-js';
import type { DotStatusOptions } from '../DotStatusEngine.js';
import { mountDotStatus, type DotRuntime } from '../motion-runtime';
export function DotStatus(props: DotStatusOptions) {
  let root!: HTMLDivElement; let runtime: DotRuntime | null = null;
  onMount(() => { runtime = mountDotStatus(root, {...props}); });
  createEffect(() => { const options = {...props}; runtime?.update(options); });
  onCleanup(() => { runtime?.destroy(); runtime = null; });
  return <div ref={root} />;
}
