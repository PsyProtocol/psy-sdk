export * from "./rpc";
export * from "./utils/felt";
export * from "./local-prover-rpc";
export * from "./wallet";
export * from "./bridge";

export type { PsyCompileResult, PsyInterpretResult, PsyProjectInput, PsyInterpretRequest } from "./local-web-compiler/compiler";

export async function loadCompiler(url?: URL) {
    const compiler = await import("./local-web-compiler/compiler");
    await compiler.preloadCompiler(url);
    return compiler;
}

export async function loadProver(url?: URL) {
    const prover = await import("./local-web-prover/index");
    await prover.preloadProver(url);
    return prover;
}
