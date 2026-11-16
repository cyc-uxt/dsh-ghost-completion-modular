# 第三方声明 / Third-Party Notices

本项目的代码以 [AGPL-3.0-or-later](LICENSE) 发布。内置词库中的部分条目派生自下列公开语料，
按其原许可使用；这里的声明随发行版一并提供。

## 1. prompts.chat（awesome-chatgpt-prompts）

- 来源：https://github.com/f/prompts.chat （`prompts.csv` / `PROMPTS.md`）
- 许可：**CC0 1.0 Universal（公共领域贡献）**
- 用途：`assets/builtin-dicts.json` 中 `constraints` 层的英文角色型提示词（如
  “Act as a Linux terminal.”、“Act as an interviewer, one question at a time.”）及其
  中文改写条目，均由此归纳而来。
- 说明：CC0 不要求署名；此处标注出于溯源与致谢。

## 2. Prompt Engineering Guide（dair-ai）

- 来源：https://github.com/dair-ai/Prompt-Engineering-Guide
  （`guides/prompts-advanced-usage.md`、`guides/prompts-reliability.md`、
  `guides/prompts-basic-usage.md`、`guides/prompts-intro.md`）
- 许可：**MIT**（以该仓库根目录的 `LICENSE` 为准）
- 用途：`constraints` 层中零样本 CoT、few-shot、事实性/边界约束类条目，例如
  “Let's think step by step.”、“Respond "Unsure about answer" if not sure.”、
  “Make sure your answer is exact and to the point.” 等及其变体。
- 依 MIT 要求保留其版权与许可声明：Copyright (c) dair-ai / Prompt Engineering Guide
  contributors，MIT License。

## 3. 原创内容

`nouns` 层（嵌入式/工具链/AI-DSH 领域名词）、`commands` 层（对应 DSH 内置斜杠命令）、
`directions`（领域轨迹）、中文约束条目的改写与组织，以及全部代码，均为本项目原创，
按 AGPL-3.0-or-later 授权。

## 4. 名称与商标

“DeepSeek”“DeepSeek Harness（DSH）”等名称归其权利人所有；本项目是第三方插件，
与 DeepSeek 官方无隶属关系，不使用其商标作为自身标识。

## 5. 社区词包（packs/）

`packs/` 目录下的词包由其作者各自授权。分发他人词包时请保留包内 `LICENSE` / `NOTICE`
字段（Ghost-Pack Schema v1 的 `license`、`author`、`homepage` 为可选字段）。
