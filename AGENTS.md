## 项目规范

- 通用协作规则保留在本文件，面向人类读写的使用、构建、开发说明放在 `README.md`
- 除受控配置之外不在源码中写密钥；本地 `.env`、上传数据、依赖目录、构建输出和临时文件不进入交付源码包。
- 临时文件、脚本、截图与验证产物统一放入 `tmp/`。交付前执行构建、类型检查和针对主要业务闭环的集成验证，按实际结果更新交付文档。

## 代码与设计

- 拒绝防御性编程和防御性设计。围绕已确认的需求、类型和接口契约实现，不为假设中的异常叠加判空、兜底、重试、兼容分支或抽象层。
- 对某个处理是否必要有疑问时，先查决策、契约和调用方。依据仍不足时，向用户说明具体输入、影响和待决定的行为，等确认后再写该分支。
- 在实际输入边界处理明确的校验和失败场景；内部代码遵循已建立的契约，不重复检查同一条件。契约被破坏时暴露具体错误，修复问题来源，不用默认值、空结果或静默捕获掩盖问题。
- 禁止大块、多重嵌套的三元表达式，尤其是 JSX 中连续嵌套的条件渲染。多分支使用清晰的 `if`、提前返回、具名函数或职责明确的组件；简单二选一可以使用单层三元表达式。
- 优先保证代码可读性。变量、分支和组件应直接表达业务含义，不为压缩行数将多个判断和操作挤在一起。

## 界面与交互

- 门户、后台、工作台和六个子产品统一复用 [公共组件](packages/ui/DESIGN.md)。颜色、字号、间距、交互状态和动效由 `packages/ui` 集中维护。业务模块组合组件并处理领域交互，缺少通用能力时由组件负责人补齐，禁止各页面另写同类控件或覆盖组件内部样式。
- 悬停、按压、切换、面板开合与弹层进出使用统一、流畅的过渡。直接拖动和三维操控紧跟输入，连续操作可打断过渡，避免动画排队或阻塞操作。

## 最小测试

- 只验证本次改动直接影响的行为，优先复用现有用例或一次真实操作。仅在现有验证会漏掉具体错误时补最小用例。同一行为选能发现问题的最小层级验证，禁止逐层重复、批量铺设回归测试或为分支覆盖率补用例。
- 模块验收条目供按影响范围选用。正式交付保留构建、类型检查、主要业务闭环和已约定的专项验收。

## 说明与表达

以下约定适用于用户沟通、项目文档、代码注释与界面文字。

- 直接陈述实现、行为、结果和依据。禁止使用“这不是……”“这不代表……”等防御性、甩锅式说明，不添加与当前问题无关的免责声明。
- 需要说明能力范围时，用具体事实表达，例如“任务在当前页面内计时，关闭页面后暂停”，避免用免责式否定句代替行为说明。
- 不使用“可能”“大概”“也许”“未必”等模糊措辞替代核实。技术结论应以源码、文档、运行记录或实际验证为依据。
- 尚未核实的内容必须核实清楚，如果无法查证应当及时汇报；需要用户决定的需求直接提出问题。不得把推测写成确定结论。

## 变更记录

- CHANGELOG.md 的提交哈希仅在版本更新提交时统一回填。日常提交保留 `pending`，不要每次提交后回填，也不要为回填单独创建提交。

## 仓库同步

- 每次推送时通过 `origin` 同步更新 GitHub（`Procyon-Nan/Edu-3D-Lab`）和 Gitee（`gpnu/lab-iot-virtual`）的同名分支。推送后核对两端分支的提交哈希与本地一致。
- 双推送地址保存在本地 Git 配置中。新克隆的工作区首次推送前，使用 `git remote get-url --push --all origin` 核对并补齐两个推送地址。

## 代码结构

