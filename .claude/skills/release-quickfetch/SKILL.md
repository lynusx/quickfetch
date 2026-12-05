---
name: release-quickfetch
description: QuickFetch 正式发版流程（更新 CHANGELOG、核对版本与分支、打 tag 触发 GitHub Release）。仅在用户明确要求发版、准备新版本或推送发布 tag 时使用。
---

# QuickFetch 正式发版流程

## 前置校验

1. 确认当前在 `main` 分支且工作区干净：`git status`、`git branch --show-current`。
2. 读取 `package.json` 的 `version`（例如 `3.12.0`），确认尚未存在同名 tag：`git tag -l v<version>`。
3. 运行全量质量门禁：`pnpm typecheck && pnpm lint && pnpm format:check && pnpm verify && pnpm knip`。

## 补写 CHANGELOG（关键防踩坑）

4. 在 `CHANGELOG.md` 顶部补充 `## v<version>` 段落（可参考既有版本格式）。
5. **必须使用 `docs:` 或 `chore:` 前缀提交**（例如 `docs: 补充 v3.12.0 更新日志`）。
   - 切勿使用 `feat:` 或 `fix:`，否则 `.husky/commit-msg` 中的 `scripts/auto-version.cjs` 会再次递增 `package.json` 版本号并 amend 提交，导致与待发版本号错位。
6. 本地预检发行说明提取是否通过：
   ```bash
   node scripts/release-notes.cjs --version v<version> --ref HEAD --check
   ```

## 打 Tag 并推送（需用户确认后执行）

7. 向用户展示即将执行的命令，确认后再执行：
   ```bash
   git tag v<version>
   git push origin main
   git push origin v<version>
   ```
8. 推送 `v*.*.*` tag 时，`.husky/pre-push` 会自动复验 `CHANGELOG.md`；推送成功后 `.github/workflows/release.yml` 会执行校验、构建 Windows 安装包与免安装 zip，并以 `CHANGELOG.md` 对应段落生成 GitHub Release。
