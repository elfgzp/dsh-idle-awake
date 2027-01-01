import z from '@deepseek-ai/schemastery'
import { createController } from './controller.js'
import { createMacAdapter } from './macos.js'

export const name = 'dsh-idle-awake'

const MAX_IDLE_SECONDS = 3600
const MIN_IDLE_SECONDS = 5
const DEFAULT_IDLE_SECONDS = 45
const MAX_DURATION_MINUTES = 480
const DEFAULT_DURATION_MINUTES = 120
const POLL_MS = 5000

export const Config = z.object({
  enabled: z.boolean().default(false).description('启用 Mac 空闲保活。').volatile(),
  mode: z.union([z.const('system'), z.const('display')]).default('system')
    .description('system 保持系统唤醒。display 同时保持亮屏，仅限确认未受管理的 Mac。').volatile(),
  idleSeconds: z.number().min(MIN_IDLE_SECONDS).max(MAX_IDLE_SECONDS).default(DEFAULT_IDLE_SECONDS)
    .description('没有操作多少秒后开始保活。').volatile(),
  durationMinutes: z.number().min(1).max(MAX_DURATION_MINUTES).default(DEFAULT_DURATION_MINUTES)
    .description('本轮保活的最长时长，从启用或更改设置起算。').volatile(),
})

function value(field) {
  return typeof field?.get === 'function' ? field.get() : field
}

function bounded(field, min, max, fallback) {
  const number = value(field)
  return Number.isFinite(number) && number >= min && number <= max ? number : fallback
}

function readSettings(config) {
  return {
    enabled: value(config?.enabled) === true,
    mode: value(config?.mode) === 'display' ? 'display' : 'system',
    idleSeconds: bounded(config?.idleSeconds, MIN_IDLE_SECONDS, MAX_IDLE_SECONDS, DEFAULT_IDLE_SECONDS),
    durationMinutes: bounded(config?.durationMinutes, 1, MAX_DURATION_MINUTES, DEFAULT_DURATION_MINUTES),
  }
}

export function apply(ctx, config) {
  ctx.inject?.(['settings'], child => {
    child.effect(() => child.settings.configure({ auto: true }, ctx.fiber))
  })

  const log = typeof ctx.logger === 'function' ? ctx.logger(name) : console
  const adapter = process.platform === 'darwin' ? createMacAdapter() : null

  ctx.effect(() => {
    let controller
    let lastSettings

    function poll() {
      const settings = readSettings(config)
      const signature = JSON.stringify(settings)
      if (signature !== lastSettings) {
        controller?.stop()
        controller = undefined
        lastSettings = signature
        if (settings.enabled && adapter) {
          log.info('[idle-awake] enabled mode=%s idleSeconds=%s durationMinutes=%s',
            settings.mode, settings.idleSeconds, settings.durationMinutes)
          controller = createController({
            adapter, settings, onState(state) { log.info('[idle-awake] %s', state) },
          })
        } else {
          log.info('[idle-awake] %s', settings.enabled ? 'unsupported-platform' : 'disabled')
        }
      }
      // check serializes overlapping polls and handles native probe failures.
      void controller?.check()
    }

    poll()
    const unsubscribe = ctx.on?.('loader/volatile-update', poll)
    const timer = setInterval(poll, POLL_MS)
    timer.unref?.()
    return () => {
      if (typeof unsubscribe === 'function') unsubscribe()
      clearInterval(timer)
      controller?.stop()
    }
  })
}
