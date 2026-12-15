# NocoDB 商业版能力补齐：范围与合规基线

> 文档版本：v0.1（Draft for review）  
> 日期：2026-12-15  
> 代码快照：`liangminhua/nocodb` @ `3ef305b`（develop）  
> 范围：方向一“商业版等价能力”的 P0/P1/P2 范围、许可与清洁室基线  
> 非范围：业务代码修改、Cloud SaaS 计费/席位/积分运营、部署与发布链路改造

---

## 0. 文档目的与使用方式

本文档用于把“实现所有商业版功能”收敛为**可验收、可排序、可回滚**的范围基线，并给出许可与清洁室的前置条件。它不是功能设计文档，也不是排期承诺；它解决三个问题：

1. **做什么**：哪些能力进入 P0/P1/P2，哪些明确不做。
2. **先后关系**：哪些能力必须等权限引擎就绪，哪些可以并行。
3. **合规边界**：SUL 下哪些行为允许，哪些必须取得商业许可，如何做独立实现。

使用方式：

- 产品/架构用第 3 节做范围评审；
- 法务用第 5 节做许可与清洁室评审；
- 后端/前端用第 3、4 节拆分任务；
- QA 用第 6 节建立验收基线；
- 任何范围变更必须更新本文档并重新走决策门禁（第 7 节）。

---

## 1. 执行摘要

- 当前仓库是 **open-core 外壳**：CE 构建把 `isEE`、`isOnPrem`、`isCloud` 编译为 `false`，商业版通过 `src/ee`、`src/ee-cloud`、`src/ee-on-prem` 覆盖层构建；EE 实现不在本仓库。
- `PlanFeatureTypes` 共 **132 个特性常量**，`PlanAddonTypes` 共 **8 个附加项**；OpenAPI v1/v2/v3 共 **367 个 path**，其中 v3 有 **57 个 path**，已定义 permissions、scripts、dashboards、workflows、teams、docs 等部分 EE 端点。
- CE 仓库里能看到大量**接缝**：模型、迁移、ACL、查询钩子、SDK 类型、前端门控；但核心逻辑多为空实现或 fail-open（尤其是 `Permission.isAllowed()` 直接返回 `true`）。
- **P0 建议范围**：认证/会话基础、SSO、SCIM、MFA、Teams、统一权限引擎、表/字段权限与私有 Base、RLS、工作区审计、License/edition core、手工快照/恢复。
- **P1 建议范围**：定时快照、外部同步、MSSQL/Oracle、全局搜索、回收站/保留、扩展、企业 Vault/每用户凭据、迁移导出、视图/字段/表单增强、评论增强、API/Webhook 增强。
- **P2 建议范围**：Docs、Dashboards、Interfaces、Apps/App Factory、White-label/Custom URL、Workflows、Scripts、Agents、AI 列/聊天、Skills 治理、实时协同、环境/沙箱与 Compute Lite。
- **明确不做**：Cloud 计费/套餐/席位/积分/用量计量、多租户开通与托管计算控制面，除非业务明确要运营 SaaS。
- **关键路径**：`IAM-04 Teams → IAM-05 权限引擎 → IAM-06 表/字段权限与私有 Base → IAM-07 RLS`。SSO/SCIM/MFA 可与权限引擎并行，但 SCIM 组同步依赖 Teams。
- **合规前置**：SUL 允许内部业务使用/修改，但商业分发、托管服务、转售需要 NocoDB 商业许可；EE 等价能力必须独立实现，不能复制 EE 代码或产物。

---

## 2. 输入、方法与状态定义

### 2.1 输入

