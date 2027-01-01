# DSH Idle Awake

一个独立的 DSH 插件，在 Mac 空闲且会话仍未锁定时，按需阻止空闲休眠。你继续操作、手动锁屏或关闭插件后，保活会停止。首版面向 macOS，验证目标为 DSH 0.4.0-rc.2。Windows 和 Linux 暂不支持。

## 安装

在目标 Mac 的 DSH 插件管理中安装 Bundle，安装源填 `github:elfgzp/dsh-idle-awake`。安装后默认关闭。在「插件 → dsh-idle-awake → 设置」中开启空闲保活。

不使用界面时，可以在已安装此 Bundle 的 DSH profile 补丁中覆盖这条配置。

```yaml
- id: idle-awake
  config:
    enabled: true
    mode: system
    idleSeconds: 45
    durationMinutes: 120
```

## 设置

| 设置 | 默认值 | 行为 |
| --- | --- | --- |
| `enabled` | `false` | 由你开启。关闭时释放保活请求。 |
| `mode` | `system` | `system` 阻止系统因空闲而休眠，屏幕与锁屏设置保持原样。`display` 同时保持屏幕亮着，仅在可确认未受管理的 Mac 上使用。 |
| `idleSeconds` | `45` | 连续空闲达到此秒数后才开始保活。可设 `5`–`3600` 秒。 |
| `durationMinutes` | `120` | 从启用开始计时，到期停止。可设 `1`–`480` 分钟。 |

插件每 5 秒检查本机输入空闲时间和会话状态，只在需要时维持短时的 macOS 电源请求。恢复操作或手动锁屏后，插件会在下一次检查时释放请求。正常退出 DSH 会清理请求。若 DSH 异常退出，单次请求最多持续 20 秒。插件不会唤醒或解锁设备，也不能阻止合盖或主动休眠。

使用 `display` 时，空闲阈值应短于系统的自动熄屏时间。保持亮屏可以避免**由熄屏触发**的自动锁屏。独立的屏保计时和手动锁屏仍然生效。若发现设备已受管理或配置了受管锁屏策略，或无法确认管理状态，插件会拒绝 `display`，保留现有系统设置。

到期后，可以关闭再开启插件，或更改插件设置来开始新一轮。重新加载插件也会重新计时。如果配置仍为启用，重启 DSH 桌面端可以开始新的保活时段。

## 隐私与边界

保活逻辑和 macOS 集成均在此仓库。插件读取 macOS 的输入空闲计时和会话状态。系统判定为硬件输入的第三方自动化也可能重置空闲计时。插件不记录按键或鼠标内容，不模拟输入，不发出遥测，也不需要管理员或辅助功能权限。插件随 DSH 运行，无需另外安装常驻进程。

## 开发与测试

```sh
npm test
```

在本机验证时，可先开启 `system`，确认未达到空闲阈值时没有保活请求。等待超过阈值后，用 `pmset -g assertions` 查看请求。操作键盘或鼠标后再检查一次，并确认手动锁屏行为仍可用。`display` 需在未受管理的 Mac 单独验证。

## English

DSH Idle Awake is an opt-in macOS bundle. It reads the local idle duration and session state every five seconds and holds a short power assertion only while the user is idle and the session is unlocked. It releases the assertion when activity resumes, the session locks, or the bundle is disabled. Windows and Linux are currently unsupported.

Install `github:elfgzp/dsh-idle-awake` as a DSH bundle on the target Mac and enable it in the bundle settings. The default `system` mode prevents idle system sleep and leaves screen locking to macOS. `display` can also keep the display awake on a Mac that can be confirmed as unmanaged. An independent screen saver and manual locking still work. Default idle threshold is 45 seconds and duration is 120 minutes. The bundle uses no synthetic input, elevated privileges, Accessibility access, separate daemon, or telemetry. Run `npm test` for the automated suite.

## License

[MIT](LICENSE)
