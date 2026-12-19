// The analyser's identity, kept apart from frontend.ts so the main process can read it without
// loading onnxruntime-node: Intel Macs have no binary for it (since 1.24), and importing
// frontend.ts from index.ts crashed the app at launch there.
export const FRONTEND = 'subbox-js-logmel-1';
export const MODEL = 'beat_this-final0';
// sha256 of models/beat-this-final0.onnx (scripts/beats/fetch-model.mjs checks it).
export const MODEL_SHA256 = 'ef65ff26f2876a5e0916320fe08f300299e7776951960d48d4035a8cb70ebf7d';
