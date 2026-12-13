import { readFileSync } from "fs";
import { join } from "path";

export class DecoderGenerator {
    generate(): string {
        return readFileSync(join(__dirname, "../../src/runtime/decoder.ts"), "utf8");
    }
}
