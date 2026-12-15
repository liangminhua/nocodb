# NocoDB 契约与性能基线报告

- 仓库：`liangminhua/nocodb`（本地路径 `/workspace/nocodb-ztx4rpcg`），分支 `trae/agent-055b600ea03f8d47`@`3ef305b`
- 目标：为「范围与合规基线」提供**可复现**的契约快照与性能数据；**未修改任何业务代码**
- 生成时间：2026-12-15（Asia/Shanghai）
- 结论先行：后端在 SQLite + 单进程下可完整跑通契约采集；核心读路径 p50 约 1.6–17 ms、写路径 p50 约 21–40 ms；数据量 1 万行时全表读 p50 约 96 ms、RSS 峰值约 640 MB；SDK 类型检查与 1928 个单测全部通过；OpenAPI 动态规格随 base 展开（v1/v2/v3 分别 23/6/6 path），仓库内静态模板为 199/111/57 path。

---

## 1. 环境

| 项 | 值 |
| --- | --- |
| 操作系统 | Debian GNU/Linux 13 (trixie), linux x64 |
| CPU | Intel Xeon Platinum 8582C，5 vCPU |
| 内存 | 9.8 GB |
| Node | v24.22.1（仓库 `.npmrc` 固定 `use-node-version=24.22.1`，`engine-strict=true`） |
| pnpm | 10.18.3（仓库要求 ≥ 10.16；镜像自带 10.12.4 不满足，已单独安装） |
| 数据库 | SQLite 3（NocoDB 默认 meta + data 同库），`packages/nocodb/noco.db`，12.1 MB |
| 后端 | NestJS 10 + Express 4 + Knex 3，`pnpm start:backend`（rspack dev watch，`NODE_ENV=development`），端口 8080 |
| 前端 | **未构建**（见 §7 局限），因此 `/dashboard` SPA 不可用；REST/OpenAPI 全部可用 |

