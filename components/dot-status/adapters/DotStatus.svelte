<script lang="ts">
import { onMount } from 'svelte';
import type { DotStatusOptions } from '../DotStatusEngine.js';
import { mountDotStatus, type DotRuntime } from '../motion-runtime';
export let compact = false;
export let integrated = false;
export let height: DotStatusOptions['height'] = 320;
export let reducedMotion: DotStatusOptions['reducedMotion'] = undefined;
export let paused = false; export let loop = true; export let speed = 1;
export let time: DotStatusOptions['time'] = undefined;
export let onStateChange: DotStatusOptions['onStateChange'] = undefined;
export let onPausedChange: DotStatusOptions['onPausedChange'] = undefined;
let root: HTMLDivElement; let runtime: DotRuntime | null = null;
onMount(() => { runtime = mountDotStatus(root, {integrated,compact,height,reducedMotion,paused,loop,speed,...(time === undefined ? {} : {time}),onStateChange,onPausedChange}); return () => { runtime?.destroy(); runtime = null; }; });
$: runtime?.update({integrated,compact,height,reducedMotion,paused,loop,speed,...(time === undefined ? {} : {time}),onStateChange,onPausedChange});
</script>
<div bind:this={root}></div>
