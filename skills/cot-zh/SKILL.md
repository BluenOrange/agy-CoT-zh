---
name: cot-zh
description: 管理与维护 AGY 思考过程翻译插件（agy-cot-zh）：在 Antigravity 更新后重新写入客户端 app.asar 补丁、检查注入状态，或精准卸载补丁同时保留 agy-meme、agy-conv-stats 等其他补丁。
---

# AGY 思考过程翻译（agy-cot-zh）维护指南

本插件默认安装于 `~/.gemini/config/plugins/agy-cot-zh`（Windows 下为 `$env:USERPROFILE\.gemini\config\plugins\agy-cot-zh`），用于在 Antigravity 桌面端展开「Thought / Thinking」思考块时按需翻译为中文，并提供 `查看原文` / `查看译文` 秒切。

## 常见操作

### 1. 检查补丁状态（可直接在对话终端中运行）

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\plugins\agy-cot-zh\apply_patch.ps1" -Verify
```

如需强制断言已注入（未注入时返回非零退出码）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\plugins\agy-cot-zh\apply_patch.ps1" -Verify -ExpectPatched
```

### 2. AGY 更新后重新注入

Antigravity 更新会覆写 `resources\app.asar`。

- **若当前未运行 Antigravity**（例如在外部终端）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\plugins\agy-cot-zh\apply_patch.ps1"
```

- **若当前正在 Antigravity 内对话**（Windows 上运行中的客户端会锁定 `app.asar`）：
  **切勿**在 Antigravity 内部终端执行 `-AutoRestart`（`Stop-Process -Name Antigravity` 会中断自身宿主进程）。请让用户在**外部 PowerShell** 中执行以下命令一键关闭客户端、注入补丁并重启：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\plugins\agy-cot-zh\apply_patch.ps1" -AutoRestart
```

如 Antigravity 安装在非默认目录且已关闭，可附加 `-AppDir "<Antigravity安装目录>"`。

> **v1.2.0 更新后自动续命（非侵入守护）**：运行 `apply_patch.ps1` 时默认会启用轻量后台**「解锁瞬间自动补丁」守护**（`~/.gemini/config/agy-launcher/guard.vbs` + 开机自启 `AGYAutoHealGuard`），**不修改任何 `.lnk` 快捷方式**（不怕 NSIS 更新覆盖，也兼容任务栏与 DeskBox）。检测到 AGY 更新覆写 `app.asar` 后，一旦客户端退出释放文件锁即 0.3 秒内自动重打补丁（如不启用守护可附加 `-NoLauncher`）。

### 3. 精准卸载客户端补丁（保留 agy-meme / agy-conv-stats 等补丁）

在外部 PowerShell 执行（或退出 Antigravity 后去掉 `-AutoRestart` 执行；当已无其他插件使用自愈守护时会自动停止守护并清理开机启动项）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\plugins\agy-cot-zh\uninstall_patch.ps1" -AutoRestart
```
