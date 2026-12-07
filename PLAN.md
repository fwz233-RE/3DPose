# 3DPose — 通用 Agent 驱动型三维姿态与分镜控图工作流架构设计

> **核心设计原则**：
> 1. **纯接口化 Agent 工作流，不做人工桌面客户端**：全链路通过 CLI / HTTP / JSON 暴露多入口与多出口，由 AI Agent 统一编排调用（可衔接任意浏览器自动化生图工具或云端/本地生图 API）。
> 2. **引擎内核与具体业务 100% 解耦（Engine vs. Profile 分离）**：引擎内核**严禁硬编码任何单一作品的人设、鞋跟、武器或画风规则**。所有体型、鞋跟高度、轮廓体积代理、器械尺寸、角色卡绑定与质检标准，一律抽象为**通用参数化物理接口**，由外部项目各自挂载轻量 `profile.json` 配置包注入。

---

## 一、 总体分层架构（通用内核 + 可插拔项目配置包）

```mermaid
flowchart LR
    subgraph Profiles["外部业务项目配置 (可随时切换任意新项目)"]
        PR1["项目 A 配置包 (如动作漫剧)\n角色身高/鞋跟参数/器械尺寸/角色参考卡/质检清单"]
        PR2["项目 B 配置包 (如古风 / 科幻 / 日常剧)\n服装体积块/道具GLB/对应画风与生图渠道"]
    end

    subgraph In["1. 通用多模态动作入口"]
        E1["单图提姿接口 (from-image)"]
        E2["视频时间戳连续抽帧接口 (from-video)"]
        E3["通用动作预设 + 语义约束 JSON (render)"]
        E4["跨项目复用 .pose.json"]
    end

    subgraph Engine["2. 3DPose 零硬编码通用 3D 引擎"]
        C1["extractor/ CPU ONNX 提姿模块\n(免独显提多人 133 点 3D 坐标)"]
        C2["RigLoader + Retargeter\n(FBX / GLB / VRM 适配 + 52 骨含手指映射)"]
        C3["ConstraintSolver + PropSystem\n(任意跟高解算 / 自动踩地 / 多主体 IK 吸附 / 厘米级等比道具)"]
        C4["CameraDiagnostics\n(真实焦段 mm / 切头 / 穿地 / 穿模 / 180° 越轴自动体检)"]
    end

    subgraph Out["3. 多通道标准出口 & 可插拔下游渲染"]
        O1["影棚灰模 clay / 深度 depth / 法线 normal / 骨骼 openpose / 联系表 contact_sheet"]
        G1["可插拔下游生图驱动\n(浏览器直控多模态生图工具 / 本地 ControlNet / 云端 API)"]
    end

    PR1 & PR2 -. "注入 Profile JSON" .-> Engine
    PR1 & PR2 -. "注入角色卡与质检规则" .-> G1
    E1 & E2 --> C1 --> C2
    E3 & E4 --> C2
    C2 --> C3 --> C4 --> O1 --> G1
```

---

## 二、 五大通用参数化接口

### 1. 多格式角色模型与体型参数接口（`ActorSpec`）
- 支持 `.fbx / .glb / .gltf / .vrm` 常见人形骨骼自动映射到统一 52 骨标准拓扑（含完整 30 根手指骨与脚趾骨）。
- 支持通过 JSON 动态声明真实身高 `height_cm`（世界坐标 `1 unit = 1 cm`）、灰阶明度 `clay_value`（多人交互时用明暗灰区分主体前后遮挡），以及可选轮廓体积代理挂件 `proxies`（头发、裙撑、披风等占位参考）。

### 2. 参数化足部跟高与表面接地解算（`FootwearSpec`）
- 通过 `heel_height_cm`（`0` 为平底/赤足，`3~4` 为靴子，`7~12` 为高跟鞋）、`sole_thickness_cm` 与 `ground_snap`（`floor | surface | none`），自动解算踝关节与趾关节折角，并将最低支撑点精准吸附到地面或指定支撑面。

### 3. 厘米级道具与骨骼插槽系统（`PropSpec`）
- **外部 3D 资产归一化**：载入任意 `.glb / .fbx` 模型并指定真实厘米长度 `target_length_cm`，自动将包围盒缩放至与人物身高严格 1:1。
- **参数化几何体拼装（Primitive DSL）**：无现成 3D 模型时，直接用 `box / cylinder / sphere / capsule` 按厘米尺寸组合白模道具或环境栏杆/台面，并支持挂载到任意骨骼插槽或世界坐标。

### 4. 多主体空间与 IK 约束（`ConstraintSpec`）
- `ik_pin`：将角色 A 的手腕/脚踝末端骨骼吸附到角色 B 指定骨骼偏移点、道具握把或世界坐标，用于修复单目提姿的遮挡深度偏差。
- `look_at` / `face_each_other`：自动驱动视线与朝向对齐。

### 5. 多通道出口与几何体检闭环（`ShotSpec` + `report.json`）
- 同一 3D 场景一键输出多焦段（`35mm / 50mm / 85mm`）与多画幅（`16:9 / 3:4 / 9:16 / 1:1`）的 `clay / depth / normal / openpose` 图像及带状态标记的 `contact_sheet.png`。
- 同步生成结构化 `report.json`（含全骨骼世界坐标、切头、出画、离地间隙、穿模与 180° 越轴检测），供 Agent 自动审片并按需微调 JSON 重算。

---

## 三、 仓库目录结构

```text
3DPose/
├── cli/
│   └── poseflow.mjs           # 统一 CLI 与常驻 HTTP 工作流服务
├── extractor/                 # 纯 CPU ONNX 133 点 3D 提姿（单图 + 视频）
│   ├── body.py
│   ├── detect.py
│   ├── video.py
│   └── cli.py
├── src/                       # 无界面 Three.js 3D 引擎内核
│   ├── types.ts
│   ├── RigLoader.ts
│   ├── Retargeter.ts
│   ├── CCDIKSolver.ts
│   ├── ConstraintSolver.ts
│   ├── PropSystem.ts
│   ├── CameraDiagnostics.ts
│   ├── ClayExporter.ts
│   ├── PoseEngine.ts
│   └── main.ts
├── public/
│   ├── models/                # 内置 52 骨基础素体（anime_female.fbx / human_female.glb / human_male.glb）
│   └── poses/                 # 通用示例姿态 JSON
├── schemas/                   # 外部 Profile 与多主体场景配置模板
├── .gitignore
├── LICENSE                    # CC BY-NC-SA 4.0（非商用开源协议）
├── THIRD_PARTY_NOTICES.md     # 上游开源项目与资产协议致谢
├── PLAN.md
└── README.md
```