```text
Edu-3D-Lab/
├── .env.example  .gitattributes  .gitignore  AGENTS.md  CHANGELOG.md  DESIGN.md  README.md
├── eslint.config.js  package.json  pnpm-lock.yaml  pnpm-workspace.yaml  tsconfig.base.json
├── turbo.json  vitest.config.ts
├── apps/
│   ├── DESIGN.md
│   ├── api/
│   │   ├── DESIGN.md  package.json  tsconfig.json  接口契约.md
│   │   └── src/
│   │       ├── app.ts  main.ts  tokens.ts
│   │       ├── controllers/
│   │       │   └── api.controller.ts  health.controller.ts
│   │       ├── transport/
│   │       │   └── errors.ts  http.ts  routes.ts  session.ts  stream.ts
│   │       └── validation/
│   │           └── input.ts
│   ├── web/
│   │   ├── DESIGN.md  index.html  package.json  tsconfig.json  vite.config.ts
│   │   ├── public/
│   │   │   └── lab-resources.js  lab.svg
│   │   └── src/
│   │       ├── App.vue  main.ts  products.ts  starters.ts  style.css
│   │       ├── api/
│   │       │   └── index.ts
│   │       ├── art/
│   │       │   └── blocks.webp  book.webp  circuit.webp  esp.webp  industrial.webp  robot.webp  rover.webp
│   │       ├── components/
│   │       │   └── Brand.vue  ThemeToggle.vue
│   │       ├── platform/
│   │       │   ├── Platform.vue  asset-catalog.ts  course-runtime.ts  device-scene.ts  platform.css  pose.ts
│   │       │   ├── runtime.ts  shared.ts
│   │       │   ├── components/
│   │       │   │   ├── DesignEditor.vue  DeviceAssemblyEditor.vue  DeviceColliderEditor.vue
│   │       │   │   ├── DeviceParametersEditor.vue  DeviceTestBench.vue  DeviceViewport.vue  JointEditor.vue
│   │       │   │   └── NativeDateTimeField.vue  ParameterMapEditor.vue  PoseEditor.vue  ProgramEditor.vue
│   │       │   └── views/
│   │       │       ├── PlatformAccounts.vue  PlatformAi.vue  PlatformCourseEditor.vue  PlatformCourses.vue
│   │       │       ├── PlatformDeviceEditor.vue  PlatformDevices.vue  PlatformGrants.vue  PlatformOverview.vue
│   │       │       └── PlatformTenants.vue
│   │       ├── portal/
│   │       │   ├── AccountsView.vue  AssignmentsView.vue  ClassesView.vue  CoursesView.vue
│   │       │   ├── EntitlementsView.vue  GateStates.vue  GradingItemCard.vue  GradingReplayPanel.vue
│   │       │   ├── GradingView.vue  HomeView.vue  LabProductPicker.vue  MembershipEditor.vue  Portal.vue
│   │       │   ├── ProjectsView.vue  SceneStarterDialog.vue  StatisticsView.vue  TemplatesView.vue  lib.ts
│   │       │   └── portal.css
│   │       ├── router/
│   │       │   └── index.ts
│   │       ├── session/
│   │       │   ├── AssistantPanel.vue  Experiment.vue  ProjectNameDialog.vue  assessment.ts  assets.ts
│   │       │   ├── assistant.ts  bootstrap.ts  digest.ts  errors.ts  labels.ts  run-port.ts  runtime.ts
│   │       │   └── save-session.ts  toolchain-cache.ts  view-adapter.ts
│   │       ├── stores/
│   │       │   └── session.ts  theme.ts
│   │       └── views/
│   │           └── SignIn.vue
│   └── worker/
│       ├── DESIGN.md  package.json  tsconfig.json
│       └── src/
│           └── index.ts  log.ts  main.ts
├── assets/
│   ├── DESIGN.md  package.json  tsconfig.json
│   ├── definitions/
│   │   ├── arm.ts  breadboard.ts  conveyor.ts  electronics.ts  esp32.ts  index.ts  industrial.ts
│   │   └── libraries.ts  models.ts  motors.ts  passives.ts  robot.ts  sensors.ts  track.ts
│   ├── materials/
│   │   └── display.ts  materials.ts  visuals.ts
│   ├── scenes/
│   │   ├── circuit.ts  course.ts  helpers.ts  index.ts  industrial.ts  lessons.ts  robot-blocks.ts
│   │   └── robot.ts
│   └── src/
│       ├── assembly.ts  breadboard.ts  dependencies.ts  device.ts  digest.ts  esp32Pins.ts  index.ts
│       └── manifest.ts  modelHelpers.ts  models.ts  pose.ts  refs.ts  types.ts  visual.ts
├── doc/
│   └── DESIGN.md  交付验收.md  产品与架构决策.md  详细架构.md
├── infra/
│   ├── DESIGN.md
│   ├── config/
│   │   └── README.md  config.example  init-dev-env.mjs
│   ├── deploy/
│   │   ├── compose.yaml
│   │   ├── compose/
│   │   │   ├── minio/
│   │   │   │   └── create-bucket.sh
│   │   │   └── postgres/
│   │   │       └── 10-init-roles.sh
│   │   ├── nginx/
│   │   │   └── edu-3d-lab.conf
│   │   └── systemd/
│   │       └── edu-3d-lab-api.service  edu-3d-lab-worker@.service
│   └── ops/
│       └── healthcheck.mjs  verify.mjs  运行手册.md
├── packages/
│   ├── DESIGN.md  模块接口.md
│   ├── ai-tools/
│   │   ├── DESIGN.md  package.json  tsconfig.json
│   │   └── src/
│   │       └── edit.ts  executor.ts  index.ts  read.ts  registry.ts  state.ts  types.ts
│   ├── circuit-solver/
│   │   ├── DESIGN.md  package.json  tsconfig.json
│   │   └── src/
│   │       ├── activeDevices.ts  activePorts.ts  channels.ts  circuit.ts  digital.ts  first-order.ts
│   │       └── index.ts  mna.ts  modelSchema.ts  netlist.ts  runtime.ts
│   ├── contracts/
│   │   ├── DESIGN.md  package.json  tsconfig.json  项目与设备模型.md
│   │   └── src/
│   │       ├── agent.ts  api.ts  assembly.ts  commands.ts  errors.ts  fixtures.ts  index.ts  metrics.ts
│   │       └── project.ts  simulation.ts  teaching.ts  validation.ts
│   ├── device-model/
│   │   ├── DESIGN.md  package.json  tsconfig.json
│   │   └── src/
│   │       ├── connections.ts  definition.ts  errors.ts  index.ts  measurements.ts  motor-coupling.ts
│   │       ├── path.ts  pose.ts  resolve.ts  signals.ts
│   │       └── behaviors/
│   │           └── index.ts  led.ts  motor.ts  readers.ts  reflectance.ts  registry.ts  types.ts
│   ├── engine/
│   │   ├── DESIGN.md  package.json  tsconfig.json
│   │   └── src/
│   │       ├── engine.ts  errors.ts  history.ts  index.ts  scene.ts  serialization.ts  types.ts
│   │       └── commands/
│   │           ├── assembly.ts  change.ts  connection.ts  device.ts  index.ts  initial.ts  part.ts
│   │           └── program.ts  shared.ts  types.ts
│   ├── physics/
│   │   ├── DESIGN.md  package.json  tsconfig.json
│   │   └── src/
│   │       ├── bodies.ts  index.ts  joints.ts  math.ts  mechanicalModels.ts  queries.ts  types.ts
│   │       └── world.ts
│   ├── renderer/
│   │   ├── DESIGN.md  package.json  tsconfig.json
│   │   └── src/
│   │       ├── binding.ts  builtin.ts  index.ts  math.ts  overlays.ts  palette.ts  picking.ts
│   │       └── power-supply-display.ts  resources.ts  routing.ts  types.ts  viewport.ts  wires.ts
│   ├── runtimes/
│   │   ├── DESIGN.md  package.json  tsconfig.json
│   │   ├── arduino/
│   │   │   ├── DESIGN.md  asyncify.ts  compiler.ts  core.ts  diagnostics.ts  esp32.ts  imports.ts
│   │   │   ├── index.ts  libraries.ts  machine.ts  sketch.ts
│   │   │   └── scripts/
│   │   │       └── prepare-toolchain.mjs
│   │   ├── boardie/
│   │   │   ├── DESIGN.md  compile.ts  index.ts  io.ts  vm.ts
│   │   │   ├── assets/
│   │   │   │   └── boardie-compiler.js  boardie-runtime.mjs  boardie-runtime.wasm  manifest.json
│   │   │   ├── native/
│   │   │   │   ├── boardie_worker.c  boardie_worker.h  compiler-exports.js  compiler-shim.js
│   │   │   │   └── patches/
│   │   │   │       └── boardie-worker.patch
│   │   │   └── scripts/
│   │   │       └── build-boardie.mjs
│   │   ├── micropython/
│   │   │   ├── DESIGN.md  adapter.ts  clock.ts  diagnostics.ts  index.ts  machine.ts
│   │   │   └── official-runtime.d.ts  resources.ts
│   │   └── src/
│   │       └── board.ts  host.ts  index.ts  languages.ts  protocol.ts
│   ├── simulation/
│   │   ├── DESIGN.md  package.json  tsconfig.json  运行时协议.md
│   │   └── src/
│   │       ├── adapters.ts  client.ts  conventions.ts  coordinator.ts  coordinator.worker.ts
│   │       ├── diagnostics.ts  index.ts  language.worker.ts  languageProtocol.ts  languageWorkerCore.ts
│   │       └── motor-drive.ts  programHost.ts  scheduler.ts  sorting.ts
│   ├── ui/
│   │   ├── DESIGN.md  package.json  tsconfig.json
│   │   └── src/
│   │       ├── index.ts  style.css  theme.ts  types.ts
│   │       ├── controls/
│   │       │   ├── NumericField.vue  UiButton.vue  UiCheckbox.vue  UiInput.vue  UiMenu.vue  UiSelect.vue
│   │       │   └── UiSlider.vue  UiSwitch.vue  UiTextarea.vue  UiThemeToggle.vue  UiToolButton.vue
│   │       ├── feedback/
│   │       │   └── UiBusyState.vue  UiEmptyState.vue  UiErrorState.vue  UiSaveStatus.vue  UiSpinner.vue
│   │       ├── internal/
│   │       │   └── attrs.ts  scrollLock.ts
│   │       ├── panels/
│   │       │   ├── SplitPane.vue  UiCollapsible.vue  UiDialog.vue  UiDivider.vue  UiPanel.vue
│   │       │   └── UiReadonlyHint.vue  UiTabs.vue
│   │       └── plots/
│   │           ├── DigitalTimingPlot.vue  SignalLegend.vue  SignalPlot.vue  SignalReadout.vue  draw.ts
│   │           ├── palette.ts  scale.ts  types.ts  useChartCanvas.ts  useChartInteraction.ts
│   │           └── useChartPointer.ts
│   └── workbench/
│       ├── DESIGN.md  package.json  tsconfig.json
│       └── src/
│           ├── format.ts  host.ts  index.ts  parameters.ts  registry.ts  session.ts  signal.ts  state.ts
│           ├── tree.ts
│           ├── debug/
│           │   └── export.ts  signal-labels.ts
│           └── shell/
│               ├── DebugPanel.vue  ExperimentGuide.vue  ParametersPanel.vue  SceneTree.vue  ToolHost.vue
│               └── Workbench.vue
├── products/
│   ├── DESIGN.md
│   ├── circuit-lab/
│   │   ├── DESIGN.md  package.json  tsconfig.json
│   │   └── src/
│   │       ├── channels.ts  index.ts  model.ts  store.ts
│   │       ├── diagnostics/
│   │       │   └── DiagnosticsPanel.vue  MeasurementsPanel.vue  diagnose.ts
│   │       ├── instruments/
│   │       │   ├── GeneratorPanel.vue  InstrumentsPanel.vue  LogicPanel.vue  LogicPlot.vue
│   │       │   ├── MultimeterPanel.vue  PowerSupplyPanel.vue  ScopePanel.vue  ScopePlot.vue  plot.ts
│   │       │   └── sampling.ts  sources.ts
│   │       ├── schematic/
│   │       │   └── SchematicPanel.vue  layout.ts
│   │       ├── ui/
│   │       │   └── StoreNotice.vue  context.ts  mount.ts
│   │       └── wiring/
│   │           └── BreadboardPanel.vue  PartsPanel.vue  WiringPanel.vue  breadboard.ts
│   ├── course/
│   │   ├── DESIGN.md  package.json  tsconfig.json
│   │   └── src/
│   │       ├── index.ts  session.ts
│   │       ├── assessment/
│   │       │   └── CourseCriteria.vue  CriteriaEditor.vue  criteria.ts
│   │       ├── author/
│   │       │   └── CourseAuthor.vue  draft.ts
│   │       ├── links/
│   │       │   └── targets.ts  validation.ts
│   │       └── reader/
│   │           └── CourseReader.vue
│   ├── esp32-lab/
│   │   ├── DESIGN.md  package.json  tsconfig.json
│   │   └── src/
│   │       ├── index.ts  labels.ts  store.ts
│   │       ├── board/
│   │       │   └── channels.ts  discover.ts  pins.ts
│   │       ├── editor/
│   │       │   └── codemirror.ts  dependencies.ts  diagnostics.ts
│   │       ├── languages/
│   │       │   └── examples.ts  languages.ts
│   │       └── tools/
│   │           └── BoardTool.vue  DebugTool.vue  ExampleDialog.vue  ProgramEditor.vue
│   ├── industrial-lab/
│   │   ├── DESIGN.md  package.json  tsconfig.json
│   │   └── src/
│   │       ├── index.ts  product.ts
│   │       ├── layout/
│   │       │   └── JointPanel.vue  LayoutTool.vue  MaterialPanel.vue  MountPanel.vue  assembly.ts
│   │       ├── monitor/
│   │       │   └── MonitorPanel.vue  engine.ts
│   │       ├── process/
│   │       │   └── JointTargetsEditor.vue  ProcessEditor.vue  commands.ts  config.ts  plan.ts
│   │       └── shared/
│   │           └── controller.ts  devices.ts  geometry.ts
│   ├── microblocks-lab/
│   │   ├── DESIGN.md  package.json  tsconfig.json
│   │   ├── src/
│   │   │   ├── index.ts  shims.d.ts
│   │   │   ├── diagnostics/
│   │   │   │   └── compile.ts  locate.ts
│   │   │   ├── editor/
│   │   │   │   └── MicroblocksEditor.vue  asset.ts  bridge.ts  useMicroblocksEditor.ts
│   │   │   └── format/
│   │   │       └── ubp.ts
│   │   └── vendor/microblocks-editor/
│   │       ├── LICENSE  Mozilla Public License, version 2.0.html  SOURCE.md  bridge.js  build-editor.mjs
│   │       └── editor.html  embed.css  manifest.json  prelude.js
│   └── robot-lab/
│       ├── DESIGN.md  package.json  tsconfig.json
│       └── src/
│           ├── catalog.ts  format.ts  index.ts  mount.ts  product.ts  selection.ts  store.ts  styles.css
│           ├── assembly/
│           │   └── geometry.ts  index.ts  mounts.ts  replace.ts  resolve.ts  snap.ts
│           ├── components/
│           │   ├── AssemblyPanel.vue  ConnectionsSection.vue  ControlPanel.vue  InspectorPanel.vue
│           │   ├── LibraryPanel.vue  ParametersSection.vue  PoseSection.vue  ReplacementSection.vue
│           │   └── TelemetryPanel.vue
│           ├── control/
│           │   └── channels.ts  mapping.ts
│           └── experiments/
│               └── observation.ts
├── server/
│   ├── DESIGN.md  package.json  tsconfig.json  持久化与事务.md
│   ├── ai/
│   │   ├── DESIGN.md  package.json  tsconfig.json
│   │   ├── migrations/
│   │   │   └── 0001_ai.sql  0002_ai_tool_call_ids.sql
│   │   └── src/
│   │       ├── db.ts  errors.ts  index.ts  module.ts  types.ts
│   │       ├── agent/
│   │       │   └── conversations.ts  loop.ts  state.ts
│   │       ├── context/
│   │       │   └── compaction.ts  prompt.ts  target.ts
│   │       ├── models/
│   │       │   └── crypto.ts  provider.ts  stream.ts
│   │       ├── reviews/
│   │       │   └── review.ts
│   │       └── tools/
│   │           └── executor.ts  registry.ts
│   ├── catalog/
│   │   ├── DESIGN.md  package.json  tsconfig.json
│   │   ├── migrations/
│   │   │   └── 0001_catalog.sql
│   │   └── src/
│   │       ├── access.ts  db.ts  digest.ts  errors.ts  index.ts  service.ts  types.ts  validation.ts
│   │       ├── assets/
│   │       │   └── devices.ts  platform-assets.ts  store.ts  validate.ts
│   │       ├── delivery/
│   │       │   └── assets.ts
│   │       ├── editions/
│   │       │   └── courses.ts
│   │       ├── import/
│   │       │   └── builtin.ts
│   │       └── knowledge/
│   │           └── index.ts  search.ts  tokenize.ts
│   ├── composition/src/
│   │   ├── accounts.ts  ai.ts  catalog.ts  classroom.ts  http.ts  index.ts  reports.ts  requests.ts
│   │   └── server.ts  worker-service.ts
│   ├── entitlements/
│   │   ├── DESIGN.md  package.json  tsconfig.json
│   │   ├── migrations/
│   │   │   └── 0001_entitlements.sql
│   │   └── src/
│   │       ├── access.ts  db.ts  errors.ts  index.ts  service.ts  types.ts
│   │       ├── bundles/
│   │       │   └── index.ts
│   │       └── grants/
│   │           └── store.ts
│   ├── identity/
│   │   ├── DESIGN.md  package.json  tsconfig.json
│   │   ├── migrations/
│   │   │   └── 0001_identity.sql
│   │   └── src/
│   │       ├── accounts.ts  classes.ts  db.ts  errors.ts  index.ts  internal.ts  pagination.ts
│   │       └── password.ts  platform.ts  service.ts  types.ts  validation.ts
│   ├── migrations/
│   │   ├── run.ts
│   │   ├── sql/
│   │   │   └── 0001_outbox.sql
│   │   └── src/
│   │       └── index.ts  order.ts  runner.ts
│   ├── platform/
│   │   ├── index.ts
│   │   └── src/
│   │       ├── config.ts  errors.ts  index.ts
│   │       ├── db/
│   │       │   └── transaction-manager.ts
│   │       ├── outbox/
│   │       │   └── relay.ts
│   │       ├── ports/
│   │       │   └── jobs.ts
│   │       ├── queue/
│   │       │   └── bullmq.ts  types.ts
│   │       └── storage/
│   │           └── s3.ts  types.ts
│   ├── projects/
│   │   ├── DESIGN.md  package.json  tsconfig.json
│   │   ├── migrations/
│   │   │   └── 0001_projects.sql  0002_chapters.sql  0003_project_titles.sql
│   │   └── src/
│   │       ├── db.ts  digest.ts  errors.ts  index.ts  policy.ts  ports.ts  service.ts  store.ts
│   │       └── teaching.ts  types.ts
│   ├── src/
│   │   └── index.ts
│   └── teaching/
│       ├── DESIGN.md  package.json  tsconfig.json
│       ├── migrations/
│       │   └── 0001_teaching.sql  0002_grades.sql
│       └── src/
│           ├── db.ts  errors.ts  grading.ts  index.ts  metrics.ts  pagination.ts  service.ts  store.ts
│           └── types.ts
├── tests/
│   └── DESIGN.md  engine.test.ts  package.json  tsconfig.json
└── tools/
    ├── DESIGN.md
    ├── assets/
    │   └── README.md  verify.ts
    ├── release/
    │   └── assemble.mjs  bundle.mjs
    ├── start/
    │   └── index.mjs
    └── wasm/
        └── README.md  prepare.mjs  toolchains.mjs  verify.mjs
```

