import type { TransactionResponse } from "../rpc/transaction";

export type PsyErrorCode =
    | "INVALID_ARGUMENT" | "UNSUPPORTED_OPERATION" | "SIGNER_NOT_FOUND"
    | "USER_NOT_REGISTERED" | "REALM_NOT_FOUND" | "PROVIDER_NOT_FOUND"
    | "RPC_ERROR" | "NETWORK_ERROR" | "TIMEOUT" | "QUORUM_NOT_REACHED"
    | "TRANSACTION_NOT_FOUND" | "TRANSACTION_MISMATCH" | "TRANSACTION_REJECTED" | "SUBMISSION_UNKNOWN" | "PROVER_ERROR" | "BAD_DATA" | "PROVIDER_DESTROYED"
    | "CHAIN_IDENTITY_MISMATCH";

export class PsyError extends Error {
    readonly name = "PsyError";

    constructor(
        readonly code: PsyErrorCode, message: string, readonly cause?: unknown,
        readonly recovery?: TransactionResponse,
    ) {
        super(message);
    }
}

/** Works across the package's ESM and CommonJS entry points. */
export function isError<C extends PsyErrorCode>(error: unknown, code: C): error is PsyError & { code: C } {
    return error instanceof Error && error.name === "PsyError" && "code" in error && error.code === code;
}
