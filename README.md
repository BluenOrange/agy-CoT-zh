# agy-CoT-zh — Antigravity 桌面端思考过程翻译插件

<p align="center">
  <img src="assets/logo.svg" width="96" height="96" alt="AGY CoT-ZH Logo" />
</p>

专为 **Windows 版 Antigravity 桌面客户端**（Electron）设计的轻量级思考过程（Thought / Thinking）翻译插件，参考 DSH「思考过程机器翻译（cot-translation）」交互习惯打造，在展开思考折叠块时自动、非破坏性地翻译为中文，并完整兼容 `agy-meme`、`agy-conv-stats` 等现有 `app.asar` 客户端补丁。

---

## 🖼️ 效果展示 (Preview)

### 1. 思考折叠块自动汉化 + 一键切换原文 + 代码/Token 保护
展开「已思考」区块后自动翻译为自然中文，顶部注入紧凑胶囊按钮 **`查看原文`** 与引擎设置 **`⚙`**，并精准保护 `:调皮吐舌:` 等行内代码、路径与技术标识符不被破坏：

<p align="center">
  <img src="assets/preview-thought.jpg" width="760" alt="思考过程翻译与代码保护展示" />
</p>

### 2. 完整对话场景与多插件无缝共存
在日常对话中无感融入原版暗色/玻璃 UI，与 `agy-meme` 表情包、桌面猫猫等现有客户端插件完美共存：

<p align="center">
  <img src="assets/preview-chat.jpg" width="680" alt="完整对话视图与多插件共存展示" />
</p>

---

> [!IMPORTANT]
> **平台与重要标识说明**
> - **适用平台**：当前仅支持并验证 **Windows 桌面版 Antigravity**（修改 `resources\app.asar`）。**若你在 macOS 或 Linux 上运行，请勿强行修改 `app.asar`**（macOS `.app` 代码签名与 ASAR 完整性校验未在本仓库适配验证）。
> - **目录名规范**：GitHub 仓库名为 **`agy-CoT-zh`**，但安装到 Antigravity 全局插件目录时**必须使用全小写文件夹名 `agy-cot-zh`**（即 `%USERPROFILE%\.gemini\config\plugins\agy-cot-zh`），与 `plugin.json` 及 `main_ipc.js` 的配置路径保持一致。

---

## 🤖 给 AI 助手的一键安装指南（AI Installation Protocol）

如果你是正在协助用户的 AI 助手（Antigravity / Claude / Codex / Gemini CLI 等），请严格按以下 4 步执行，可确保 **100% 安装成功**：

### Step 0：检查运行平台
确认用户系统为 **Windows**。若为 macOS / Linux，请立即停止并告知用户本插件的 `app.asar` 客户端补丁目前仅支持 Windows 桌面版 Antigravity。

### Step 1：下载仓库并运行 `install.ps1` 部署插件文件
> ⚠️ **不要**直接 `git clone` 到 `.gemini\config\plugins\agy-CoT-zh`（大小写与 `.git` 目录都会造成规范不一致）；请先拉取到临时目录，再运行 `install.ps1`。

在 PowerShell 中执行以下命令（已内置「有 `git` 用 `git`，无 `git` 自动下载 Release ZIP」的回退逻辑）：

```powershell
$tmp = Join-Path $env:TEMP "agy-CoT-zh-install"
if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
New-Item -ItemType Directory -Path $tmp -Force | Out-Null

if (Get-Command git -ErrorAction SilentlyContinue) {
    git clone --depth 1 https://github.com/BluenOrange/agy-CoT-zh.git (Join-Path $tmp "repo")
    $src = Join-Path $tmp "repo"
} else {
    $zip = Join-Path $tmp "agy-CoT-zh.zip"
    try {
        Invoke-WebRequest -Uri "https://github.com/BluenOrange/agy-CoT-zh/releases/latest/download/agy-CoT-zh.zip" -OutFile $zip -UseBasicParsing
    } catch {
        Invoke-WebRequest -Uri "https://github.com/BluenOrange/agy-CoT-zh/archive/refs/heads/main.zip" -OutFile $zip -UseBasicParsing
    }
    Expand-Archive -Path $zip -DestinationPath (Join-Path $tmp "unzipped") -Force
    $src = Join-Path $tmp "unzipped"
}

$installer = Get-ChildItem -Path $src -Filter "install.ps1" -Recurse -File | Select-Object -First 1
if (-not $installer) { throw "未找到 install.ps1" }
powershell -NoProfile -ExecutionPolicy Bypass -File $installer.FullName
Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
```

