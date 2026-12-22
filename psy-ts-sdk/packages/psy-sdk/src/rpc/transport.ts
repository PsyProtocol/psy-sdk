import { request as sendHttp } from "../http/request";
import { PsyError } from "../core/errors";
import type { IHTTPClient } from "../http";
import { PsyJSON } from "../utils/json";

interface RpcRequest {
    method: string;
    params: unknown;
    id: string;
    jsonrpc: string;
}

interface RequestOptions {
    headers?: Record<string, string>;
    signal?: AbortSignal;
}

export async function sendRpc<T>(
    client: IHTTPClient,
    url: string,
    request: RpcRequest,
    options: RequestOptions = {}
): Promise<T> {
    const response = await sendHttp(client, {
        method: "POST",
        url,
        signal: options.signal,
        headers: { "Content-Type": "application/json", ...options.headers },
        body: PsyJSON.stringify(request),
        responseType: "text",
    });

    if (response.statusCode >= 400) {
        const message = "Error in RPC call: " + PsyJSON.stringify(response.body);
        if (response.statusCode === 429 || response.statusCode >= 500) throw new PsyError("NETWORK_ERROR", "NetworkError: " + message);
        throw new PsyError("RPC_ERROR", message);
    }
    let payload;
    try {
        payload = PsyJSON.parse(response.body);
    } catch (cause) {
        throw new PsyError("BAD_DATA", "Invalid JSON in RPC response", cause);
    }
    if (payload && typeof payload === "object" && "id" in payload && payload.id !== request.id) {
        throw new PsyError("BAD_DATA", "RPC response ID does not match request");
    }
    const { result, error } = payload ?? {};
    if (error) {
        throw new PsyError("RPC_ERROR", `RPC error: ${error.message || PsyJSON.stringify(error)}`);
    }
    if (result === undefined) throw new PsyError("BAD_DATA", "RPC response is missing a result");
    return result as T;
}
