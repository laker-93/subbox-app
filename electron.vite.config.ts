import react from '@vitejs/plugin-react';
import { externalizeDepsPlugin, UserConfig } from 'electron-vite';
import { resolve } from 'path';
import conditionalImportPlugin from 'vite-plugin-conditional-import';
import dynamicImportPlugin from 'vite-plugin-dynamic-import';
import { ViteEjsPlugin } from 'vite-plugin-ejs';

const currentOSEnv = process.platform;
const electronRendererTarget = 'chrome87';

const config: UserConfig = {
    main: {
        build: {
            rollupOptions: {
                external: ['source-map-support'],
                // subbox-workspace#119: the Beat This! utilityProcess entry, out/main/beats-worker.js
                input: {
                    'beats-worker': resolve('src/main/features/core/beats/worker.ts'),
                    index: resolve('src/main/index.ts'),
                },
            },
            sourcemap: true,
        },
        define: {
            'import.meta.env.IS_LINUX': JSON.stringify(currentOSEnv === 'linux'),
            'import.meta.env.IS_MACOS': JSON.stringify(currentOSEnv === 'darwin'),
            'import.meta.env.IS_WIN': JSON.stringify(currentOSEnv === 'win32'),
        },
        plugins: [
            externalizeDepsPlugin(),
            dynamicImportPlugin(),
            conditionalImportPlugin({
                currentEnv: currentOSEnv,
                envs: ['win32', 'linux', 'darwin'],
            }),
        ],
        resolve: {
            alias: {
                '/@/main': resolve('src/main'),
                '/@/shared': resolve('src/shared'),
            },
        },
    },
    preload: {
        build: {
            sourcemap: true,
        },
        plugins: [externalizeDepsPlugin()],
        resolve: {
            alias: {
                '/@/preload': resolve('src/preload'),
                '/@/shared': resolve('src/shared'),
            },
        },
    },
    renderer: {
        build: {
            cssMinify: 'esbuild',
            minify: 'esbuild',
            modulePreload: {
                polyfill: false,
            },
            sourcemap: true,
            target: electronRendererTarget,
        },
        css: {
            modules: {
                generateScopedName: 'fs-[name]-[local]',
                localsConvention: 'camelCase',
            },
        },
        plugins: [react(), ViteEjsPlugin({ web: false })],
        resolve: {
            // In order: the first match wins, so the stub comes before '/@/renderer'.
            alias: [
                // The web player's beats engine and its wasm files stay out of the desktop build,
                // which finds beats in the main process.
                {
                    find: '/@/renderer/features/beats/engine',
                    replacement: resolve('src/renderer/features/beats/engine.stub.ts'),
                },
                { find: '/@/i18n', replacement: resolve('src/i18n') },
                { find: '/@/remote', replacement: resolve('src/remote') },
                { find: '/@/renderer', replacement: resolve('src/renderer') },
                { find: '/@/shared', replacement: resolve('src/shared') },
            ],
        },
        server: {
            port: 4343,
        },
    },
};

export default config;
