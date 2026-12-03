# LZM3D — 全动物 3D 骨骼动作库 & FBX 在线导出工作台

**LZM3D** 是一个专为游戏开发者、三维动画师与独立创作者打造的**全动物 3D 骨骼动画在线检视与二进制 `.fbx` 下载平台**。纯前端免服务器架构设计，原生支持一键部署至 **GitHub Pages**。

## 核心亮点

- **五大物种分类 · 29 款内置 3D 动物角色**：涵盖掠食猛兽（灰狼、赤狐、雪橇犬等）、食草有蹄类（雄鹿、战马、狂暴公牛、羊驼等）、远古恐龙与爬行两栖（霸王龙、迅猛龙、三角龙、眼镜蛇、树蛙等）、飞禽与昆虫节肢（火烈鸟、金刚鹦鹉、白鹳、八足狼蛛、虎头蜂）、海洋水生（大白鲨、蓝鲸、宽吻海豚、鬼蝠鲼）。
- **标准游戏状态机分组**：自动清洗原始骨骼工程命名，归类为 **待机（Idle）**、**移动步态（Walk & Run）**、**攻击战斗（Attack）**、**受击死亡（Hit & Death）** 与 **生态交互（Special）**。
- **自研原生 Three.js 专业检视台**：
  - 平滑动作混合过渡（`crossFadeTo`）与底部快捷状态胶囊（快捷键 `1 ~ 5`）
  - **X-Ray 骨骼关节透视**（`S`）、**拓扑线框显示**（`W`）、**纯骨骼隐藏蒙皮模式**、**原地动作锁定 In-Place**（`I`）
  - 逐帧时间轴拖拽、`0.25x ~ 2.0x` 倍速调节、单帧步进、骨骼关节树清单与高清截图导出
- **原生二进制 Kaydara FBX 7.4 实时导出**：
  - 支持下载**当前单个动作 `.fbx`** 或 **打包下载全套角色动作 `.zip`**（附带引擎导入说明）
  - 支持选择 **带蒙皮网格（With Skin）** 或 **纯骨骼动画（Without Skin）**，可选 `30 FPS` / `60 FPS` 烘焙采样，直接兼容 **Unity、Unreal Engine 5 与 Blender** 导入
- **支持拖入本地 `.glb` 实时转 `.fbx`**：访客可直接上传或拖拽本地 `.glb` 角色到网页中预览骨骼并转换下载 `.fbx`。

---

## 本地运行与构建

```bash
# 安装依赖
npm install

# 启动本地开发服务器
npm run dev

# 编译生产环境静态包 (输出至 dist/)
npm run build
```

---

## 部署到你的 GitHub Pages（三步上线）

本项目已内置 `.github/workflows/deploy.yml` 自动化发布脚本，且 Vite 已配置相对路径 `base: './'`，适配任意仓库名：

1. 在 GitHub 上新建一个公开仓库（例如 `LZM3D`）。
2. 在项目根目录执行以下命令推送代码：
   ```bash
   git init
   git add .
   git commit -m "feat: initial release of LZM3D animal animation library"
   git branch -M main
   git remote add origin https://github.com/<你的GitHub用户名>/LZM3D.git
   git push -u origin main
   ```
3. 打开 GitHub 仓库页面 → **Settings** → **Pages** → 将 **Build and deployment (Source)** 切换为 **GitHub Actions**。等待约 1 分钟构建完成后，即可通过 `https://<你的GitHub用户名>.github.io/LZM3D/` 公开访问并下载 `.fbx` 动画！

---

## 如何扩展更多动物模型？

1. 将新增动物的 `.glb` 文件放入 `public/models/` 目录。
2. 在 `src/data/animals.ts` 的 `ANIMAL_CATALOG` 数组中新增一条动物元数据配置（若单个超高模资产包体积超过 100MB，可上传至同仓库的 **GitHub Releases** 并在条目中填写 `staticFbxPackUrl` 直链）。
3. `git push` 推送更新，GitHub Actions 将自动重新构建发布。
