import { useEffect, useRef } from 'react';
import type { CSSProperties } from 'react';
import type { DotStatusOptions } from './DotStatusEngine.js';
import { mountDotStatus, type DotRuntime } from './motion-runtime';
export interface DotStatusProps extends DotStatusOptions { className?: string; style?: CSSProperties }
export function DotStatus({ className, style, ...options }: DotStatusProps = {}) {
  const root = useRef<HTMLDivElement>(null);
  const runtime = useRef<DotRuntime | null>(null);
  const latest = useRef(options); latest.current = options;
  useEffect(() => {
    if (!root.current) return;
    const mounted = mountDotStatus(root.current, latest.current); runtime.current = mounted;
    return () => { mounted.destroy(); if (runtime.current === mounted) runtime.current = null; };
  }, []);
  useEffect(() => { runtime.current?.update(options); }, [options.integrated, options.compact, options.height, options.reducedMotion, options.paused, options.loop, options.speed, options.time, options.onStateChange, options.onPausedChange]);
  return <div ref={root} className={className} style={style} />;
}
export default DotStatus;
