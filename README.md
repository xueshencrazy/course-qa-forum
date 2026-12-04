# course-qa-forum

一个 **Tampermonkey 油猴脚本**：在 **智慧树课程问答** 和 **polymas hike 教学中心讨论区** 里提问、回答，可选接 AI 生成内容。

不需要 Node、不需要 CDP、不用起进程 —— 打开网页，右下角就有面板。

<p align="center">
  <img src="docs/images/panel-ask.png" width="310" alt="智慧树提问页的面板">
  <img src="docs/images/panel-list.png" width="310" alt="polymas 任务列表的面板">
</p>

<p align="center"><sub>左：智慧树提问页　右：polymas 任务列表（读取列表后的日志）</sub></p>

> 图为面板本身的样子；实际使用时它浮在页面右下角，可拖动、可折叠。

## 安装

1. 浏览器装 [Tampermonkey](https://www.tampermonkey.net/)
2. 打开 **[最新 Release 里的 `course-qa-helper.user.js`](https://github.com/xueshencrazy/course-qa-forum/releases/latest/download/course-qa-helper.user.js)**，Tampermonkey 会弹安装页
   - 也可以在 [Releases](https://github.com/xueshencrazy/course-qa-forum/releases) 页面挑指定版本，或直接用仓库里的 [`userscript/course-qa-helper.user.js`](userscript/course-qa-helper.user.js)
3. 打开课程页面，右下角出现「课程问答助手」面板

脚本的 `@updateURL` / `@downloadURL` 指向 `releases/latest/download/...`，所以以后发新版本，Tampermonkey 检查更新就能直接升级。

## 面板会按页面自动切换

| 你在哪 | 面板显示 | 能做什么 |
|---|---|---|
| 智慧树课程问答首页 | 智慧树 · 提问 | 读取列表 / 单条或批量提问 |
| 智慧树题目详情页 | 智慧树 · 回答 | 回答当前这道题 |
| polymas 创建话题页 | polymas · 发讨论 | 单条或批量发讨论 |
| polymas 讨论详情页 | polymas · 回复讨论 | 回复当前话题 |
| polymas 任务列表 | polymas · 任务列表 | 读取列表 / AI 批量提问 / 打开创建页 |
| 登录页 / 其他页 | 提示文案 | 按钮置灰，不乱点 |

批量：文本框里**每行一条**，条数框决定处理前几条，间隔可在设置里改。

## 脚本的九个模块

脚本里每个模块前都有一段注释说明「为什么这么做」，对应关系如下：

| # | 模块 | 做什么 / 为什么 |
|---|---|---|
| 1 | 基础工具 | `setValue` 用原生 setter + `input` 事件（输入框拿不到焦点）；`clickByText` 用 JS click（坐标点击时灵时不灵）；`waitFor` 等 SPA 渲染 |
| 2 | 设置与预设 | 服务商预设（DeepSeek / OpenAI / 自定义）、Key、模型、代理前缀、批量间隔、自动执行；存在 localStorage |
| 3 | 批量队列 | 进度**先落盘再发布**，polymas 发完会重载页面，否则会无限重复第一条 |
| 4 | 站点与页面识别 | 智慧树是 hash 路由，polymas 是路径路由，两者都要判断 |
| 5 | 智慧树 | `.ask-btn` 提问、`.my-answer-btn` 回答；点击被吞时直接改组件状态或调 `UpdateBtn()` |
| 6 | polymas | 创建页 tiptap 用 `execCommand('insertText')`；发布/发送按钮必须 JS click |
| 7 | AI | OpenAI 兼容 `/chat/completions`；提问时把列表里已有题目一并发给模型，要求不重复 |
| 8 | 能力判定 | 按页面类型决定面板能做什么；列表页没有输入框，所以按钮是灰的 |
| 9 | 面板 UI | 面板只创建一次，路由变化只刷新状态，不重建（否则会清空输入和日志） |

## AI（可选）

设置里填 **API Key** 即启用，按 OpenAI 兼容格式调用：

<img src="docs/images/panel-settings.png" width="300" align="right" alt="设置面板">

```
POST {接口地址}/chat/completions
Authorization: Bearer <key>
```

| 设置项 | 说明 |
|---|---|
| 服务商 | DeepSeek / OpenAI / 自定义，切换时自动填地址和模型 |
| 接口地址 | 如 `https://api.deepseek.com/v1` |
| API Key | 只存在你浏览器本地 |
| 模型 | 如 `deepseek-chat`、`gpt-4o-mini` |
| 代理前缀 | 接口被 CSP/CORS 拦时用，支持 `{url}` 占位 |
| 批量间隔 | 秒，默认 6 |
| 生成后自动执行 | 勾上则 AI 生成完直接发布 |

- **提问页**点 `AI`：参考当前列表里的题目生成 N 个新问题，填进文本框
- **回答页**点 `AI`：抓当前题面生成 1～3 句回答
- 「题目/主题」框可手填，回答页留空会自动抓当前题目

**设置按域名分开存**：智慧树和 polymas 是两个域，Key 要各配一次。省事的做法是在一个站点配好后点「复制配置」，到另一个站点点「粘贴配置」。

**OpenAI 官方域名在浏览器里会被 CORS 拦**，用 DeepSeek 或中转地址；「测试连接」会告诉你通不通。

## 已知限制

- **批量回答做不到全自动**：答案要填在题目详情页，而列表卡片不带题目 id，脚本无法从列表定位到某一道题
- 智慧树的教师「模块讨论」题是只读的，没有「我来回答」
- 批量时若页面在发布途中重载，那一条会被跳过（宁可漏发，不重复发）
- 删除帖子仍需在页面里手动操作（删除接口需要页面内生成的加密参数）

## 许可

MIT。`LICENSE` 是标准英文原文（GitHub 自动识别为 MIT License），中文参考译文在 [`docs/license-zh-CN.md`](docs/license-zh-CN.md)，仅供参考、不具法律效力。

脚本头部注释与面板底部均保留作者署名；二次分发请保留出处。
