# Edu-3D-Lab

面向学校的 PC 浏览器三维实训平台。教师编排实验并向教学班发布作业，学生在同一工作台接线、编程、运行和测量，教师可用提交时的设计与评分条件复跑，核对结果后发布成绩。

| 子产品 | 在工作台中完成的操作 |
| --- | --- |
| Edu-Circuit-Lab | 在面包板上搭建电路，调试运放、逻辑门与时序电路，用信号发生器、示波器和逻辑分析仪测量 |
| Edu-Robot-Lab | 查看机器人装配关系、拆装部件、调试传感器与循迹控制 |
| Edu-MicroBlocks-Lab | 编辑积木，在 Boardie 虚拟机上运行程序 |
| Edu-ESP32-Lab | 使用虚拟 ESP32，编写 MicroPython 或 Arduino C++，调试 GPIO、ADC、PWM 和串口 |
| Edu-Industrial-Lab | 配置机械臂、输送带与传感器，运行颜色分拣实验 |
| Edu-3D-Course | 阅读分步三维教材、切换观察视角、从章节进入关联实验 |

仿真在学生电脑的 Web Worker 中运行。云端保存实验设计、教学资源、提交结果与批阅记录。平台运营人员在后台配置可选的 AI 助手和辅助批阅服务。

## 本地开发

使用 Windows 桌面版 Chrome 或 Edge。开发和构建需要 Node.js 24、pnpm 12.16.1 和 Git。以下命令从仓库根目录运行。

```bash
node --version
pnpm --version
pnpm install --frozen-lockfile
```

### 准备数据库、队列和文件存储

选用下面任一方式。开发和正式环境各自使用独立的数据库、队列和存储桶。

**使用 Docker Compose**　生成带随机密码的本地配置，启动 PostgreSQL 17、Redis 7 和 MinIO。脚本会写入根目录 `.env` 和 `infra/deploy/.env`，任意一份已存在时会保留原文件并停止生成。

```bash
node infra/config/init-dev-env.mjs
docker compose --env-file infra/deploy/.env -f infra/deploy/compose.yaml up -d
docker compose --env-file infra/deploy/.env -f infra/deploy/compose.yaml ps -a
```

等三个服务均显示 `healthy` 且 `minio-init` 以状态码 0 退出。它会创建名为 `edu-3d-lab` 的桶。端口和停止命令见[运行手册](infra/ops/运行手册.md)。

**使用已有服务**　复制 [.env.example](.env.example) 为根目录 `.env`，按[配置清单](infra/config/README.md)填写。迁移账号拥有数据库和建表权限。业务账号只需连接数据库和访问目标 schema 的权限，表权限由迁移程序授予。业务账号使用 `NOSUPERUSER NOBYPASSRLS`。生成 `AI_ENCRYPTION_KEY` 时执行以下命令，把输出存入配置，API 和后台任务进程共用同一个值。

```bash
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

浏览器直接读取带签名的三维模型文件。`S3_ENDPOINT` 要能从浏览器和服务端访问，存储桶的 CORS 规则需允许站点来源执行 `GET` 和 `HEAD`。本地默认来源为 `http://127.0.0.1:5173`，正式环境填写实际 HTTPS 来源。

### 迁移、启动和调试

```bash
pnpm db:migrate
pnpm dev
```

