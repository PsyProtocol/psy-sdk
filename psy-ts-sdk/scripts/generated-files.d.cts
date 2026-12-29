// A null payload removes the file at this point in the batch.
export function writeGeneratedFiles(outputs: { path: string; data: string | Buffer | null }[]): void;
