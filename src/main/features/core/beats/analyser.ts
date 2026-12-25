// The analyser's identity, kept apart from frontend.ts so the main process can read it without
// loading onnxruntime-node: Intel Macs have no binary for it (since 1.24), and importing
// frontend.ts from index.ts crashed the app at launch there.
export const FRONTEND = 'subbox-js-logmel-1';
export { MODEL, MODEL_SHA256 } from '/@/shared/beats/model';
