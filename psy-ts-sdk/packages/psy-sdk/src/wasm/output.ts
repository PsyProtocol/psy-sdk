import { writeGeneratedFiles } from "../../../../scripts/generated-files.cjs";
import { dirname, join } from "node:path";
import { lstatSync, mkdirSync } from "node:fs";

// The build selects the root. Only allow simple relative components below it.
export function wasmOutputPath(root: string, relative: string): string {
    const parts = relative.split("/");
    if (parts.some(part => !/^[a-zA-Z0-9_.-]+$/.test(part) || part === "." || part === "..")) {
        throw new Error("Invalid WASM output path");
    }
    if (!lstatSync(root).isDirectory()) throw new Error("Unsafe WASM output root");
    let path = root;
    for (const [index, part] of parts.entries()) {
        path = join(path, part);
        const entry = lstatSync(path, { throwIfNoEntry: false });
        if (index < parts.length - 1) {
            if (entry && !entry.isDirectory()) throw new Error("Unsafe WASM output directory");
        } else if (entry && (!entry.isFile() || entry.nlink !== 1)) {
            throw new Error("Unsafe WASM output file");
        }
    }
    return path;
}

export function writeWasmOutputs(root: string, outputs: Record<string, string | Buffer | null>): void {
    const files = Object.entries(outputs).map(([name, data]) => {
        const path = wasmOutputPath(root, name);
        for (let parent = dirname(name); parent !== "."; parent = dirname(parent)) {
            if (Object.prototype.hasOwnProperty.call(outputs, parent)) throw new Error("Conflicting WASM output paths");
        }
        return { path, data };
    });
    // Validate the whole batch before creating any output directories.
    const directories = new Set(files.filter(file => file.data !== null).map(file => dirname(file.path)));
    for (const dir of directories) mkdirSync(dir, { recursive: true });
    writeGeneratedFiles(files);
}