> 说明：容器最初只有 Node v22.23.4 / pnpm 10.12.4，均低于仓库 `engines` 要求。基线在 `/workspace/tools/node-v24.22.1-linux-x64` 安装 Node 24.22.1 并全局安装 pnpm 10.18.3 后执行，未改动仓库 `.npmrc`/`package.json`。所有命令通过 [env.sh](file:///workspace/nocodb-ztx4rpcg/scripts/baseline/env.sh) 固定这两个版本。

## 2. 环境搭建与启动

```bash
source scripts/baseline/env.sh          # 固定 Node 24.22.1 + pnpm 10.18.3
pnpm bootstrap                          # SDK build -> 安装 -> integrations build -> registerIntegrations
bash scripts/baseline/start_backend.sh  # 带性能剖析环境变量启动后端（:8080）
```

- `pnpm bootstrap` 成功：`nocodb-sdk` 先 `generate:sdk` + `tsc` 构建，随后安装 `nocodb`/`nc-gui`/`nc-mail-templates`，再构建 `noco-integrations` 并生成 `src/integrations/index.ts`。
- 启动后 `GET /api/v1/db/meta/nocodb/info` 返回 200；`GET /` 对非浏览器请求返回 200（健康检查）；`GET /dashboard` 返回 **404**——`nc-lib-gui/lib` 仅含 `XcLibGui.js`，前端产物未构建（`pnpm --filter=nc-gui build` 未执行），属于环境限制，已记入 §7。

## 3. 契约基线

### 3.1 OpenAPI（v1 / v2 / v3）

动态规格由服务端按 base 实时展开（base 内表结构会注入 paths），脚本用真实 token 拉取：

| 版本 | 端点 | path 数 | schema 数 | sha256（前 16） |
| --- | --- | --- | --- | --- |
| v1 | `/api/v1/db/meta/projects/{baseId}/swagger.json` | 23 | 13 | `7c04813672868a58` |
| v2 | `/api/v2/meta/bases/{baseId}/swagger.json` | 6 | 9 | `02d4a8b41a0442db` |
| v3 | `/api/v3/meta/bases/{baseId}/swagger.json` | 6 | 11 | `c281f018e3bf86fa` |

仓库内静态模板（不随 base 展开，供上游对比）：

| 文件 | path 数 | sha256（前 16） |
| --- | --- | --- |
| `packages/nocodb/src/schema/swagger.json` | 199 | `ce1917b79c40f74b` |
| `packages/nocodb/src/schema/swagger-v2.json` | 111 | `8c17c51d33653545` |
| `packages/nocodb/src/schema/swagger-v3.json` | 57 | `47e82e8d3149ab38` |

产物：[openapi-manifest.json](file:///workspace/nocodb-ztx4rpcg/baselines/contract/openapi-manifest.json) 与 `baselines/contract/openapi/openapi-v{1,2,3}.json`、`static-swagger*.json`（OpenAPI 3.1.0）。

> 动态 path 数偏少是**预期**：它是「当前 base 的实际可用接口」，base 内只有 Customers / Orders 两张表；静态模板才是全量 meta API 清单。若需要全量契约，应以静态模板为准，用动态规格校验「按 base 展开」逻辑。

### 3.2 黄金响应样本（42 个）

覆盖：认证、实例信息、base/table/view 元数据、v1 与 v2 记录 CRUD、视图查询（过滤+排序）、聚合、分组、导出（异步 job + 文件下载）、附件上传、三版 Swagger。每个样本记录 `method/path/status/durationMs/关键响应头/响应体`。

状态分布：`200×37`、`400×1`（重复注册）、`401×1`（伪造 token）、`404×2`（不存在的记录 / 不存在的视图）、`201×1`（jobs 查询）。

清单：[golden-index.json](file:///workspace/nocodb-ztx4rpcg/baselines/contract/golden-index.json)，样本目录 `baselines/contract/golden/`。

契约采集中确认的两个行为（对前端联调有直接价值）：

1. **登录会轮换 token**：`POST /api/v1/auth/user/signin` 会签发新 token 并使旧 token 失效（`token_version` 轮换）。脚本在 signin 之后改用新 token，否则后续请求全部 401。
2. **v2 单条更新/删除走集合端点**：`PATCH/DELETE /api/v2/tables/{tableId}/records`，body 里带 `Id`；`/records/{rowId}` 只有 GET。v1（`/api/v1/db/data/...`）则支持按 rowId 的 PATCH/DELETE。

### 3.3 SDK 侧检查

| 检查 | 命令 | 结果 |
| --- | --- | --- |
| 类型检查 | `pnpm --filter nocodb-sdk exec tsc -p tsconfig.json --noEmit` | **通过**（exit 0，576 个文件） |
| 单元测试 | `cd packages/nocodb-sdk && ENV_FILE=./config/.env.test jest --silent` | **通过**：83 suites / 1928 tests / 6.5 s |
| ESLint | `pnpm --filter nocodb-sdk exec eslint src --ext .ts` | **失败**：60 个错误，均为**既有**问题（`Api.ts` 生成文件的 `eslint-disable` 规则、`CustomAPI.ts` 引用未定义规则 `functional/no-class`、多处 `prettier/prettier` 格式漂移），与本次基线无关，未修改 |

产物：[sdk-checks.json](file:///workspace/nocodb-ztx4rpcg/baselines/contract/sdk-checks.json) 及 `sdk-typecheck.log` / `sdk-jest.log` / `sdk-eslint.log`。

## 4. 性能基线

### 4.1 数据集（确定性、可重建）

由 [00_seed.mjs](file:///workspace/nocodb-ztx4rpcg/scripts/baseline/00_seed.mjs) 通过公开 REST API 创建，使用 mulberry32 固定种子，重复执行内容一致：

| 表 | 行数 | 列 |
| --- | --- | --- |
| `Orders` | 10,000 | Id, OrderRef(SingleLineText), CustomerEmail(Email), Amount(Decimal 2), Status(SingleSelect, 4 值), OrderDate(Date), IsPaid(Checkbox), Discount(Decimal 2), Notes(LongText ~150 字符) |
| `Customers` | 200 | Id, Name, Email, Country, Tier(SingleSelect) |
| 视图 | 2 | `Orders`（默认 Grid）、`PaidOrders`（Grid + filter `Status eq paid` + sort `Amount desc`，命中 2,543 行） |

规模选择：SQLite 单文件 + 5 vCPU / 9.8 GB，1 万行足以让「全表读 / 过滤排序 / 聚合」体现差异（DB 12.1 MB）。可用 `NC_BASELINE_ROWS=20000` 重建更大数据集。

### 4.2 测量方法（全部来自仓库既有设施 + 一个只读探针）

| 设施 | 用途 |
| --- | --- |
| `ENABLE_PROFILER=perf-tripwires` | 慢请求 / 慢查询 / N+1 查询数 / 事件循环卡顿 / 高堆告警（阈值经 `NC_PERF_*` 调整） |
| `NC_PERF_LOG=true`（StageTimer） | 每次数据查询输出 `execAndParse total/build/dbQuery/attachment/date/user/json` 分解 |
| `xc-db-response` 响应头 | 数据端点自带的服务端处理耗时 |
| `/proc/<pid>/{stat,status}` | 服务端 CPU 时间与 RSS（按 endpoint 取前后差值） |
| `scripts/baseline/knex-probe.cjs`（`--require` 预加载，**不改业务代码**） | 逐条 SQL 计数与 DB 耗时 |

> 探针细节与一个实证结论：knex 事件（`query`/`query-response`）在 NocoDB 中**收不到**数据查询——`withUserParams` 会克隆 knex 实例，克隆体不再复用原实例上的监听器；因此探针额外挂到 `sqlite3.Database.prototype.{all,run,get,each,exec}` 上，得到语句级计数与耗时（`sql.source = "sqlite3-driver"`）。这同时解释了为什么仓库自带的 `perf-tripwires` 在 SQLite 下 `queries=N` 的计数可能为 0（PostgreSQL/MySQL 不受此克隆路径影响时才有值），建议上游关注。

### 4.3 核心端点结果（顺序请求；warmup=5）

单位：ms；SQL 为「每请求语句数 / 每请求 DB 毫秒」；CPU 为每请求服务端 CPU 毫秒。

| 端点 | n | p50 | p95 | p99 | SQL 条数 | DB ms | CPU ms | RSS MB |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| v2 records list limit=25 | 60 | 8.78 | 14.45 | 17.77 | 2 | 2.17 | 8.83 | 462.8 |
| v2 records list limit=100 offset=5000 | 60 | 13.28 | 17.25 | 21.17 | 2 | 1.93 | 13.83 | 464.1 |
| v2 records list limit=10000（全表） | 10 | 96.11 | 113.59 | 121.95 | 2 | 7.04 | 100 | 612.2 |
| v2 records view query（filter+sort）limit=100 | 60 | 17.15 | 27.33 | 31.51 | 2 | 6.16 | 16.67 | 611.8 |
| v2 records where+sort limit=25 | 60 | 11.35 | 16.85 | 18.73 | 2 | 5.8 | 10.5 | 612 |
| v2 records count | 60 | 3.17 | 4.21 | 6.32 | 1 | 0.69 | 3 | 612 |
| v2 records aggregate sum(Amount) | 60 | 1.95 | 3.53 | 4.78 | 0 | 0 | 1.83 | 611.9 |
| v2 record read one | 60 | 3.74 | 6.3 | 6.98 | 1 | 0.41 | 3.67 | 612.3 |
| v1 data list limit=25（alias 家族） | 60 | 6.7 | 11.09 | 13.82 | 2 | 1.47 | 6.5 | 612.5 |
| v1 data list view query limit=25 | 60 | 11.6 | 16.85 | 17.08 | 5 | 5.94 | 11.67 | 613.8 |
| v1 data groupby Status | 60 | 14.37 | 21.09 | 23.75 | 2 | 10.54 | 14.83 | 614.3 |
| meta table read | 60 | 6.2 | 8.76 | 11.9 | 0 | 0 | 6.33 | 615.4 |
| meta view+columns read | 60 | 1.63 | 2.64 | 4.59 | 0 | 0 | 1.33 | 615.8 |
| v2 record insert（单条） | 20 | 21.96 | 28.7 | 29.35 | 9 | 19.06 | 8.5 | 617.7 |
| v2 record update（单条） | 20 | 21.16 | 25.12 | 26.06 | 9 | 18.64 | 9 | 617.7 |
| v1 bulk insert 100 行 | 10 | 40.27 | 54.09 | 55.86 | 20 | 31.84 | 32 | 634.9 |
| export csv（job 创建） | 6 | 164.7 | 182.78 | 183.12 | 15.83* | 181.71* | 181.67 | 639.4 |
| swagger v2 spec | 10 | 3.54 | 32.85 | 37.35 | 2.6 | 30.71 | 15 | 639.3 |

- `*` 导出端点为**异步 job 创建**，其 SQL/DB 数值包含同一个 job 在后台真正生成 2,543 行 CSV 的开销，不能当作「创建接口本身」的成本。
- `0 条 SQL` 的端点（aggregate、meta 读）由上下文缓存命中，属于预期行为，不是探针丢失。
- RSS 列是「该端点块结束时」的进程 RSS，随数据集遍历与导出逐步升到 ~640 MB 后趋于稳定。

### 4.4 并发（热门读路径，v2 records list limit=25）

| 指标 | 值 |
| --- | --- |
| 并发度 / 请求数 | 8 / 160 |
| 吞吐 | **68.9 req/s** |
| p50 / p95 / p99 | 118.3 / 130.1 / 132.1 ms |
| 服务端 CPU 利用率 | 99.5%（单进程下已打满一个核以上） |
| 每请求 SQL / DB 耗时 | 2.66 条 / 11.75 ms |
| RSS | 639.3 MB |

顺序执行时该端点 p50 8.78 ms；8 并发时 p50 升到 118 ms，说明当前实现是**单进程串行化**瓶颈（SQLite + 单 event loop），吞吐上限约 69 req/s。真实扩容需要多实例 + 共享 DB。

### 4.5 服务端内部分解（StageTimer，源自仓库自带日志）

`baselines/perf/stage-summary.json`（整进程生命周期，含启动期迁移与 1 万行数据灌入，5252 次 `execAndParse`）：

| 指标 | p50 | p90 | p95 | p99 |
| --- | --- | --- | --- | --- |
| total | 5.8 | 107.6 | 115.5 | 124.0 |
| dbQuery | 4.3 | 106.0 | 114.2 | 123.0 |

按返回行数分桶（p50）：1 行 2.5 ms / 2–25 行 6.2 ms / 26–100 行 9.6 ms / 101–500 行 58.1 ms / >500 行 71.3 ms。

各阶段累计耗时（ms，全生命周期）：`dbQuery 152,504`、`date 9,874`、`user 413`、`build 318`、`substituteIds 112`、`attachment 1.8`、`json 1.1`、`lookupSetup 1.5`。
结论：**耗时压倒性地在 DB**（dbQuery 占 total 的 74% @p50、98% @p90、≈94% 累计）；应用层后处理中唯一可见的是日期转换（约 6%，主要来自大数据量/导出行），附件、JSON、ID 替换在常规页大小下可忽略。

### 4.6 剖析设施命中情况

- 主测量（默认阈值 `NC_PERF_SLOW_REQUEST_MS=2000`、`NC_PERF_SLOW_QUERY_MS=200`、`NC_PERF_QUERIES_PER_REQUEST=100`）：**0 条** slow-request / slow-query / query-count / event-loop-lag / heap-high 告警，说明在这些阈值下核心路径无异常。
- 设施自检（把阈值收紧到 5 ms / 50 ms / 1 条）后立即捕获到样例，证明告警链路可用：
  `WARN [Perf] slow-query 304ms - "select count(id) as count from nc_bases_v2 where deleted = ? and is_meta = ? limit ?"`（启动期；`baselines/perf/backend-tripwire.log`）
- `NC_PROFILE_OP`（按 internal op 抓 CPU profile）**未能使用**：它只对 `/api/v2/internal/{workspaceId}/{baseId}?operation=<op>` 生效，CE 构建下 `dataList` 等数据 op 未注册（请求返回 `{"msg":"Operation"}`），无法触发抓取。已改为 CPU 采样（`/proc`）+ StageTimer 分解作为替代，见 §7。

## 5. 复现步骤

前置：Node 24.22.1 + pnpm ≥10.16（`source scripts/baseline/env.sh`），已完成 `pnpm bootstrap`。

```bash
# 1) 干净的元数据库（可选，重建数据集前）
rm -f packages/nocodb/noco.db*

# 2) 带剖析环境启动后端（日志与探针数据写入 baselines/perf/）
bash scripts/baseline/start_backend.sh

# 3) 数据集（默认 1 万行；NC_BASELINE_ROWS 可调）
node scripts/baseline/00_seed.mjs

# 4) 契约：OpenAPI + 黄金样本
node scripts/baseline/01_openapi.mjs
node scripts/baseline/02_golden.mjs

# 5) SDK 检查（类型检查 + jest + eslint）
bash scripts/baseline/04_sdk_checks.sh

# 6) 性能（NC_BENCH_ITERS / NC_BENCH_CONCURRENCY 可调）
node scripts/baseline/03_bench.mjs
node scripts/baseline/05_perf_log_summary.mjs

# 或一键：bash scripts/baseline/run_all.sh all
```

脚本清单（均可独立执行）：

| 文件 | 作用 |
| --- | --- |
| [env.sh](file:///workspace/nocodb-ztx4rpcg/scripts/baseline/env.sh) | 固定 Node/pnpm、输出目录、探针文件路径 |
| [start_backend.sh](file:///workspace/nocodb-ztx4rpcg/scripts/baseline/start_backend.sh) | 以 `ENABLE_PROFILER=perf-tripwires`、`NC_PERF_LOG=true`、`NC_PROBE=1` 启动后端 |
| [knex-probe.cjs](file:///workspace/nocodb-ztx4rpcg/scripts/baseline/knex-probe.cjs) | `--require` 预加载的 SQL 计数探针（knex 级 + sqlite3 驱动级） |
| [00_seed.mjs](file:///workspace/nocodb-ztx4rpcg/scripts/baseline/00_seed.mjs) | 确定性数据集 + 视图/过滤/排序 |
| [01_openapi.mjs](file:///workspace/nocodb-ztx4rpcg/scripts/baseline/01_openapi.mjs) | 导出 v1/v2/v3 动态规格 + 静态模板哈希 |
| [02_golden.mjs](file:///workspace/nocodb-ztx4rpcg/scripts/baseline/02_golden.mjs) | 42 个黄金响应样本 |
| [03_bench.mjs](file:///workspace/nocodb-ztx4rpcg/scripts/baseline/03_bench.mjs) | 端点级 p50/p95/p99、SQL、CPU、RSS、并发 |
| [04_sdk_checks.sh](file:///workspace/nocodb-ztx4rpcg/scripts/baseline/04_sdk_checks.sh) | SDK 类型检查 / jest / eslint 汇总 |
| [05_perf_log_summary.mjs](file:///workspace/nocodb-ztx4rpcg/scripts/baseline/05_perf_log_summary.mjs) | 解析 StageTimer 与 tripwire 日志 |
| [run_all.sh](file:///workspace/nocodb-ztx4rpcg/scripts/baseline/run_all.sh) | 串联以上步骤 |

产物目录：`baselines/`（`contract/`、`perf/`、`state.json`、`dataset.json`）。

## 6. 关键产物索引

| 内容 | 路径 |
| --- | --- |
| OpenAPI 清单 | [baselines/contract/openapi-manifest.json](file:///workspace/nocodb-ztx4rpcg/baselines/contract/openapi-manifest.json) |
| OpenAPI 文件 | `baselines/contract/openapi/openapi-v{1,2,3}.json`、`static-swagger*.json` |
| 黄金样本索引 | [baselines/contract/golden-index.json](file:///workspace/nocodb-ztx4rpcg/baselines/contract/golden-index.json) |
| 黄金样本（42 个） | `baselines/contract/golden/*.json`（含 `export-csv-download.json`、`v1-data-csv.txt`） |
| SDK 检查 | [baselines/contract/sdk-checks.json](file:///workspace/nocodb-ztx4rpcg/baselines/contract/sdk-checks.json) |
| 性能指标 | [baselines/perf/metrics.json](file:///workspace/nocodb-ztx4rpcg/baselines/perf/metrics.json) |
| 服务端内部分解 | [baselines/perf/stage-summary.json](file:///workspace/nocodb-ztx4rpcg/baselines/perf/stage-summary.json) |
| 后端日志（主测量） | `baselines/perf/backend.log` |
| 后端日志（告警自检） | `baselines/perf/backend-tripwire.log` |
| 数据集状态 | [baselines/dataset.json](file:///workspace/nocodb-ztx4rpcg/baselines/dataset.json)、`baselines/state.json` |

## 7. 局限与未覆盖项（如实说明）

1. **前端未构建**：`/dashboard` 返回 404。契约与性能基线只依赖 REST API，故未执行 `nc-gui` 构建（耗时长且与本任务目标无关）。若需 UI 级基线与 E2E，需额外 `pnpm --filter=nc-gui build` 并经 `nc-lib-gui` 打包。
2. **仅 SQLite**：环境无 PostgreSQL/MySQL 服务，未覆盖三方方言差异（`query-guard` 的 PG 专用 `statement_timeout`、pg-only 反射等路径完全未执行）。
3. **无关联字段（LTAR）**：本构建下通过 REST 创建 belongs-to 链接列后，列标题被命名为关联表名、关联值读回为 `0`，无法稳定构造关联数据，因此 N+1 / 关联展开路径未纳入基线（数据集 `customers` 与 `orders` 逻辑关联通过 `CustomerEmail` 文本表达）。
4. **`NC_PROFILE_OP` 未生效**：CE 下 internal data op 未注册（见 §4.6），改用 StageTimer + `/proc` 采样；未产出 `.cpuprofile`。
5. **`perf-tripwires` 的 `queries=N` 在 SQLite 下可能恒为 0**：knex 实例克隆导致监听器失联（见 §4.2）；本报告的 SQL 计数来自 sqlite3 驱动级探针。
6. **样本量与噪声**：p99 基于 n=60（写路径 n=10–20），尾部估计置信度有限；导出端点 n=6。建议回归门禁用 p50/p95，p99 仅作趋势参考。
7. **dev 模式开销**：rspack dev + inline sourcemap + 类型检查进程与后端同机，绝对延迟会高于生产构建；横向比较时请保持同环境。
8. **进程不稳定**：环境出现过若干次后台进程被回收（sandbox 重启），已重跑；主测量结果 `metrics.json` 为一次完整运行产物，告警自检日志跨多次重启（进程号不同，属正常）。
9. **ESLint 既有失败**（60 个错误）未修复，属仓库现状，不应作为本次改造的回归信号。

## 8. 后续建议（供架构师决策）

1. **契约门禁**：把 `openapi-manifest.json` 的 `sha256` 与 `golden-index.json` 的 status/关键字段纳入 CI diff；动态规格变化即视为契约变更，必须同步 `packages/nocodb-sdk`。
2. **性能门禁**：以本报告 p50/p95 为基线，分别对「v2 list limit=25」「view query」「v1 bulk insert 100」设 20% 回退阈值；探针脚本可直接复用。
3. **并发瓶颈**：单进程 69 rps / 8 并发即打满 CPU，扩容方案应优先考虑多 worker + 共享 Postgres，而非继续优化单条 SQL。
4. **上游反馈**：knex 实例克隆使 tripwire 查询计数在 SQLite 下失效，建议在 `instrumentKnex` 之外补 driver 级计数。
