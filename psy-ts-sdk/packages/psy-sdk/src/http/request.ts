import { PsyError } from "../core/errors";
import type { IHTTPClient, ISimpleHTTPRequest } from "./types";

export async function request(client: IHTTPClient, input: ISimpleHTTPRequest) {
    try {
        return await client.sendRequest(input);
    } catch (cause) {
        if (input.signal?.aborted) throw input.signal.reason;
        if (cause instanceof PsyError) throw cause;
        if (cause instanceof SyntaxError) throw new PsyError("BAD_DATA", "Invalid JSON response", cause);
        throw new PsyError("NETWORK_ERROR", cause instanceof Error ? cause.message : "NetworkError", cause);
    }
}
