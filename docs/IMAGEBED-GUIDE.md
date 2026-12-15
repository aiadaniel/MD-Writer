# 图床配置指南

MD Writer 支持将图片上传到远程图床，替代默认的本地 `.images/` 存储。开启后，粘贴或拖入的图片直接上传到远程并插入公网 URL，不再要求先保存文档。

## 快速开始

1. 打开 **设置 → 图床**
2. 点击「+ 添加」，选择一个 S3 预设（如阿里云 OSS）
3. 填写 Bucket、Region、Access Key 等字段
4. 点击「测试上传」验证连通性
5. 打开「启用图床」总开关
6. 在编辑器中粘贴或拖入图片 → 自动上传到远程

## S3 兼容存储

支持五个内置预设：

| 预设 | 说明 |
|---|---|
| 阿里云 OSS | S3 兼容端点，2025-03-20 起新用户内地地域须绑自定义域名 |
| 腾讯云 COS | Bucket 名为「自定义名称-APPID」格式（如 md-writer-1250000000），endpoint 地域须与桶一致 |
| 华为 OBS | 仅 path-style，payload hash 必须 UNSIGNED-PAYLOAD |
| MinIO | 自建对象存储，常为 http |
| 通用 S3 | 兜底模板，全部字段需用户填写 |

### 配置字段

- **Endpoint**：不含协议的主机名（如 `s3.us-east-1.amazonaws.com`），scheme 由预设提供
- **Bucket**：存储桶名称（腾讯云 COS 须为「自定义名称-APPID」格式，如 `md-writer-1250000000`）
- **Region**：地域（如 `us-east-1`、`oss-cn-hangzhou`）
- **Access Key ID**：非密钥，直接存配置文件
- **Secret Access Key**：加密后存配置文件（配置文件中不含明文）。输入框失焦即自动加密保存，写成功后字段下方显示「✓ 已加密保存到配置文件」
- **Public URL Template**：公网访问模板，支持 `{bucket}` / `{region}` / `{key}` 占位符
- **Path Style**：是否使用 path-style URL（`endpoint/bucket/key`）而非 virtual-hosted（`bucket.endpoint/key`）

### 凭据安全

- Secret Access Key 经 AES-256-GCM 加密后存入配置文件（`enc:v1:` 前缀），密钥由本机用户目录派生
  - macOS → Keychain
  - Windows → Credential Manager
  - Linux → Secret Service (libsecret)
- 配置文件 `~/.md-writer/imagebed-config.json` 仅含非敏感字段
- 删除 Provider 时其加密凭据一并移除
- 加密保存失败时面板显示「⚠ 凭据加密保存失败，暂以明文保留（原因）」，功能不中断
- 重新打开设置面板会提示「✓ 已保存过密钥」，无需重复输入；只有要更换密钥时才需要重新填写

## 图片处理

- **格式白名单**：默认 `image/png, image/jpeg, image/webp, image/gif, image/svg+xml`
- **大小上限**：默认 10MB，可在设置中调整
- **压缩**：开启后按质量参数（默认 0.85）编码 JPEG/WebP；超过上限时自动降质量重试
- **缩放**：最大边长默认 2560px，仅缩小不放大，保持宽高比
- **格式转换**：可选转 WebP（仅 PNG/JPEG），默认关闭
- **SVG / GIF**：不压缩只校验
- **透明通道**：PNG→JPEG 转换前检测 alpha 通道，有透明则保持 PNG/WebP

## 对象键命名

格式：`{keyPrefix}/{文档主文件名}/{图片文件名.后缀}`

- `keyPrefix`：默认 `md-writer`，可自定义多级（如 `notes/2026`）
- 文档未保存时用 `未命名文档`
- 同名冲突自动追加 `-2`、`-3`…

## SSO / STS 范围说明

本期不支持 IAM Identity Center / 企业 SSO 临时凭据获取与刷新。配置中的 `sessionToken` 字段已为 STS 场景预留位置，未来版本可扩展。

## 索引文件

上传记录保存在 `~/.md-writer/imagebed-index.json`，包含每次上传的 URL、key、文件名、大小、MIME 类型、sha256 和 Markdown 引用。图片管理界面基于此文件展示和删除。
