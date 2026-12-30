import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { compressWasm } from './scripts/brotli-cache.mjs';
import resolve from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';
import typescript from '@rollup/plugin-typescript';

const wasmBrotliQuality = process.env.PSY_WASM_BROTLI_FAST === '1' ? 4 : undefined;

const input = {
    index: 'src/index.ts',
    'expert/index': 'src/expert/index.ts',
    'rpc/index': 'src/rpc/index.ts',
    'wallet/index': 'src/wallet/index.ts',
    'local-web-compiler/index': 'src/local-web-compiler/index.ts',
    'local-web-compiler/compiler': 'src/local-web-compiler/compiler.ts',
    // Keep raw wasm-bindgen entry as explicit Rollup input so exports like
    // init_chain/create_account/deploy_contract/call_contract are not pruned.
    'local-web-compiler/psy_compiler': 'src/local-web-compiler/psy_compiler.js',
    'local-web-compiler/wasm-binary': 'src/local-web-compiler/wasm-binary.ts',
    'local-web-prover/index': 'src/local-web-prover/index.ts',
    'local-web-prover/provider': 'src/local-web-prover/provider.ts',
    // Keep raw wasm-bindgen entry as explicit Rollup input so exports like
    // prove_private_note_inclusion_json are not pruned.
    'local-web-prover/psy_prover': 'src/local-web-prover/psy_prover.js',
    'local-web-prover/wasm-binary': 'src/local-web-prover/wasm-binary.ts',
};

export default {
    input,
    output: [
        {
            dir: 'dist',
            format: 'esm',
            exports: 'named',
            preserveModules: true,
            preserveModulesRoot: 'src',
            entryFileNames: '[name].mjs',
        },
        {
            dir: 'dist',
            format: 'cjs',
            exports: 'named',
            preserveModules: true,
            preserveModulesRoot: 'src',
            entryFileNames: '[name].cjs',
        }
    ],
    plugins: [
        {
            name: 'psy-package-assets',
            async buildStart() {
                // Runtime files use .mjs/.cjs. Resolve shared .d.ts files as CommonJS
                // so NodeNext supports extensionless declarations and CJS consumers.
                this.emitFile({ type: 'asset', fileName: 'package.json', source: '{"type":"commonjs"}\n' });
                await Promise.all(['prover', 'compiler'].map(async kind => {
                    const dir = `local-web-${kind}/generated`;
                    const srcDir = `src/${dir}`;
                    if (!existsSync(srcDir)) return;
                    for (const entry of readdirSync(srcDir).sort()) {
                        if (!entry.endsWith('.wasm') && !entry.endsWith('.wasm.gz')) continue;
                        const fileName = `${dir}/${entry}`;
                        const source = readFileSync(`src/${fileName}`);
                        this.emitFile({ type: 'asset', fileName, source });
                        if (entry.endsWith('.wasm')) {
                            const compressed = await compressWasm('.cache/psy-wasm', kind, source, wasmBrotliQuality);
                            this.emitFile({ type: 'asset', fileName: fileName + '.br', source: compressed });
                        }
                    }
                }));
            }
        },
        resolve({
            extensions: ['.ts', '.js'],
            moduleDirectories: ['node_modules'],
        }),
        commonjs({
            include: /node_modules/,
        }),
        typescript({
            tsconfig: 'tsconfig.build.json',
            declaration: true,
            outDir: 'dist',
            sourceMap: false,
        })
    ]
};
