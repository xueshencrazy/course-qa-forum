---
name: course-qa-forum
description: Use when the user wants to post questions or answers on a course Q&A / discussion board through the Tampermonkey userscript — 智慧树课程问答 (qah5.zhihuishu.com) and polymas hike 教学中心 (hike-teaching-center.polymas.com). Covers installing the userscript, page-aware posting and batch posting that survives reloads, optional AI generation through an OpenAI-compatible endpoint, and the known limitations of each site.
---

# 课程问答助手（油猴脚本）

一个跑在浏览器里的 Tampermonkey 脚本，在**智慧树课程问答**和 **polymas hike 教学中心讨论区**里提问 / 回答，可选接 AI 生成内容。

不依赖 Node、不依赖 CDP、不用起进程 —— 打开网页就有面板。

## 安装

1. 浏览器装 Tampermonkey
2. 打开 `userscript/course-qa-helper.user.js` 的 raw 地址，Tampermonkey 会弹安装页；或新建脚本粘贴全文
3. 打开课程页面，右下角出现「课程问答助手」

## 面板按页面自动切换能力

| 页面 | 面板显示 | 能做什么 |
|---|---|---|
| 智慧树课程问答首页 | 智慧树 · 提问 | 读取列表 / 单条或批量提问 |
| 智慧树题目详情页 | 智慧树 · 回答 | 回答当前这道题 |
| polymas 创建话题页 | polymas · 发讨论 | 单条或批量发讨论 |
| polymas 讨论详情页 | polymas · 回复讨论 | 回复当前话题 |
| polymas 任务列表 | polymas · 任务列表 | 读取列表 / AI 批量提问 / 打开创建页 |
| 登录页 | 请先登录 | 只提示，不动作 |

## 三条使用要点

1. **写入靠原生 setter + JS click**。这两个站点的输入框经常拿不到焦点、按钮坐标点击也时常无效，脚本已经按这个规律实现，不要改成模拟键盘输入。
2. **批量进度先落盘再发布**。polymas 每发一条会重载页面，进度必须提前写进 localStorage，否则会无限重复第一条。
3. **设置按域名分开存**。智慧树和 polymas 是两个域，API Key 各配一次；用「复制配置 / 粘贴配置」在站点之间搬运。

## AI（可选）

设置里填 API Key 即启用，接口是 OpenAI 兼容格式（`{接口地址}/chat/completions` + `Authorization: Bearer`）。

- 提问页点 `AI`：把**当前列表里已有的题目**一起发给模型，要求不重复，生成 N 条填进文本框
- 回答页点 `AI`：抓当前题面，生成 1～3 句回答
- 勾「生成后自动执行」则生成完直接发

注意：OpenAI 官方域名在浏览器里会被 CORS 拦，用 DeepSeek 或中转地址；地址异常时可填「代理前缀」。

## 限制

- **批量回答做不到全自动**：答案必须填在题目详情页，列表卡片不带题目 id，脚本无法从列表定位到具体某题
- 智慧树的教师「模块讨论」题只读，没有「我来回答」
- 一条发失败时，明确报错会重试一次，之后跳过（宁可漏发，不重复发）

## 边界

只用于公开讨论的提问 / 回答，不代答考试、不刷分、不批量灌水。
