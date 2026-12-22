# Open Karaoke

Open Karaoke 是一个基于 Vite + React + TypeScript 的本地卡拉 OK 视频制作工具。用户可以载入音频、封面和 LRC 歌词，实时预览唱片旋转、歌名、歌手名与歌词同步效果，并优先导出 MP4；浏览器不支持原生 MP4 时自动使用 ffmpeg.wasm 转码，同时保留 WebM 兜底下载。仓库内置公版 `Auld Lang Syne` 素材作为演示。

页面打开时不会自动加载演示音频；如需体验，可在“准备素材”区域点击“加载演示素材”，此操作会替换当前素材。

![Open Karaoke cover](./public/open-karaoke-cover.png)

在线体验：[GitHub Pages](https://javenlu233.github.io/open-karaoke/)

## 页面预览

下面是项目实际运行时的播放器页面截图：

| 播放器页面 | 准备素材与历史记录 |
| --- | --- |
| ![播放器页面预览](./docs/screenshots/player-preview.png) | ![准备素材与历史记录](./docs/screenshots/asset-inputs.png) |

页面中左侧是旋转唱片与歌曲信息，右侧是同步歌词；底部可以播放音频，设置按钮可以调整歌词时间轴、导出帧率和分辨率。

## 功能

- 音频播放、暂停、进度拖动
- 一键播放伴奏并录制独立人声，可选 44.1 kHz / 16 位、48 kHz / 16 或 24 位、96 kHz / 24 位 PCM WAV，方便在 AU 等软件中剪辑
- LRC 歌词解析、滚动与高亮同步
- 黑胶唱片旋转动画，页面预览与录制共用 Canvas 渲染
- 从文件名或 LRC `ti/ar` 元数据识别歌名与歌手名，并支持手动修改
- 支持保存、恢复和删除本地素材组历史记录
- 歌词时间偏移调试，可保存到 `localStorage`
- 支持 24 / 30 / 60 FPS（默认 60）与 HD / Full HD / 2K 分辨率选择，优先生成 MP4，必要时使用 ffmpeg.wasm 转码
- 历史素材列表支持分页，每页 5 / 10 / 20 条切换

## 素材来源建议

如果手边没有伴奏或歌词，可以从下面的网站搜索：

- 伴奏： [5sing 音乐](https://5sing.kugou.com/index.html)
- 歌词： [歌词网](https://ufanv.cn/lyric)

请根据网站规则和版权要求使用、下载素材；Open Karaoke 只在浏览器本地处理你主动选择的文件。

## 开发

```bash
npm install
npm run dev
```

打开终端提示的 `http://localhost:5173` 地址。录制功能依赖 `canvas.captureStream()`、`HTMLMediaElement.captureStream()` 和 `MediaRecorder`，建议使用最新版 Chrome 或 Edge。首次走 WebM 转 MP4 时，会在浏览器内加载 FFmpeg WebAssembly 核心并进行本地转码。

### React 架构

当前开发分支已完成第一阶段 React 重构：`index.html` 只保留 Vite 宿主，页面由 React 组件组合，播放与录制状态集中在 `usePlayerController`，Canvas 绘制和浏览器媒体能力分别封装在独立模块 / service 中。后续新增功能应优先放入对应组件、hook 或 service，避免重新形成单体页面类。

### 录制人声

在播放器下方的人声录音区点击“授权并测试麦克风”，选择输入设备，对着麦克风说话或唱歌，确认输入电平有变化。戴上耳机后选择“从头录制人声”，或先调整播放进度并选择“从当前进度录制”。每次录音生成独立的 WAV 文件；将原伴奏和 WAV 一起导入 AU，参照页面显示的伴奏位置和人声文件对应时间，再根据波形或听感微调对齐。录音期间暂停、拖动或更换伴奏会结束当前录音。测试结束后可点击“关闭麦克风预览”释放设备。

人声通过 AudioWorklet 采集，输出单声道 PCM WAV，可选择 44.1 kHz / 16 位、48 kHz / 16 或 24 位（24 位为默认）以及 96 kHz / 24 位，页面会显示 WAV 实际采样率、浏览器输入轨道采样率和语音处理状态。浏览器会尝试关闭回声消除、降噪和自动增益，设备及系统处理、输入精度或采样率转换仍可能影响结果；浏览器报告的轨道采样率并不一定是硬件的原始采样率。高采样率会增大文件，不能增加硬件没有采集到的细节。建议先短录检查电平和效果，避免爆音。录音数据在浏览器内存中保存，长时间录音会占用较多内存；请及时下载，刷新页面会丢失未下载的录音。需要 HTTPS 或 localhost 和麦克风授权。

### 歌名与歌手名识别

默认识别策略如下：

1. 优先读取 LRC 中的 `[ti:歌名]` 和 `[ar:歌手名]`。
2. 没有 LRC 元数据时，按 `歌手 - 歌名.mp3` 解析文件名。
3. 如果文件名只有一个主体，作为歌名；`伴奏`、`纯音乐`、`instrumental` 等后缀会被移除。
4. 识别结果可以在页面的“歌曲信息”区域手动修改，修改后的值优先使用。

### 素材历史记录

浏览器出于安全原因不会允许网页永久保存并直接读取本地文件路径。项目使用 `localStorage` 保存历史列表信息，并使用 IndexedDB 保存用户授权后的 File System Access API 文件句柄。点击“选择并记忆素材”一次后，就可以把音频、封面和 LRC 保存为一个素材组，之后从历史记录恢复；如果文件被移动、删除或权限被撤回，需要重新选择文件。每条记录还会保存当时的歌名、歌手名和歌词时间偏移值，恢复素材时会一起恢复。历史记录超过 5 条时会出现分页器。

每条素材记录右侧的复制按钮可将三份文件、歌名、歌手和歌词偏移一起复制到剪贴板；在另一个 Open Karaoke 页面选择“从剪贴板导入素材组”即可添加为新的本地记录。若浏览器拒绝直接读取剪贴板，可展开“手动粘贴导入”并按 Ctrl+V。复制的是文件内容，不是本地文件路径；三份文件总大小上限为 50 MB，剪贴板内容可能被其他有权读取剪贴板的应用访问，请谨慎分享。剪贴板访问需要 HTTPS 或 localhost，浏览器可能请求权限。

## GitHub Pages

`main` 分支的每次推送都会触发 GitHub Actions 构建并发布到 GitHub Pages：

<https://javenlu233.github.io/open-karaoke/>

录制功能仍需要在支持 `captureStream()` 的 Chrome / Edge 中使用；GitHub Pages 已满足 HTTPS 要求。

## 校验

```bash
npm run typecheck
npm test
npm run build
```

## 项目状态

当前版本仍是纯客户端工具：素材只在浏览器本地处理，不会上传到服务器。未主动保存的选择不会跨刷新保留；已保存的素材组会出现在历史记录中。

## 目录结构

```text
src/
├─ main.tsx                  # React 应用入口
├─ styles.css                # 页面样式
├─ types.ts                  # 共享类型
├─ components/
│  ├─ App.tsx                # 页面骨架与组件组合
│  ├─ AssetPanel.tsx         # 素材导入、歌曲信息、历史记录
│  ├─ LyricsViewport.tsx     # 歌词列表与滚动
│  ├─ PlayerStage.tsx        # Canvas 播放舞台、设置、播放器控件
│  └─ icons.tsx              # 统一 SVG 图标组件
├─ hooks/
│  └─ use-player-controller.ts # 播放、素材、历史、录制状态与动作
├─ canvas/
│  └─ canvas-renderer.ts     # 页面预览与录制共用的 Canvas 绘制
├─ lib/
│  ├─ lrc.ts                 # LRC 解析与当前行查找
│  ├─ track-info.ts          # 歌名与歌手名识别
│  └─ time.ts                # 时间格式化
├─ services/
│  ├─ asset-history.ts       # 素材组历史记录与本地文件句柄
│  ├─ media-recorder.ts      # Canvas 视频流与音频流合并录制
│  └─ mp4-converter.ts       # WebM 回退转 MP4
└─ docs/
   └─ screenshots/
      ├─ player-preview.png  # 播放器页面截图
      └─ asset-inputs.png    # 准备素材页面截图
```
