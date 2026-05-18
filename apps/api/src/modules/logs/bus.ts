import { Effect, Exit, PubSub, Scope } from "effect";

export interface LogEntry {
  seq: number;
  ts: number;
  stream: "build" | "deploy" | "app";
  line: string;
}

export interface LogSubscription {
  subscription: PubSub.Subscription<LogEntry>;
  unsubscribe(): void;
}

const CHANNEL_CAPACITY = 256;
const REPLAY_BUFFER = 1000;

export class LogBus {
  private readonly channels = new Map<string, PubSub.PubSub<LogEntry>>();

  private hub(channel: string): PubSub.PubSub<LogEntry> {
    let h = this.channels.get(channel);
    if (!h) {
      h = Effect.runSync(
        PubSub.sliding<LogEntry>({ capacity: CHANNEL_CAPACITY, replay: REPLAY_BUFFER }),
      );
      this.channels.set(channel, h);
    }
    return h;
  }

  publish(channel: string, entry: LogEntry): void {
    PubSub.publishUnsafe(this.hub(channel), entry);
  }

  subscribe(channel: string): LogSubscription {
    const h = this.hub(channel);
    const scope = Scope.makeUnsafe();
    const subscription = Effect.runSync(
      PubSub.subscribe(h).pipe(Effect.provideService(Scope.Scope, scope)),
    );
    return {
      subscription,
      unsubscribe: () => Effect.runFork(Scope.close(scope, Exit.void)),
    };
  }

  cleanup(channel: string): void {
    const h = this.channels.get(channel);
    if (h) {
      Effect.runFork(PubSub.shutdown(h));
      this.channels.delete(channel);
    }
  }
}
