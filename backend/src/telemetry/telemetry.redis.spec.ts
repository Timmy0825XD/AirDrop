import { ConfigService } from '@nestjs/config';
import { TELEMETRY_CHANNEL, TelemetryRedis } from './telemetry.redis';

/** Redis falso: la conexión del suscriptor reparte lo que se publica. */
class FakeRedis {
  static subscribers: FakeRedis[] = [];
  static clients: FakeRedis[] = [];
  private listeners: Array<(channel: string, message: string) => void> = [];
  private channels = new Set<string>();
  private events = new Map<string, Array<() => void>>();
  status = 'ready';

  constructor(
    _url?: string,
    readonly options?: { retryStrategy?: (times: number) => number | null },
  ) {
    FakeRedis.clients.push(this);
  }

  /** Simula una caída o una reconexión de esta conexión. */
  emit(event: 'close' | 'ready') {
    this.status = event === 'close' ? 'reconnecting' : 'ready';
    for (const listener of this.events.get(event) ?? []) {
      listener();
    }
  }

  connect = jest.fn(() => Promise.resolve());
  ping = jest.fn(() => Promise.resolve('PONG'));
  disconnect = jest.fn();

  on(event: string, listener: (channel: string, message: string) => void) {
    if (event === 'message') {
      this.listeners.push(listener);
    } else {
      const list = this.events.get(event) ?? [];
      list.push(listener as () => void);
      this.events.set(event, list);
    }
    return this;
  }

  duplicate() {
    const subscriber = new FakeRedis(undefined, this.options);
    FakeRedis.subscribers.push(subscriber);
    return subscriber;
  }

  subscribe(channel: string) {
    this.channels.add(channel);
    return Promise.resolve(1);
  }

  publish(channel: string, message: string) {
    for (const subscriber of FakeRedis.subscribers) {
      if (!subscriber.channels.has(channel)) {
        continue;
      }
      for (const listener of subscriber.listeners) {
        listener(channel, message);
      }
    }
    return Promise.resolve(1);
  }
}

// Getter: jest.mock sube sobre la clase, que se busca recién al conectar.
jest.mock('ioredis', () => ({
  get Redis() {
    return FakeRedis;
  },
}));

function build() {
  const config = {
    get: () => 'redis://localhost:6379',
  } as unknown as ConfigService;
  return new TelemetryRedis(config);
}

describe('TelemetryRedis', () => {
  beforeEach(() => {
    FakeRedis.subscribers = [];
    FakeRedis.clients = [];
  });

  it('gives up at startup but retries a connection that drops later', async () => {
    const redis = build();
    const connecting = redis.onModuleInit();
    const retry = FakeRedis.clients[0].options!.retryStrategy!;

    // Mientras abre por primera vez, no reintenta: falla rápido.
    expect(retry(3)).toBeNull();
    await connecting;
    expect(retry(3)).toBe(1_500);
    expect(retry(100)).toBe(5_000);
  });

  it('is not ready while Redis is down and recovers when both reopen', async () => {
    const redis = build();
    await redis.onModuleInit();
    const [client, subscriber] = FakeRedis.clients;

    client.emit('close');
    subscriber.emit('close');
    expect(redis.isReady()).toBe(false);

    client.emit('ready');
    expect(redis.isReady()).toBe(false);
    subscriber.emit('ready');
    expect(redis.isReady()).toBe(true);
  });

  it('delivers events to a listener registered while it is still connecting', async () => {
    const redis = build();
    const received: string[] = [];

    // Nest corre los onModuleInit del módulo en paralelo: el publisher
    // escucha antes de que Redis termine de conectar.
    const connecting = redis.onModuleInit();
    redis.listen((message) => received.push(message));
    await connecting;

    await redis.publish(TELEMETRY_CHANNEL, '{"type":"telemetry"}');

    expect(redis.isReady()).toBe(true);
    expect(received).toEqual(['{"type":"telemetry"}']);
  });

  it('ignores other channels', async () => {
    const redis = build();
    const received: string[] = [];
    await redis.onModuleInit();
    redis.listen((message) => received.push(message));

    await redis.publish('otro:canal', 'nada');

    expect(received).toEqual([]);
  });
});