迁移会建立表结构、授予业务权限并登记内置教学资源。开发命令同时启动 Web、API 和后台任务。Web 默认地址为 [http://127.0.0.1:5173](http://127.0.0.1:5173)，`/api/` 由 Vite 转发到本机 `3100` 端口。打开另一个终端检查服务。

```bash
node infra/ops/healthcheck.mjs http://127.0.0.1:5173
```

Web 支持热更新，API 和后台任务监听源码变更并重启。调试程序和物理计算时，在浏览器开发者工具的源代码面板中选择对应 Worker。按 `Ctrl+C` 停止开发进程。

## 从首次部署到第一份作业

1. **创建平台账号**　首次启动前由部署人员限制站点和 API 的访问范围。打开站点进入 [初始化向导](http://127.0.0.1:5173/platform/setup)，设置账号和密码。首个账号同时拥有运营、教研、设备制作权限。完成后向导关闭，再开放站点访问。平台登录入口为 `/platform/login`。
2. **开通院校**　在「院校开通」中填写学校标识和首位校管的账号信息。在「权益与授权」中为院校开通所需实验室、课程和有效期。课程与配套实验室可以打包交付，通用零件可跨实验室使用。
3. **准备教学班**　校管从 `/login` 输入学校标识、账号和密码，导入师生与教学班，建立任课和选课关系。教师与学生使用同一入口。教师调班时，校管在「教学班」打开原班的「查看名单」，选择「撤销任教」并确认。该教师在其他班的权限和历史署名保留。
4. **发布实验**　教师从「实验模板」创建个人模板，设置实验深度、操作范围和评分项，再选择任教班级发布。循迹测评的默认时限为 60 秒，教师可调整。完成首圈即结束测评，教师复跑沿用已发布的时限。修改模板后重新发布，历史作业继续使用原版本。
5. **运行与提交**　学生从「班级作业」打开实验。工作台每 10 分钟保存一次修改，也可按 `Ctrl+S` 手动保存。关闭页面前确认已保存。重新运行从设计中的初始状态开始。实验报告支持 `.docx`、`.md`、`.txt`，提交后项目只读。
6. **复核成绩**　教师在「批阅」中复跑提交、对照评分项、填写评语并发布成绩。已开通 AI 辅助批阅的院校可以选择生成建议，最终成绩由教师确认。

自学时每个课程版本的每一章保留一份进度，重新进入会继续上次设计。需要尝试其他方案时可另存为个人项目。新建和另存都需要项目名称，初值为「新建项目」。

### 电路实验操作

从电路实验室打开实验，选中器材后在属性面板调整参数。基础档下，运放和数字芯片使用内部供电。标准档和进阶档下，给运放接正、负电源，给门电路、触发器、计数器和译码器接 VCC、GND。运行时如有缺少的供电连接，按诊断定位器件和引脚。

独立信号发生器从 OUT、GND 输出正弦波、方波或三角波，电压可以跨过零点。示波器把相同单位的通道叠加在一起，不同单位上下分图，共用时间轴。暂停后可单步观察，停止后可导出波形图和保留原始单位的 CSV。

## 构建与正式启动

在源码目录执行以下命令。构建从 Git 读取修订标识。使用无 `.git` 的源码归档时，构建前设置 `SOURCE_REVISION` 为归档标识，例如 PowerShell 执行 `$env:SOURCE_REVISION='Edu-3D-Lab-0.0.1-source'`，Bash 执行 `export SOURCE_REVISION=Edu-3D-Lab-0.0.1-source`。正式启动前请释放开发环境占用的 Web 和 API 端口。

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
node dist/ops/verify.mjs
pnpm start
```

`pnpm start` 读取根目录 `.env` 和已经构建的 `dist/`，在 API 和任务进程就绪后提供 Web 入口。首次使用新数据库时先运行 `pnpm db:migrate`。另开终端执行 `node dist/ops/healthcheck.mjs http://127.0.0.1:5173` 检查首页、跨源隔离响应头和 API。按 `Ctrl+C` 结束运行。

### 交付目录

构建会校对设备依赖、浏览器工具链、静态资源和数据库迁移。校验成功后整体替换根目录 `dist/`。验收和部署使用同一份归档。

| 路径 | 内容 |
| --- | --- |
| `dist/web/` | 站点、三维渲染、仿真 Worker、编程运行时与本地编译工具链 |
| `dist/api/main.js` | 独立 API 服务，已包含生产依赖 |
| `dist/worker/main.js` | 处理辅助批阅等任务的后台进程 |
| `dist/migrations/run.js` | 建表、迁移、授权和内置资源登记入口 |
| `dist/start.mjs` | 一次启动 Web、API 与后台任务 |
| `dist/config.example` | 运行配置样例，实际凭据由部署环境注入 |
| `dist/ops/` | 运维手册、配置说明、校验和健康检查脚本、Nginx 和 systemd 模板 |
| `dist/manifest.json` | 版本、源码修订、启动入口以及每个文件的大小和 SHA-256 |

`manifest.json` 默认记录 Git 提交号。工作区存在未提交改动时带 `-dirty` 后缀。从源码归档构建时，在执行 `pnpm build` 前通过环境变量 `SOURCE_REVISION` 指定归档对应的修订号。

## 发布与回退

将 `dist/` 的**内容**打成一个包。下例使用当前版本 0.0.1，归档写到 `tmp/`。发布时将包和校验值一同交给部署人员，源码、本地配置和上传数据留在工作区。

Windows PowerShell 使用系统自带的 tar。

```powershell
New-Item -ItemType Directory -Path tmp -Force | Out-Null
tar.exe -a -c -f tmp/Edu-3D-Lab-0.0.1.zip -C dist .
Get-FileHash -Algorithm SHA256 -LiteralPath tmp/Edu-3D-Lab-0.0.1.zip
```

Linux 使用以下命令。

```bash
mkdir -p tmp
tar -czf tmp/Edu-3D-Lab-0.0.1.tar.gz -C dist .
sha256sum tmp/Edu-3D-Lab-0.0.1.tar.gz
```

部署机安装 Node.js 24，解包到新的版本目录。核对归档摘要后，在解包目录执行以下命令。先按 `ops/CONFIG.md` 配置运行环境。迁移命令读取业务和迁移两份配置，以便向业务账号授予表权限。下例适用于单机启动。

```bash
node ops/verify.mjs
node --env-file=/etc/edu-3d-lab/edu-3d-lab.env --env-file=/etc/edu-3d-lab/migration.env migrations/run.js
node --env-file=/etc/edu-3d-lab/edu-3d-lab.env start.mjs
```

Web 和 API 默认监听本机回环地址。正式站点由同机 Nginx 提供 `web/` 和 `/api/` 反向代理，独立运行 `api/main.js` 和 `worker/main.js`。使用 HTTPS，保留跨源隔离响应头和 WASM 文件类型。升级前备份数据库、对象存储和配置，保留上一版目录。切换后检查健康状态、旧课程与已提交项目，数据库迁移不兼容时配套恢复数据。具体操作见[运行手册](infra/ops/运行手册.md)，随包提供 `ops/README.md`。

## 开发导航

- [产品与架构决策](doc/产品与架构决策.md)和[详细架构](doc/详细架构.md)说明技术选型、模型、接口与事务边界。
- [工程总装](DESIGN.md)指向各模块的实现与验收职责，[联调样例](doc/DESIGN.md)说明跨模块调用。
- [交付验收记录](doc/交付验收.md)列出实际运行环境、教学流程、浏览器性能、课堂容量及待实测项。
