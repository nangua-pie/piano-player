# MusicXML 3D 钢琴播放器

使用 Three.js 制作的 MusicXML 查看/播放器，支持钢琴音色，底部琴键建模，并通过手部建模展示弹奏过程。

## 功能

- 查看并播放 MusicXML、XML 与 MXL 乐谱。
- 支持双手分谱、指法提示、琶音与倚音展示。
- 提供悬浮乐谱、音符瀑布与透视手模。
- 内置四首示例乐谱，可通过文件选择或拖放导入。
- 支持鼠标点击、划动底部琴键试弹。

## 开发

```bash
npm install
npm run dev
```

## 验证

```bash
npm test
npm run build
```

## 目录

- `index.html`：应用入口与页面结构。
- `src/main.js`：Three.js 场景、乐谱加载、交互与播放循环。
- `src/styles.css`：页面样式。
- `src/demo-scores.js`：内置 MusicXML 示例与生成器。
- `src/piano-utils.js`：88 键布局与 MIDI 工具。
- `src/audio-engine.js`：钢琴采样音色与 Web Audio 合成备援。
- `src/fingering.js`：指法规划与手部静止位置。
