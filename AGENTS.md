# 司聆维护指南

司聆是独立的 Windows 中文语音助手。桌面与 Tauri 宿主在 `apps/desktop/`，Python 语音服务在 `services/voice/`，共享 TypeScript 契约在 `packages/contracts/`。不把司聆并入司忆，也不更改应用身份或用户数据路径。

## 开发和检查

使用 Python 3.12 与 Node.js 22.12+。在测试虚拟环境中从锁文件安装，避免重算 npm、Python 或 Rust 的依赖版本：

```text
python -m pip install -r requirements-dev.lock
python -m pip install --no-deps --no-build-isolation -e .
npm ci
```

按改动范围运行以下现有检查，不把未执行的项写成通过：

```text
python -m ruff check services tests scripts
python -m ruff format --check services tests scripts
python -m mypy services/voice/src
python -m pytest -q
python scripts/r2_smoke.py
npm run test:ui
npm run typecheck
npm run build
```

Windows 启动和候选打包步骤见 [README](README.md)；CI 的浏览器、真实模型与 Windows 安装检查见 [工作流](.github/workflows/ci.yml)。涉及唤醒、听写、播报或托盘生命周期时，按 [QA 矩阵](docs/qa-matrix.md) 区分合成样本、冻结包、Windows CI 与 [实体设备](docs/windows-acceptance.md)。没有实际硬件证据时仍标为未验证。

## 数据、权限和发布

- 保留静音默认、显式模型下载与云 AI / 播报 / 开机启动的用户选择。音频留在本机和内存；云 AI 同意前不发送转写或上下文。
- 维持 loopback 会话认证、DPAPI 密钥保存、脱敏诊断和工具逐次确认边界。工具只能使用用户配置的白名单 ID，不接收任意路径、命令或脚本。
- 测试配置、模型缓存和诊断用专用目录。不要提交真实 API Key、用户转写、录音、模型缓存、安装包或个人 Windows 路径；环境变量仅在 `.env.example` 提供示例。
- 保持 Python 两份锁文件、npm 根锁文件和 Tauri 的 `Cargo.lock` 与各清单相符。不要为仅文档改动触发生产发布或改版本。
- 区分源码、CI 附件、GitHub 预发行和正式发布；用可核对的证据更新 README 与 [变更记录](CHANGELOG.md)。
