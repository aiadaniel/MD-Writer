/**
 * 图床对象键（object key）生成工具。
 *
 * 格式：{keyPrefix}/{文档主文件名}/{图片文件名.后缀}
 * 纯函数，无副作用，便于 Vitest 覆盖。
 */

/** 默认前缀。 */
const DEFAULT_KEY_PREFIX = 'md-writer';

/** 未保存文档时使用的目录名。 */
const UNTITLED_DOCUMENT = '未命名文档';

/**
 * 安全化单个 key 段：去掉路径分隔符、控制字符、`..` 段，
 * 保留中文与空格。空段返回空串。
 */
export function sanitizeKeySegment(raw: string): string {
  // 去掉控制字符（0x00–0x1F, 0x7F）。按码点过滤，避免正则里的控制字符字面量。
  let cleaned = Array.from(raw)
    .filter((ch) => {
      const code = ch.codePointAt(0) ?? 0;
      return code > 0x1f && code !== 0x7f;
    })
    .join('');
  // 去掉路径分隔符
  cleaned = cleaned.replace(/[/\\]/g, '');
  // 去掉 `..` 段（防止穿越）
  cleaned = cleaned.replace(/\.\./g, '');
  // 去掉首尾空白
  cleaned = cleaned.trim();
  return cleaned;
}

/**
 * 规范化 key 前缀：去除首尾 `/`，禁止空段与 `..` 段，
 * 允许多级（如 `notes/2026`）。留空时回退到默认值 `md-writer`。
 */
export function normalizeKeyPrefix(raw: string): string {
  let prefix = raw.trim();
  // 去除首尾斜杠
  prefix = prefix.replace(/^\/+|\/+$/g, '');
  // 按 `/` 分段，过滤空段与 `..` 段
  const segments = prefix
    .split('/')
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && s !== '..');
  if (segments.length === 0) {
    return DEFAULT_KEY_PREFIX;
  }
  return segments.join('/');
}

/**
 * 从文档路径提取主文件名（去掉 .md / .markdown 后缀）。
 * 文档尚未保存时返回 `未命名文档`。
 */
export function documentBaseName(documentPath: string | null | undefined): string {
  if (!documentPath) return UNTITLED_DOCUMENT;
  const name = documentPath.split(/[\\/]/).pop() || UNTITLED_DOCUMENT;
  const dot = name.lastIndexOf('.');
  const base = dot > 0 ? name.slice(0, dot) : name;
  return sanitizeKeySegment(base) || UNTITLED_DOCUMENT;
}

/**
 * 生成图床对象键。
 *
 * @param documentPath 当前文档路径（null/undefined 表示未保存）
 * @param fileName     图片文件名（含后缀）
 * @param keyPrefix    全局前缀（省略时用默认值 `md-writer`）
 */
export function buildObjectKey(
  documentPath: string | null | undefined,
  fileName: string,
  keyPrefix?: string,
): string {
  const prefix = normalizeKeyPrefix(keyPrefix ?? DEFAULT_KEY_PREFIX);
  const docName = documentBaseName(documentPath);
  const safeFileName = sanitizeKeySegment(fileName);
  return `${prefix}/${docName}/${safeFileName}`;
}

/**
 * 处理同名冲突：若 key 已存在于索引中，在文件名后追加 `-2`、`-3`…
 *
 * @param existingKeys 已存在的 key 集合（来自索引记录）
 * @param key          原始 key
 * @returns 不冲突的 key
 */
export function nextAvailableKey(existingKeys: Set<string>, key: string): string {
  if (!existingKeys.has(key)) return key;
  // 拆出最后一段（文件名），追加序号
  const lastSlash = key.lastIndexOf('/');
  const prefix = lastSlash >= 0 ? key.slice(0, lastSlash + 1) : '';
  const fileName = lastSlash >= 0 ? key.slice(lastSlash + 1) : key;
  // 拆出后缀
  const dot = fileName.lastIndexOf('.');
  const stem = dot > 0 ? fileName.slice(0, dot) : fileName;
  const ext = dot > 0 ? fileName.slice(dot) : '';
  for (let i = 2; i <= 100; i++) {
    const candidate = `${prefix}${stem}-${i}${ext}`;
    if (!existingKeys.has(candidate)) return candidate;
  }
  // 极端情况：100 个同名都冲突，返回带时间戳的
  return `${prefix}${stem}-${Date.now()}${ext}`;
}
