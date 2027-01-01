window.__ModuleLoader__.load({
  id: 'dsh-idle-awake',
  factory(require) {
    const { createElement: h, useState, useSyncExternalStore } = require('react')
    const en = {
      title: 'Idle keep-awake',
      intro: 'Start after the Mac has been idle for the selected time. Manual locking still works.',
      enabled: 'Enable idle keep-awake',
      mode: 'Keep awake',
      system: 'System only',
      display: 'System and display',
      displayNote: 'Display mode requires a verified unmanaged Mac.',
      idleSeconds: 'Idle threshold (seconds)',
      durationMinutes: 'Time limit (minutes)',
      save: 'Save settings',
      saving: 'Saving…',
      saved: 'Settings saved.',
      unavailable: 'These settings are currently unavailable.',
      failed: 'Could not save settings. Try again.',
    }
    const zh = {
      title: '空闲保活',
      intro: 'Mac 空闲达到所选时长后启动保活。手动锁屏仍然生效。',
      enabled: '启用空闲保活',
      mode: '保活范围',
      system: '仅保持系统唤醒',
      display: '保持系统唤醒和屏幕亮起',
      displayNote: '亮屏模式仅限可确认未受管理的 Mac。',
      idleSeconds: '空闲阈值（秒）',
      durationMinutes: '保活时限（分钟）',
      save: '保存设置',
      saving: '正在保存…',
      saved: '已保存设置。',
      unavailable: '暂时无法读取保活设置。',
      failed: '未能保存设置，请重试。',
    }
    const stack = { display: 'grid', gap: 12, maxWidth: 430 }
    const field = { display: 'grid', gap: 4 }

    function apply(ctx) {
      const controller = ctx.configForms.get('idle-awake')
      const subscribe = (callback) => controller.subscribe(callback)
      const snapshot = () => controller.getSnapshot()

      function Settings() {
        const view = useSyncExternalStore(subscribe, snapshot)
        const [draft, setDraft] = useState({})
        const [saving, setSaving] = useState(false)
        const [message, setMessage] = useState('')
        const text = /^zh(?:-|$)/i.test(globalThis.navigator?.language ?? '') ? zh : en

        if (!view.value) return h('p', { role: 'status' }, text.unavailable)
        const settings = { ...view.value, ...draft }
        const writable = view.writable && !saving
        const change = (key, value) => {
          setDraft((previous) => ({ ...previous, [key]: value }))
          setMessage('')
        }
        const save = async (event) => {
          event.preventDefault()
          if (!writable) return
          const ops = Object.entries(draft).flatMap(([key, raw]) => {
            const value = key === 'idleSeconds' || key === 'durationMinutes' ? Number(raw) : raw
            return Object.is(value, view.value[key]) ? [] : [{ op: 'set', path: [key], value }]
          })
          if (!ops.length) {
            setDraft({})
            return
          }
          setSaving(true)
          try {
            if (!await controller.mutate(ops, view.revision)) {
              setMessage(text.failed)
              return
            }
            setDraft({})
            setMessage(text.saved)
          } catch {
            setMessage(text.failed)
          } finally {
            setSaving(false)
          }
        }
        const number = (key, min, max) => h('label', { style: field }, text[key], h('input', {
          type: 'number', value: settings[key], min, max, step: 1, required: true,
          onChange: (event) => change(key, event.target.value),
        }))

        return h('form', { onSubmit: save, style: stack, 'aria-label': text.title },
          h('h4', null, text.title),
          h('p', null, text.intro),
          h('fieldset', { disabled: !writable, style: { ...stack, border: 0, padding: 0, margin: 0, minWidth: 0 } },
            h('label', null, h('input', {
              type: 'checkbox', checked: settings.enabled === true,
              onChange: (event) => change('enabled', event.target.checked),
            }), ' ', text.enabled),
            h('label', { style: field }, text.mode,
              h('select', { value: settings.mode, onChange: (event) => change('mode', event.target.value) },
                h('option', { value: 'system' }, text.system),
                h('option', { value: 'display' }, text.display))),
            h('small', null, text.displayNote),
            number('idleSeconds', 5, 3600),
            number('durationMinutes', 1, 480),
            h('button', { type: 'submit', disabled: !Object.keys(draft).length, style: { justifySelf: 'start' } },
              saving ? text.saving : text.save)),
          h('p', { role: 'status' }, message))
      }

      ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
        name: 'plugins.bundle.config',
        key: 'dsh-idle-awake',
      }, Settings))
    }

    return { name: 'dsh-idle-awake', inject: ['slots', 'configForms'], apply }
  },
})