树中同一目录下的文件可并排列出，连续的单一子目录合并显示。各模块的 `DESIGN.md` 说明该模块的职责与验收要求。目录树记录当前已落地文件，规划中的目录与文件标注「规划中」。新增、删除、移动或重命名文件时同步更新本节。

## 模块协作

实施前阅读根目录的 [派工索引](DESIGN.md) 和目标目录的 `DESIGN.md`，按 [详细架构](doc/详细架构.md) 的索引核对接口签名、数据归属与验收场景。并行开发时，父目录负责装配，子目录分别负责本模块实现。跨模块契约、根配置和锁文件由对应负责人统一维护。

## 文档索引

| 文档 | 内容 |
| --- | --- |
| [产品与架构决策](doc/产品与架构决策.md) | 产品定位、设计要求、架构决策与验收索引 |
| [详细架构](doc/详细架构.md) | 六份详细设计的入口、运行拓扑、服务端端口与工程实施规范 |
| [工程总装与并行开发](DESIGN.md) | 各目录设计入口、依赖方向、共享文件归属 |
| [联调与交接](doc/DESIGN.md) | 联调样例、跨模块验证和交接内容 |
| [交付验收](doc/交付验收.md) | 正式归档、教学流程、性能与容量实测记录 |
| [README](README.md) | 工程状态、开发调试、构建、正式运行和发布说明 |
| [CHANGELOG](CHANGELOG.md) | 各版本的变更记录 |