| 输入 | 用途 | 位置 |
|---|---|---|
| `PlanFeatureTypes` / `PlanLimitTypes` / `PlanAddonTypes` | 商业版能力与附加项枚举 | [payment/index.ts](file:///workspace/nocodb-tnr0qp7a/packages/nocodb-sdk/src/lib/payment/index.ts#L1-L245) |
| `swagger-v3.json` | v3 契约与 EE 端点线索 | [swagger-v3.json](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/schema/swagger-v3.json) |
| `swagger.json` / `swagger-v2.json` | v1/v2 存量契约 | [swagger.json](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/schema/swagger.json)、[swagger-v2.json](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/schema/swagger-v2.json) |
| CE 桩与门控 | 判断 CE 现状 | [useEeConfig.ts](file:///workspace/nocodb-tnr0qp7a/packages/nc-gui/composables/useEeConfig.ts#L1-L811)、[Permission.ts](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/models/Permission.ts#L41-L53)、[documents.service.ts](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/services/documents.service.ts#L1-L71) |
| CE 迁移 | 判断 schema 是否已具备 | `packages/nocodb/src/meta/migrations/v0`、`v2` |
| 构建/版本常量 | 判断 CE/EE 机制 | [constants.ts](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/utils/constants.ts#L1-L4)、[Noco.ts](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/Noco.ts#L161-L170)、[app.module.ts](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/app.module.ts#L31-L66) |

### 2.2 CE 状态定义

| 状态 | 含义 | 处理原则 |
|---|---|---|
| **已有** | CE 已可用，行为基本完整 | 只做兼容性验证，不重复实现 |
| **部分** | CE 基础可用，EE 增强/边界缺失 | 优先补差异，不重写基础 |
| **桩** | 模型/接口/迁移/UI 门控存在，核心逻辑为空或 fail-open | 按“独立实现”处理，禁止直接改常量“解锁” |
| **缺失** | 无实现，仅有枚举/文档/迁移线索 | 从契约与数据模型开始设计 |

### 2.3 优先级定义

| 优先级 | 定义 | 进入条件 |
|---|---|---|
| **P0** | 企业采购与合规的硬门槛，或数据安全/完整性底线 | 法务确认 SUL 边界；有明确验收标准 |
| **P1** | 规模化、数据平台与日常生产力的关键能力 | P0 权限/审计基础稳定；契约测试就绪 |
| **P2** | 差异化与高不确定性能力（内容、自动化、AI、应用） | P0/P1 稳定；有明确商业价值与退出机制 |
| **Out** | 不建议复刻的 Cloud SaaS 运营能力 | 除非业务明确转型为 SaaS 运营 |

### 2.4 目标客户场景代码

| 代码 | 场景 |
|---|---|
| **S1** | 中大型企业自托管：安全评审、SSO/SCIM、审计、备份、合规 |
| **S2** | 多部门/多租户数据隔离：Teams、表/字段权限、RLS、私有 Base |
| **S3** | 外部协作/客户门户：受限分享、表单、字段级可见性、审计 |
| **S4** | 数据团队/外部数据库：同步、MSSQL/Oracle、全局搜索、迁移 |
| **S5** | 业务运营/公民开发：视图、字段、表单、评论、仪表盘、文档 |
| **S6** | OEM/白标/行业方案商：品牌、自定义 URL、分发许可、应用打包 |
| **S7** | AI/自动化重度用户：Workflows、Scripts、Agents、AI 列/聊天 |

---

## 3. 范围矩阵

> 说明：每个 `FEATURE_*` 常量都在本节某一行的“Feature/Addon”列中出现；附录 A 给出 132/132 的覆盖检查。  
> `PE-GATE`：**是** = 必须等 `IAM-05 权限引擎` 就绪后才能启动；**部分** = 可先做只读/局部实现，但生产门控必须等权限引擎；**否** = 不依赖权限引擎。

### 3.1 P0：企业核心与数据底线

| ID | 能力项 | Feature / Addon | v3 契约 | CE 现状 | 目标场景 | 验收标准 | 依赖 | PE-GATE |
|---|---|---|---|---|---|---|---|---|
| **IAM-00** | 认证与会话基础（本地/OAuth/JWT/API Token/移动 PKCE/refresh/设备会话） | 无直接 FEATURE；SSO/MFA/SCIM 的底座 | `/api/v3/meta/tokens`、`/api/v2/auth/mobile/code` | **部分**：本地、Google、JWT、API Token、refresh token、mobile PKCE 已有 | S1/S2/S3 | 登录/刷新/登出/设备会话/移动 PKCE 全通过；token 撤销即时生效；无 cookie-only 依赖；登录事件可审计 | 无 | 否 |
| **IAM-01** | SSO：SAML 2.0 / OIDC / 多客户端 / 域名路由 / JIT / 角色映射 | `FEATURE_SSO` | 需新增或对齐 EE API；SDK 已有 SSO ACL/telemetry | **缺失**：仅 Google OAuth；无 SAML/OIDC strategy | S1/S2 | Keycloak、Okta、Azure AD 的 OIDC 与 SAML 均通过；JIT 创建/更新用户；角色映射正确；可禁用本地密码；SSO 登录可审计 | IAM-00 | 否 |
| **IAM-02** | SCIM 2.0：用户/组同步、Token、分页、冲突、停用 | `FEATURE_SCIM`、`ADDON_SCIM` | 需新增或对齐 EE API | **桩**：迁移/globals/ACL 枚举在，无 controller/service | S1/S2 | Okta/Azure AD 完成用户与组的新建、更新、停用、删除；组同步到 Teams；分页/过滤/幂等/Token 轮换通过；失败可重试 | IAM-00、IAM-04 | 否 |
| **IAM-03** | MFA/2FA：TOTP、备份码、强制 2FA、恢复 | `FEATURE_MFA`、`FEATURE_FORCE_2FA` | 需新增 | **缺失**：仅 ACL 条目 | S1 | TOTP 注册/验证/禁用；备份码一次性；组织/工作区可强制；恢复流程可审计；API Token/OAuth 不能绕过 MFA 策略 | IAM-00 | 否 |
| **IAM-04** | Teams/层级/团队授权 | `FEATURE_TEAM_MANAGEMENT`、`FEATURE_TEAM_HIERARCHY` | `/api/v3/meta/workspaces/{workspaceId}/teams` 及 members | **缺失**：仅 `nc_teams` 等迁移，无 Team 模型/service | S2 | Team CRUD、成员增删、层级、团队共享 Base；与 SCIM 组映射；删除/停用无孤儿授权 | IAM-00 | 否 |
| **IAM-05** | 统一权限引擎：主体/资源/动作、默认拒绝、解释、缓存失效 | 无直接 FEATURE；支撑 IAM-06/07/10 | `/api/v3/meta/bases/{baseId}/permissions`（策略 CRUD） | **桩**：`Permission.isAllowed()` 返回 `true`，`Permission.list()` 返回 `[]` | S1/S2/S3 | 单一授权决策入口；主体=用户/Team/Agent；资源=Org/Workspace/Base/Table/Field/Record；动作=读/写/删/导出/分享/执行；默认拒绝；可解释；权限变更缓存即时失效；无 fail-open | IAM-04 | 否（基础） |
| **IAM-06** | 表/字段权限、私有 Base | `FEATURE_TABLE_AND_FIELD_PERMISSIONS`、`FEATURE_TABLE_VISIBILITY`、`FEATURE_FIELD_VISIBILITY`、`FEATURE_PRIVATE_BASES` | v3 permissions + 现有 meta/data API | **桩**：`Permission` 空实现；前端权限组件为 CE stub | S1/S2/S3 | 角色×表×字段×动作矩阵通过；直接 ID 访问、导出、Webhook、API Token、MCP、公开分享均不能绕过；字段级掩码/隐藏生效；私有 Base 仅授权成员可见 | IAM-05 | **是** |
| **IAM-07** | RLS：策略 CRUD + 查询注入 | `FEATURE_RLS` | 需新增或对齐 EE API；`filters.fk_rls_policy_id` 已存在 | **桩**：查询钩子已遍布 `BaseModelSqlv2`，`resolveRlsConditions()` 返回 `[]`；RLS UI 为 stub | S2/S3 | 策略覆盖 list/count/readByPk/findOne/update/delete/aggregate/export/link/rollup/lookup/公开分享；策略冲突可解释；绕过测试通过；查询计划可接受 | IAM-05 | **是** |
| **IAM-08** | 工作区审计：不可篡改、保留、导出、检索 | `FEATURE_AUDIT_WORKSPACE` | 需新增 | **部分**：记录级审计可用；工作区审计缺失 | S1 | 记录 actor/action/resource/before/after/IP/时间；不可篡改或可验证；保留期可配置；可导出；访问受权限控制；关键操作全覆盖 | IAM-00、事件总线 | 部分 |
| **IAM-09** | License/edition core：离线/在线校验、特性/限额门控、宽限期 | `FEATURE_EE_CORE` | `/api/v1/license`、`/api/v1/license/status` | **桩**：`org-license.service` 仅存储/回显 key | 所有付费 on-prem | License 签名/绑定/过期校验；特性与限额按 plan/add-on 生效；宽限期；校验失败不 fail-open；可审计；无网络可离线校验 | 权益模型、加密 | 否 |
| **DATA-00** | 手工快照/恢复（元数据+数据一致性） | 无直接 FEATURE；`FEATURE_SCHEDULED_SNAPSHOTS` 为 P1 | 需新增 | **缺失**：无 snapshot service/controller；仅有调度类型/迁移线索 | S1 | 手工创建/列表/下载/恢复；元数据与数据一致；恢复到新 Base 或原 Base；恢复前校验；恢复动作审计；失败可回滚 | 任务队列、存储、元数据复制 | 部分 |

**P0 退出标准**：上述 11 项全部达到验收标准；权限矩阵与安全绕过测试通过；SSO/SCIM/MFA 与至少一个 IdP 完成联调；手工快照恢复演练通过；法务书面确认 SUL 边界。

### 3.2 P1：数据平台与生产力

| ID | 能力项 | Feature / Addon | v3 契约 | CE 现状 | 目标场景 | 验收标准 | 依赖 | PE-GATE |
|---|---|---|---|---|---|---|---|---|
| **IAM-10** | API 成员/Token 细粒度管理 | `FEATURE_API_MEMBER_MANAGEMENT` | `/api/v3/meta/tokens`、`/api/v3/meta/tokens/{tokenId}` | **部分**：API Token 基础在，细粒度成员管理缺 | S1/S2 | Token scope/资源/IP/过期/轮换；成员级授权；泄露可快速撤销；审计 | IAM-05 | **是** |
| **DATA-01** | 定时快照/保留策略 | `FEATURE_SCHEDULED_SNAPSHOTS`、`ADDON_SCHEDULED_SNAPSHOTS` | 需新增 | **缺失**：只有 schema/调度类型 | S1 | 日/周/月/Cron；时区正确；保留数量/天数；失败告警；与手工快照同一恢复路径 | DATA-00 | 部分 |
| **DATA-02** | 外部表同步：连接器、映射、触发、冲突 | `FEATURE_SYNC`、`FEATURE_TABLE_SYNC`、`FEATURE_TABLE_SYNC_AUTO`、`FEATURE_CUSTOM_SYNC`、`FEATURE_SYNC_15_MIN` | v1/v2 sync routes；v3 需补 | **部分**：`SyncSource` CRUD 在，执行/触发/映射缺失 | S4 | 全量/增量同步；字段映射；主键/冲突策略；断点续跑；失败重试与可见日志；15 分钟粒度 | 任务队列、连接器、IAM-05 | 部分 |
| **DATA-03** | MSSQL 数据源 | `FEATURE_MSSQL`、`ADDON_MSSQL` | 无 | **缺失**：`SqlClientFactory` 仅 mysql/pg/sqlite（含 TiDB/Vitess/Yugabyte） | S4 | 连接/schema 反射/CRUD/类型映射/分页/聚合/迁移/备份恢复在 SQL Server 2022 通过；与 PG/MySQL 行为一致 | 方言层、类型映射 | 否 |
| **DATA-04** | Oracle 数据源 | `FEATURE_ORACLE`、`ADDON_ORACLE` | 无 | **缺失** | S4 | 同 DATA-03，Oracle 19c/21c 通过；大对象/日期/数值类型正确 | 方言层、类型映射 | 否 |
| **DATA-05** | 全局搜索/索引 | `FEATURE_GLOBAL_SEARCH` | 无 | **桩**：`SearchIndexService` 抛 `featureNotSupported`；CE 全表扫描兜底 | S4/S5 | 索引构建/增量/删除；跨字段/跨表/跨 Base 搜索；结果按权限过滤；延迟与召回达标；重建可运维 | 索引管线、任务队列、IAM-05 | **是** |
| **DATA-06** | 回收站/保留/配额 | `FEATURE_TRASH_SETTINGS` | 无 | **部分**：软删除存在；设置/保留门控 | S1/S5 | 保留期可配置；到期清理；恢复/永久删除；配额提示；审计；不误删关联数据 | 软删除、清理任务 | 部分 |
| **DATA-07** | 扩展/市场 | `FEATURE_EXTENSIONS` | `/api/v2/extensions/...` | **部分**：extensions controller/service 5 个端点 | S5 | 安装/启用/禁用/升级；沙箱隔离；权限与配额；失败回滚；来源校验 | 沙箱、存储、IAM-05 | **是** |
| **DATA-08** | 企业 Vault / 每用户凭据 | `FEATURE_ENTERPRISE_VAULTS`、`ADDON_ENTERPRISE_VAULTS`、`FEATURE_PER_USER_CREDENTIALS` | 无 | **部分/桩**：集成 CRUD 在；per-user 门控；`nc-secret-mgr` 存在 | S1/S4 | AWS Secrets Manager/HashiCorp Vault 等接入；凭据加密/轮换/审计；每用户 OAuth 连接；无明文回显 | 密钥管理、加密、IAM-05 | **是** |
| **DATA-09** | Base 迁移/导出 | `FEATURE_MIGRATE_BASE_EXPORT` | 无 | **部分**：export/import jobs 存在；迁移服务部分 | S6 | Base 导出/导入到另一实例；元数据/数据/附件/权限可迁移；版本兼容；失败可回滚 | import/export、存储 | 部分 |
| **VIEW-01** | Map 视图 | `FEATURE_MAP_VIEW` | 无 | **桩**：`Map.vue` 为 3 行 `NcSpanHidden` | S5 | 地理字段/地图 provider/聚合/筛选/分享；10 万点渲染可交互；移动端可降级为列表 | 视图模型、地图 provider | 否 |
| **VIEW-02** | List 视图 | `FEATURE_LIST_VIEW` | 无 | **桩**：`list/index.vue` 为 3 行 | S5 | 列表渲染/分组/排序/筛选/字段显示/分享；大数据虚拟滚动 | 视图模型 | 否 |
| **VIEW-03** | Timeline / Gantt / 日期依赖 | `FEATURE_TIMELINE_VIEW`、`FEATURE_GANTT_VIEW`、`FEATURE_DATE_DEPENDENCY` | 无 | **桩**：`timeline/index.vue`、`gantt/index.vue` 为 3 行；`DateDependency` 空实现 | S5 | 时间轴/甘特渲染；依赖关系 CRUD；冲突/循环检测；拖拽调整；导出/分享 | 视图模型、日期/依赖模型 | 部分 |
| **VIEW-04** | Calendar Range | `FEATURE_CALENDAR_RANGE` | 无 | **部分/桩**：模型在，UI 门控 | S5 | 自定义日历范围；与 Calendar 视图一致；时区/跨日事件正确 | 视图模型 | 否 |
| **VIEW-05** | View/Base Sections | `FEATURE_VIEW_SECTIONS`、`FEATURE_BASE_SECTIONS` | 无 | **部分/桩**：模型在，UI 门控 | S5 | 分区 CRUD/排序/可见性；不影响现有视图；权限继承 | 视图/模型 | 否 |
| **VIEW-06** | 个人视图 | `FEATURE_PERSONAL_VIEWS` | 无 | **桩** | S5 | 个人视图创建/复制/分享；与协作视图隔离；权限正确 | 视图、IAM-05 | 部分 |
| **VIEW-07** | 筛选/排序切换、固定筛选 | `FEATURE_TOGGLE_FILTER`、`FEATURE_TOGGLE_GROUPBY`、`FEATURE_TOGGLE_SORT`、`FEATURE_PINNED_FILTER` | 无 | **部分**：基础筛选/排序在，增强门控 | S5 | 工具栏开关/固定筛选/分组排序开关；状态持久化；分享后一致 | 视图 | 否 |
| **VIEW-08** | 行/单元格/进度颜色、颜色字段 | `FEATURE_ROW_COLOUR`、`FEATURE_CELL_COLOUR`、`FEATURE_PERCENT_PROGRESS_COLOR`、`FEATURE_COLOUR_FIELD` | 无 | **部分**：行颜色 service 在，单元格/进度/颜色字段门控 | S5 | 条件颜色/单元格颜色/进度色/颜色字段；性能不影响大表；导出保留 | 视图/字段 | 否 |
| **VIEW-09** | 按钮/卡片字段头可见性 | `FEATURE_BUTTON_VISIBILITY`、`FEATURE_CARD_FIELD_HEADER_VISIBILITY` | 无 | **桩** | S5 | 按角色/条件显示按钮与卡片头；与权限引擎一致 | 视图、IAM-05 | 部分 |
| **VIEW-10** | Unique / UUID / AutoNumber 字段 | `FEATURE_UNIQUE`、`FEATURE_UUID_FIELD`、`FEATURE_AUTONUMBER_FIELD` | 无 | **部分/桩**：字段类型门控 | S5 | 唯一约束/生成规则/并发安全；迁移/复制/导入行为正确；冲突可解释 | 字段系统、迁移 | 否 |
| **VIEW-11** | 分组聚合、LTAR/Lookup/Rollup 限制与排序 | `FEATURE_GROUP_BY_AGGREGATIONS`、`FEATURE_LTAR_LIMIT_SELECTION_BY_FILTER`、`FEATURE_LOOKUP_LIMIT_RECORDS_BY_FILTER`、`FEATURE_ROLLUP_LIMIT_RECORDS_BY_FILTER`、`FEATURE_LOOKUP_SORT_LIMIT` | 无 | **部分**：基础分组/关联在；限制/排序门控 | S4/S5 | 聚合正确；按过滤限制选择/记录；Lookup 排序+Limit；跨库一致；性能可接受 | 查询引擎、字段 | 部分 |
| **VIEW-12** | 记录模板 / 书签 | `FEATURE_RECORD_TEMPLATES`、`FEATURE_BOOKMARKS` | 无 | **桩**：`Bookmark`、`RecordTemplates` 空实现 | S5 | 模板 CRUD/应用；书签分组/排序/移动；权限正确 | 模型/UI | 否 |
| **VIEW-13** | 跨 Base/工作区复制表、复制视图设置 | `FEATURE_DUPLICATE_TABLE_TO_OTHER_BASE`、`FEATURE_DUPLICATE_TABLE_TO_OTHER_WS`、`FEATURE_COPY_VIEW_SETTING_FROM_OTHER` | 无 | **桩** | S5 | 跨 Base/WS 复制；依赖/关联/权限/附件处理；失败回滚；审计 | 任务、元数据复制 | 部分 |
| **VIEW-14** | Current User 过滤 | `FEATURE_CURRENT_USER_FILTER` | 无 | **部分**：过滤基础在，用户上下文门控 | S3/S5 | 按当前用户/角色过滤；分享/API/表单一致；无越权泄露 | IAM-05、过滤 | **是** |
| **FORM-01** | 表单增强：URL 跳转/Logo/提交文案/定时/条件字段/校验/网格布局/要求登录 | `FEATURE_FORM_URL_REDIRECTION`、`FEATURE_FORM_CUSTOM_LOGO`、`FEATURE_FORM_CUSTOM_SUBMIT_LABEL`、`FEATURE_FORM_SCHEDULING`、`FEATURE_FORM_FIELD_ON_CONDITION`、`FEATURE_FORM_FIELD_VALIDATION`、`FEATURE_FORM_GRID_LAYOUT`、`FEATURE_FORM_REQUIRE_SIGNIN` | 无 | **部分**：基础表单可用；增强门控 | S3/S5 | 增强项逐项通过；公开/登录表单一致；移动端可用；提交后可跳转；校验错误可读 | 表单模型、IAM-05 | 部分 |
| **COLLAB-01** | 评论增强：@mention/Resolve/附件/讨论模式/通知/API | `FEATURE_AT_MENTION`、`FEATURE_COMMENT_RESOLVE`、`FEATURE_COMMENT_ATTACHMENTS`、`FEATURE_DISCUSSION_MODE`、`FEATURE_USER_FIELD_NOTIFY`、`FEATURE_API_COMMENT_V3` | `/api/v3/meta/bases/{baseId}/comments`、`/comments/{commentId}/resolve` | **部分**：基础评论在；增强门控 | S1/S5 | @mention 通知；Resolve/ reopen；附件安全；讨论模式；用户字段通知；API v3 一致 | 评论、通知、Socket | 部分 |
| **AUTO-03** | Webhook 增强：自定义 payload/评论触发/过滤/日志 | `FEATURE_WEBHOOK_CUSTOM_PAYLOAD`、`FEATURE_API_WEBHOOK_V3`、`FEATURE_MCP_WEBHOOK` | `/api/v3/meta/bases/{baseId}/hooks` | **部分**：Webhook 基础在；自定义 payload 门控 | S5 | 自定义模板/条件/签名/重试/日志；评论触发；失败可见；不阻塞写入 | Hooks、任务队列 | 部分 |
| **AUTO-04** | v3 View API | `FEATURE_API_VIEW_V3` | `/api/v3/meta/bases/{baseId}/views/{viewId}` 等 | **部分**：v3 view 基础在；计划门控 | S4 | v3 视图 CRUD/筛选/排序/字段；与 v1/v2 行为一致；SDK 类型同步 | v3 API | 部分 |

**P1 退出标准**：数据平台能力在目标数据库/连接器上通过一致性测试；视图/字段/表单增强达到目标客户对照表；评论/Webhook/API 增强不破坏 v1/v2 契约；所有权限相关项通过绕过测试。

### 3.3 P2：内容、自动化、AI 与应用

| ID | 能力项 | Feature / Addon | v3 契约 | CE 现状 | 目标场景 | 验收标准 | 依赖 | PE-GATE |
|---|---|---|---|---|---|---|---|---|
| **CONTENT-01** | Docs：创建/编辑/嵌套/行内评论/PDF/公开分享/权限/版本 | `FEATURE_DOCS`、`FEATURE_DOCS_APIS`、`FEATURE_DOCS_INLINE_COMMENTS`、`FEATURE_DOCS_EXPORT_PDF`、`FEATURE_DOCS_PUBLIC_SHARE`、`FEATURE_DOCUMENT_PERMISSIONS`、`FEATURE_DOC_AI` | `/api/v3/docs/{baseId}`、`/{docId}`、`/{docId}/reorder` | **缺失/桩**：`DocumentsService` 全空；v3 service 部分 | S5 | 创建/编辑/嵌套/排序；行内评论/Resolve；PDF 导出；公开分享；文档权限；版本历史；协同冲突可恢复 | 富文本编辑器、存储、任务、IAM-05 | **是** |
| **CONTENT-02** | Dashboards：Base 仪表盘/Widget/数据/分享 | 无直接 FEATURE；`FEATURE_API_DASHBOARD_V3`、`LIMIT_DASHBOARD_PER_WORKSPACE` | `/api/v3/meta/bases/{baseId}/dashboards` 及 widgets/data | **缺失/桩**：`Dashboard` 模型空实现；v3 端点已定义 | S5 | 仪表盘 CRUD；Widget 类型/布局/数据；分享/权限；刷新/缓存；导出 | 查询/聚合、权限、UI | **是** |
| **CONTENT-03** | Interfaces：页面/Widget/访问控制/草稿/预览 | `FEATURE_INTERFACES`、`FEATURE_INTERFACE_TABLE_MULTI_VIZ`、`FEATURE_INTERFACE_METRIC_COLOR_CONDITIONS`、`FEATURE_INTERFACE_PIVOT_WIDGET`、`FEATURE_INTERFACE_VIEW_WIDGET`、`FEATURE_INTERFACE_IFRAME_WIDGET`、`FEATURE_INTERFACE_USER_FILTERS`、`FEATURE_INTERFACE_TOOLBAR_TOGGLES`、`FEATURE_INTERFACE_DRAFTS`、`FEATURE_INTERFACE_PREVIEW_AS`、`FEATURE_INTERFACE_ACCESS_CONTROL`、`FEATURE_INTERFACE_RECORD_REVIEW`、`FEATURE_INTERFACE_OVERVIEW`、`FEATURE_INTERFACE_PAGE_ACCESS_CONTROL`、`FEATURE_INTERFACE_BUTTON_VISIBILITY` | 需新增或对齐 EE API | **缺失/桩**：`Interface` 模型空实现；UI 少量 | S5/S6 | 页面/Widget/布局；多视图/透视/指标；用户过滤；草稿/预览；页面级访问控制；分享；权限绕过测试 | 数据/视图 API、布局引擎、IAM-05 | **是** |
| **CONTENT-04** | Apps / App Factory：发布应用、App API、Vanity URL、自定义域、源码仓库 | `FEATURE_APP`、`FEATURE_APP_PRIVATE_REPO`、`FEATURE_APP_EXTERNAL_DATA`、`FEATURE_APP_VANITY_URL`、`FEATURE_APP_CUSTOM_DOMAIN`、`FEATURE_APP_API`、`FEATURE_APP_FACTORY` | 需新增或对齐 EE API | **缺失/桩**：模型/迁移在，无实现 | S6/S7 | 应用构建/发布/回滚；App API/Token；Vanity URL/自定义域；私有仓库/外部数据；隔离与配额；审计 | 构建/部署、认证、存储、IAM-05 | **是** |
| **CONTENT-05** | White-label / Hide Branding / Custom URL / Workspace Logo | `FEATURE_WHITE_LABEL`、`ADDON_WHITE_LABEL`、`FEATURE_HIDE_BRANDING`、`FEATURE_CUSTOM_URL`、`FEATURE_WORKSPACE_CUSTOM_LOGO` | 无 | **桩**：branding/customUrl helper 为 CE stub | S6 | 实例级/工作区级品牌；Logo/名称/颜色/favicon；自定义 URL；邮件模板；不删除版权/许可声明 | 设置、资产、邮件、商标合规 | 否（但分发许可门禁） |
| **AUTO-01** | Workflows：触发器/节点/执行/重试/日志/邮件 | `FEATURE_WORKFLOWS`、`FEATURE_API_WORKFLOW_MANAGEMENT` | `/api/v3/meta/bases/{baseId}/workflows`、`/{workflowId}/execute`、`/executions` | **缺失/桩**：`Workflow` 模型全空；迁移/端点已定义 | S7 | 触发器/条件/动作/延迟/循环；重试/超时/取消；执行日志；权限；配额；失败可重放 | 任务队列、事件总线、IAM-05、集成 | **是** |
| **AUTO-02** | Scripts：沙箱 JS、触发器、配额 | `FEATURE_API_SCRIPT_MANAGEMENT`、`FEATURE_MCP_SCRIPT` | `/api/v3/meta/bases/{baseId}/scripts` 及 `/{scriptId}` | **缺失/桩**：`Script` 模型空实现 | S7 | 沙箱隔离；超时/内存/网络限制；触发器；日志；配额；权限；失败降级 | 沙箱运行时、任务、IAM-05 | **是** |
| **AUTO-05** | Base Variables | `FEATURE_BASE_VARIABLES` | 无 | **部分**：`BaseVariable` 模型较长，服务/门控待核 | S5/S7 | 变量 CRUD/作用域/引用；在公式/自动化/接口中可用；权限与审计 | 元数据、权限 | 部分 |
| **AI-01** | AI 集成（Provider/模型/凭据） | `FEATURE_AI_INTEGRATIONS` | `/api/v2/ai/...`（spec 有，CE controller 缺） | **部分/缺失**：依赖与类型在，controller 缺 | S7 | Provider 配置/测试/模型列表；凭据加密；额度/限流；审计；失败降级 | Provider、凭据、IAM-05 | **是** |
| **AI-02** | AI 列：Prompt/Button 字段 | `FEATURE_AI`、`FEATURE_AI_PROMPT_FIELD`、`FEATURE_AI_BUTTON_FIELD` | `/api/v2/ai/tables/{modelId}/rows/generate` 等 | **缺失**：字段/端点线索在，无实现 | S7 | Prompt/Button 字段；模型选择；流式/批处理；失败降级；成本/额度；数据不越权 | AI-01、权限 | **是** |
| **AI-03** | AI Chat / Doc AI | `FEATURE_AI_CHAT`、`FEATURE_DOC_AI` | `/api/v2/ai/...` | **缺失** | S7 | 会话/上下文/引用；权限过滤；流式；取消；审计；成本上限 | AI-01、权限、文档 | **是** |
| **AI-04** | Agents：自主 Agent、工具、Scope、MCP | `FEATURE_AGENTS` | 需新增或对齐 EE API | **桩**：`Agent` 模型空实现；v3 agents 线索 | S7 | Agent 定义/工具/触发器/Scope；MCP 工具；权限/审计/配额；失败隔离 | AI-01、MCP、权限、审计 | **是** |
| **AI-05** | Skills 治理（工作区/组织） | `FEATURE_SKILLS_GOVERNANCE`、`FEATURE_SKILLS_ORG` | 无 | **缺失** | S7 | 技能仓库/策略/清单/加载报告；组织级覆盖；权限；审计 | Agents、权限 | **是** |
| **COLLAB-02** | 实时协同编辑/Presence | `FEATURE_REALTIME_CO_EDITING` | 无 | **桩**：Presence/Co-editing 占位组件 | S5 | 记录/字段/单元格 Presence；冲突合并；断线重连；离线恢复；性能可接受 | Socket、Redis、CRDT/OT | 部分 |
| **DATA-10** | File mode（文件型内容/附件模式） | `FEATURE_FILE_MODE` | 无 | **部分/桩** | S5 | 文件模式启用/禁用；与附件/文档一致；权限；存储配额 | 存储、文档 | 部分 |
| **PLAT-01** | 环境/沙箱：Staging、自定义环境、分支与合并 | `FEATURE_SANDBOX`、`ADDON_SANDBOX`、`FEATURE_STAGING_ENVIRONMENT`、`FEATURE_CUSTOM_ENVIRONMENT` | `/api/v3/meta/workspaces/{workspaceId}/environments` 等 | **缺失/桩**：helpers 为 CE stub；迁移/端点线索 | S1/S4 | 环境创建/隔离/切换；分支/合并；元数据+数据 diff；回滚；权限；审计 | DATA-00、diff/merge、计算、IAM-05 | **是** |
| **PLAT-02** | Compute Lite | `FEATURE_COMPUTE_LITE`、`ADDON_COMPUTE_LITE` | 无 | **缺失** | S1/S4 | 计算实例注册/健康/隔离/配额；与沙箱联动；失败降级 | PLAT-01、基础设施 | **是** |

**P2 退出标准**：每个子系统有独立的安全/权限/配额/审计验收；不与 P0/P1 的权限模型冲突；有明确的商业价值验证与退出/降级机制。

### 3.4 必须等待权限引擎就绪的项

以下能力在 `IAM-05 权限引擎` 完成并通过绕过测试前，**不得进入生产实现**（可做只读原型或契约设计）：

- `IAM-06` 表/字段权限与私有 Base
- `IAM-07` RLS
- `IAM-10` API 成员/Token 细粒度管理
- `DATA-05` 全局搜索（结果必须按权限过滤）
- `DATA-07` 扩展（安装/运行需权限）
- `DATA-08` 企业 Vault/每用户凭据
- `VIEW-14` Current User 过滤
- `CONTENT-01` Docs
- `CONTENT-02` Dashboards
- `CONTENT-03` Interfaces
- `CONTENT-04` Apps/App Factory
- `AUTO-01` Workflows
- `AUTO-02` Scripts
- `AI-01` 至 `AI-05`（数据访问/工具调用必须受权限约束）
- `PLAT-01` 环境/沙箱
- `PLAT-02` Compute Lite

### 3.5 明确排除项（Out of scope）

| 能力 | 理由 |
|---|---|
| Cloud 计费、套餐、席位、积分、用量计量 | 属于 SaaS 运营控制面，不是自托管产品能力；复刻成本高且与业务模型绑定 |
| 多租户开通、托管计算编排、滥用治理控制面 | 需要独立控制面/运维体系；除非明确运营 SaaS |
| 商业版专有实现/资产 | 不允许复制；只能独立实现等价能力 |
| 以“改 `isEE`/`NC_CLOUD` 解锁”为手段 | CE 桩是 fail-open/空实现，会制造权限绕过与数据不一致 |

---

## 4. 依赖关系与实施顺序

### 4.1 关键路径

```text
IAM-00 认证/会话
  ├─ IAM-01 SSO
  ├─ IAM-03 MFA
  └─ IAM-04 Teams
        ├─ IAM-02 SCIM（组同步）
        └─ IAM-05 权限引擎
              ├─ IAM-06 表/字段权限 + 私有 Base
              ├─ IAM-07 RLS
              ├─ IAM-10 API 成员管理
              ├─ DATA-05 全局搜索
              ├─ DATA-07 扩展
              ├─ DATA-08 Vault/凭据
              ├─ CONTENT-01/02/03/04
              ├─ AUTO-01/02
              ├─ AI-01..05
              └─ PLAT-01/02

DATA-00 手工快照
  ├─ DATA-01 定时快照
  └─ PLAT-01 环境/沙箱
        └─ PLAT-02 Compute Lite

DATA-02 同步 / DATA-03 MSSQL / DATA-04 Oracle
  └─ 依赖方言层、任务队列、连接器；不依赖权限引擎，但生产使用需 IAM-05 授权
```

### 4.2 阶段建议

| 阶段 | 目标 | 主要范围 | 退出条件 |
|---|---|---|---|
| **阶段 0：范围与合规** | 冻结范围与合规边界 | 本文档评审；法务问题清单；清洁室流程；契约/性能基线 | 法务书面结论；P0 清单签字；基线可复现 |
| **阶段 1：身份与权限底座** | 企业采购硬门槛 | IAM-00/01/02/03/04/05/06/07/08/09 + DATA-00 | P0 验收全部通过；权限矩阵/绕过测试通过；IdP 联调通过；恢复演练通过 |
| **阶段 2：数据平台** | 规模化与外部数据 | DATA-01/02/03/04/05/06/07/08/09 | 连接器/数据库一致性测试通过；搜索权限过滤正确；保留策略可运维 |
| **阶段 3：生产力与协作** | 日常使用与外部协作 | VIEW-01..14、FORM-01、COLLAB-01、AUTO-03/04、IAM-10 | 目标客户功能对照表达标；权限/审计覆盖新功能 |
| **阶段 4：内容与自动化** | 差异化 | CONTENT-01/02/03/04/05、AUTO-01/02/05、DATA-10、COLLAB-02 | 子系统安全/配额/审计验收通过；有商业价值验证 |
| **阶段 5：AI 与应用** | 高不确定性探索 | AI-01..05、PLAT-01/02 | 成本/权限/审计可控；失败可降级；有退出机制 |

**排序原则**：

1. 先身份与授权，后资源型功能；
2. 先数据底线（快照/恢复/审计），后环境/沙箱/自动化；
3. 先契约与测试，后 UI/体验；
4. 先可回滚的小步，后跨子系统的大步。

---

## 5. 许可与清洁室

> 本节不是法律意见。所有结论需由法务书面确认。

### 5.1 Sustainable Use License 允许/禁止边界

核心条款（[LICENSE.md](file:///workspace/nocodb-tnr0qp7a/LICENSE.md#L27-L35)）：

> “You may use or modify the software only for your own internal business purposes or for non-commercial or personal use. You may distribute the software or provide it to others only if you do so free of charge for non-commercial purposes. You may not alter, remove, or obscure any licensing, copyright, or other notices of the licensor in the software. Any use of the licensor’s trademarks is subject to applicable law.”

| 行为 | 初步结论 | 条件/说明 |
|---|---|---|
| 内部业务使用、修改 | **允许** | 仅限“your own internal business purposes”；关联公司/外包需按 “your company” 定义确认 |
| 非商业/个人使用 | **允许** | 保留许可与版权声明 |
| 免费、非商业分发 | **允许** | 必须随附许可条款；接收方也受 SUL 约束 |
| 商业分发、转售、托管给第三方 | **禁止（除非商业许可）** | “provide it to others only if ... free of charge for non-commercial purposes” |
| 修改后分发 | **仅限非商业免费** | 必须显著注明“已修改”；不得删除/遮挡原声明 |
| 删除/遮挡许可、版权声明 | **禁止** | 包括源码、产物、UI 中的声明 |
| 使用 NocoDB 商标/Logo 作为产品品牌 | **不允许（除非授权）** | 商标使用受法律限制；兼容性描述也需法务确认 |
| 专利 | **有限许可** | SUL 的专利许可覆盖软件本身；修改/新增功能可能不在覆盖范围；发起专利主张会终止许可 |
| 第三方组件 | **遵循原许可证** | 需做依赖许可证扫描与 SBOM |
| 将 CE 当作商业版销售 | **禁止** | 商业版能力需独立实现，且分发仍需商业许可 |
| 白标/去品牌 | **需法务确认** | 产品 UI 品牌可配置，但不得删除源码/产物中的版权与许可声明 |

**关键结论**：

- 如果只是**内部自用/内部改造**，SUL 下通常可行，但必须保留声明并注明修改。
- 如果要**对外提供产品、托管服务、转售、OEM**，需要 NocoDB 商业许可；fork 不会改变许可证。
- 商业版 EE 代码不在本仓库；**不能复制、反编译、从产物还原**。只能基于公开文档、OpenAPI、SDK 类型、可观察行为做独立实现。

### 5.2 需要法务确认的问题清单

| 编号 | 问题 | 影响 |
|---|---|---|
| **Q1** | “internal business purposes” 是否覆盖关联公司、子公司、外包团队、客户现场部署？ | 决定哪些部署需要商业许可 |
| **Q2** | 为客户部署/运维 NocoDB 是否构成 “provide it to others”？ | 决定托管/实施服务模式 |
| **Q3** | 收取实施费、定制费、运维费是否属于商业分发？ | 决定服务合同结构 |
| **Q4** | 独立实现 EE 等价能力是否触及 NocoDB 专利/商业秘密？是否需要 FTO 检索？ | 决定是否需要设计绕开或专利许可 |
| **Q5** | 白标/去品牌与“不得删除版权/许可声明”的边界？ | 决定品牌配置与源码 notice 的处理 |
| **Q6** | 修改后的 “prominent notice” 应放在哪里、什么格式？ | 决定发布检查清单 |
| **Q7** | 依赖许可证（AI、地图、编辑器、数据库驱动）是否与分发模式兼容？ | 决定依赖选型与 SBOM 策略 |
| **Q8** | 若把改进贡献回上游，是否需要 CLA？ | 决定贡献流程 |
| **Q9** | 加密、AI、跨境数据是否涉及出口管制/数据合规？ | 决定合规模块 |
| **Q10** | 使用 “NocoDB-compatible” 等描述是否构成商标侵权/虚假宣传？ | 决定营销文案 |
| **Q11** | 托管服务需要怎样的 DPA、子处理者清单、数据驻留？ | 决定 SaaS/托管合同 |
| **Q12** | 以公开 OpenAPI/SDK 类型做兼容实现，是否需 NocoDB 书面确认？ | 决定契约来源的合法性 |

### 5.3 清洁室流程

#### 角色与隔离

| 角色 | 职责 | 访问权限 |
|---|---|---|
| **规格组** | 从公开文档、OpenAPI、SDK、客户需求提炼功能规格与验收标准 | 可访问公开资料；**不得**访问 EE 源码/产物 |
| **实现组** | 按规格独立实现；不接触 EE 代码 | 仅访问规格、CE 代码、公开资料 |
| **IP/法务评审** | 审查来源、相似性、商标、依赖许可证 | 可访问全部记录 |
| **发布负责人** | 检查 notice、SBOM、许可证、发布清单 | 发布产物与合规记录 |

#### 允许/禁止的输入

| 允许 | 禁止 |
|---|---|
| 官方公开文档、用户手册、发布说明 | EE 源码、EE 构建产物、反编译/解包 |
| OpenAPI（swagger v1/v2/v3）、SDK 类型 | EE 私有 API 实现、内部设计文档 |
| 可观察的公开行为、客户需求 | 复制 EE 的 UI 文案、图标、测试用例 |
| CE 代码（SUL 允许范围内） | 从 EE 截图中逐像素复刻 |

#### 规格与来源记录

每个能力项必须有以下记录：

1. **功能规格**：行为、输入/输出、错误、权限、边界；不包含 EE 代码/文案。
2. **契约**：OpenAPI path/schema、SDK 类型、错误码；标注来源（公开文档/观察/客户需求）。
3. **验收标准**：可执行测试；不得复制 EE 测试。
4. **来源日志**：谁在何时从何处获得信息；规格评审记录。
5. **实现声明**：提交/PR 中声明“独立实现，未使用 EE 源码/产物”。

#### 代码与设计审查清单

- [ ] 是否出现 EE 特有的命名、注释、字符串、错误消息？
- [ ] 是否复制了 EE 的 UI 布局/图标/文案？
- [ ] 是否有无法解释的“与 EE 完全一致”的实现细节？
- [ ] 是否使用了公开契约之外的 EE 私有端点？
- [ ] 依赖许可证是否通过扫描？
- [ ] 是否保留 SUL 声明与修改 notice？

#### 商标与品牌

- 产品对外品牌不得使用 NocoDB 名称/Logo，除非取得商标许可。
- 可以在事实性描述中说明“兼容 NocoDB API”，但需法务确认措辞。
- White-label 功能只改产品 UI 品牌，不得删除源码/产物中的版权与许可声明。
- 文档/网站/应用商店文案需单独审查。

#### 依赖许可证扫描

- 工具：ScanCode、FOSSA、ORT、`pnpm licenses list` 等；
- 产出：SBOM（SPDX/CycloneDX）、许可证清单、禁限用列表；
- 门禁：新增依赖必须通过许可证策略；AI/地图/编辑器/数据库驱动重点审查；
- 记录：每次发布保留 SBOM 与扫描报告。

### 5.4 对外分发/托管服务的许可前置条件

| 前置条件 | 说明 |
|---|---|
| **NocoDB 商业许可/书面授权** | 商业分发、托管、转售、OEM 的前提 |
| **法律实体与合同** | 服务条款、隐私政策、DPA、SLA、 indemnity |
| **商标许可** | 如使用 NocoDB 名称/Logo |
| **专利/FTO 意见** | 独立实现的 EE 等价能力 |
| **依赖许可证合规** | SBOM、许可证清单、禁限用审查 |
| **出口管制/AI 合规** | 加密、AI、跨境数据 |
| **安全与合规认证** | SOC2/ISO 或等效控制；漏洞响应 |
| **修改声明** | 显著注明修改；保留原许可/版权 |
| **上游贡献策略** | 是否回馈、CLA、社区关系 |

---

## 6. 验收与验证基线

| 验证域 | 方法 | 通过标准 |
|---|---|---|
| **契约** | OpenAPI schema 校验、黄金响应、SDK e2e、v1/v2/v3 兼容 | 目标端点无破坏性 diff；SDK 客户端全通过；错误码/分页/Header 一致 |
| **授权** | 角色×实体×动作矩阵；直接 ID、导出、Webhook、API Token、MCP、公开分享绕过测试 | 默认拒绝；无 fail-open；字段级投影一致 |
| **身份** | Keycloak/Okta/Azure AD 的 OIDC/SAML；Okta SCIM | 登录/JIT/角色映射/组同步/停用即时生效 |
| **数据** | 快照创建/恢复；迁移升级/回滚；导入导出 | 元数据+数据一致；可重复；无丢失 |
| **性能** | k6/vegeta；现有 `perfTripwires`、`NC_PROFILE_OP`；查询数/慢查询 | p95 不退化；查询数不增加；无新增 N+1 |
| **安全** | OWASP ASVS、SSRF、Token scope、限流、审计不可篡改 | 高危清零；审计可追溯 |
| **清洁室** | 来源日志、代码相似性审查、依赖扫描 | 无 EE 代码/资产；SBOM 完整；notice 完整 |
| **法务** | SUL 边界、分发模式、商标、专利 | 法务书面结论；发布清单签字 |
| **回滚** | 按模块 feature flag、灰度、数据库迁移向后兼容 | 单模块故障不影响核心 CRUD；回滚无需数据修复 |

---

## 7. 决策门禁与下一步

### 7.1 决策门禁

| 门禁 | 条件 | 不通过的处理 |
|---|---|---|
| **G0 合规** | 法务书面确认 SUL 边界、分发模式、商标/专利问题 | 不启动 EE 等价功能编码 |
| **G1 权限引擎** | `IAM-05` 完成并通过绕过测试 | 不启动 IAM-06/07/10、CONTENT-01..04、AUTO-01/02、AI-01..05、PLAT-01/02 |
| **G2 契约** | OpenAPI + SDK e2e + 黄金响应就绪 | 不接受跨包 API/类型变更 |
| **G3 数据底线** | DATA-00 恢复演练通过 | 不启动 DATA-01、PLAT-01、AUTO-01 |
| **G4 性能** | 现有 profiler 基线完成，热点明确 | 不启动任何 Go/Rust 重写 |
| **G5 范围** | 本文档 P0/P1/P2 评审通过 | 不扩大范围；新增项走变更评审 |

### 7.2 下一步（建议顺序）

1. **成立范围/合规小组**：产品、架构、法务、安全各一名 owner。
2. **法务评审**：按 5.2 的 Q1-Q12 出具书面结论；确认内部使用/分发模式。
3. **建立能力矩阵台账**：以本文档为基线，逐项补充 owner、验收用例、目标客户。
4. **建立契约基线**：冻结 v3 OpenAPI；建立多语言客户端生成与契约测试。
5. **启动 P0 纵切片**：优先 `IAM-00/01/05/06/07`，以 OIDC SSO + 权限矩阵作为第一个可验收闭环。
6. **建立清洁室仓库/流程**：规格与实现分离；来源日志模板；依赖扫描。
7. **准备 DATA-00 恢复演练**：在 staging 上做一次完整备份/恢复。
8. **建立性能基线**：用 realistic 数据集跑现有 profiler，记录 p50/p95/p99、查询数、CPU/内存。

---

## 附录 A：PlanFeatureTypes 全量覆盖（132/132）

> 按能力项分组；每个 `FEATURE_*` 常量至少出现一次。`PE-GATE` 与第 3 节一致。

| 能力项 | 优先级 | CE 状态 | PE-GATE | FEATURE 常量 | 数量 |
|---|---|---|---|---|---:|
| IAM-01 | P0 | 缺失 | 否 | FEATURE_SSO | 1 |
| IAM-02 | P0 | 桩 | 否 | FEATURE_SCIM | 1 |
| IAM-03 | P0 | 缺失 | 否 | FEATURE_MFA, FEATURE_FORCE_2FA | 2 |
| IAM-04 | P0 | 缺失 | 否 | FEATURE_TEAM_MANAGEMENT, FEATURE_TEAM_HIERARCHY | 2 |
| IAM-06 | P0 | 桩 | 是 | FEATURE_TABLE_AND_FIELD_PERMISSIONS, FEATURE_PRIVATE_BASES, FEATURE_TABLE_VISIBILITY, FEATURE_FIELD_VISIBILITY | 4 |
| IAM-07 | P0 | 桩 | 是 | FEATURE_RLS | 1 |
| IAM-08 | P0 | 部分 | 部分 | FEATURE_AUDIT_WORKSPACE | 1 |
| IAM-09 | P0 | 桩 | 否 | FEATURE_EE_CORE | 1 |
| AUTO-03 | P1 | 部分 | 部分 | FEATURE_WEBHOOK_CUSTOM_PAYLOAD, FEATURE_API_WEBHOOK_V3, FEATURE_MCP_WEBHOOK | 3 |
| AUTO-04 | P1 | 部分 | 部分 | FEATURE_API_VIEW_V3 | 1 |
| COLLAB-01 | P1 | 部分 | 部分 | FEATURE_AT_MENTION, FEATURE_COMMENT_RESOLVE, FEATURE_COMMENT_ATTACHMENTS, FEATURE_DISCUSSION_MODE, FEATURE_USER_FIELD_NOTIFY, FEATURE_API_COMMENT_V3 | 6 |
| DATA-01 | P1 | 缺失 | 部分 | FEATURE_SCHEDULED_SNAPSHOTS | 1 |
| DATA-02 | P1 | 部分 | 部分 | FEATURE_SYNC, FEATURE_TABLE_SYNC, FEATURE_TABLE_SYNC_AUTO, FEATURE_CUSTOM_SYNC, FEATURE_SYNC_15_MIN | 5 |
| DATA-03 | P1 | 缺失 | 否 | FEATURE_MSSQL | 1 |
| DATA-04 | P1 | 缺失 | 否 | FEATURE_ORACLE | 1 |
| DATA-05 | P1 | 桩 | 是 | FEATURE_GLOBAL_SEARCH | 1 |
| DATA-06 | P1 | 部分 | 部分 | FEATURE_TRASH_SETTINGS | 1 |
| DATA-07 | P1 | 部分 | 是 | FEATURE_EXTENSIONS | 1 |
| DATA-08 | P1 | 部分 | 是 | FEATURE_ENTERPRISE_VAULTS, FEATURE_PER_USER_CREDENTIALS | 2 |
| DATA-09 | P1 | 部分 | 部分 | FEATURE_MIGRATE_BASE_EXPORT | 1 |
| FORM-01 | P1 | 部分 | 部分 | FEATURE_FORM_URL_REDIRECTION, FEATURE_FORM_CUSTOM_LOGO, FEATURE_FORM_CUSTOM_SUBMIT_LABEL, FEATURE_FORM_SCHEDULING, FEATURE_FORM_FIELD_ON_CONDITION, FEATURE_FORM_FIELD_VALIDATION, FEATURE_FORM_GRID_LAYOUT, FEATURE_FORM_REQUIRE_SIGNIN | 8 |
| IAM-10 | P1 | 部分 | 是 | FEATURE_API_MEMBER_MANAGEMENT | 1 |
| VIEW-01 | P1 | 桩 | 否 | FEATURE_MAP_VIEW | 1 |
| VIEW-02 | P1 | 桩 | 否 | FEATURE_LIST_VIEW | 1 |
| VIEW-03 | P1 | 桩 | 部分 | FEATURE_TIMELINE_VIEW, FEATURE_GANTT_VIEW, FEATURE_DATE_DEPENDENCY | 3 |
| VIEW-04 | P1 | 部分 | 否 | FEATURE_CALENDAR_RANGE | 1 |
| VIEW-05 | P1 | 部分 | 否 | FEATURE_VIEW_SECTIONS, FEATURE_BASE_SECTIONS | 2 |
| VIEW-06 | P1 | 桩 | 部分 | FEATURE_PERSONAL_VIEWS | 1 |
| VIEW-07 | P1 | 部分 | 否 | FEATURE_TOGGLE_FILTER, FEATURE_TOGGLE_GROUPBY, FEATURE_TOGGLE_SORT, FEATURE_PINNED_FILTER | 4 |
| VIEW-08 | P1 | 部分 | 否 | FEATURE_ROW_COLOUR, FEATURE_CELL_COLOUR, FEATURE_PERCENT_PROGRESS_COLOR, FEATURE_COLOUR_FIELD | 4 |
| VIEW-09 | P1 | 桩 | 部分 | FEATURE_BUTTON_VISIBILITY, FEATURE_CARD_FIELD_HEADER_VISIBILITY | 2 |
| VIEW-10 | P1 | 部分 | 否 | FEATURE_UNIQUE, FEATURE_UUID_FIELD, FEATURE_AUTONUMBER_FIELD | 3 |
| VIEW-11 | P1 | 部分 | 部分 | FEATURE_GROUP_BY_AGGREGATIONS, FEATURE_LTAR_LIMIT_SELECTION_BY_FILTER, FEATURE_LOOKUP_LIMIT_RECORDS_BY_FILTER, FEATURE_ROLLUP_LIMIT_RECORDS_BY_FILTER, FEATURE_LOOKUP_SORT_LIMIT | 5 |
| VIEW-12 | P1 | 桩 | 否 | FEATURE_RECORD_TEMPLATES, FEATURE_BOOKMARKS | 2 |
| VIEW-13 | P1 | 桩 | 部分 | FEATURE_DUPLICATE_TABLE_TO_OTHER_BASE, FEATURE_DUPLICATE_TABLE_TO_OTHER_WS, FEATURE_COPY_VIEW_SETTING_FROM_OTHER | 3 |
| VIEW-14 | P1 | 部分 | 是 | FEATURE_CURRENT_USER_FILTER | 1 |
| AI-01 | P2 | 部分 | 是 | FEATURE_AI_INTEGRATIONS | 1 |
| AI-02 | P2 | 缺失 | 是 | FEATURE_AI, FEATURE_AI_PROMPT_FIELD, FEATURE_AI_BUTTON_FIELD | 3 |
| AI-03 | P2 | 缺失 | 是 | FEATURE_AI_CHAT | 1 |
| AI-04 | P2 | 桩 | 是 | FEATURE_AGENTS | 1 |
| AI-05 | P2 | 缺失 | 是 | FEATURE_SKILLS_GOVERNANCE, FEATURE_SKILLS_ORG | 2 |
| AUTO-01 | P2 | 缺失 | 是 | FEATURE_API_WORKFLOW_MANAGEMENT, FEATURE_WORKFLOWS | 2 |
| AUTO-02 | P2 | 缺失 | 是 | FEATURE_API_SCRIPT_MANAGEMENT, FEATURE_MCP_SCRIPT | 2 |
| AUTO-05 | P2 | 部分 | 部分 | FEATURE_BASE_VARIABLES | 1 |
| COLLAB-02 | P2 | 桩 | 部分 | FEATURE_REALTIME_CO_EDITING | 1 |
| CONTENT-01 | P2 | 缺失 | 是 | FEATURE_DOCS, FEATURE_DOCS_APIS, FEATURE_DOCS_INLINE_COMMENTS, FEATURE_DOCS_EXPORT_PDF, FEATURE_DOCS_PUBLIC_SHARE, FEATURE_DOCUMENT_PERMISSIONS, FEATURE_DOC_AI | 7 |
| CONTENT-02 | P2 | 缺失 | 是 | FEATURE_API_DASHBOARD_V3 | 1 |
| CONTENT-03 | P2 | 缺失 | 是 | FEATURE_INTERFACES, FEATURE_INTERFACE_TABLE_MULTI_VIZ, FEATURE_INTERFACE_METRIC_COLOR_CONDITIONS, FEATURE_INTERFACE_PIVOT_WIDGET, FEATURE_INTERFACE_VIEW_WIDGET, FEATURE_INTERFACE_IFRAME_WIDGET, FEATURE_INTERFACE_USER_FILTERS, FEATURE_INTERFACE_TOOLBAR_TOGGLES, FEATURE_INTERFACE_DRAFTS, FEATURE_INTERFACE_PREVIEW_AS, FEATURE_INTERFACE_ACCESS_CONTROL, FEATURE_INTERFACE_RECORD_REVIEW, FEATURE_INTERFACE_OVERVIEW, FEATURE_INTERFACE_PAGE_ACCESS_CONTROL, FEATURE_INTERFACE_BUTTON_VISIBILITY | 15 |
| CONTENT-04 | P2 | 缺失 | 是 | FEATURE_APP, FEATURE_APP_PRIVATE_REPO, FEATURE_APP_EXTERNAL_DATA, FEATURE_APP_VANITY_URL, FEATURE_APP_CUSTOM_DOMAIN, FEATURE_APP_API, FEATURE_APP_FACTORY | 7 |
| CONTENT-05 | P2 | 桩 | 否 | FEATURE_CUSTOM_URL, FEATURE_HIDE_BRANDING, FEATURE_WORKSPACE_CUSTOM_LOGO, FEATURE_WHITE_LABEL | 4 |
| DATA-10 | P2 | 部分 | 部分 | FEATURE_FILE_MODE | 1 |
| PLAT-01 | P2 | 缺失 | 是 | FEATURE_SANDBOX, FEATURE_STAGING_ENVIRONMENT, FEATURE_CUSTOM_ENVIRONMENT | 3 |
| PLAT-02 | P2 | 缺失 | 是 | FEATURE_COMPUTE_LITE | 1 |

**覆盖校验**：上表合计 **132** 个 `FEATURE_*` 常量，与 `PlanFeatureTypes` 枚举总数一致。`IAM-00`、`IAM-05`、`DATA-00`、`CONTENT-02` 为无直接 `FEATURE_*` 的基础/能力项，已在第 3 节单独列出。

---

## 附录 B：PlanAddonTypes 映射

| 附加项 | 能力项 | 说明 |
|---|---|---|
| `ADDON_SCIM` | IAM-02 | SCIM 作为附加项售卖 |
| `ADDON_WHITE_LABEL` | CONTENT-05 | 白标附加项 |
| `ADDON_MSSQL` | DATA-03 | MSSQL 数据源附加项 |
| `ADDON_SANDBOX` | PLAT-01 | 沙箱/环境附加项 |
| `ADDON_ORACLE` | DATA-04 | Oracle 数据源附加项 |
| `ADDON_SCHEDULED_SNAPSHOTS` | DATA-01 | 定时快照附加项 |
| `ADDON_ENTERPRISE_VAULTS` | DATA-08 | 企业 Vault 附加项 |
| `ADDON_COMPUTE_LITE` | PLAT-02 | Compute Lite 附加项 |

---

## 附录 C：swagger-v3 契约覆盖与缺口

### C.1 已有 v3 端点（与本基线相关）

- Workspaces / members / bases / tables / fields / views / filters / sorts / hooks
- Permissions：`/api/v3/meta/bases/{baseId}/permissions` 及 `{permissionId}`
- Scripts：`/api/v3/meta/bases/{baseId}/scripts` 及 `{scriptId}`
- Dashboards：`/api/v3/meta/bases/{baseId}/dashboards` 及 widgets/data
- Workflows：`/api/v3/meta/bases/{baseId}/workflows`、`execute`、`executions`
- Teams：`/api/v3/meta/workspaces/{workspaceId}/teams` 及 members
- Environments：`/api/v3/meta/workspaces/{workspaceId}/environments`、org environments
- Docs：`/api/v3/docs/{baseId}`、`{docId}`、`{docId}/reorder`
- Comments：`/api/v3/meta/bases/{baseId}/tables/{tableId}/records/{recordId}/comments`、`comments/{commentId}`、`resolve`
- Data v3：records / upsert / count / links / actions / upload

### C.2 契约缺口（需新增或对齐）

| 能力 | 缺口 |
|---|---|
| SSO | 无公开 v3 配置/元数据/测试端点；需定义或对齐 EE API |
| SCIM | 无公开 v3 SCIM 端点；需按 SCIM 2.0 标准新增 |
| MFA | 无公开端点；需新增 setup/verify/disable/backup codes |
| 工作区审计 | 无公开端点；需新增查询/导出/保留 |
| 快照 | 无公开端点；需新增 create/list/restore |
| RLS | 无公开策略 CRUD；`filters.fk_rls_policy_id` 是线索 |
| 全局搜索 | 无公开端点；需新增 query/index/status |
| Sync | v1/v2 有 routes；v3 需补 |
| MSSQL/Oracle | 无公开差异端点；通过 sources API 扩展 |
| White-label/Custom URL | 无公开端点；需新增设置/资产 |
| Apps/Interfaces/AI/Agents | 大多无公开 v3 端点；需新增或对齐 EE API |

**原则**：任何新增端点必须先进入 OpenAPI 与 `nocodb-sdk` 类型，再实现后端/前端；跨包契约变更走架构评审。

---

## 附录 D：CE 桩与证据索引

| 证据 | 说明 |
|---|---|
| [constants.ts](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/utils/constants.ts#L1-L4) | `isEE=false`、`isOnPrem=false`、`isCloud=false`，由 EE/Cloud 覆盖层替换 |
| [Noco.ts](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/Noco.ts#L161-L170) | `isEE()` 与 `loadEEState()` |
| [app.module.ts](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/app.module.ts#L31-L66) | `ceModuleConfig`，EE 构建替换模块配置 |
| [jest.config.js](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/jest.config.js#L17-L23) | `~`/`@` 优先解析 `src/ee/`，证明覆盖层机制 |
| [useEeConfig.ts](file:///workspace/nocodb-tnr0qp7a/packages/nc-gui/composables/useEeConfig.ts#L1-L811) | 前端 CE 门控/桩的总入口 |
| [Permission.ts](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/models/Permission.ts#L41-L53) | `isAllowed()` 返回 `true`，`list()` 返回 `[]`（fail-open） |
| [BaseModelSqlv2.ts](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/db/BaseModelSqlv2.ts#L12917-L12927) | RLS 查询钩子在，`resolveRlsConditions()` 返回 `[]` |
| [Workflow.ts](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/models/Workflow.ts#L1-L39) | Workflow 模型全空实现 |
| [documents.service.ts](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/services/documents.service.ts#L1-L71) | Documents service 返回 `[]`/`null` |
| [search-index.service.ts](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/services/search-index.service.ts#L11-L59) | 搜索索引直接抛 `featureNotSupported` |
| [org-license.service.ts](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/services/org-license.service.ts#L1-L33) | License 仅存储/回显；EE 状态由构建决定 |
| [auth.module.ts](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/modules/auth/auth.module.ts#L1-L35) | 仅 Local/Google/JWT/Basic/API Token 等；无 SAML/OIDC strategy |
| [SqlClientFactory.ts](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/db/sql-client/lib/SqlClientFactory.ts#L1-L35) | 仅 mysql/pg/sqlite（含 TiDB/Vitess/Yugabyte）；MSSQL/Oracle 由 EE 覆盖 |
| [Map.vue](file:///workspace/nocodb-tnr0qp7a/packages/nc-gui/components/smartsheet/Map.vue#L1-L3)、[list/index.vue](file:///workspace/nocodb-tnr0qp7a/packages/nc-gui/components/smartsheet/list/index.vue#L1-L3)、[gantt/index.vue](file:///workspace/nocodb-tnr0qp7a/packages/nc-gui/components/smartsheet/gantt/index.vue#L1-L3)、[timeline/index.vue](file:///workspace/nocodb-tnr0qp7a/packages/nc-gui/components/smartsheet/timeline/index.vue#L1-L3) | 3 行 `NcSpanHidden` 的 EE UI 桩 |
| [Bookmark.ts](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/models/Bookmark.ts#L1-L30)、[DateDependency.ts](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/models/DateDependency.ts#L1-L35)、[Dashboard.ts](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/models/Dashboard.ts#L1-L30)、[Interface.ts](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/models/Interface.ts#L1-L30)、[Script.ts](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/models/Script.ts#L1-L30)、[Agent.ts](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/models/Agent.ts#L1-L30) | 模型层空实现/桩 |
| `packages/nocodb/src/meta/migrations/v0`、`v2` | 已存在 `nc_teams`、`nc_workflows`、`nc_rls_policies`、`nc_docs`、`nc_interfaces`、`nc_apps`、`nc_snapshot_schedule` 等 schema |

---

## 附录 E：参考文件

- [LICENSE.md](file:///workspace/nocodb-tnr0qp7a/LICENSE.md#L1-L80)
- [payment/index.ts](file:///workspace/nocodb-tnr0qp7a/packages/nocodb-sdk/src/lib/payment/index.ts#L1-L245)
- [swagger-v3.json](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/schema/swagger-v3.json)
- [swagger-v2.json](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/schema/swagger-v2.json)
- [swagger.json](file:///workspace/nocodb-tnr0qp7a/packages/nocodb/src/schema/swagger.json)
- [Api.ts](file:///workspace/nocodb-tnr0qp7a/packages/nocodb-sdk/src/lib/Api.ts#L1-L14)
- [nuxt.config.ts](file:///workspace/nocodb-tnr0qp7a/packages/nc-gui/nuxt.config.ts#L25)
- [package.json（nc-gui）](file:///workspace/nocodb-tnr0qp7a/packages/nc-gui/package.json)

---

## 变更记录

| 版本 | 日期 | 变更 | 作者 |
|---|---|---|---|
| v0.1 | 2026-12-15 | 初版：范围矩阵、许可与清洁室、验收基线与门禁 | 架构组 |
