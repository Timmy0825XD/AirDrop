import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Redis } from 'ioredis';

export const TELEMETRY_CHANNEL = 'telemetry:events';

/** Tope de espera entre reintentos cuando Redis se cae en marcha. */
const MAX_RETRY_DELAY_MS = 5_000;

export function telemetryKey(orderId: string): string {
  return `telemetry:order:${orderId}`;
}

@Injectable()
export class TelemetryRedis implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TelemetryRedis.name);
  private client: Redis | null = null;
  private subscriber: Redis | null = null;
  private ready = false;
  private reported = false;
  /** Ya abrió una vez: desde aquí una caída se reintenta en vez de rendirse. */
  private started = false;
  private dropped = false;

  /**
   * Quién escucha el canal. Se guarda aparte porque Nest arranca los
   * `onModuleInit` del módulo en paralelo: `TelemetryPublisher` llama
   * [listen] antes de que esta conexión termine de abrir.
   */
  private readonly handlers: Array<(message: string) => void> = [];

  constructor(private readonly config: ConfigService) {}

  async onModuleInit(): Promise<void> {
    const url = this.config.get<string>('REDIS_URL');
    if (!url) {
      this.fail('Falta REDIS_URL. El reloj de vuelo no arranca.');
      return;
    }
    const options = {
      lazyConnect: true,
      maxRetriesPerRequest: 1,
      connectTimeout: 2_000,
      enableOfflineQueue: false,
      // Al arrancar falla rápido; si se cae después, reintenta cada vez más
      // espaciado (hasta 5 s). Sin esto la conexión quedaba cerrada para
      // siempre y la consola y el radar no volvían hasta reiniciar Nest.
      retryStrategy: (times: number) =>
        this.started ? Math.min(times * 500, MAX_RETRY_DELAY_MS) : null,
    };
    this.client = new Redis(url, options);
    this.client.on('error', () => {
      this.fail('Redis no conecta. El reloj de vuelo no arranca.');
    });
    try {
      await this.client.connect();
      await this.client.ping();
      this.subscriber = this.client.duplicate();
      this.subscriber.on('error', () => {
        this.fail('Redis no conecta. El reloj de vuelo no arranca.');
      });
      await this.subscriber.connect();
      this.subscriber.on('message', (channel, message) => {
        if (channel !== TELEMETRY_CHANNEL) {
          return;
        }
        for (const handler of this.handlers) {
          handler(message);
        }
      });
      await this.subscriber.subscribe(TELEMETRY_CHANNEL);
      this.watch(this.client);
      this.watch(this.subscriber);
      this.started = true;
      this.ready = true;
    } catch {
      this.fail('Redis no conecta. El reloj de vuelo no arranca.');
      this.disconnect();
    }
  }

  onModuleDestroy(): void {
    this.disconnect();
  }

  isReady(): boolean {
    return this.ready;
  }

  async write(key: string, value: string): Promise<void> {
    await this.client?.set(key, value);
  }

  async read(key: string): Promise<string | null> {
    return (await this.client?.get(key)) ?? null;
  }

  async remove(keys: string[]): Promise<void> {
    if (keys.length) {
      await this.client?.del(...keys);
    }
  }

  /** Agrega al principio y deja solo las `max` más recientes (RF-39). */
  async pushCapped(key: string, value: string, max: number): Promise<void> {
    await this.client
      ?.multi()
      .lpush(key, value)
      .ltrim(key, 0, max - 1)
      .exec();
  }

  /** Las `count` más recientes, primero la última. */
  async readList(key: string, count: number): Promise<string[]> {
    return (await this.client?.lrange(key, 0, count - 1)) ?? [];
  }

  async publish(channel: string, message: string): Promise<void> {
    await this.client?.publish(channel, message);
  }

  /** Sirve antes o después de conectar: el canal se suscribe al abrir. */
  listen(handler: (message: string) => void): void {
    this.handlers.push(handler);
  }

  /** Tras una caída, vuelve a estar listo cuando las dos conexiones reabren. */
  private watch(connection: Redis): void {
    connection.on('close', () => {
      if (!this.started) {
        return;
      }
      this.ready = false;
      if (!this.dropped) {
        this.dropped = true;
        this.logger.warn('Redis se desconectó. Reintentando…');
      }
    });
    connection.on('ready', () => {
      if (
        this.client?.status !== 'ready' ||
        this.subscriber?.status !== 'ready'
      ) {
        return;
      }
      this.ready = true;
      if (this.dropped) {
        this.dropped = false;
        this.logger.log('Redis volvió a conectar.');
      }
    });
  }

  private fail(message: string): void {
    this.ready = false;
    if (this.reported) {
      return;
    }
    this.reported = true;
    this.logger.error(message);
  }

  private disconnect(): void {
    this.started = false;
    this.ready = false;
    this.subscriber?.disconnect();
    this.client?.disconnect();
    this.subscriber = null;
    this.client = null;
  }
}
