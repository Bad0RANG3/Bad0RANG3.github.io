---
title: '如何把玩你拿到的APP原盘🤭'
description: '溜溜梅带你从零玩到最新最热'
date: 2026-09-18
updatedDate: 2026-12-02
verifiedDate: 2026-12-02
tags:
  - maimai
  - maimai DX
  - SDEZ
  - SDGB
  - SDGA
  - segatools
  - AquaMai
  - Sinmai-Assist
  - fsdecrypt
  - CrackProof
  - MaiChartManager
  - AstroDX
  - 逆向
  - 街机
  - HDD
category: 教程
featured: false
draft: false
series: maimai DX
seriesOrder: 1
difficulty: 进阶
audience: 任何一个有IQ的人
hasCode: true
hasDownload: false
---

这篇文章把从一份 68.5 GB 的 `.app` 原盘镜像，走到「双击启动、盘里躺着 1946 首歌、能继续往里灌新歌、还能把谱面和音频严丝合缝对齐」的整条链路完整讲透。

写法上，我把**底层原理**和**工序验收**拆成了两层：先用一节把真机台的软硬件架构讲清楚，让你知道每个文件、每个工具到底在替代街机上的哪块零件；再按**下载 → 解包 → 脱壳 → 装配 → 灌歌 → 对齐**的顺序推进。每道工序都留下一个可独立验证的产物——产物不对，绝不往下走，省得等到双击黑屏那天才发现第二步就歪了。

> **合规与脱敏说明**：本文不提供任何游戏本体、`.app`/`.opt`、密钥、ICF 或曲目资源的下载来源。文中出现的 `keychip`、`PCID`、卡号均为脱敏随机值，与任何真实机台无关；账号、成绩与服务端相关行为请自行判断。

**关于 SDEZ / SDGA / SDGB 三个版本怎么读这篇**：maimai DX 在街机上跑着三个 title ID——`SDEZ`（日服）、`SDGA`（亚洲/国际版）、`SDGB`（中国服「舞萌 DX」）。三套盘的解包、目录骨架、hook 注入、启动链和灌歌工序完全一致，**全链路真正分叉的地方只有四处**：`[keychip]` 两行、`[dns]` 底层域名族、数据版本与曲包编号、以及 Mod/服务端生态。正文以本文实测的 **SDGA 1.65 + A011/A012** 为主线，所有三版本差异集中收束在 **§8**；想抄配置看 **§6** 和 **§12**；遇到谱面比音乐早看 **§10**。

---

## 1. 先搞懂底层架构：一台真机台到底怎么跑起来的

很多教程一上来就让你复制 DLL、改 ini、跑 bat，结果一出报错全靠猜。其实只要花三分钟把 SEGA 街机的软硬件分层看明白，后面 90% 的配置项都会变成直觉。

### 1.1 硬件底座：SEGA ALLS

maimai DX 运行在 SEGA 于 2018 年推出的 **ALLS**（Amusement Linkage Live System）PC 架构街机主板上，具体型号为中端线 **ALLS HX / HX2 / HX2.1**（商用 PC 零部件组装：Core i5-6500 / i3-8100、8 GB DDR4、GTX 1050 / 1050 Ti / 1650 Ti、120 GB SSD + 500 GB HDD、双千兆网卡），系统是深度精简的 **Windows 10 IoT Enterprise**（LTSB 2016 / LTSC 2019）。

机台上的所有专有外设都不走普通游戏手柄，而是通过多路 **RS-232 串口（COM 口）** 和 **USB I/O 板** 接入主机：

- **按键与投币**：通过 JVS / USB IO4 板采集 1P/2P 各 8 个环形按键 + Select + Test/Service/Coin。
- **电容触摸屏**：1P 和 2P 各一套独立串口触摸控制器（挂在 `COM3` / `COM4`），一共 34 个分区传感器（A1–A8、B1–B8、C1–C2、D1–D8、E1–E8）。
- **灯板与副屏**：`837-15070` 串口 LED 控制板（管外壳白光、按键灯、相机灯）+ `GP1232A02A` 串口 VFD 荧光显示屏（`COM2`）。
- **认证与刷卡**：日服/国际服通过串口 **Aime / FeliCa NFC 读卡器**（`COM1`）刷卡；国服（SDGB）则换成摄像头扫微信动态二维码，走华立的 **Chime** 账号体系。
- **硬件加密狗**：主板上插着 **NUSEC** 安全芯片 / **Keychip**，向系统提供 `gameId`、`region`、`platformId`、密钥与计费身份。

### 1.2 软件双进程：为什么必须同时跑 `amdaemon.exe` 和 `Sinmai.exe`

SEGA 在 ALLS 平台上采用了**游戏进程与硬件守护进程解耦**的架构。游戏本体 `Sinmai.exe`（Unity Mono 引擎）并不直接碰硬件、串口、加密狗或 ALL.Net 网络，而是全权委托给后台守护进程 `amdaemon.exe`：

```text
┌─────────────────────────────────────────────────────────────────────────┐
│ Sinmai.exe（Unity Mono 游戏主进程）                                      │
│   Assembly-CSharp.dll  ←── MelonLoader + Harmony（AquaMai / Sinmai-Assist）
│          │                                                              │
│   AMDaemon.NET.dll（C# 托管封装层）                                       │
│          │ P/Invoke                                                     │
│   amdaemon_api.dll（原生 C/C++ IPC 客户端桥）                             │
└──────────┼──────────────────────────────────────────────────────────────┘
           │ 本地 IPC（命名管道 / 本地回环端口 / 共享内存）
┌──────────▼──────────────────────────────────────────────────────────────┐
│ amdaemon.exe（AM Daemon 原生 C++ 守护进程）                               │
│   硬件 I/O · Aime 读卡 · Keychip/NUSEC · AMFS/VFS · ALL.Net 网络与计费    │
└──────────▲──────────────────────────────────────────────────────────────┘
           │ inject.exe 在进程启动前挂起并注入
    mai2hook.dll（segatools：拦截 Win32 API、串口、注册表、DNS、网络栈）
```

看懂这张图，你就立刻明白四件事：

1. **为什么 `Sinmai.exe` 不能直接双击**：没有 `amdaemon.exe` 在后台监听 IPC，`amdaemon_api.dll` 连不上守护进程，游戏启动自检就会直接卡死或报错退出。
2. **为什么 `mai2hook.dll` 要同时注入两个进程**：`amdaemon.exe` 需要它来虚拟 Keychip、AMFS 盘符、串口外设和 ALL.Net DNS；`Sinmai.exe` 需要它来接管 Unity 层面的窗口/触摸/音频/认证钩子。
3. **为什么需要 `segatools` 和 `AquaMai` 两套工具**：`segatools` 工作在 **Win32 原生层**，负责把你的家用 PC 伪装成一台 ALLS 机台；`MelonLoader + AquaMai` 工作在 **Unity C# 托管层**，用 Harmony 改写 `Assembly-CSharp.dll` 的游戏逻辑（解锁曲目、跳过商用超时、免去证书固定、加载本地无 manifest 资源等）。
4. **为什么启动脚本里两个进程之间要停顿**：`amdaemon.exe` 进程出现不代表 IPC 就绪——它还要读入 648 MB 的 `.pack`、挂载 VFS、初始化虚拟板卡。没等它就绪就起 `Sinmai.exe`，客户端必然连空。

### 1.3 核心术语速查

先把后文反复出现的名词按职责对上号，避免看混：

| 名称 | 所属层 | 实际职责 |
| --- | --- | --- |
| `SDEZ` | Title ID | maimai DX **日服**，SEGA 基准线，`segatools` 编译内置的默认值 |
| `SDGA` | Title ID | maimai DX **亚洲/国际版**，与 SDEZ 同源（同代码树、同域名族），本文实测盘 |
| `SDGB` | Title ID | 中国服「**舞萌 DX**」，华立代理，版本线独立且落后，登录走二维码/Chime |
| `.app` / `.opt` | 容器格式 | SEGA 加密文件系统镜像：`.app` 为游戏本体/增量 VHD，`.opt` 为 exFAT 追加数据包 |
| `AMFS` / `ICF1` | 存储层 | Amusement File System（机台 `E:` 盘语义）；`ICF1`/`ICF2` 是镜像控制/清单文件 |
| `CrackProof` | 保护层 | 日本 **DNP Hypertech** 开发的商业防篡改加壳方案，常用于保护机台 exe/dll |
| `amdaemon.exe` | 守护层 | AM Daemon，负责硬件、认证、网络、VFS、计费的原生 C++ 守护进程 |
| `Sinmai.exe` | 游戏层 | maimai DX 的 Unity Mono 主程序，核心逻辑在 `Assembly-CSharp.dll` |
| `segatools` | 模拟层 | 开源 SEGA 街机环境模拟套件，通过 `inject.exe` 注入 `mai2hook.dll` |
| `mai2io.dll` / `aimeio.dll` | I/O 插件 | segatools 的自定义按键/触摸/LED 接口与自定义读卡器接口 |
| `MelonLoader` | Mod 加载器 | 通用 Unity Mod 加载框架，负责将 Harmony 与 Mod DLL 注入游戏 |
| `AquaMai` | Unity Mod | Sinmai 主流开源功能 Mod，偏系统兼容、解锁、输入与 UX 优化 |
| `Sinmai-Assist` | Unity Mod | 另一套 Sinmai Mod，偏 AutoPlay、FastSkip、ChartController 与调试 |
| `MaiChartManager` | 曲库工具 | 简称 MCM，管理 Mod 配置并通过本地 HTTP API 导入/导出谱面与资源的桌面工具 |
| `Mercury` | 常见误区 | segatools 里对应 **WACCA** 的 hook/IO，**与 maimai 毫无关系**，切勿混用 |

---

## 2. 开工前的准备：版本清单与五道工序总览

![五个阶段：下载、解包、脱壳、装配、灌歌](/media/maimai-hdd2/pipeline.webp "每一段都留下自己的产物，所以每一段都能单独验收。想跳段的话，后面一定会回来补")

新手最容易犯的错，是把所有步骤揉成一团，在「双击没反应」面前盲猜三天。按工序切开后，每一段坏掉的样子截然不同：

