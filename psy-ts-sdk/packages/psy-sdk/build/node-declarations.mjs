import { posix } from 'node:path';
import ts from 'typescript';

function moduleSpecifier(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        return node.moduleSpecifier;
    }
    if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) {
        return node.moduleReference.expression;
    }
    if (ts.isImportTypeNode(node) && ts.isLiteralTypeNode(node.argument)) {
        return node.argument.literal;
    }
}

function explicitRelativeSpecifier(declarations, from, specifier, extension) {
    const output = posix.join(posix.dirname(from), specifier);
    const stem = output.replace(/\.(?:js|cjs|mjs)$/, '');
    const target = [output, stem + '.d.ts', posix.join(stem, 'index.d.ts')]
        .find(candidate => declarations.has(candidate));
    if (!target) {
        throw new Error(`Cannot resolve SDK declaration '${specifier}' from '${from}'`);
    }
    const relative = posix.relative(posix.dirname(from), target.replace(/\.d\.ts$/, extension));
    return relative.startsWith('.') ? relative : './' + relative;
}

function rewriteDeclarations(declarations, name, source, extension) {
    const file = ts.createSourceFile(name, source, ts.ScriptTarget.Latest, true);
    const edits = [];
    function traverse(node) {
        const specifier = moduleSpecifier(node);
        if (specifier && ts.isStringLiteralLike(specifier) && /^\.\.?($|\/)/.test(specifier.text)) {
            const updated = explicitRelativeSpecifier(declarations, name, specifier.text, extension);
            if (updated !== specifier.text) {
                edits.push({start:specifier.getStart(file), end:specifier.getEnd(), updated});
            }
        }
        ts.forEachChild(node, traverse);
    }
    traverse(file);
    for (const {start, end, updated} of edits.sort((a, b) => b.start - a.start)) {
        source = source.slice(0, start) + JSON.stringify(updated) + source.slice(end);
    }
    return source;
}

function withoutSourceMap(source) {
    return source.replace(/^\/\/# sourceMappingURL=[^\r\n]*(?:\r?\n|$)/m, '');
}

export default function nodeDeclarations() {
    return {
        name: 'sdk-node-declarations',
        generateBundle(options, bundle) {
            const assets = Object.values(bundle)
                .filter(entry => entry.type === 'asset' && entry.fileName.endsWith('.d.ts'));
            if (!assets.length) this.error('SDK declaration source assets are missing');
            const declarations = new Map(assets.map(({fileName, source}) => [
                fileName, typeof source === 'string' ? source : Buffer.from(source).toString('utf8'),
            ]));

            for (const [name, original] of declarations) {
                // Keep one canonical ESM declaration graph for both NodeNext and Bundler.
                // NodeNext understands .js -> .d.ts substitution under package type=module.
                const esm = rewriteDeclarations(declarations, name, original, '.js');
                if (esm !== original) {
                    bundle[name].source = withoutSourceMap(esm);
                    delete bundle[name + '.map']; // New spans do not match the original map.
                }
                // The existing root/compiler require export conditions can select the
                // filename-adjacent .d.cts before falling through to the ESM types entry.
                if (options.format === 'cjs') {
                    this.emitFile({
                        type: 'asset',
                        fileName: name.replace(/\.d\.ts$/, '.d.cts'),
                        source: withoutSourceMap(rewriteDeclarations(declarations, name, original, '.cjs')),
                    });
                }
            }
        },
    };
}
