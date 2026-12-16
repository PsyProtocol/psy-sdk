import { existsSync, readFileSync } from 'node:fs';
import { brotliCompressSync, constants } from 'node:zlib';
import resolve from '@rollup/plugin-node-resolve';
import commonjs from '@rollup/plugin-commonjs';
import typescript from '@rollup/plugin-typescript';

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
            buildStart() {
                // Runtime files use .mjs/.cjs. Resolve shared .d.ts files as CommonJS
                // so NodeNext supports extensionless declarations and CJS consumers.
                this.emitFile({ type: 'asset', fileName: 'package.json', source: '{"type":"commonjs"}\n' });
                for (const kind of ['prover', 'compiler']) {
                    const dir = `local-web-${kind}/generated`;
                    const fileName = `${dir}/psy_${kind}_bg.wasm`;
                    if (!existsSync(`src/${fileName}`)) continue;
                    const source = readFileSync(`src/${fileName}`);
                    this.emitFile({ type: 'asset', fileName, source });
                    const previous = `dist/${fileName}`;
                    const reuse = existsSync(previous + '.br') && existsSync(previous) && readFileSync(previous).equals(source);
                    const compressed = reuse ? readFileSync(previous + '.br') : brotliCompressSync(source, {
                        params: { [constants.BROTLI_PARAM_QUALITY]: 11 }
                    });
                    this.emitFile({ type: 'asset', fileName: fileName + '.br', source: compressed });
                }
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