| 工序 | 输入原料 | 验收产物 | 翻车时的典型症状 |
| --- | --- | --- | --- |
| 1. 下载 | 镜像站路径 | 完整 `.app`（如 68,565,336,064 B）与 `.icf`/`.pack`/`.opt` | 99% 断流、拼接后字节数或哈希对不上 |
| 2. 解包 | `.app` / `.opt` | 完整 `Package\` 目录（69.85 GB / 52,361 文件） | 只解出空目录、差分链断掉、`A011` 层级放错 |
| 3. 脱壳 | `Package` 内的 exe/dll | 未加壳或已静态还原的 PE / .NET 程序集 | 进程秒退无日志、崩溃码 `0xC0000005` |
| 4. 装配 | 脱壳后 `Package` + `segatools` + Mod | 双击启动直达标题/选曲界面 | 窗口一闪而过、黑屏、通信超时 |
| 5. 灌歌与对齐 | 可运行的游戏 + 谱面源 | `A012` 新增曲目且体检 0 问题、首音符不早于音乐 | 列表无歌、无声、灰封面、谱面比歌早 |

动手前，先建一份**版本档案**放在记事本里。绝大多数「配了没反应」和「一启动就崩」，追到最后都是版本错配——换过任何一个文件就顺手更新一行：

```text
game_id:                 SDEZ / SDGA / SDGB
game_data_version:       从 Assembly-CSharp.dll -> MAI2System.ConstParameter.NowGameVersion 读取（如 26500）
game_id_string:          从 ConstParameter.GameIDStr 读取
Sinmai.exe SHA-256:
amdaemon.exe SHA-256:
Assembly-CSharp.dll SHA-256:
AMDaemon.NET.dll SHA-256:
.app / .opt 原始文件名与 SHA-256:
segatools tag:
segatools.ini 关键三行:  gameId= / region= / platformId=
MelonLoader version:
AquaMai tag:
server host:
```

> **别信社区口头简称**：`NowGameVersion` 大致按 `25500` = 1.55、`26500` = 1.65 递增，但口头的「SDGB151」具体对应哪个小补丁位谁也说不准。拿 **dnSpy** 或 **ILSpy** 直接打开 `Sinmai_Data\Managed\Assembly-CSharp.dll`，读 `MAI2System.ConstParameter.NowGameVersion` 和 `GameIDStr` 才是唯一真值。

---

## 3. 工序一：拉取原料（镜像站接口与分块下载）

### 3.1 镜像站 API 与文件组成

常见的 OpenList / AList 架构镜像站根路径直接 `GET` 会返回 **405**，必须走 `POST` JSON 接口：

```text
POST https://<mirror>/api/fs/list    {"path": "/SDGA/1.65", "password": ""}
POST https://<mirror>/api/fs/get     {"path": "/SDGA/1.65/xxx.app", "password": ""}
```

- `fs/list` 返回 `data.content` 数组，`type` 中 `1` 是目录（`size` 恒为 `0`，别当空目录）、`0` 是文件、`4` 是文本。
- `fs/get` 返回带时效签名的 `data.raw_url` 和精确字节数 `data.size`。**签名直链会过期**，拉几十 GB 大文件时必须定期重新请求刷新。

列出目录树：

```powershell
function Invoke-Mirror($base, $apiPath, $body) {
    $json = $body | ConvertTo-Json -Compress
    Invoke-RestMethod -Uri "$base/api/fs/$apiPath" -Method Post `
        -Body ([Text.Encoding]::UTF8.GetBytes($json)) `
        -ContentType 'application/json; charset=utf-8'
}

