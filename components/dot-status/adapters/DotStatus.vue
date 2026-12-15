<script setup lang="ts">
import { onMounted, onBeforeUnmount, ref, watch } from 'vue';
import type { DotStatusOptions } from '../DotStatusEngine.js';
import { mountDotStatus, type DotRuntime } from '../motion-runtime';
const props = defineProps<DotStatusOptions>();
const root = ref<HTMLElement | null>(null); let runtime: DotRuntime | null = null;
onMounted(() => { if (root.value) runtime = mountDotStatus(root.value, { ...props }); });
watch(() => ({ ...props }), options => runtime?.update(options));
onBeforeUnmount(() => { runtime?.destroy(); runtime = null; });
</script>
<template><div ref="root" /></template>