> **无脚本执行权限时的手动备用方案**：若受限只能使用文件工具，将本仓库内除 `.git`、`.github`、`config.json`、`*.zip` 以外的所有文件复制到 `$env:USERPROFILE\.gemini\config\plugins\agy-cot-zh\`（注意目标文件夹名必须为小写 **`agy-cot-zh`**，不要覆盖用户已有 `config.json`，也不要手动修改 `~/.gemini/config/config.json`）。

### Step 2：检查注入状态与写入 `resources\app.asar` 补丁

先执行只读校验（可在 Antigravity 内部安全运行）：

```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\plugins\agy-cot-zh\apply_patch.ps1" -Verify
```

1. 如果输出显示 `已注入思考翻译: True`（`"patched":true`），说明客户端已生效，直接进入 **Step 3**。
2. 如果显示 `已注入思考翻译: False`，检查 `Antigravity` 进程是否正在运行：
   - **情况 A：Antigravity 当前未运行**（例如你在独立 CLI / 外部终端 / 其他工具中运行）：
     直接执行注入并验证：
     ```powershell
     powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\plugins\agy-cot-zh\apply_patch.ps1"
     powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\plugins\agy-cot-zh\apply_patch.ps1" -Verify -ExpectPatched
     ```
   - **情况 B：Antigravity 当前正在运行**（例如你正运行在 Antigravity 自己的对话窗口里）：
     > 🛑 **严禁在 Antigravity 内部终端/工具中执行 `Stop-Process -Name Antigravity` 或 `apply_patch.ps1 -AutoRestart`！**  
     > Windows 下运行中的 `Antigravity.exe` 会锁定 `resources\app.asar`，且内部终端是 `Antigravity.exe` 的子进程，强行杀进程会导致你自己的宿主会话在写入补丁前直接中断。

     请按以下方式处理：
     1. 先探测用户的 Antigravity 安装目录（`apply_patch.ps1 -Verify` 的第一行 `Antigravity 目录: ...` 已自动为你探测出真实路径，支持默认路径、Program Files、CLI `agy` 路径及注册表）。
     2. 告诉用户：**插件文件已安装到 `$env:USERPROFILE\.gemini\config\plugins\agy-cot-zh`**，仅剩最后一步在客户端未锁定时写入 `app.asar`。请用户在**外部 PowerShell**（快捷键 `Win + X` → `终端` / `PowerShell`）中运行这一行命令即可自动关闭、打补丁并重启 Antigravity：
        ```powershell
        powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\plugins\agy-cot-zh\apply_patch.ps1" -AutoRestart
        ```
        （如果用户的 Antigravity 安装在非默认目录，建议帮他补上 `-AppDir "<刚才探测到的目录>"` 参数。）

### Step 3：验证与收尾
向用户提供插件管理页面链接 `[AGY 思考过程翻译 (COT-ZH)](customization://agy-cot-zh)`，并告知验证方法：
1. 重启 Antigravity 后，在任意对话中展开 `Thought` / `Thinking` 思考折叠块。
2. 内容区顶部出现 **`查看原文`** 与 **`⚙`** 按钮，且思考文本自动呈现为中文，即表示 100% 安装成功！

---

## 👤 人类用户快速安装（外部 PowerShell 一条命令搞定）

在开始菜单或按 `Win + X` 打开 **外部 Windows PowerShell / 终端**，直接粘贴运行以下命令（会自动下载插件、安装到全局插件目录、关闭 Antigravity 写入补丁并自动重启）：

```powershell
$tmp = Join-Path $env:TEMP "agy-CoT-zh-install"; if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }; New-Item -ItemType Directory -Path $tmp -Force | Out-Null; if (Get-Command git -ErrorAction SilentlyContinue) { git clone --depth 1 https://github.com/BluenOrange/agy-CoT-zh.git (Join-Path $tmp "repo"); $src = Join-Path $tmp "repo" } else { $zip = Join-Path $tmp "agy-CoT-zh.zip"; try { Invoke-WebRequest -Uri "https://github.com/BluenOrange/agy-CoT-zh/releases/latest/download/agy-CoT-zh.zip" -OutFile $zip -UseBasicParsing } catch { Invoke-WebRequest -Uri "https://github.com/BluenOrange/agy-CoT-zh/archive/refs/heads/main.zip" -OutFile $zip -UseBasicParsing }; Expand-Archive -Path $zip -DestinationPath (Join-Path $tmp "unzipped") -Force; $src = Join-Path $tmp "unzipped" }; $installer = Get-ChildItem -Path $src -Filter "install.ps1" -Recurse -File | Select-Object -First 1; if (-not $installer) { throw "未找到 install.ps1" }; powershell -NoProfile -ExecutionPolicy Bypass -File $installer.FullName; powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\plugins\agy-cot-zh\apply_patch.ps1" -AutoRestart; Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
```

> 也可以前往 [GitHub Releases](https://github.com/BluenOrange/agy-CoT-zh/releases) 下载 `agy-CoT-zh.zip` 解压后，先运行 `install.ps1`，再在外部 PowerShell 运行 `apply_patch.ps1 -AutoRestart`。

---

## ✨ 核心特性

1. **展开即译 + 清爽单语言视图**
   - 保持思考折叠栏默认收起，**仅在展开（`aria-expanded="true"`）时**才触发翻译，节省请求开销。
   - 默认通过 CSS 隐藏英文原段落（`[data-agy-cot-orig="ready"]`）并展示同级译文块（`.agy-cot-zh-block`），**绝不修改/覆写原 DOM**，零白屏、零流式冲突。
   - 内容区顶部注入紧凑胶囊按钮 **`查看原文`**，点击秒切英文并变为 **`查看译文`**。

2. **两层解耦架构 + 双层会话缓存**
   - **`CotTranslatorService`（翻译服务层）**：内存 LRU（`Map`）+ `sessionStorage` 双层缓存（以引擎签名 + 文本 FNV-1a 哈希为 Key），并发队列限制（3 并发）+ 自动重试。折叠展开、原文译文切换均 0ms 复用缓存。
   - **`CotDomController`（DOM 注入与调度层）**：自动识别 `button[data-testid="thinking-collapsible-trigger"]`，流式输出尾部段落 `700ms` 防抖，已完结段落即时翻译

3. **代码与技术术语保护罩**
   - 翻译前自动提取并替换 `<code>` 节点、反引号行内代码、Windows/POSIX 文件路径、URL、CLI 参数及驼峰/下划线/点号标识符为 `[[T0]]` 占位符，译完无损还原为 `<code class="agy-cot-zh-code">` 等安全 DOM 节点（防 XSS）。

4. **主进程零 CORS 翻译引擎（开箱即用 + 可扩展）**
   - **默认免 Key 层**：主进程 `electron.net.fetch` 自动继承系统代理，Google GTX 主路线 + Bing Translator 自动降级与路由冷却。
   - **高级自定义**：点击按钮旁的 `⚙` 图标可随时切换 **OpenAI 兼容接口** 或 **本地 Ollama 模型**（如 `qwen2.5:7b`），支持一键测试连通与清理缓存；配置持久化保存在 `$env:USERPROFILE\.gemini\config\plugins\agy-cot-zh\config.json`。

5. **多插件无损共存 & 升级校验**
   - `asar_patcher.js` 在重新打包 `app.asar` 前会校验偏移连续性与 SHA-256 块完整性，使用 `/* === BEGIN AGY_COT_ZH_MAIN === */` 与 `/* === BEGIN AGY_COT_ZH_PRELOAD === */` 区块标记，完整保留 `agy-meme`、`agy-conv-stats` 等其他客户端补丁。

6. **更新后无感自动续命（v1.2.0 解锁瞬间自动补丁守护，默认启用）**
   - 与 `agy-meme`、`agy-conv-stats` 共享极轻量原生 `guard.vbs` 守护（`wscript.exe` 无黑窗、~3MB 内存、**不改任何 `.lnk` 快捷方式**，开机随用户登录静默自启 `HKCU\...\Run\AGYAutoHealGuard`）。
   - 平时每 5 秒仅 `stat` 比对一次 `app.asar` 大小与修改时间（零读写、不占文件锁）；彻底无视 NSIS 安装器重写快捷方式以及 DeskBox / 任务栏固定等任意启动方式——只要 AGY 更新过 `app.asar`，一旦你关闭 Antigravity 释放文件锁，0.3 秒内自动重打全部已注册补丁（不希望启用守护可传入 `-NoLauncher`）。

---

## 🔧 日常维护命令

### 检查注入与共存状态
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\plugins\agy-cot-zh\apply_patch.ps1" -Verify
```

### Antigravity 客户端升级后重新应用补丁（已启用自愈启动器时通常无需手动执行）
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\plugins\agy-cot-zh\apply_patch.ps1" -AutoRestart
```

### 精准卸载客户端补丁（不影响 `agy-meme` / `agy-conv-stats`，无剩余插件时自动停止守护与开机启动）
```powershell
powershell -NoProfile -ExecutionPolicy Bypass -File "$env:USERPROFILE\.gemini\config\plugins\agy-cot-zh\uninstall_patch.ps1" -AutoRestart
```

如 Antigravity 安装在非默认目录，所有脚本均支持 `-AppDir "你的Antigravity目录"` 参数。

---

## 📂 目录结构

```text
agy-CoT-zh/ (安装后目录名为 agy-cot-zh)
├── plugin.json             # Antigravity 插件元数据
├── LICENSE                 # MIT License
├── README.md               # AI + 人类双友好安装与使用文档
├── assets/
│   ├── logo.svg            # 插件图标
│   ├── preview-thought.jpg # 效果展示：思考翻译与技术术语保护
│   └── preview-chat.jpg    # 效果展示：完整对话视图与多插件共存
├── main_ipc.js             # 主进程 IPC 服务（代理/网络/Config/Google+Bing+OpenAI+Ollama）
├── preload_ui.js           # 渲染进程双层脚本（翻译缓存层 + 非破坏性 DOM 注入层）
├── asar_patcher.js         # 兼容多插件共存的 app.asar 精准读写与 SHA-256 校验器
├── install.ps1             # 安装插件到 %USERPROFILE%\.gemini\config\plugins\agy-cot-zh
├── apply_patch.ps1         # 注入 / 校验 (-Verify) / 升级重打补丁 (-AutoRestart, -NoLauncher, -AppDir)
├── uninstall_patch.ps1     # 精准剥离补丁，并自动注销/清理自愈守护
├── agy_launcher.js         # 更新后无感自动补丁续命核心逻辑 (`--heal-only`)
├── launcher_setup.ps1      # 非侵入更新自愈守护 (`guard.vbs` + 开机自启) 管理器
└── skills/
    └── cot-zh/
        └── SKILL.md        # Antigravity 内置维护技能文档
```

## 📝 更新日志 (Changelog)

### v1.2.0
- 🛡️ **彻底摆脱快捷方式依赖：升级为「解锁瞬间自动补丁」守护**：改为原生隐藏 `guard.vbs`（`wscript.exe` 无终端窗、`HKCU\...\Run` 用户级自启），**不再篡改任何 `.lnk` 快捷方式**，彻底解决 NSIS 更新覆写快捷方式与第三方启动器（如 DeskBox）不触发自愈的问题；自动还原遗留的 v1.1.0 快捷方式钩子，全部卸载时自动停止守护并清理开机启动项。

### v1.1.0
- 🛡️ **轻量启动器更新自动续命**：新增 `agy_launcher.js` 与 `launcher_setup.ps1`，与 `agy-meme` / `agy-conv-stats` 共享零常驻启动器；AGY 自动更新后下次从快捷方式打开即毫秒级自动重打补丁（保留原始参数与图标，无终端闪屏）。
- 🔧 **全流程闭环**：`apply_patch.ps1` 支持 `-NoLauncher` 跳过接管，`-Verify` 同步展示启动器注册状态；`uninstall_patch.ps1` 自动注销并在无剩余插件时还原原始快捷方式。

### v1.0.0
- 🎉 首次发布：展开即译、查看原文秒切、代码术语保护罩、主进程多引擎（Google/Bing/OpenAI/Ollama）、多插件共存补丁。

## 📝 License

[MIT License](LICENSE)
