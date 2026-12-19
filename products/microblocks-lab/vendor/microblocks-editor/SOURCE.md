# MicroBlocks 编辑器离线包来源

- 上游仓库：https://codeberg.org/MicroBlocks/smallvm
- 固定提交：`bd95cde90aea6130565ceb5baf7db1a4331e694d`
- 上游 IDE 版本：`3.0.4-pilot`
- 构建脚本：`vendor/microblocks-editor/build-editor.mjs`
- 构建命令：`node products/microblocks-lab/vendor/microblocks-editor/build-editor.mjs`（默认读取仓库根目录 `tmp/smallvm`，可用 `--source` 指向同一提交的检出）
- 产物：`editor.html`（自包含离线页面，内联官方脚本、样式、翻译、示例、库与图片，不加载 `engine/mb-autosave.js`）

## 改动说明

- 官方页面骨架、脚本与样式内联到单个 HTML，并移除服务工作线程、自动保存与外部链接。
- 预置脚本把 `localStorage` 替换为 iframe 内存存储，将 `fetch` 限定在内嵌资源表，并以 CSP 禁止一切外部连接。
- 桥接脚本在独立 iframe 中启动官方编辑器，禁用串口、蓝牙、Boardie 面板与固件下载，仅通过宿主消息读写工程文本、定位积木和切换主题/只读状态。
- `embed.css` 只是窄面板布局覆盖（隐藏顶栏运行与连接控件、收窄分类栏），不修改官方引擎逻辑。

## 许可

上游编辑器源代码采用 Mozilla Public License 2.0（部分文件以 MIT 许可随 MicroBlocks 使用），原文件头的版权与许可声明均保留在 `editor.html` 内联脚本中。同目录附上游 `LICENSE` 与 `Mozilla Public License, version 2.0.html`。
