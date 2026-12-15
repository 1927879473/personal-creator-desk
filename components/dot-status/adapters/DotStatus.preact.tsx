import { useEffect, useRef } from 'preact/hooks';
import type { DotStatusOptions } from '../DotStatusEngine.js';
import { mountDotStatus, type DotRuntime } from '../motion-runtime';
export function DotStatus(options: DotStatusOptions = {}) {
  const root = useRef<HTMLDivElement>(null), runtime = useRef<DotRuntime | null>(null), latest = useRef(options); latest.current = options;
  useEffect(() => { if (!root.current) return; const mounted = mountDotStatus(root.current, latest.current); runtime.current = mounted; return () => { mounted.destroy(); if (runtime.current === mounted) runtime.current = null; }; }, []);
  useEffect(() => { runtime.current?.update(options); }, [options.integrated, options.compact, options.height,options.reducedMotion,options.paused,options.loop,options.speed,options.time,options.onStateChange,options.onPausedChange]);
  return <div ref={root} />;
}
