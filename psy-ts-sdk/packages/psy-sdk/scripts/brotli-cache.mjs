import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { brotliCompress, constants } from 'node:zlib';

const compress = promisify(brotliCompress);
const releaseQuality = 11;

// One entry per asset and compression quality. The digest binds the compressed payload to its inputs,
// so a truncated file or a changed encoder is a cache miss.
export async function compressWasm(dir, name, source, quality = releaseQuality) {
    const key = quality === releaseQuality ? name : `${name}.q${quality}`;
    const file = join(dir, key + '.br.cache');
    const hash = createHash('sha256').update(`${process.versions.brotli}:${quality}:`).update(source);
    const checksum = bytes => hash.copy().update(bytes).digest();
    try {
        const cached = await readFile(file);
        const bytes = cached.subarray(32);
        if (checksum(bytes).equals(cached.subarray(0, 32))) return bytes;
    } catch (error) {
        if (error.code !== 'ENOENT') throw error;
    }

    const bytes = await compress(source, { params: { [constants.BROTLI_PARAM_QUALITY]: quality } });
    await mkdir(dir, { recursive: true });
    const temp = file + '.' + randomUUID();
    await writeFile(temp, Buffer.concat([checksum(bytes), bytes]));
    await rename(temp, file);
    return bytes;
}
