import {
  PersistentTransport,
  ShortLivedTransport,
  type FastshCallResult,
  type FastshTransport,
  type TransportCallOptions,
  type TransportOptions,
} from './transport.js'

export interface WorkerOptions {
  exePath: string
  root?: string
  cwd?: string
  persistent: boolean
  version?: string
}

export type TransportFactory = (
  options: TransportOptions & { persistent: boolean },
) => FastshTransport

export function defaultTransportFactory(
  options: TransportOptions & { persistent: boolean },
): FastshTransport {
  return options.persistent ? new PersistentTransport(options) : new ShortLivedTransport(options)
}

/** 一个按 (workspaceRoot | sandboxMode | writableRoots) 隔离的 FastSH 工作单元。 */
export class FastshWorker {
  readonly persistent: boolean
  private transport: FastshTransport | undefined

  constructor(
    private readonly options: WorkerOptions,
    private readonly factory: TransportFactory = (transportOptions) =>
      defaultTransportFactory({ ...transportOptions, persistent: options.persistent }),
  ) {
    this.persistent = options.persistent
  }

  get alive(): boolean {
    return this.transport?.alive ?? false
  }

  get pid(): number | undefined {
    return this.transport?.pid
  }

  private transportOptions(): TransportOptions {
    return {
      exePath: this.options.exePath,
      ...(this.options.root !== undefined ? { root: this.options.root } : {}),
      ...(this.options.cwd !== undefined ? { cwd: this.options.cwd } : {}),
      ...(this.options.version !== undefined ? { clientVersion: this.options.version } : {}),
    }
  }

  async callTool(
    name: string,
    args: Record<string, unknown>,
    options?: TransportCallOptions,
  ): Promise<FastshCallResult> {
    if (this.transport === undefined || !this.transport.alive) {
      this.transport = this.factory({
        ...this.transportOptions(),
        persistent: this.options.persistent,
      })
    }
    return this.transport.callTool(name, args, options)
  }

  async close(): Promise<void> {
    const transport = this.transport
    this.transport = undefined
    await transport?.close()
  }
}
