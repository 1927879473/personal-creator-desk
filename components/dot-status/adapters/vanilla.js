import { createDotStatus } from '../DotStatusEngine.js';
/** Call after the target element mounts; call the returned destroy() when removing it. */
export function mountDotStatus(element, options = {}) { return createDotStatus(element, options); }
