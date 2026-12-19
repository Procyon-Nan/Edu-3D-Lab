# 资源处理与发布构建

[派工索引](../DESIGN.md) · [架构依据](../doc/产品与架构决策.md) D51–D53、D67、D68、D74、D75 · [联调约定](../doc/DESIGN.md)

协作接口见 [packages/contracts](../packages/contracts/DESIGN.md)、[packages/device-model](../packages/device-model/DESIGN.md)。

## 工具入口与输入

`assets/` 校验设备清单、坐标单位、部件引用、循环依赖和可加载资源，生成带摘要的版本清单。`wasm/` 记录各语言工具链、虚拟机和求解器的来源版本、构建参数、输出摘要与最小运行样例。`release/` 汇总正式构建。`start/` 提供根命令的进程编排。

## 构建顺序

1. 工作区负责人声明构建任务、输入和输出。根配置按依赖顺序准备共享契约与库、生成受控资源、构建各应用。仅在所需任务成功后执行汇总。
2. `release/assemble` 从本轮清单在独立暂存目录收集 `web/`、`api/`、`worker/`、`migrations/`、`ops/`、`start.mjs` 和 `config.example`。API、后台任务与迁移入口各自打包生产依赖，解包后用 `node ops/verify.mjs` 复核文件清单。核对动态资源与 WASM 地址，排除本地密钥和开发缓存。
3. `manifest.json` 记录发布版本、源码修订号、各交付单元入口与校验摘要。校验通过后才将本次构建发布至根目录 `dist/`。中途失败保留上次完整产物并以失败状态退出。
4. `start/` 读取已构建入口和外部配置，提供静态资源及 API 路由，启动 API 与后台任务。把退出信号传给所有子进程，完整回收资源。

## 验收

在空工作目录解包构建结果，按 [README](../README.md) 验证迁移、服务启动、Worker 和 WASM 加载。删除一个必需的动态文件应使汇总失败。更换一份资产定义后检查受影响的任务重新运行。工具脚本源码留在本目录，临时结果归 `tmp/`。
