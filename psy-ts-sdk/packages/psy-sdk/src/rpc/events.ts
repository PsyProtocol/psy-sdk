import { PsyError, type Felt } from "../core";
import { sleep } from "./retry";
import { checkpoint } from "./transaction";

type Events = { checkpoint: bigint; error: unknown };
type Listener<E extends keyof Events> = (value: Events[E]) => void;

/** One cancellable tip poll per provider, independent of the number of listeners. */
export abstract class ProviderEvents {
    private readonly listeners: { [E in keyof Events]: Map<Listener<E>, boolean> } = {
        checkpoint: new Map<Listener<"checkpoint">, boolean>(),
        error: new Map<Listener<"error">, boolean>(),
    };
    private poller?: AbortController;
    private closed = false;

    static validatePollingInterval(interval: number) {
        if (!Number.isSafeInteger(interval) || interval < 1 || interval > 2147483647) {
            throw new PsyError("INVALID_ARGUMENT", "Invalid polling interval");
        }
    }

    protected constructor(protected readonly interval: number) {
        ProviderEvents.validatePollingInterval(interval);
    }

    abstract getLatestCheckpointId(signal?: AbortSignal): Promise<Felt>;

    on<E extends keyof Events>(event: E, listener: Listener<E>, once = false): this {
        if (this.closed) throw new PsyError("PROVIDER_DESTROYED", "Provider destroyed");
        this.listeners[event].set(listener, once);
        if (event === "checkpoint" && !this.poller) {
            this.poller = new AbortController();
            void this.poll(this.poller.signal);
        }
        return this;
    }

    once<E extends keyof Events>(event: E, listener: Listener<E>): this {
        return this.on(event, listener, true);
    }

    off<E extends keyof Events>(event: E, listener: Listener<E>): this {
        this.listeners[event].delete(listener);
        if (!this.listeners.checkpoint.size) this.stop();
        return this;
    }

    removeAllListeners(event?: keyof Events): this {
        if (event !== "checkpoint") this.listeners.error.clear();
        if (event !== "error") {
            this.listeners.checkpoint.clear();
            this.stop();
        }
        return this;
    }

    protected closeEvents() {
        this.closed = true;
        this.removeAllListeners();
    }

    private stop() {
        this.poller?.abort();
        this.poller = undefined;
    }

    private emit<E extends keyof Events>(event: E, value: Events[E]) {
        const listeners: Map<Listener<E>, boolean> = this.listeners[event];
        for (const [listener, once] of [...listeners]) {
            if (!listeners.has(listener)) continue;
            if (once) this.off(event, listener);
            const failed = (error: unknown) => {
                if (event !== "error") this.emit("error", error);
            };
            try { Promise.resolve(listener(value)).catch(failed); }
            catch (error) { failed(error); }
        }
    }

    private async poll(signal: AbortSignal) {
        let previous: bigint | undefined;
        while (!signal.aborted) {
            try {
                const tip = checkpoint(await this.getLatestCheckpointId(signal));
                if (!signal.aborted && previous !== tip) this.emit("checkpoint", tip);
                previous = tip;
            } catch (error) {
                if (!signal.aborted) this.emit("error", error);
            }
            await sleep(this.interval, signal).catch(() => undefined);
        }
    }
}