$base = 'https://<mirror>'
$r = Invoke-Mirror $base 'list' @{ path = '/SDGA/1.65'; password = '' }
$r.data.content | ForEach-Object {
    '{0,-40}  {1,14}  {2,4}' -f $_.name, $_.size, $_.type
}
```

实测 SDGA 1.65 目录下的四类核心文件：

```text
Name                                                Size  Type
----------------------------------------  --------------  ----
opt/                                                   0     1
SDGA_ACA.icf                                         192     0
SDGA_1.65.00_20260513122311_0.app            68565336064     0
MDAU0085_1_65_00/                                      0     1
ACA_0111.01.01_20250703090316_0.pack           648544256     0
```

| 文件 | 大小 | 作用 |
| --- | --- | --- |
| `.app` | 68,565,336,064 B（68.57 GB） | 游戏本体，包含全部可执行文件、引擎资源与基础曲库 `A000` |
| `.icf` | 192 B | 镜像控制标识文件，放入 `amfs\`，缺失会触发 `ICF1`/`ICF2` 启动报错 |
| `.pack` | 648,544,256 B（648.5 MB） | AMFS 系统资源包，`amdaemon` 启动自检时读取 |
| `opt/*.opt` | 各 7,340,032 B | 追加数据包（本例仅含两份 `A011`，不含 `A012`，故 §9 需自建 `A012`） |

> **关于容量显示差 7%**：本文容量默认按十进制计算（1 GB = 10⁹ 字节），Windows 资源管理器按二进制 GiB 显示（1 GiB = 2³⁰ 字节）。所以 68,565,336,064 B 在属性页显示为 **63.86 GB**，这是单位换算差异，不是文件缺损。

### 3.2 分块断点续传下载与拼接

单线程直拉 68.5 GB 在弱网或校园网下极易断流重来。正确的做法是 **64 MiB 分块 + 断点跳过 + 过期刷新直链 + 顺序拼接**。写下载脚本时有三个硬坑：

1. **HTTP Range 是闭区间**：`-r start-end` 的 `end` 必须减 1，否则最后一块多 1 字节。
2. **尾块不是整块**：`68565336064 / 67108864 = 1021.75`，共 1022 块，最后一块仅 45 MiB（47,185,920 B），必须用 `[math]::Min` 兜底。
3. **直链会过期**：每跑一批分块（或距离上次取链超过 9 分钟）必须重新调 `fs/get` 刷新 `raw_url`，否则后面的分块会下载成 403 错误页。

分批刷新签名的下载脚本（PowerShell 7+）：

```powershell
$Workers    = 12
$BatchSize  = 48                        # 每批 48 块（约 3 GiB）刷新一次签名直链
$ChunkSize  = 64MB
$Total      = [int64]68565336064
$ApiUrl     = 'https://<mirror>/api/fs/get'
$ListPath   = '/SDGA/1.65/SDGA_1.65.00_20260513122311_0.app'
$ChunkDir   = 'D:\dl\chunks'
$Out        = 'D:\game\SDGA_1.65.00_20260513122311_0.app'

$count = [int][math]::Ceiling($Total / $ChunkSize)
New-Item -ItemType Directory -Force -Path $ChunkDir | Out-Null

function Get-FreshUrl {
    $body = @{ path = $ListPath; password = '' } | ConvertTo-Json -Compress
    (Invoke-RestMethod -Uri $ApiUrl -Method Post `
        -Body ([Text.Encoding]::UTF8.GetBytes($body)) `
        -ContentType 'application/json; charset=utf-8').data.raw_url
}

for ($offset = 0; $offset -lt $count; $offset += $BatchSize) {
    $batchEnd = [math]::Min($offset + $BatchSize - 1, $count - 1)
    $rawUrl   = Get-FreshUrl
    $offset..$batchEnd | ForEach-Object -Parallel {
        $i     = $_
        $start = [int64]$i * $using:ChunkSize
        $end   = [math]::Min($start + $using:ChunkSize - 1, $using:Total - 1)
        $want  = $end - $start + 1
        $file  = Join-Path $using:ChunkDir ('{0:D5}.bin' -f $i)
        if ((Test-Path $file) -and (Get-Item $file).Length -eq $want) { return }

        curl.exe -s -f -L --connect-timeout 25 --max-time 900 --retry 2 `
            -r "$start-$end" -o $file $using:rawUrl
    } -ThrottleLimit $Workers
}
```

确认所有分块齐全且大小正确后拼接并留存 SHA-256：

```powershell
$dst = [IO.File]::Create($Out)
$buf = New-Object byte[] (4MB)
Get-ChildItem $ChunkDir -Filter '*.bin' | Sort-Object Name | ForEach-Object {
    $src = [IO.File]::OpenRead($_.FullName)
    while (($n = $src.Read($buf, 0, $buf.Length)) -gt 0) { $dst.Write($buf, 0, $n) }
    $src.Dispose()
}
$dst.Dispose()

(Get-Item $Out).Length              # 必须精确等于 68565336064
Get-FileHash $Out -Algorithm SHA256 # 记入 §2 的版本档案
```

**本步验收线**：拼接后的字节数精确等于 `fs/get` 返回的 `size`；SHA-256 记入版本档案（镜像站不公开校验和，这份哈希用于日后确认重下的是否同一文件）。

---

## 4. 工序二：解包容器（`.app` / `.opt` 与 `fsdecrypt`）

### 4.1 底层原理：`.app` 和 `.opt` 里到底封了什么

把 `.app` 或 `.opt` 前 512 字节 dump 出来，看不到任何 `NTFS`、`EXFAT` 或 `conectix`（VHD）魔数，全是高熵密文。因为它们是 SEGA 专有的加密块容器：

- **`.app` 容器**：外层加密包裹着一个 **NTFS 分区**，分区内部装着 **`internal_0.vhd`**（虚拟硬盘镜像）；游戏本体的 `Package\` 目录就躺在 VHD 的 NTFS 分区里。增量 `.app`（文件名带 `_1_<父版本>`）内部则是**差分 VHD**（`internal_1.vhd`、`internal_2.vhd`...），通过 VHD GUID 链接到父盘。
- **`.opt` 容器**：外层加密包裹着一个 **exFAT 分区镜像**，里面直接放着追加数据（`DataConfig.xml`、`music\`、`AssetBundleImages\` 等）。
- **密钥如何匹配**：容器头部记录了 4 字节的 BootID / Title 码（`SDEZ`、`SDGA`、`SDGB`）和容器类型。解密工具根据 Title 码查表选取对应的 AES 密钥与 IV 解密块数据，再解析底层 NTFS / VHD / exFAT 文件系统。

### 4.2 使用 `fsdecrypt` 解包

当前推荐使用开源的 [beerpsi/fsdecrypt](https://gitea.tendokyu.moe/beerpsi/fsdecrypt)（推荐 **`v0.1.9`** 或更高版本）：

- **`v0.1.8`**：实现纯 Rust 直接提取 NTFS 与 VHD 内容，不再需要管理员权限、Hyper-V 或手动挂载；支持自动按序列号与 VHD GUID 合并 base + delta `.app` 链；自动跳过 NTFS 8.3 短名别名，避免出现 `NAME~1` 重复条目。
- **`v0.1.9`**：修复 exFAT `.opt` 容器含零字节文件时因不占 cluster 而误报 `InvalidFileEntry(InvalidStreamExtension)` 中断提取的 bug。

它的命令行极其克制，行为完全由输入扩展名决定：

```text
Usage: fsdecrypt.exe [OPTIONS] <FILES>...
Options:
      --no-extract   # 只解密出 .vhd 或 .exfat 镜像，不展开内部文件
  -h, --help
  -V, --version
```

#### 解包完整基础 `.app`

```powershell
cd D:\game
D:\tools\fsdecrypt\fsdecrypt.exe .\SDGA_1.65.00_20260513122311_0.app
```

跑完后只取解出目录里的 **`Package\`** 即可——`Package\` 外层的目录是真机台 AMFS 宿主环境，不要一起拷走。

> **绝对不要运行解包出来的 `game.bat`！** 它是给实体机台部署用的脚本，内部会执行 `reg add` 写入 `SEGA\SYSTEMPROPERTY\amVideo\PortSetting`，还会尝试刷写 I/O 板固件。在普通 PC 上误触轻则污染注册表、重则刷废外接板卡。看到 `game.bat` 直接删掉或改名。

#### 解包「基础包 + 增量包」链

将基础 `.app` 与所有中间增量 `.app`（切勿只拿最后一个增量包）一次性传给 `fsdecrypt.exe`，工具会自动排序并合并差分 VHD：

```powershell
.\fsdecrypt.exe `
  ".\SDGA_1.65.00_xxx_0.app" `
  ".\SDGA_1.65.01_xxx_1_1.65.00.app"
```

如果链条中缺某一层，工具会将其标为 `orphan` 报错。只有在极其老旧的工具链下，才需要手工用 Hyper-V PowerShell 的 `Set-VHD -Path .\internal_1.vhd -ParentPath .\internal_0.vhd`（家庭版无 Hyper-V 时用 `diskpart` 的 `attach vdisk` / `merge vdisk`）合并差分盘；使用 `fsdecrypt >= v0.1.8` 或 `unsegaREBORN`（`2026022400` 同样修了 exFAT cluster 问题）时基本不再需要手工挂载。

#### 解包 `.opt` 增量包并重命名

```powershell
.\fsdecrypt.exe ".\SDGA_A011_20260723142805_0.opt"
```

工具会生成一个与文件同名的目录（如 `SDGA_A011_20260723142805_0\`，内含 `DataConfig.xml`、`music\`、`AssetBundleImages\` 等 115 个文件）。**不要直接整目录扔进 `Package` 或 `StreamingAssets`**——游戏只认两个下划线中间那段资源包名（`A011`），且必须与 `A000` 平级：

```powershell
Move-Item -LiteralPath 'D:\game\SDGA_A011_20260723142805_0' `
          -Destination 'F:\Package\Sinmai_Data\StreamingAssets\A011'
```

放成 `A000\A011` 或 `A011\A011` 不会报错，但里面的 18 首歌会静默消失。

### 4.3 本步验收线

三条命令全部通过才进入下一道工序：

```powershell
$SA = 'F:\Package\Sinmai_Data\StreamingAssets'

# 1) 核心可执行文件就位
'Sinmai.exe','amdaemon.exe','UnityPlayer.dll' | ForEach-Object {
    '{0,-22} {1}' -f $_, (Test-Path "$SA\..\..\$_")
}

# 2) 曲包层级正确且 A000 完整
'A000','A011','A012' | ForEach-Object {
    '{0}  music 目录 {1}' -f $_, (Get-ChildItem "$SA\$_\music" -Directory -ErrorAction SilentlyContinue).Count
}
# 实测：A000 1537（其中 music000000/000001 无 Music.xml 属正常）  A011 18  A012 393

# 3) 元数据数量核对
(Get-ChildItem "$SA\A000\music" -Recurse -Filter Music.xml).Count    # 1535
```

---

## 5. 工序三：脱壳检测（CrackProof 与 Senbei）

### 5.1 底层原理：为什么会有壳，以及它干了什么

真机台出厂的二进制文件通常经过 **CrackProof** 保护。顺带纠正一个广为流传的误区：**CrackProof 并非 SEGA 自研**，而是日本大日本印刷旗下 **DNP Hypertech**（株式会社DNPハイパーテック）开发的商业反逆向/防篡改套件，广泛用于日本街机、手游与金融软件。

针对 Windows PE 和 .NET 程序集，CrackProof 主要施加三层阻断：

1. **代码段加密**：对 `.text` 等可执行节施加 XOR 密钥流加密，部分变体还会将加密载荷剥离到同目录的伴随文件（`.exe._` / `.dll._`）中。
2. **破坏导入表**：篡改 PE 的导入表与延迟导入表（Data Directory #8，简称 DD8），在运行时由保护壳存根动态还原。
3. **混淆托管元数据**：对 `Assembly-CSharp.dll` 这类 .NET IL 程序集，加密或重写 CLR Metadata（`BSJB` 签名与 Token 表），导致 dnSpy/ILSpy 与 Harmony 无法静态解析。

### 5.2 先探测再决定，别用 `CP_` 字符串瞎猜

很多人靠 `Select-String -Pattern 'CP_'` 判断有没有加壳——**这个方法不可靠**。实测在未加壳的 `Assembly-CSharp.dll` 里会误中音效名 `SE_RESULT_CP_UP`，在 `amdaemon.exe` 里会误中 `libcurl` 符号。

可靠的做法是直接交给静态脱壳器 **Senbei**（无需运行程序、不触发反调试，直接静态解析 PE/DD8 与 CLR 元数据并做完整性校验）：

- **网页版**：打开 `https://crackproof.fragrance.moe/`，文件全在本地浏览器 WASM 中处理，不上传服务器。
- **离线 CLI 版**（推荐，便于批量化与留存 `profile_json`）：

```bash
node run-unpack.mjs F:/Package/Sinmai.exe out/Sinmai.exe
```

Senbei 返回的核心字段包括 `kind`（`native-exe` / `managed-exe` / `native-dll` / `managed-dll`，用于区分原生 x64 与托管 IL 两种脱壳路径）、`fatal`、`companion`（是否需同时放入 `._` 伴随文件）、`issues[]`、`bytes` 和 `profile_json`。

### 5.3 六个检查目标与实测结果

对 SDGA 1.65 实测盘的检查结果：

| 目标文件 | 类型 | SDGA 1.65 状态 | 说明 |
| --- | --- | --- | --- |
| `Sinmai.exe` | native x64 GUI（1,052,672 B） | 存在，未加壳 | 返回 `not a CrackProof-protected file` |
| `amdaemon.exe` | native x64 GUI（13,631,488 B） | 存在，未加壳 | 同上 |
| `Sinmai_Data\Managed\Assembly-CSharp.dll` | .NET IL（4,268,032 B） | 存在，未加壳 | 托管程序集，可被 dnSpy 直接反编译 |
| `Sinmai_Data\Plugins\amdaemon_api.dll` | native x64（3,448,832 B） | 存在，未加壳 | IPC 原生桥 |
| `Sinmai_Data\Managed\ChimeLib.NET.dll` | .NET IL | **不存在** | **SDGB 国服专属**二维码/Chime 组件，SDGA/SDEZ 本就没有 |
| `Sinmai_Data\Plugins\Cake.dll` | native x64 | **不存在** | 反作弊/校验组件，视流出版而定，缺就跳过，切勿拿别版凑数 |

**千万别为了「凑齐 6 个」从其他版本找同名 DLL 塞进去**——程序集版本不匹配会直接导致崩溃。如果手上的原盘确实有壳，Senbei 会输出带 `.unpack` 后缀的文件（如 `Sinmai.exe.unpack.exe`），**先备份原件**再改回原名覆盖。

### 5.4 Senbei 常见报错速查

| 报错信息 | 含义 | 处理方式 |
| --- | --- | --- |
| `not a CrackProof-protected file` | 无壳 | 无需脱壳，直接进入下一步 |
| `metadata is already de-obfuscated; no tokens were rewritten` | 已被脱过 | 同上，直接可用 |
| `missing 'PE\0\0' signature at 0x?` | 文件头截断或非 PE | 文件损坏，回到工序一重下 |
| `target 0x?? is outside executable sections (DD8 selection is likely wrong)` | 延迟导入表识别偏移 | 改用 `force` 模式或手工指定节 |
| `CLR MetaData at RVA 0x? lacks 'BSJB' signature` | 托管元数据未还原 | 走 managed 路径重跑 |
| `DLL name at RVA 0x? is not readable ASCII` | 导入表仍处于加密态 | 同上，重跑或升级 Senbei |
| `PE32 second-stage range is invalid` | 二阶段脱壳越界 | 文件版本与工具版本不匹配 |

**本步验收线**：能用 ILSpy/dnSpy 正常打开 `Assembly-CSharp.dll` 并读出 `MAI2System.ConstParameter.NowGameVersion`，且四个目标文件均通过 Senbei 检测（无壳或已完整还原）。

---

## 6. 工序四：装配、虚拟硬件与启动链（`segatools` + VFS + `config_*.json`）

到这一步你手上是干净的 `Package\`（约 65.05 GiB，52,361 个文件）。接下来把 `segatools` 装进去，让家用 PC 伪装成一台 ALLS 机台。

### 6.1 最终目录骨架与 VFS 三层语义

`segatools` 的 `[vfs]` 段把街机上的三个逻辑分区映射到普通 Windows 目录。**这三个路径的语义互不相同，写错是启动失败的头号元凶**：

| `[vfs]` 配置项 | 街机盘符语义 | 必须放什么 | 常见踩坑 |
| --- | --- | --- | --- |
| `amfs` | `E:` 盘 | `ICF1`、`ICF2`（从对应版本机器数据获取，非 `.app` 解出）及 `.pack` | 缺文件或路径盘符不存在 → `amGfetcherInit(). ErrCode -1` |
| `option` | Option 盘 | `Axxx` 子目录（必须是目录） | 路径不存在会直接 `Vfs: FATAL`，哪怕不用也建个空目录 |
| `appdata` | `Y:` 盘 | 运行时存档、成绩、日志与配置 | **不是 Windows 的 `%APPDATA%`**；必须持续可写、路径短且无中文空格 |

整理完成后的 `Package\` 骨架（以 SDGA 实测盘为准）：

```text
F:\Package\
  Sinmai.exe                       1,052,672   # Unity 主程序
  amdaemon.exe                    13,631,488   # AM Daemon
  UnityPlayer.dll                 22,933,936
  inject.exe                          45,568   ← segatools
  mai2hook.dll                     1,165,312   ← segatools
  segatools.ini                        5,989   ← segatools
  config_common.json                   6,035   # 游戏自带
  config_server.json                     313   # 服务端角色配置
  config_client.json                     315   # 客户端角色配置
  config_hook.json                        65   ← segatools（LF 59 B / CRLF 65 B）
  launch.bat                             389   ← segatools
  AquaMai.toml                        41,680   # Mod 配置（§7）
  DEVICE\
    aime.txt                              20   # 20 位纯数字卡号（10 字节 BCD，无换行）
    billing.pub                          162   ← segatools
    ca.crt                               817   ← segatools
  amfs\                                        # 放 ICF1 / .pack
  option\                                      # 空目录或放 Axxx
  appdata\                                     # 运行数据（需可写）
  MelonLoader\                                 # §7 安装
  Mods\
    AquaMai.dll                      596,624
  UserData\
  Sinmai_Data\
    Managed\  Plugins\  StreamingAssets\
```

> 日志里偶尔会出现 `SDEZ` 作为内部 VFS 路径字符串，这是 `mai2hook` 的内部命名习惯，**不代表你该把 SDGA/SDGB 的文件夹改名叫 SDEZ**。

### 6.2 `segatools` 版本策略与 `mai2.zip`

推荐使用 [TeamTofuShop/segatools](https://gitea.tendokyu.moe/TeamTofuShop/segatools) 上游发行版。截至核验时挂着的 10 个 tag 按倒序为：
`2026-04-06`、`2026-01-09`、`2025-11-04`、`2025-08-06`、`2025-08-01`、`2025-07-29`、`2025-07-27`、`2024-12-23`、`2024-09-30`、`2024-08-20`。

对 maimai 影响最大的两个里程碑：

- **`2025-07-27`**：新增实验性 maimai DX LED 与触摸模拟，启动脚本从 `start.bat` 改名为 `launch.bat`。
- **`2026-04-06`**（当前推荐）：补齐 maimai DX LED 控制 API、PWM/fade 处理与相机 LED；VFD 新增文本转发与状态回调；修复 maimai DX 的内存泄漏与高 CPU 占用。

注意：`segatools-2026-04-06.zip` 里每个游戏单独打了一个子包，maimai 只取里面的 **`mai2.zip`**（仅 8 个条目：`DEVICE/billing.pub`、`DEVICE/ca.crt`、`config_hook.json`、`inject.exe`、`launch.bat`、`mai2hook.dll`、`segatools.ini`）。判断手上 `mai2hook.dll` 属于哪一版不要看文件名，看字节数（如 `1,165,312 B`）和文件属性 `ProductVersion`。

### 6.3 `segatools.ini` 逐段精讲（含源码级拆雷）

`mai2hook.dll` 启动时会按固定顺序读取九组配置：`platform`（含 `[keychip]`/`[dns]`/`[netenv]`/`[pcbid]`/`[system]`/`[clock]`）、`aime`、`dvd`、`io4`、`vfd`、`dll`、`touch`、`led15070`、`unity`。

下面是一份精简后的实测可用模板（标 `⇐` 的两行是三版本唯一差异，详见 §8）：

```ini
[vfs]
amfs=F:\Package\amfs
option=F:\Package\option
appdata=F:\Package\appdata

[aime]
enable=1
aimePath=DEVICE\aime.txt
scan=0x0D                       ; 按住 Enter 键模拟刷卡

[vfd]
enable=1

[dns]
default=play.mumur.net          ; 填目标服务器域名/IP，禁止 127.0.0.1 或 localhost

[netenv]
enable=1                        ; 代码默认值为 0，不写等于关！
addrSuffix=11                   ; 虚拟本机 IP 为 192.168.73.11

[keychip]
id=A69E-01A88888888             ; 脱敏示例，按实际授权值填写
gameId=SDGA                     ; ⇐ SDEZ(默认可不写) / SDGA / SDGB
region=4                        ; ⇐ 位掩码：1=JPN / 4=EXP / 8=CHS
platformId=ACA1                 ; 三个版本全都是 ACA1
subnet=192.168.73.0

[pcbid]
serialNo=ACAE01A12345678        ; 必须严格 15 字符、无连字符、同局域网唯一

[system]
enable=1                        ; 代码默认值为 0，必须显式写 1
freeplay=1                      ; 1 = 免投币（Freedom/Time 模式不吃 freeplay）
dipsw1=1                        ; 1 = Delivery Server（单机写 1；多机 LAN 仅一台为 1）

[led15070]
enable=1

[unity]
enable=1
targetAssembly=                 ; 用 MelonLoader 时保持留空，防重复注入

[aimeio]
path=

[mai2io]
path=

[io4]
test=0x70                       ; F1
service=0x71                    ; F2
coin=0x72                       ; F3

[button]
enable=1

[touch]
p1Enable=1
p2Enable=1
```

几个必须读懂的源码级细节，能帮你避开 90% 的无头案：

1. **`[keychip] gameId`、`region` 与 `platformId`**：
   - `mai2hook.dll` 初始化时硬编码调用 `platform_hook_init(..., "SDEZ", "ACA1", ...)`。`nusec.c` 只有在 `gameId` 完全留空时才回落 `"SDEZ"`。所以官方模板里没写 `gameId`，日服直接能跑，但 **SDGA / SDGB 不写就会自报日服**，表现为「能进主界面、一连网就掉」。
   - `region` 是**位掩码**：`1`（JPN）、`2`（USA，未使用）、`4`（EXP，国际版）、`8`（CHS，国服）。早年旧文档错写成 `3`/`4`，切勿照抄。
   - `platformId` 永远是 `ACA1`：`nusec.c` 将前 3 字节 `ACA` 作为 ALLS 平台码发出，第 4 字节单独解析为 `modelType`（`1` Server / `2` Satellite / `3` Live / `4` Terminal）。maimai 不检查第 4 位，三版本一律 `ACA1`。
2. **重要拆雷：`[ds]`、`[gpio]`、`[jvs]`、`[eeprom]`、`[sram]` 全是死配置**：
   - 这五段属于 `common/amex/`，仅链接了 `amex_lib` 的游戏（如 CHUNITHM、DIVA、IDZ）会读取。`games/mai2hook/meson.build` **根本没链接 `amex_lib`**。网上抄来的 `[ds] region=1`、`[gpio] sw1=0xF1` 写进 `segatools.ini` 不报错也不生效。maimai 的区域码唯一来源就是 `[keychip] region`。
3. **`[aime]` 读卡器与代际**：
   - `portNo` 和 `gen` 在 `config.c` 里默认读 0，但 `mai2hook` 调用 `sg_reader_hook_init(..., 1, 3, ...)` 兜底为 **COM1 + 第 3 代读卡器（`837-15396/94`）**，因此不写也能跑 e-money；填 `gen=4` 会直接报 `Invalid reader generation` 退出。
   - `DEVICE\aime.txt` 必须是 **10 字节 BCD**（即 20 位纯数字、无换行）。启动日志里的 `AiMe IC: WARNING: Authenticity hash not yet implemented!` 属正常提示。
   - SDEZ / SDGA 靠它登录；SDGB 登录走二维码/Chime，配好 `[aime]` 仅为了不报附加模块错。
4. **`[dns]` 与 `[clock]`**：
   - `[dns] enable` 默认为 `1`，明确拒绝 `127.0.0.1` / `localhost`；`router`/`startup`/`billing`/`aimedb` 不写均继承 `default`，只有 `title` 保留魔法默认值 `"title"`（给 crossbeats REV 用的，maimai 留空即可）。
   - `[clock] timezone` 默认为 `1`（强制日本标准时间 JST），**三版本都不要改**，SEGA 游戏在非 JST 时区下容易出现营业时间结束或校验异常。
5. **`[system] dipsw1` 与 `[led15070]`**：
   - `dipsw1` 对应 AM Daemon 里的 `Delivery Server`（`1`=Server，`0`=Client），必须与下方 `config_server.json` / `config_client.json` 中的 `dipsw.value` 对齐。
   - `[led15070]` 默认模拟 `837-15070-04`（`portNo1=21`、`portNo2=23`、`fwVer=0x90`）；老款 `837-15070-02` 灯板行为不同，不可直接冒充。
6. **输入三段：`[button]`、`[touch]`、`[mai2io]`**：
   - `[button]` 映射 8 个环形键 + Select：1P 默认 `W E D C X Z A Q` + `3`，2P 默认小键盘 `8 9 6 3 2 1 4 7` + `*`（`0x6A`）。
   - `[touch]` 混装着三套东西：**串口触摸模拟**（`p1Enable`/`p2Enable`，接管 COM3/COM4）、**键盘调试触摸**（`p1DebugInput`/`p2DebugInput`，默认关，34 个传感器 A1–A8 / B1–B8 / C1–C2 / D1–D8 / E1–E8，1P 默认 `T Y H N B V F R` + `G`）、以及 **WinTouch 鼠标模拟**（`enable`/`remap`/`cursor`）。使用真触摸屏时需关闭串口模拟或调试输入防双重触发。
   - `[mai2io] path=` 填自定义 DLL 后会**整套接管**而非叠加。内置 API 版本为 `0x0102`，触摸回调以 **7 字节**（每字节低 5 位）连续紧凑打包 34 个点（`bytes[0]` 为 A1–A5，`bytes[3]` 跨 B8/C1/C2/D1/D2，`bytes[6]` 为 E5–E8）。即使关闭 `DebugInput`，触摸线程仍会持续发送全零空帧以保持串口心跳。

### 6.4 启动链：`launch.bat` 与四个 `config_*.json`

上游 `dist/mai2/launch.bat` 全文很短：

```bat
@echo off
pushd %~dp0

start "AM Daemon" /min inject -d -k mai2hook.dll amdaemon.exe -f -c config_common.json config_server.json config_client.json config_hook.json
inject -d -k mai2hook.dll sinmai -screen-fullscreen 0 -popupwindow -screen-width 2160 -screen-height 1920  -silent-crashes

taskkill /f /im amdaemon.exe > nul 2>&1
```

传入 `amdaemon.exe` 的四个 JSON 各司其职：

| 文件 | 来源 | 核心内容与注意点 |
| --- | --- | --- |
| `config_hook.json` | segatools 自带 | 全文 6 行：`{"allnet_auth":{"type":"1.0"}}`。LF 为 59 B，Windows CRLF 为 65 B |
| `config_common.json` | 游戏原盘自带 | 约 6 KB、14 个顶层键。**注意 `video.monitor[].angle = 270`** 是竖屏机台设定，横屏电脑若画面旋转/裁切需关注此项或靠 Mod 处理 |
| `config_server.json` | 自建 | `condition.dipsw = {value: 1, mask: 1}`，`lan_install.server = true`，`net_delivery.enable = true` |
| `config_client.json` | 自建 | `condition.dipsw = {value: 0, mask: 1}`，`lan_install.server = false`，`net_delivery.enable = false` |

直接运行原版 `launch.bat` 很容易在机器慢时撞上竞态（`Sinmai` 比 `amdaemon` 端口就绪起得快）。推荐用 PowerShell 启动器：先轮询等待 `amdaemon` 进程出现，再等待 **10 秒**（实测加载 648 MB `.pack` 与绑定端口稳定耗时 8–11 秒），最后按屏幕分辨率动态拉起 `Sinmai.exe`：

```powershell
$inject = Join-Path $Pkg 'inject.exe'

Start-Process -FilePath $inject -WorkingDirectory $Pkg -WindowStyle Minimized `
    -ArgumentList @('-d','-k','mai2hook.dll','amdaemon.exe','-f','-c',
        'config_common.json','config_server.json','config_client.json','config_hook.json')

for ($i = 0; $i -lt 60; $i++) {
    if (Get-Process amdaemon -ErrorAction SilentlyContinue) { break }
    Start-Sleep -Milliseconds 500
}
Start-Sleep -Seconds 10

Start-Process -FilePath $inject -WorkingDirectory $Pkg `
    -ArgumentList @('-d','-k','mai2hook.dll','Sinmai.exe',
        '-screen-fullscreen','0','-popupwindow',
        '-screen-width',$W,'-screen-height',$H,
        '-silent-crashes','--melonloader.hideconsole')
```

> **调试建议与截图坑**：排错时保留 `amdaemon` 的 `-f`、去掉 `Sinmai` 的 `-silent-crashes` 和 `--melonloader.hideconsole` 才能看见完整日志。另外窗口宽度超过 2000 px（如 `2160×1440`）时，D3D 可能走覆盖层路径导致 `Graphics.CopyFromScreen` 截出纯黑图；自动化截图请将窗口压在 `1280×854` 或 `1988×1325` 以内。

---

## 7. Mod 生态：MelonLoader、AquaMai、MCM 与 Sinmai-Assist

裸跑 `segatools` 只能把游戏伪装成机台，真要在家用 PC 上顺畅游玩（解锁全曲、跳过商业超时与自检警告、绕过 TLS 证书固定、加载自制曲绘），需要 Unity 托管层 Mod。

### 7.1 MelonLoader：为什么同时有 `net35\` 和 `net6\`

先纠正一个常见误解：**MelonLoader 只注入 Unity 游戏进程 `Sinmai.exe`，从不触碰原生 C++ 的 `amdaemon.exe`**。

那为什么 `MelonLoader.x64.zip` 里同时躺着 `net35\` 和 `net6\` 两个目录？因为 MelonLoader 是一个**通用 Unity Mod 加载器**，必须同时支持 Unity 的两种脚本后端：

- **`net35\`（给 Unity Mono 游戏）**：`Sinmai.exe` 使用的是经典 **Mono** 后端（所以才有 `Sinmai_Data\Managed\Assembly-CSharp.dll` 这份标准 .NET IL）。游戏启动时自带 Mono 运行时，MelonLoader 会加载 `net35\` 下的程序集直接跑在游戏内部的 Mono 域里。
- **`net6\`（给 Unity IL2CPP 游戏）**：IL2CPP 游戏把 C# 编译成了原生 C++，没有内置 .NET 运行时，MelonLoader 才需要拉起外部的 .NET 6 宿主（`MelonLoader.NativeHost.dll` + `Il2CppInterop`）来托管 Mod。

安装时**不要手删其中任何一个目录**，整包完整解压即可；同时建议安装 **.NET 6 Desktop Runtime**（如 `6.0.36`）和 **VC++ 2015–2022 运行库**，既满足部分工具链与新版加载器路径，也避免启动器自检报错。实际加载了哪条分支，看 `MelonLoader\Latest.log` 首行即可（`Loading MelonLoader vX.Y.Z (net35|net6)`）。

两个常见归档版本差异很大，切勿混装覆盖：

| 归档 | 版本 | `net6\MelonLoader.dll` 大小 | 关键差异 |
| --- | --- | --- | --- |
| `MelonLoader-0.6.4.x64.zip` | **0.6.4** | `787,456 B` | `net6` 45 文件、`net35` 17 文件；**与 Sinmai-Assist 兼容的最高版本** |
| `MelonLoader.x64.zip` | **0.7.0** | `2,001,920 B` | 新增 `NetStandardPatches\`、移除 `Bootstrap.dll`；AquaMai 新版 README 推荐 |

首次运行后生成的 `UserData\Loader.cfg` 中，调试期建议保持 `hide_console = false`；完全断网环境将 `force_offline_generation = true` 防止卡在联网检查。

### 7.2 AquaMai：核心配置、版本门槛与 SDGB 自建

把 `AquaMai.dll` 放进 `Package\Mods\` 即完成部署。注意主配置不在时，AquaMai **不会自动生成 `AquaMai.toml`**，只会在工作目录生成 `AquaMai.zh.toml` 与 `AquaMai.en.toml` 示例并提示 `AquaMai.toml not found! Please create it.`；选一份改名为 `AquaMai.toml` 即可（也可以通过环境变量 `AQUAMAI_CONFIG` 指定自定义路径）。

`AquaMai.toml`（实测版 `1.9.33-gb31d9a6` 共 47 个 section）中决定「能否畅玩」的关键开关：

| Section | 关键作用 |
| --- | --- |
| `[General]` | `Locale = "zh"` |
| `[GameSystem.Assets.LoadAssetBundleWithoutManifest]` | 允许加载无 manifest 的 `.ab`（**自灌曲绘必需**） |
| `[GameSystem.Assets.LoadLocalImages]` | 从 `LocalAssets` 读取本地图片 |
| `[GameSystem.Unlock]` | 解锁全部 Songs / Courses / Titles / Utage |
| `[GameSettings.CreditConfig]` | `IsFreePlay` / `LockCredits = 91`（与 `segatools.ini` 互补） |
| `[Tweaks.IgnoreAimeServerError]` | 认证失败时不卡死界面 |
| `[Tweaks.SkipUserVersionCheck]` | 跳过用户存档版本校验 |
| `[Tweaks.TimeSaving.EntryToMusicSelection]` | 真正实现「进游戏直达选曲」（注：`StartupDirectToGame` 必须配命令行 `--music <id>` 才生效） |
| `[Fancy.IgnoreCommercialTimeout]` | 屏蔽「商用营业时间超时」踢人 |

#### 运行时版本门槛：`EnableGameVersion`

AquaMai 通过反射读取 `ConstParameter.NowGameVersion` 和 `GameIDStr`，再用 `[EnableGameVersion(MinVersion, MaxVersion)]` 决定跳过哪些模块。比较逻辑为**闭区间**：`MinVersion > gameVersion` 或 `MaxVersion < gameVersion` 时跳过（`0` 表示不设限）。

实测 `v1.9.0` 源码中的主要版本门槛：

| 门槛值 | 受控代表模块 |
| --- | --- |
| `22000` | `FixMissingCharaCrash` |
| `23000` | `FixConnSlide`、`QuickRetry`、`OneKeyEntryEnd`、`OneKeyRetrySkip`、`ImmediateSave`、`Unlock`、`SinglePlayer` |
| `23000–23499` | `FixQuickRetry130`（上限卡死） |
| `23500` / `24000` | `SelectionDetail`、`Unlock`（部分） |
| `25500` | `DontRuinMyAccount`、`FixTrackNumDisplay`、`FixLongMusicRestart`、`GrantFinalGateKey`（上限 `26000`） |
| `26000` / `26500` | `FestaControl`、`OneKeyEntryEnd`（第二处） |

#### 为什么 SDGB 通常不能直接套最新官方 AquaMai

**AquaMai 本身不拦截 title ID**，但它强绑定编译时的参考程序集：

- `v1.7.5` 与 `v1.8.0` 的 CI workflow 明确写着 `copy /y build-assets\SDEZ\* Libs`，`v1.9.0` 改为下载远端 `aquamai-ci-reference.zip`——公开构建始终围绕 SDEZ 的 `Assembly-CSharp.dll` 与 `AMDaemon.NET.dll`。
- 游戏大版本升级常伴随破坏性类型变更（例如 PR #114 中 1.55+ `MovieController._moviePlayers` 变为 `List<MovieMaterialMai2>`、PR #126 的 1.65 Festa 类型变更、PR #127 的 `NetDataManager.GetGuestLogId` 游客模式 NPE、Issue #88 缺失 `FestaManager`）。

因此，SDGB 的稳妥做法是**锁定经过验证的旧版标签（`v1.5.4` 最保守，或含 PR #99「测试于 SDGB151+EZ156+160」的 `v1.7.5`），用目标 SDGB 自己的 DLL 本地编译**：

```powershell
git clone --branch v1.7.5 --depth 1 https://github.com/MuNET-OSS/AquaMai.git
Set-Location .\AquaMai
New-Item -ItemType Directory -Force .\Libs
Copy-Item "D:\maimai\SDGB\Package\Sinmai_Data\Managed\Assembly-CSharp.dll" .\Libs\
Copy-Item "D:\maimai\SDGB\Package\Sinmai_Data\Managed\AMDaemon.NET.dll"  .\Libs\
.\build.ps1
# 产物在 Output\AquaMai.dll，复制至 Package\Mods\
```

> **防自动更新覆盖与配置迁移坑**：`v1.8.0` 起引入的 **Evergreen / MuMod** 会在启动早期联网更新 `AquaMai.dll`，冻结旧版的 SDGB 务必禁用自动更新并定期核对 DLL 哈希。此外，配置版本在 `v1.7.5` 为 `2.4`、`v1.9.0` 为 `2.6`；若 `AquaMai.toml` 缺 `Version` 键，迁移器会当成 `1.0` 从头跑迁移链，且旧备份文件名**末尾带一个点**（`AquaMai.toml.old-v2.4.`）。

### 7.3 路线一：用 MaiChartManager 装与管（SDEZ / SDGA 推荐）

[MaiChartManager](https://github.com/MaiCharts/MaiChartManager)（简称 **MCM**）把 MelonLoader 安装、AquaMai 管理、可视化配置编辑和曲库导入打包进一个桌面应用。它认的是 `Sinmai.exe` 目录布局，对 SDEZ 与 SDGA 完全一致（不碰 `segatools.ini`）。

- **操作前先备份**：至少备份 `Managed`、`StreamingAssets`、`Mods`、`UserData`、`AquaMai.toml`、`*.ini`、`config_*.json`。
- **签名策略差异**（以 `v26.5.1` 为例，内嵌 MelonLoader `0.6.4.0`）：在线安装会校验 AquaMai 的 ECDSA 签名；手动导入自建未签名 DLL 时会弹红色证书警告但允许安装，但编辑其配置需在设置中开启跳过签名检查（`skipSignatureCheck`）。
- **最小化安装顺序**：先只装 MelonLoader 确认进主界面 → 再装 AquaMai 且不导旧配置 → 在 MCM 编辑器里保存一次生成主配置 → 每轮只改 1–3 项参数。

### 7.4 路线二：Sinmai-Assist 的风险、冲突与跨区适配

[Sinmai-Assist](https://github.com/WYH2004-MC/Sinmai-Assist) 是另一套面向 `Sinmai.exe` 的 MelonLoader Mod（目标 `.NET Framework 4.7.2`、Harmony `2.10.1`），主打 AutoPlay、FastSkip 与 ChartController。仓库**无 `LICENSE`、无正式 Release**，按「保留所有权利」对待，且**明确要求 MelonLoader ≤ `0.6.4`**（高于此版本会崩溃）。

#### 隐私与无条件加载警告

除默认开启 `networkLogger.enable`（网络请求落盘至 `Sinmai-Assist/NetworkLogs/`）外，`Main.cs` 末尾有三个**配置里关不掉的无条件 patch**（`PrintUserData`、`InputManager`、`GameMessageManager`），进入选曲时会将含 `AccessCode`、`AuthKey` 的明文数据写入 `Sinmai-Assist/UserData/User<ID>.txt`。**切勿将 `Sinmai-Assist` 整个目录或日志贴到公开 Issue。**

#### 与 AquaMai 的 Harmony Patch 冲突矩阵

两套 Mod 作用于同一 `Sinmai.exe`，以下目标**不可同时开启**：

| 目标方法 / 类型 | Sinmai-Assist | AquaMai | 共存建议 |
| --- | --- | --- | --- |
| `Packet.Obfuscator` / `CipherAES` | `DisableEncryption` | `RemoveEncryption` | 仅留 AquaMai |
| `OperationManager.CheckAuth_Proc` | `FixCheckAuth` | `FixCheckAuth`（更全） | 仅留 AquaMai |
| `NetHttpClient`（构造 / `Create`） | `SkipCakeHashCheck` / `RestoreCertificateValidation` | 同类处理 | 仅留 AquaMai |
| `GameManager.CalcSpecialNum` | postfix 设 1024 | prefix 设 1024 | 仅留一边 |
| `Network.IsLanAvailable` | `ForceAsServer` | `ForceAsServer` | 仅留一边 |
| `CameraManager.CameraInitialize` | `CustomCameraId` | `CustomCameraId` | **高风险**，仅留一边（Issue #13） |
| Slide / AutoPlay | `AutoPlay` | `FixSlideAutoPlay` | 实测冲突（Issue #9），用前者需关后者 |
| `ResultProcess.OnStart` | `ForceCurrentIsBest` | 立即保存 / 防毁账号 | 避免同时改写结算状态 |

共存原则：先固定 MelonLoader `0.6.4` + 单跑 AquaMai → 放入 Sinmai-Assist 并设 `safeMode: true` 验证加载 → 关掉 Sinmai-Assist 所有重复网络与摄像头 patch → 再逐项开启所需功能。

#### SDEZ / SDGA 编译期适配 vs SDGB 路线

- **SDGB**：项目原本就是围绕国服写的，保留 `ChimeLib.NET.dll` 与 `DummyChimeLogin.cs`，把 SDGB 的 `Managed` 目录放入 `Libs` 后用 MSBuild 构建即可。
- **SDEZ / SDGA**：原项目 `.csproj` 无条件编译 `DummyChimeLogin.cs` 并引用 `Libs\ChimeLib.NET.dll`，必须将其移除，并在 `Main.cs` 中让非 SDGB 直接读取 `DEVICE/aime.txt` 走 `DummyAimeLogin`。
- **修复 SDEZ 专属摄像头空引用**：`CustomCameraId.cs` 在 `SetCameraResolution` 中写了 `if (SinmaiAssist.GameID != "SDEZ")` 才初始化 `_qrCameraParam`，但下方 `switch` 的 `case "SDEZ":` 却直接读 `_qrCameraParam.Width` 导致 NPE（SDGA 走 `default` 分支反而不会踩坑）。正确修法是**直接去掉 `if (GameID != "SDEZ")` 条件**让三个版本统一初始化，切勿改成只放行 SDGB/SDEZ 的白名单。
- 构建注意：`BeforeBuild.bat` 写版本路径与根目录 `BuildInfo.cs` 不一致，`PostBuild.bat` 不会自动复制 DLL；Release 产物在 `Output\Sinmai-Assist.dll`。

---

## 8. 三版本对照：SDEZ、SDGA、SDGB 一条主干与四个岔口

前面讲完了整套工序与 Mod 生态，这里把 **SDEZ（日服）、SDGA（国际版）、SDGB（国服）** 的所有共性与差异一次性收口。

### 8.1 完全一致的六步主干

1. **容器解包**：格式统一，`fsdecrypt` 内部按容器头 4 字节 title 码查表选取对应密钥（找不到则读工作目录 `<title>.bin`）。老版 `fsdecrypt` 解不开 SDGA 往往只是内置表缺该组密钥。
2. **曲包叠加**：均为 `A000`（内核）+ `A0xx`（增量），`MusicSort.xml` 只读最后加载的那一份。
3. **脱壳**：Senbei 针对的是 DNP Hypertech CrackProof 壳本身，与 title 无关。
4. **装配与启动链**：`inject.exe` + `mai2hook.dll` + `segatools.ini` + 四个 `config_*.json` + `launch.bat` 完全一致。
5. **Mod 注入与 I/O 接口**：MelonLoader 宿主都是 `Sinmai.exe`，`mai2io` 接口版本均为 `0x0102`。
6. **灌歌格式**：`Music.xml`、`.ma2`、`.acb`/`.awb`、`.ab` 规范完全一致。

### 8.2 全链路仅有的四个岔口

1. **岔口一：`[keychip]` 两行**：`SDEZ` 为 `SDEZ` / `1`（默认可省略）；`SDGA` 为 `SDGA` / `4`；`SDGB` 为 `SDGB` / `8`。`platformId` 三版本均为 `ACA1`。
2. **岔口二：`[dns]` 底层域名族**：`segatools` 的 `common/platform/dns.c` 维护了一张**精确匹配表**（非后缀匹配）：
   - **SEGA 线（SDEZ / SDGA 共用，SDGA 没有独立域名族）**：startup 为 `naominet.jp`、`op/at.auth.sys-all.net`、`at.sys-all.net`、`api-aime.am-all.net` 等；billing 为 `ib.naominet.jp`；aimedb 为 `aime.naominet.jp`。
   - **WAHLAP 线（SDGB）**：startup 为 `at.sys-all.cn`、`at.sys-allnet.cn`；billing 为 `bl.sys-all.cn`、`bl.sys-allnet.cn`；aimedb 为 `ai.sys-all.cn`、`ai.sys-allnet.cn`。
   - 无论哪个版本，你在 `segatools.ini` 里只需写一行 `[dns] default=<你的服务器>`，`dns.c` 已内置两套重定向（同时故意屏蔽 `mobirouter.loc`、`dslrouter.loc` 及 `*.amlog.sys-all.net` 遥测，切勿手写 hosts 覆盖）。
3. **岔口三：数据版本线与曲包编号**：SDEZ 与 SDGA 走同一条主线但区域版权收录略有差异，不能拿 SDEZ 曲库直接对账 SDGA；SDGB 版本线独立且明显落后。顺带澄清：**`A100` 不是第 100 号增量包，而是已下架曲目包（removed songs）**。
4. **岔口四：服务端与 Mod 生态（SDGB 真正特殊的地方）**：
   - **AquaDX 支持表**：`SDEZ` 标为 `1.70 (MAGiCAL)`（新功能多为桩），`SDGA` 单独占一行标为 `1.65 (CiRCLE PLUS) [Intl]`（与本文实测盘严丝合缝），**`SDGB` 不在官方支持表内**（仅主仓库 PR #238 等有零散 playlog 兼容提交）。
   - **TLS 与加密**：AquaDX 明确要求全版本打 `No certificate pinning` 补丁；若服务端未配置游戏加密密钥，则需同时关掉通信加密与 TLS。
   - **登录入口**：SDEZ/SDGA 走 Aime 读卡器；SDGB 走微信动态二维码 + `ChimeLib.NET.dll`，导致 AquaMai 需自建旧版、Sinmai-Assist 需保留 Chime 分支且 MelonLoader 封顶 `0.6.4`。

### 8.3 三版本总对照表与路线选型

| 对比维度 | SDEZ（日服） | SDGA（国际版·本文实测） | SDGB（国服） |
| --- | --- | --- | --- |
| `[keychip] gameId` / `region` | `SDEZ` / `1`（默认） | `SDGA` / `4`（EXP） | `SDGB` / `8`（CHS） |
| `[keychip] platformId` | `ACA1` | `ACA1` | `ACA1` |
| `[dns]` 底层域名族 | SEGA `.net`/`.jp` | **同左** | WAHLAP `.cn`（6 条精确匹配） |
| 登录入口 | Aime 读卡器 | Aime 读卡器 | 二维码摄像头 / `ChimeLib.NET.dll` |
| AquaDX 支持表 | `1.70`（新功能多桩） | `1.65 (Intl)` | 不在表内（仅零散提交） |
| AquaMai | 官方发行版直用 | 官方发行版直用 | 推荐锁定 `v1.5.4`/`v1.7.5` 自建并防 MuMod 覆盖 |
| MelonLoader | 按 AquaMai 推荐（0.6.4 / 0.7.0） | 同左 | 混用 Sinmai-Assist 时封顶 `0.6.4` |
| `[ds]`/`[gpio]`/`[jvs]` & Mercury | 不读 / 无关 | 不读 / 无关 | 不读 / 无关 |

**如果你手上是 SDGB，额外要做的就五步**：① `[keychip]` 改 `SDGB`/`8`；② `[dns] default` 指向服务器（`.cn` 域名由 hook 自动接管）；③ 曲库对账改用 SDGB 数据线；④ Mod 先单装安全模式验证（AquaMai 自建，Sinmai-Assist 保留 ChimeLib）；⑤ 每验过一个组件版本号立刻写回 §2 版本档案。

**五种「路线 × 版本」一句话速选**：

| 路线 | 版本 | 核心做法 |
| --- | --- | --- |
| MCM + 官方 AquaMai | SDEZ | MCM 装 MelonLoader + 官方签名 `AquaMai.dll`，直接配 `AquaMai.toml` |
| MCM + 官方 AquaMai | **SDGA** | 与上行完全一致，仅在 `segatools.ini` 写好 `gameId=SDGA`、`region=4` |
| 自建 AquaMai | SDGB | 检出 `v1.5.4`/`v1.7.5`，放入 SDGB `Libs` 编译，并防住 MuMod 覆盖 |
| 自建 Sinmai-Assist | SDEZ / SDGA | 移除 `ChimeLib.NET.dll` / `DummyChimeLogin.cs`，修复 `_qrCameraParam` NPE，先开 `safeMode` |
| 自建 Sinmai-Assist | SDGB | 保留 Chime 分支用 SDGB 引用编译，生成全新配置先跑 `safeMode` |

---

## 9. 工序五：灌歌流水线（曲库、格式转换、MCM API 与 Majdata）

### 9.1 曲库叠加结构与单曲文件解剖

`Sinmai_Data\StreamingAssets\` 下是**多层叠加**结构：内核 `A000`（实测 1537 目录 / 1535 `Music.xml`）+ `A011`（18 首）+ `A012`（393 首）。游戏启动时合并各包的 `music\`，但**排序清单 `MusicSort.xml` 只读最后加载的那个包**（即 `A012\music\MusicSort.xml`）。因此加歌只动 `A012`，不动 `A000`。

一首完整曲目在盘里由四类文件拼成（以 `12025` 为例）：

```text
A012\music\music012025\            # 目录名 = music + 6 位补零 id
  012025_00.ma2 ~ 012025_03.ma2    # TAB 分隔纯文本谱面（BASIC ~ MASTER）
  Music.xml                        # 元数据（3,979 B）
A012\SoundData\
  music002025.acb                  # CRIWARE Atom CueSheet Binary（@UTF 头，6,688 B）
  music002025.awb                  # CRIWARE Atom Wave Bank（AFS2 头，4,874,382 B）
A012\AssetBundleImages\jacket\
  ui_jacket_002025.ab              # UnityFS 大图曲绘（396,625 B）
A012\AssetBundleImages\jacket_s\
  ui_jacket_002025_s.ab            # UnityFS 列表缩略图
```

理解这四个文件能少踩 90% 的坑：

1. **目录名看 `id`，但音频和曲绘看 `cueId`**：id `12025` 的 `cueId` 是 `2025`（取 `id % 10000` 补零到 6 位），所以音频叫 `music002025.acb`/`.awb`，不是 `music012025`。
2. **CRIWARE ADX2 音频是一对**：`.acb` 是 `@UTF` 结构的元数据与事件表，`.awb` 是 `AFS2` 容器，内部封装的是 CRI 专有的 **HCA（High Compression Audio）有损高压缩音频流**（而非未压缩 PCM——所以 2.5 分钟曲目仅约 4.87 MB、码率约 256 kbps；且头部 `HCA\0` 常被异或掩码为 `C8 C3 C1 00`）。缺任何一个就没声音。
3. **曲绘必须双尺寸**：`jacket\` 负责详情大图，`jacket_s\` 负责选曲列表小图。只做大图，列表里仍是灰框。
4. **`.ma2` 是纯文本**：TAB 分隔，`RESOLUTION 384` 定义每小节 384 tick，`T_NUM_ALL` 必须与 `Music.xml` 里的 `maxNotes` 对得上。

![选曲界面顶部的分类计数](/media/maimai-hdd/songlist.webp "实测 1946 首分布：POPS＆ANIME 298 / niconico＆VOCALOID 424 / 東方Project 169 / GAME＆VARIETY 304 / maimai 441 / オンゲキ＆CHUNITHM 157 / 宴会場 153")

### 9.2 谱面来源、三站点分工与 `maidata.txt`

![原料与产物：左边是能抓到的，右边是游戏要的](/media/maimai-hdd2/songfiles.webp "中间的格式转换才是核心工作量，下载完的 simai 原料不能直接丢进游戏")

社区谱面归档以 **AstroDX 谱面库（adxdls）** 为主，但目录、谱面、多媒体分在三个域名：

| 域名 | 提供内容 | 避坑提示 |
| --- | --- | --- |
| `adxdls.saop.cc` | 索引 `charts/search-index.json`（1,941 条）、`llms-full.txt` 与详情页 `/charts/<纯数字id>` | 页面内 `download_url` 为空；详情页**只认纯数字 id**（`/charts/10-love-joy` 会 404） |
| `astrodx-charts-alice.saop.cc` | **`maidata.txt`** + `bg.png` + `track.mp3` + `pv.mp4` | 唯一提供 `maidata.txt` 的域名，路径为 `/<versionid>/<id>/<file>` |
| `astrodx-charts.saop.cc` | 仅多媒体（`bg.png` / `track.mp3` / `pv.mp4`） | 该域名下 `maidata.txt` 恒返回 **404** |

注意 URL 中的 `<versionid>`（`0`–`27`）不一定等于发行版本（如 `12000` 挂在 `26/` 下，`1154` 在 `27/` 下），脚本里应先试 CSV 记录的版本，未命中再从 `27` 倒推到 `0` 探测 `200`。

`maidata.txt` 是 simai 文本格式，两个关键细节：

- **难度槽从 `_2` 起步**：`_2`=BASIC、`_3`=ADVANCED、`_4`=EXPERT、`_5`=MASTER、`_6`=Re:MASTER、`_7`=宴会場。
- **宴会曲文件极小**：如 `100516 [狂]ココロ` 只有 `_7` 槽（`&lv_7=12?`），全文仅 **725 字节**。下载校验阈值必须放宽到 `> 200 B`，写 `> 1024 B` 会把它误判为下载失败。

### 9.3 三工具格式转换链

| 转换任务 | 工具与命令 | 关键注意点 |
| --- | --- | --- |
| `maidata.txt` → `.ma2` | `MuConvert.exe <dir> --lax -o <out>` | `--lax` 救不了 `[4:1]b` 缺逗号或 `[1:0]` 零分母等语法错，需先用正则清洗再转 |
| `track.mp3` → `.acb` + `.awb` | `MaiChartManager.CLI.exe makeacb <dir>` | 实测输出字节数与官方完全一致（仅内部时间戳/哈希不同，游戏不校验） |
| `bg.png` → `.ab` | MCM HTTP API `PUT /SetMusicJacketApi` | CLI 的 `makeab` 不读桌面版 GamePath 配置，不可用，必须走 GUI 或 HTTP API |

### 9.4 图形界面操作与 MCM 119 条本地 API

从微软商店或 GitHub Releases（`.msix`）安装 **MaiChartManager**，首次启动将游戏路径指向 `F:\Package`。

![MaiChartManager 主界面](/media/maimai-hdd/mcm-main.webp "左侧图标依次为：曲库列表、Mod 设置、批量编辑、曲绘管理、关闭进程")

![Mod 设置页](/media/maimai-hdd/mcm-mod.webp "可直观查看 MelonLoader 与 AquaMai 的安装版本")

![曲库页右上角的「导入谱面」按钮](/media/maimai-hdd/mcm-import.webp "手动导入每次需选择含 maidata.txt / track.mp3 / bg.png 的目录并手填元数据，超过三首建议直接走脚本")

MCM 启动后会在 `127.0.0.1` 的**随机端口**开启本地 HTTP 服务（Swagger 位于根路径 `/swagger/v1/swagger.json`，共 119 条路由）。脚本通过进程 PID 探测端口：

```powershell
function Get-McmBase {
    $p = Get-Process MaiChartManager -ErrorAction SilentlyContinue
    foreach ($proc in $p) {
        $c = Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
             Where-Object { $_.OwningProcess -eq $proc.Id -and $_.LocalAddress -eq '127.0.0.1' } |
             Select-Object -First 1
        if ($c) { return "http://127.0.0.1:$($c.LocalPort)/MaiChartManagerServlet" }
    }
    throw 'MaiChartManager 未运行'
}
```

脚本灌入一首歌的标准 **12 步 API 调用链**：

1. `POST /AddMusicApi/{assetDir}/{id}` —— **必须先建空槽位**，跳过直接导入会 500 `NullReferenceException`。
2. `POST /ImportChartApi` —— multipart 上传 `maidata.txt` 等 13 个字段（`shift` 选 `Legacy` 最稳）。
3. `PUT /SetMusicJacketApi/{assetDir}/{id}` —— 上传 `bg.png`，自动生成大小两份 `.ab`。
4. `PUT /SetAudioApi/{assetDir}/{id}` —— 上传 `track.mp3`，自动转码生成 `.acb` + `.awb`。
5–10. 元数据六连：`EditMusicNameApi` / `EditMusicArtistApi` / `EditMusicGenreApi` / `EditMusicAddVersionApi` / `EditMusicVersionApi` / `EditMusicBpmApi`。**注意 body 必须是裸 JSON 值**（如 `"曲名"` 或 `105`），且中文必须用 `[Text.Encoding]::UTF8.GetBytes(...)` 传字节数组，否则 PowerShell 默认按 ISO-8859-1 发送会报 JSON 解析错。
11. `POST /SaveMusicApi/{assetDir}/{id}` —— 落盘。
12. `POST /ReloadAllApi` —— 全部完成后统一重载一次。

### 9.5 批量导入与宴会場特殊规则

盘内 `tools\songkit\addsong.ps1` 和 `addutage.ps1` 封装了上述 12 步，首次运行务必加 `-WhatIf` 干跑验证探测与解析：

```powershell
# 普通曲：干跑 → 真跑（-SkipPv 每首可省约 40 MB）
F:\tools\songkit\addsong.ps1 -Ids 12000,12001,12002 -SkipPv -WhatIf
F:\tools\songkit\addsong.ps1 -Ids 12000,12001,12002 -SkipPv

# 只重修某首的音频或曲绘
F:\tools\songkit\addsong.ps1 -Ids 12000 -SkipChart -SkipJacket

# 宴会曲专用
F:\tools\songkit\addutage.ps1 -Ids 100516 -WhatIf
F:\tools\songkit\addutage.ps1 -Ids 100516
```

**宴会場（`genreId = 107`）四条硬规则**：

1. **单槽位**：实测 153 首全部只启用 `_00` 槽，导入后需补写 `utageKanjiName`（角标汉字，注意判断空值前先 `Trim()`）与等级。
2. **复用基曲资源**：宴会曲 id 均为 6 位，**基曲号为 `id % 10000`**（如 `111156` 对应基曲 `1156`，不是粗暴删前缀）。**切勿给宴会曲单独生成 `.ab`/`.acb`/`.awb`**，否则会覆盖基曲资源！因此 153 首宴会曲合计仅占 2.82 MB。
3. **等级编码**：`Music.xml` 将等级拆为 `<level>` 与 `<levelDecimal>`；而 `musicLevelID` 按半级分箱，公式为 `round((level + levelDecimal) × 2) + 1`（如 `14.6–14.9` 均为 `22`，`15.0` 为 `23`）。
4. **`utagePlayStyle` 纠错**：实测全库 153 首中 133 首为 `0`、20 首为 `1`，与标题是否带 `[回]` 无必然等价关系；脚本里的前缀启发式只是猜测，以 `Music.xml` 实测值为准。

> **上量实测记录**：通过 4 批导入（50 + 250 + 68 + 1 首），曲库从 1577 首扩充到 **1946 首**（`A012` 从 24 → 393），0 失败；`A012` 体积从 129.5 MB 增至 1,370.0 MB（净增 1.24 GB，99% 为 `.awb` 音频）。导入完成后**必须重启游戏**，游戏只在启动时把曲库读入内存。

### 9.6 善后、体检与顺手打一个 Majdata 离线包

加完歌后必须跑两步收尾：

```powershell
# 1) 修补元数据与 MusicSort.xml（必须！否则新歌不在选曲列表）
F:\tools\songkit\fixup.ps1 -DryRun
F:\tools\songkit\fixup.ps1

# 2) 全库体检（验收线：问题 0 首，与 adxdls 双向差集 0）
F:\tools\songkit\checklib.ps1
```

- **`fixup.ps1` 原理与局限**：它扫描现有 `Music.xml` 反推 `version → (releaseTagName, netOpenName)` 众数表，并将缺失曲目经 `[System.Security.SecurityElement]::Escape(...)` 转义后插入 `A012\music\MusicSort.xml`。注意：若某批新曲的 `version` 全部落在 `rt=4001` 占位组里，反推表查不到时会跳过修复（显示 `修复 0 首` 不代表都已脱离 `4001`，需另备完整映射表）。另外，读取 `adx-full.csv` 时 `Import-Csv` 必须显式指定 `-Delimiter "`t" -Encoding UTF8`，并按 `ver >= 0` 去重与反转义 `\u0026`。
- **`checklib.ps1` 验收**：逐首校验 `hasJacket`、`isAcbAwbExist`、启用谱面数（注意 API 返回字段名是 `enable` 而非 `isEnable`）和 `problems` 空数组，并与 `search-index.json` 做双向差集。

**顺手导出 Majdata 手机端离线包**：利用 MCM 的 `GET /ExportAsMaidataApi/{assetDir}/{id}` 即可无损导出含 `maidata.txt`、`bg.png`、`track.mp3` 的压缩包（实测导出 A012 共 393 首耗时 59 分钟、1.75 GB）。摆放时遵守三条铁律：

1. **严格两层目录**：`%USERPROFILE%\AppData\LocalLow\TeamMajdata\MajdataPlay\MaiCharts\<分类目录>\<曲名>\`，少一层或多一层 Majdata 均扫不到。
2. **清洗非法字符并防同名覆盖**：A012 中有 14 首与基础包同名（DX 谱与旧谱等），检测到同目录已有不同 `shortid` 时自动加 `~<id>~` 后缀。
3. **辟谣「必须转 `.ogg`」**：MajdataPlay 源码 `SongDetail.cs` 明确支持 `track.opus` / `track.mp3` / `track.ogg` / `track.aac` / `track.wav` 五种格式，直接放 `.mp3` 即可；反倒是封面只认 `bg.png` / `bg.jpg`，**不认 `.jpeg`**。

---

## 10. 进阶调优：谱面比歌早（前导静音与 1-tick 网格平移）

灌完歌实际开打，常会碰到一种诡异手感：**音乐还没响，判定线先转了，第一颗音符落在了无声区里**。

### 10.1 病因分诊与三个量化起点

先分清症状，别乱调音频延迟：

| 症状 | 真正病因 | 正确修法 |
| --- | --- | --- |
| 首音符落入开头静音，进正片后节拍正常 | `.awb` 前导数字静音与 `.ma2` 零点差了 0.2–2.5 秒 | **整谱平移坐标（本节）** |
| 全曲恒定早/晚几十毫秒 | 音频输出缓冲/设备延迟 | 客户端独占音频（§10.4） |
| 越打越偏 | 谱面 BPM 图与音频速度不符 | 修改 BPM 事件，非平移 |

为什么 `.ma2` 改不了延迟参数？因为**`.ma2` 文件、`Music.xml` 以及 `.acb` 的 `CueTable` 均无 `offset` / `Begin` 字段**，且 `AquaMai` 也无音频偏移开关（`JudgeAdjust` 仅调触摸判定，不动音乐）。**唯一出路是把 `.ma2` 里所有音符及 `BPM`/`MET` 事件的 `(meas, tick)` 坐标整体后移**。

定位「音乐何时真正开始」需区分三个判据（统一 `SR=8000, HOP=80`，10 ms/帧）：

- **`head`**：首个 `abs(x) > 1e-7` 的采样时刻，无阈值、可精确复现数字静音终点。
- **`onset`**：0.2 s 因果平滑后首次超过 `5% peak`（易被孤立前奏音效骗过）。
- **`music`**：其后 **1.0 s 内 ≥95% 帧**高于 `1% peak` 的首个时刻，用于跳过「静音 → 单个音效 → 再静音 → 正片」的陷阱（例如 `012025` 在 1.286 s 响了一声后又静音了 0.965 s，直到 2.490 s 才进正片，而原谱首音符竟在 0.857 s）。

### 10.2 为什么必须量化到 1 tick，以及定案规则

实测官方 24 首 MAGiCAL 曲（97 档）表明：官方音符严丝合缝钉在十六分网格上（`med_err = 0.0000 s`），且**越难的谱面首音符越贴近起点**（Basic/Advanced 中位 `first - head` 约 `+0.9 s`，Master 约 `+0.31 s`，Re:MASTER 约 `+0.02 s`）。

早期尝试把平移量四舍五入到八分音符（`res//8`），半格误差高达 **53.6–125.0 ms**，打起来依然觉得「总早一点点」。改为量化到 **1 tick**（`sec_per_tick = 240 / bpm / 384`，仅 2.2–5.2 ms）后，误差上限压到 **≤ 2.6 ms**，远低于人类手感分辨率。

**定案规则**：

```text
1. target = max(mstart, music, head + 0.004)
2. 若原首音符 first >= target - 0.05  →  不动（已对齐或本来就晚）
3. 否则 shift = target - first，四舍五入量化到 1 tick
4. 若尾音符 last + shift > 音频时长 + 0.05  →  跳过（原谱本就超长，属另一类问题）
```

### 10.3 平移代码（保留混合行尾）与四条验收

**格式大坑**：MuConvert 输出的 `.ma2` **头 8 行是裸 LF，正文是 CRLF**。直接按 `\r\n` 切行会把 `BPM_DEF` 吞掉，导致所有时间算错；写回时还必须逐行保留原始行尾且不引入多余 UTF-8 BOM：

```python
def shift_lines(path, sec, res, spt):
    raw  = open(path, 'rb').read()
    has_bom = raw.startswith(b'\xef\xbb\xbf')
    orig = raw.decode('utf-8-sig')
    txt  = orig.replace('\r\n', '\n').replace('\r', '\n')

    orig_eols, k = [], 0
    while k < len(orig):
        m = orig.find('\n', k)
        if m < 0:
            orig_eols.append(''); break
        orig_eols.append('\r\n' if m > k and orig[m-1] == '\r' else '\n')
        k = m + 1

    n = int(round(sec / spt))
    if n == 0:
        return None, 0.0, has_bom

    out, touched = [], 0
    for idx, line in enumerate(txt.split('\n')):
        eol  = orig_eols[idx] if idx < len(orig_eols) else ''
        f    = line.split('\t')
        head = f[0]
        if head in NOTE_PREFIX or head in ('BPM', 'MET'):
            if len(f) < 3 or (head in ('BPM', 'MET') and f[1] == '0' and f[2] == '0'):
                out.append(line + eol); continue
            try:
                tot = int(f[1]) * res + int(f[2]) + n
            except ValueError:
                out.append(line + eol); continue
            if tot < 0:
                out.append(line + eol); continue
            f[1], f[2] = str(tot // res), str(tot % res)
            out.append('\t'.join(f) + eol); touched += 1
        else:
            out.append(line + eol)

    return (''.join(out), n * spt, has_bom) if touched else (None, 0.0, has_bom)
```

实测修复 **56 首 / 172 档**（位移 `0.191–2.514 s`，中位 `1.066 s`，`|first - target|` 最大仅 `2.17 ms`）。改完必须过四条验收：

1. **结构校验**（`verify_all.py`）：仅允许第 1、2 列 `(meas, tick)` 变化，其余列与行尾差异为 `0`。
2. **BOM 扫描**（`bomscan.py`）：无新增 `EF BB BF`。
3. **单调解析**（`parsecheck.py`）：全部 172 档时刻单调递增，解析失败 `0`。
4. **音符数核对**（`cntchk.py`）：平移前后音符总数与 `RESOLUTION` 零漂移。

### 10.4 客户端两项优化、微调与已证伪的死胡同

谱面对齐后若仍感轻微滞后，在 `AquaMai.toml` 打开以下两项即可降低本机音频与帧调度延迟：

```toml
[GameSystem.Sound]
EnableExclusive = true       # 音频独占模式，绕过 Windows 共享混音器缓冲

[Utils.AntiLag]
SetHighPriority = true       # 提升进程优先级，减少掉帧视觉延迟
```

单曲听感微调可用 `nudge.py`（如 `python nudge.py 12025 --ms -30 --dif 3`，一次动 20–30 ms，支持 `--restore` 回滚）。

**省时间的避坑记录（已标定证伪、无判别力的自动对齐方案）**：起音命中率、起音峰 vs 随机点增益、低音带/全频带拍相位、8 s 窗音频自相关测速、曲内线性漂移、尾部余量 `dur - last`、严格 `-60 dB` 静音命中、以及拿外部 `maidata.txt` 做 Hough 投票——这 9 条在官方 97 档标定集上均与噪声无异，不要重复造轮子。

---

## 11. 启动验证与分层故障排查

### 11.1 标准启动与 10 项验证清单

标准顺序：**确认无残留进程 → 启动 `amdaemon.exe` 并等待初始化 → 启动 `Sinmai.exe` → 退出后确认 `amdaemon.exe` 结束**。每次更换 DLL 或配置后按表核对：

1. `amdaemon` 控制台无 `Vfs: FATAL`，且 `amfs`/`option`/`appdata` 路径正确。
2. DNS 日志显示域名被重写到目标服务器（**SDEZ/SDGA** 看 `at.sys-all.net` / `aime.naominet.jp`；**SDGB** 看 `at.sys-all.cn` / `ai.sys-all.cn`；若 SDGA/SDGB 跑去问日服域名，说明 `gameId` 掉回默认 `SDEZ`）。
3. `[keychip]` 的 `gameId`/`region`/`platformId` 与服务端一致。
4. 登录入口正常（SDEZ/SDGA 按住 `scan` 键刷卡有响应；**SDGB** 摄像头或 `DummyChimeLogin` 正常）。
5. 按键、触摸、VFD、LED 在 Test Mode 中通过。
6. `MelonLoader\Latest.log` 修改时间为本次启动，且记录加载了 `AquaMai`。
7. 若装 Sinmai-Assist，`Latest.log` 出现 `GameInfo` / `Config Load Complete`，`Unity.log` 为本次新建。
8. 完整跑通「登录 → 游玩 → 结算保存 → 退出 → 再登录」。
9. `Check.ps1` 核心运行库、盘符映射、曲包计数与服务器连通性全绿。
10. 游戏关闭后任务管理器无残留 `amdaemon.exe` / `Sinmai.exe`。

### 11.2 症状 → 工序 → 排错总表

排障铁律：**先定层，再动配置**。拿着「打不开」三个字谁也救不了。

| 症状 / 报错 | 所在层 | 根因 | 处理方案 |
| --- | --- | --- | --- |
| 拼接后大小或哈希不对 | 下载 | Range `-r` 漏减 1 或直链过期写入了错误页 | 核对 `end = min(start+size-1, total-1)` 并重下异常分块 |
| `No base (seq=0) found` / `orphan` | 解包 | 增量链缺基础包或中间层 | 将基础 `.app` 与全部中间增量 `.app` 放同目录一起解 |
| `Failed to extract exfat contents` | 解包 | 旧版 `fsdecrypt` 遇 `.opt` 零字节文件报错 | 升级至 `fsdecrypt v0.1.9+` 重解 |
| `A011` 放进去没多歌 | 解包 | 目录嵌套成了 `A011\A011\` 或塞进了 `A000\` | 与 `A000` 平级放置 |
| 进程秒退无日志 / `0xC0000005` | 脱壳 | 未脱壳或托管元数据损坏 | 用 Senbei 检查 `kind` 与 `BSJB` 签名并重脱 |
| `amdaemon` 一闪而过 / `ErrCode -1` | 装配 | `[vfs]` 盘符不存在、缺 `ICF1`、缺四个 JSON 或误用 `mercuryhook.dll` | `cmd /k .\launch.bat` 留窗看错，核对 `[vfs]` 与 VC++ 运行库 |
| `Pcbid: ERROR: Must be 15 chars` | 装配 | `[pcbid] serialNo` 长度不对或含连字符 | 改为 15 位纯字母数字 |
| 能进主界面，一连网就掉/一直通信中 | 装配 | SDGA/SDGB 漏写 `[keychip] gameId` / `region`，顶了默认 `SDEZ` | 按 §8.3 补齐 `gameId` 与 `region` |
| 黑屏但 `amdaemon` 存活 | 启动/Mod | Mod 冲突、画面竖屏旋转（`angle=270`）或运行库缺失 | 把 `Mods` 改名 `Mods.off` 二分排查，逐个加回 Loader → AquaMai → Sinmai-Assist（先 `safeMode`） |
| `MelonLoader\Latest.log` 未更新 | Loader | 缺 .NET/VC++ 运行库、杀毒隔离或 Loader 版本混装 | 清空重装配套版本 MelonLoader，检查杀毒隔离区 |
| `AquaMai.toml not found!` / `Patch failed` | AquaMai | 未从示例改名主配置，或 DLL 与游戏版本不匹配 | 从 `AquaMai.zh.toml` 建主配置；SDGB 换用自建旧版 |
| `Property 'logUnity' not found` | Sinmai-Assist | 混用了旧版 `Config.yml` | 备份删除后让 DLL 重新生成 |
| 选曲列表少了刚灌的歌 | 灌歌 | 未更新 `A012\music\MusicSort.xml` 或未重启游戏 | 跑 `fixup.ps1` 并完全重启游戏进程 |
| 有歌但无声 / 灰封面 / 点不进去 | 灌歌 | 缺 `.awb` 或 `cueId` 错 / 缺 `jacket_s\` / `T_NUM_ALL` 不一致 | 跑 `checklib.ps1` 定位后用 `-SkipChart` 等参数单项重导 |
| 谱面比歌早，首音符在静音里 | 对齐 | `.awb` 前导静音与 `.ma2` 零点错位 | 按 §10 执行 1-tick 平移并通过四条验收 |

---

## 12. 边界说明、来源核验与一页纸速查

### 12.1 许可证与核验边界

- **开源工具许可证**：`segatools`（Unlicense）、`fsdecrypt`（0BSD）、`unsegaREBORN`（Unlicense）、`AquaMai`（Apache-2.0）、`MelonLoader`（Apache-2.0）、`Sinmai-Assist`（无明确 LICENSE，按保留所有权利处理）。开源工具许可**不赋予**分发游戏本体或商业资产的权利。
- **元数据署名**：AstroDX 谱面库目录元数据采用 **CC BY 4.0**（署名：`INOTE 谱面资源 — https://adxdls.saop.cc`），谱面/音频/曲绘本身版权仍归原权利人。
- **官方工具核验哈希**（仅用于识别文件一致性）：
  - `segatools-2026-04-06.zip`：`fdb325e927c29bcfea5aa7b604cc073acd266a24cd92581064f2b4eda7348589`
  - `fsdecrypt 0.1.9` 发行包：`d9857bc09b497f4f491cf838b6ab70a5d6bf830b09dcc243643fbec4faffa2eb`
  - 本文实测盘 `AquaMai.dll`（`1.9.33-gb31d9a6`）：`5f7cb816695251320b8071d0970ca233466d957b5df11523f53b8359dc1039e6`
- **实测边界声明**：本文全部数值与流程均在 **SDGA 1.65 + A011/A012** 实盘验证通过；**SDEZ** 为源码与命令级核对（无实盘）；**SDGB** 为源码、PR 与社区 issue 级核对（无实机启动，其具体 `NowGameVersion`、服务端协议完整度与无摄像头下 `DummyChimeLogin` 可用性需现场实测）。

### 12.2 一页纸速查

按本文实测的 **SDGA 1.65** 编写；切换版本仅改最上方 `[keychip]` 两行（SDGB 另看 §8.3）：

```ini
; SDEZ（日服）：两行可省略，默认即 SDEZ / 1
; SDGA（国际版）：gameId=SDGA  |  region=4
; SDGB（国服）：  gameId=SDGB  |  region=8
; 三版本通用：    platformId=ACA1  |  [dns] default=<你的服务器>
```

```powershell
# ── 1. 下载（64MB 分块 + 定期刷新 raw_url + 拼接验长度与 SHA-256） ──
# ── 2. 解包 ──────────────────────────────────────────────────────────
fsdecrypt.exe .\SDGA_1.65.00_20260513122311_0.app   # 只取内部的 Package\，删掉 game.bat
fsdecrypt.exe .\SDGA_A011_20260723142805_0.opt      # 重命名为 A011 放入 StreamingAssets\（与 A000 平级）

# ── 3. 脱壳检测 ──────────────────────────────────────────────────────
node run-unpack.mjs F:/Package/Sinmai.exe out/Sinmai.exe
# "not a CrackProof-protected file" → 跳过；否则备份原件后将 .unpack 改回原名覆盖

# ── 4. 装配与启动 ────────────────────────────────────────────────────
# segatools(mai2.zip): inject.exe / mai2hook.dll / segatools.ini / config_hook.json / DEVICE\
# MelonLoader(完整解压 net35+net6) + Mods\AquaMai.dll + VC++ 2015-2022 + .NET 6 Desktop Runtime
# 建 amfs\(放 ICF1/.pack) / option\ / appdata\
F:\tools\Check.ps1
F:\启动游戏.bat
F:\关闭游戏.bat

# ── 5. 灌歌（需先启动 MaiChartManager 桌面版） ────────────────────────
F:\tools\songkit\addsong.ps1  -Ids 12025 -SkipPv -WhatIf
F:\tools\songkit\addsong.ps1  -Ids 12025 -SkipPv
F:\tools\songkit\addutage.ps1 -Ids 100516           # 宴会曲复用 id%10000 基曲资源
F:\tools\songkit\fixup.ps1                          # 补元数据与 MusicSort.xml
F:\tools\songkit\checklib.ps1                       # 验收：问题 0 首，差集 0 首

# ── 6. 谱面与前导静音对齐（1-tick 量化 + 四条验收） ───────────────────
python F:\tools\sync\sync_final3.py --apply
python F:\tools\sync\verify_all.py                  # only meas/tick changed; problems: 0
python F:\tools\sync\bomscan.py                     # with BOM: 0
python F:\tools\sync\parsecheck.py                  # FAILED: 0
python F:\tools\sync\nudge.py 12025 --ms -30        # 单曲微调
```

一句话收尾：**整条链真正的门槛从来不是记住某个工具的按钮，而是搞清楚「街机每一层原本由谁负责、换成家用 PC 后由谁顶替、以及游戏到底读取哪些字段」**。把这三件事想透，剩下全是按图索骥的机械操作。
