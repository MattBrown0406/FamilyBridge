// Metro resolves this module on Android even if a native audio module is linked.
// A route snapshot cannot guarantee where the next buffer will play.
export type Output = { uid: string; name: string; kind: 'wired' | 'bluetooth' | 'other' };
export function currentOutputs(): Output[] { return []; }
export function onRouteLost(_listener: () => void): () => void { return () => {}; }
export function canPlayClips(): boolean { return false; }
export function playClip(_base64: string, _standalone = false): boolean { return false; }
export function stopClip(): void {}
export function preparePlayback(): void {}
export function endPlayback(): void {}
