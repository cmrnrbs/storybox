import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import type { EngineEvent, EngineJob, EngineResult } from '../shared/types'

export interface EngineCommand {
  command: string
  args: string[]
}

export interface EngineSecrets {
  cookies: Record<string, string>
  me: string
  userAgent: string
}

/**
 * Motoru ayrı süreç olarak çalıştırır. Aynı anda tek iş yürür; istekler arası
 * bekleme süreçler arasında da korunur.
 */
export class Engine {
  private tail: Promise<unknown> = Promise.resolve()
  private lastRequest = 0

  constructor(
    private readonly command: () => EngineCommand,
    private readonly cacheFile: string,
    private readonly secrets: () => Promise<EngineSecrets | null>
  ) {}

  run(job: EngineJob, onEvent: (event: EngineEvent) => void, signal?: AbortSignal): Promise<EngineResult> {
    const next = this.tail.then(() => this.execute(job, onEvent, signal))
    this.tail = next.catch(() => undefined)
    return next
  }

  private async execute(
    job: EngineJob,
    onEvent: (event: EngineEvent) => void,
    signal?: AbortSignal
  ): Promise<EngineResult> {
    if (signal?.aborted) return { ok: false, reason: 'cancelled', message: '' }
    const secrets = await this.secrets()
    if (!secrets && job.mode !== 'version') return { ok: false, reason: 'login', message: 'Oturum açık değil' }

    if (signal?.aborted) return { ok: false, reason: 'cancelled', message: '' }

    const { command, args } = this.command()
    return new Promise((resolve) => {
      let result: EngineResult | null = null
      let errors = ''
      let clocked = false
      const child = spawn(command, args, { stdio: 'pipe', windowsHide: true })
      const cancel = () => child.kill()
      signal?.addEventListener('abort', cancel, { once: true })

      child.stderr.setEncoding('utf8')
      child.stderr.on('data', (chunk: string) => {
        errors = (errors + chunk).slice(-4000)
      })
      const lines = createInterface({ input: child.stdout })
      lines.on('line', (line) => {
        let event: EngineEvent
        try {
          event = JSON.parse(line)
        } catch {
          return
        }
        if (event.t === 'clock') {
          this.lastRequest = event.last_request
          clocked = true
        }
        else if (event.t === 'done' || event.t === 'version') result = { ok: true }
        else if (event.t === 'stop') result = { ok: false, reason: event.reason, message: event.message }
        onEvent(event)
      })

      let finished = false
      const finish = (fallback: string) => {
        if (finished) return
        finished = true
        signal?.removeEventListener('abort', cancel)
        // Yarıda kesilen süreç son istek zamanını söyleyemez; sonraki iş yine de tam beklesin.
        if (!clocked) this.lastRequest = Date.now() / 1000
        if (signal?.aborted) resolve({ ok: false, reason: 'cancelled', message: '' })
        else resolve(result ?? { ok: false, reason: 'crash', message: errors.trim() || fallback })
      }
      child.on('error', (error) => finish(error.message))
      // 'close', çıktının tamamı okunduktan sonra gelir.
      child.on('close', (code) => finish(`Motor beklenmedik biçimde kapandı (${code})`))

      child.stdin.on('error', () => undefined)
      child.stdin.end(
        JSON.stringify({
          people: [],
          ...job,
          cache: this.cacheFile,
          cookies: secrets?.cookies ?? {},
          me: secrets?.me,
          user_agent: secrets?.userAgent,
          last_request: this.lastRequest
        }) + '\n'
      )
    })
  }
}
