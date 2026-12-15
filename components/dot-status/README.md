# DotStatus

已接入个人创作台原生桌面应用的后台工作反馈。按最新要求不提供独立 HTML 演示、网页入口或 iframe。六框架入口共享同一引擎，DOM 仅在框架挂载后创建；没有动画库或图标库运行时依赖。

## React

将此目录放入现有 React 项目的组件目录。安装框架：

```sh
npm install react react-dom
npm install --save-dev typescript @types/react @types/react-dom
```

项目启用 TypeScript 和 `jsx: react-jsx`。完整入口为 `DotStatus.tsx`、`DotStatusEngine.js`、`motion-runtime.ts`、`DotStatusEngine.d.ts`，不需要其他效果组件或远程资源。

```tsx
import { DotStatus } from './DotStatus';
export default function App() {
  return <DotStatus />;
}
```

使用精确定位时可传 `time`；通过核心实例 `update(seconds)` 可在不改变暂停状态的情况下定位。改变配色或宿主样式不会修改内部 ShadowRoot。

```tsx
import { DotStatus } from './DotStatus';
export default function App() {
  return <DotStatus height={375} loop={false} speed={1} onStateChange={state => console.log(state.phase)} onPausedChange={paused => console.log(paused)} />;
}
```

## 参数与交互

| 参数 | 默认值 | 行为 |
| --- | --- | --- |
| integrated | false | 隐藏动画自身底色，用于融入宿主统一背景 |
| compact | false | true 时移除白色画布，按胶囊边界适配紧凑浮层 |
| height | 320 | 画布高度，正数，单位 px；最大 10000 |
| reducedMotion | undefined | true/false 显式覆盖系统设置，undefined 跟随系统 |
| paused | false | 暂停图形、点透明度和时间；外部更新不调用 onPausedChange |
| loop | true | false 时到 14.4 秒停止；重播可重新运行 |
| speed | 1 | 必须 >0 且 <=4；不以 0 代替暂停 |
| time | 未指定 | 0–14.4 秒，更新值精确定位；未传时自行播放 |
| onStateChange | 未指定 | 阶段切换、暂停或显式状态操作时报告状态，不逐帧报告 |
| onPausedChange | 未指定 | 用户点击暂停/继续、用户重播改变暂停状态时触发 |

点击、Enter 或空格暂停/继续；左右键切换 emoji；Home 或 R 重播。减动效默认显示静止地球，点击切到下一个 emoji，左右键仍可用。进入减动效会保留原播放位置，退出时继续；在静止模式手动切换则保留手动选择。隐藏、离屏或暂停期间停止 RAF；恢复时先重置时间基线，不补上隐藏期间的秒数。焦点始终在同一个原生 button 上，live 文本仅在可感知状态变化时改变。

## 框架无关 API

```js
import { createDotStatus } from './DotStatusEngine.js';
// 在已有容器挂载后调用；离开页面时调用 destroy。
const instance = createDotStatus(document.getElementById('existing-target'), { height: 375 });
instance.setOptions({ speed: 1.2, paused: true });
instance.update(8.1);
console.log(instance.getState()); // time、phase、paused
instance.next();
instance.previous();
instance.replay();
instance.destroy();
```

`setOptions` 保留实例和 ShadowRoot；改变回调不会重新定位同一个 time 参数。`destroy` 可重复调用，释放 RAF、ResizeObserver、IntersectionObserver、visibilitychange、媒体查询与按钮监听。构造或更新参数无效会抛 TypeError/RangeError。

## 六框架入口

| 框架 | 完整文件 | 使用前提 |
| --- | --- | --- |
| React | DotStatus.tsx | React 19，useEffect 挂载与清理 |
| Vue | adapters/DotStatus.vue | Vue 3，onMounted / onBeforeUnmount |
| Svelte | adapters/DotStatus.svelte | Svelte 5 支持的 legacy 组件语法，onMount 返回清理函数 |
| Solid | adapters/DotStatus.solid.tsx | **Solid 1.x**，onMount / onCleanup；不声明支持 Solid 2 API |
| Preact | adapters/DotStatus.preact.tsx | Preact hooks，项目 JSX importSource 为 preact |
| Vanilla | adapters/vanilla.js | 原生 ES module，调用方负责挂载后调用与卸载销毁 |

在对应框架现有项目中直接导入入口并传同名参数；只有当前使用的框架本身需要安装。校验环境：React 19.3.1、Vue 3.5.47、Svelte 5.60.2、Solid 1.9.20、Preact 11.3.0。React/Preact/Solid 通过严格 TypeScript 检查；Vue/Svelte 通过官方编译器；所有框架共享经生命周期测试的核心。没有声称在六个框架中逐一完成浏览器交互实测。

## 视觉实现与素材许可

胶囊与三个点均为 DOM/CSS。1440×1440 坐标内按容器较小边等比缩放；胶囊高度固定 368，宽度 608–848，圆角 184；整个呼吸层共享 2.4 秒、1.5% 正弦缩放。展开与收起使用五次 smootherstep，不按整数像素边界或离散视频颜色驱动。多个透明图层独立插值，月相以连续混合方式盈亏；火箭、土星、飞碟和手掌叠加小幅连续转动。

透明 3D emoji 图像由 **Microsoft Fluent Emoji** 提供，原作者 Microsoft Corporation，MIT 许可，**不是本组件原创素材**。完整许可在 `assets/LICENSE-Microsoft.txt`；逐张原始 URL、固定 Git 树版本和名称在 `assets/sources.json`。来源：<https://github.com/microsoft/fluentui-emoji>。原始 PNG 为固定画布静态素材，没有烘焙呼吸或视频帧缩放，因此去呼吸补偿为 1。15 张 PNG 在构建时合并成透明图集，并以内嵌 data URL 随引擎交付；运行时不请求网站、字体或外部图像。

引擎优先使用 constructed stylesheet，兼容桌面应用的 CSP；旧浏览器回退到 ShadowRoot 内 style，宿主如有严格 CSP 需自行提供适当样式策略。本次桌面目标为 macOS 14 以上系统 WebView。

## 应用接入与检查

运行 `node tools/build-dot-status.cjs` 生成桌面应用内置脚本，再按项目 README 构建 Rust 应用。此命令不访问网络。应用使用 compact + integrated 模式，点击刷新时浮出单个深灰毛玻璃胶囊，动画、日志、进度和操作按钮共享一个背景；点击胶囊只暂停动画，不暂停采集。任务完成、错误、部分完成、取消分别使用对应静止阶段，并保留真实日志；复制结果显示“已复制”或“复制失败”。

测试命令：`node --test tests/*.test.cjs`。375/768/1440 缩放及状态测试属于自动化几何与生命周期检查；具体桌面交互以原生应用验收记录为准。
