// Kept free of three.js imports so main.ts can check support before loading the renderer chunk.
export function hasWebGL2(): boolean {
  try {
    return !!document.createElement('canvas').getContext('webgl2');
  } catch {
    return false;
  }
}
