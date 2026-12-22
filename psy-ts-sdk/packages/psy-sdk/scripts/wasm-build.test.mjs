import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { brotliDecompressSync } from 'node:zlib';
import { compressWasm } from './brotli-cache.mjs';

test('Brotli cache reuses matching content and recovers from changed or damaged bytes', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'psy-br-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const file = join(dir, 'prover.br.cache');
    const encode = value => compressWasm(dir, 'prover', Buffer.from(value));
    const first = await encode('original');
    const initial = await stat(file);
    assert.deepEqual(await encode('original'), first);
    assert.equal((await stat(file)).ino, initial.ino);
    const updated = await encode('updated');
    assert.equal(brotliDecompressSync(updated).toString(), 'updated');
    await writeFile(file, 'truncated');
    assert.deepEqual(await encode('updated'), updated);
});

test('fast Brotli builds keep the release cache reusable', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'psy-br-quality-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const source = Buffer.from('repeated wasm bytes '.repeat(1024));
    const release = await compressWasm(dir, 'prover', source);
    const file = join(dir, 'prover.br.cache');
    const initial = await stat(file);
    const fast = await compressWasm(dir, 'prover', source, 4);
    assert.deepEqual(brotliDecompressSync(fast), source);
    assert.deepEqual(await compressWasm(dir, 'prover', source), release);
    assert.equal((await stat(file)).ino, initial.ino);
    assert.ok(await stat(join(dir, 'prover.q4.br.cache')));
});

test('ESM and CommonJS initialize the same web bindings for both WASM modules', async () => {
    const require = createRequire(import.meta.url);
    const esm = await import('@psy-protocol/psy-sdk');
    const cjs = require('@psy-protocol/psy-sdk');
    const circuits = [];
    for (const sdk of [esm, cjs]) {
        const prover = await sdk.loadProver();
        circuits.push(JSON.parse(prover.getSignatureCircuits()));
        const compiler = await sdk.loadCompiler();
        const result = compiler.compileSource('fn main() { let a = 1; assert_eq(a, 1, "ok"); }');
        assert.equal(result.success, true, result.error);
        assert.equal(result.compile_results.length, 1);
    }
    assert.ok(circuits[0].ZKSign);
    assert.deepEqual(circuits[0], circuits[1]);
});

test('concurrent builds can populate the same cold Brotli cache', async t => {
    const dir = await mkdtemp(join(tmpdir(), 'psy-br-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const sources = ['first', 'second', 'third'];
    const results = await Promise.all(sources.map(s => compressWasm(dir, 'prover', Buffer.from(s))));
    assert.deepEqual(results.map(bytes => brotliDecompressSync(bytes).toString()), sources);
});
