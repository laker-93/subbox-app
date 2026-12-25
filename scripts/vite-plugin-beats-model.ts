import { existsSync, readFileSync } from 'fs';
import path from 'path';
import { normalizePath, type Plugin } from 'vite';

/**
 * Serves the Beat This! model with the web player, from its own origin, so a browser that can run
 * it finds an upload's beats itself (src/renderer/features/beats).
 *
 * The model is ~83 MB and isn't in git: `pnpm run beats:fetch-model` puts it in models/, checked
 * against its hash. A build without it works, and leaves the beats to the server, as a desktop
 * build does. Its name carries the start of its hash, so a new model is a new address.
 *
 * @param repoRoot absolute path to the directory holding models/.
 */
export const beatsModel = (repoRoot: string): Plugin => {
    const file = path.resolve(repoRoot, 'models/beat-this-final0.onnx');
    const served = 'assets/beat-this-final0-ef65ff26.onnx';
    const there = existsSync(file);
    return {
        config: (_config, { command }) => ({
            define: {
                __BEATS_MODEL_FILE__: JSON.stringify(
                    !there ? null : command === 'build' ? served : `/@fs/${normalizePath(file)}`,
                ),
            },
        }),
        generateBundle() {
            if (there) {
                this.emitFile({ fileName: served, source: readFileSync(file), type: 'asset' });
            } else {
                this.warn(`no ${file}: this build leaves finding beats to the server`);
            }
        },
        name: 'subbox:beats-model',
    };
};
