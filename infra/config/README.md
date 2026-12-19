# 运行配置

`config.example` 列出变量与默认值。开发时使用仓库根目录 `.env`。正式部署时，`/etc/edu-3d-lab/edu-3d-lab.env` 保存业务配置，单独的 `migration.env` 仅保存 `MIGRATION_DATABASE_URL`。执行迁移时载入两份配置，API 和后台任务只载入业务配置。

| 变量 | 格式与默认值 | 用途 |
| --- | --- | --- |
| `WEB_PORT` | 端口，默认 `5173` | 开发与单机启动的 Web 端口，监听 `127.0.0.1` |
| `API_PORT` | 端口，默认 `3100` | API 在 `127.0.0.1` 监听的端口，与同机 Nginx upstream 一致 |
| `MIGRATION_DATABASE_URL` | PostgreSQL URL | 迁移账号，表的所有者，仅迁移使用 |
| `DATABASE_URL` | PostgreSQL URL | 业务账号，非 superuser、`NOBYPASSRLS`，受 RLS 约束 |
| `REDIS_URL` | Redis URL，可含密码 | BullMQ 后台任务队列 |
| `S3_ENDPOINT` | HTTP(S) 地址 | S3 兼容对象存储，开发为 `http://localhost:9000` |
| `S3_REGION` | 区域名，开发 `us-east-1` | S3 客户端签名区域 |
| `S3_BUCKET` | 桶名，开发 `edu-3d-lab` | 资产、报告与上传对象 |
| `S3_ACCESS_KEY_ID` | 访问密钥 ID | 正式环境使用仅限该桶的密钥 |
| `S3_SECRET_ACCESS_KEY` | 访问密钥 | S3 凭据，只保存在运行环境 |
| `S3_FORCE_PATH_STYLE` | 布尔值，开发 `true` | 兼容 MinIO 等路径风格端点 |
| `AI_ENCRYPTION_KEY` | 32 字节随机数据的 Base64 | API 与 Worker 共用，加解密平台模型供应商密钥 |

## 在源码工作区生成开发配置

```bash
node infra/config/init-dev-env.mjs
```

脚本写入仓库根 `.env` 和 `infra/deploy/.env` 并打印绝对路径。已有任一配置文件时，脚本保留原文件并退出。开发值使用随机十六进制密码，`AI_ENCRYPTION_KEY` 每次生成 32 字节随机数据的 Base64。`--root <目录>` 可把两处输出写到指定目录，用于临时检查。
