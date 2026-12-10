import assert from 'node:assert/strict';
import test from 'node:test';
import nodeDeclarations from './node-declarations.mjs';

const asset = (fileName, source) => ({type: 'asset', fileName, source});

function generate(bundle, format) {
    const emitted = new Map();
    const context = {
        emitFile: file => emitted.set(file.fileName, file.source),
        error: message => { throw new Error(message); },
    };
    nodeDeclarations().generateBundle.call(context, {format}, bundle);
    return emitted;
}

test('normalizes only relative declaration edges and leaves the runtime chunk alone', () => {
    const runtime = {type: 'chunk', code: 'export const x = 1;'};
    const bundle = {
        'index.d.ts': asset('index.d.ts', 'export * from "./nested";\n//# sourceMappingURL=index.d.ts.map'),
        'index.d.ts.map': asset('index.d.ts.map', '{}'),
        'nested/index.d.ts': asset('nested/index.d.ts', Buffer.from(
            'import type { F } from "../types.js";\n'
            + 'import type { Foreign } from "vendor";\n'
            + 'export type T = F | Foreign | typeof import("../util");\n'
            + 'export type UnrelatedLiteral = "./nested";\n',
        )),
        'types.d.ts': asset('types.d.ts', 'export declare const x: 1;'),
        'util.d.ts': asset('util.d.ts', 'export declare const y: 2;'),
        'index.mjs': runtime,
    };

    assert.equal(generate(bundle, 'es').size, 0);
    assert.equal(bundle['index.d.ts'].source, 'export * from "./nested/index.js";\n');
    assert.equal(bundle['index.d.ts.map'], undefined);
    assert.strictEqual(bundle['index.mjs'], runtime);
    assert.match(bundle['nested/index.d.ts'].source, /from "\.\.\/types\.js";/);
    assert.match(bundle['nested/index.d.ts'].source, /from "vendor";/);
    assert.match(bundle['nested/index.d.ts'].source, /import\("\.\.\/util\.js"\)/);
    assert.match(bundle['nested/index.d.ts'].source, /UnrelatedLiteral = "\.\/nested";/);

    const cjs = generate(bundle, 'cjs');
    assert.equal(cjs.get('index.d.cts'), 'export * from "./nested/index.cjs";\n');
    assert.match(cjs.get('nested/index.d.cts'), /from "\.\.\/types\.cjs";/);
    assert.match(cjs.get('nested/index.d.cts'), /import\("\.\.\/util\.cjs"\)/);
    assert.match(cjs.get('nested/index.d.cts'), /from "vendor";/);
});

test('does not ship an unresolved relative type edge', () => {
    assert.throws(
        () => generate({'index.d.ts': asset('index.d.ts', 'export * from "./missing";')}, 'cjs'),
        /Cannot resolve SDK declaration '\.\/missing' from 'index\.d\.ts'/,
    );
});
