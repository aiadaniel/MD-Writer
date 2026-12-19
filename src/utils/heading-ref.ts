/**
 * 当前文档标题引用（heading reference）的路径工具。
 *
 * 引用复用 wikilink 语法，target 形如 `#第一章›1.1 概述`：
 * - `#` 前缀把它和文件 wikilink 区分开；
 * - `›` 连接层级路径；
 * - 同名标题在路径末段追加 `@n`（n ≥ 2）区分。
 *
 * 转义规则（wikilink 的 target 正则不接受 `|` 与 `]`）：
 * - `%` / `|` / `]` → 百分号编码；
 * - `\` / `›` / `@` → 反斜杠转义。
 *
 * 本模块是纯函数，不依赖 ProseMirror / DOM，便于单测穷举边界。
 */
export const HEADING_REF_PREFIX = '#';
export const HEADING_REF_SEPARATOR = '›';

export interface HeadingRefSegment {
  text: string;
  /** 同名序号，1-based。1 表示首个，不写入源码。 */
  occurrence: number;
}

export interface HeadingRefPath {
  pos: number;
  level: number;
  text: string;
  /** 带 `#` 前缀的完整 target，直接写进 wikilink 节点。 */
  target: string;
  segments: HeadingRefSegment[];
}

export interface HeadingRefOutlineItem {
  pos: number;
  level: number;
  text: string;
}

/** target 是否形如标题引用（`#` 开头且后面有内容）。 */
export function isHeadingRefTarget(target: string): boolean {
  const trimmed = target.trim();
  return trimmed.startsWith(HEADING_REF_PREFIX) && trimmed.length > 1;
}

function escapeSegmentText(text: string): string {
  return text
    .replace(/%/g, '%25')
    .replace(/\|/g, '%7C')
    .replace(/\]/g, '%5D')
    .replace(/\\/g, '\\\\')
    .replace(/›/g, '\\›')
    .replace(/@/g, '\\@');
}

function unescapeSegmentText(raw: string): string {
  let out = '';
  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    if (ch === '\\' && i + 1 < raw.length) {
      out += raw[i + 1];
      i += 1;
      continue;
    }
    if (ch === '%' && i + 2 < raw.length) {
      const code = raw.slice(i + 1, i + 3).toUpperCase();
      const decoded = code === '25' ? '%' : code === '7C' ? '|' : code === '5D' ? ']' : null;
      if (decoded !== null) {
        out += decoded;
        i += 2;
        continue;
      }
    }
    out += ch;
  }
  return out;
}

function encodeSegment(segment: HeadingRefSegment): string {
  const base = escapeSegmentText(segment.text);
  return segment.occurrence > 1 ? `${base}@${segment.occurrence}` : base;
}

/** 把层级路径编码成 wikilink target（含 `#` 前缀）。 */
export function encodeHeadingRefPath(segments: readonly HeadingRefSegment[]): string {
  return HEADING_REF_PREFIX + segments.map(encodeSegment).join(HEADING_REF_SEPARATOR);
}

/**
 * 解析 wikilink target 为层级路径；格式不合法返回 null。
 * 只把「未转义的 @ + 纯数字」当作同名序号。
 */
export function decodeHeadingRefPath(target: string): HeadingRefSegment[] | null {
  if (!isHeadingRefTarget(target)) return null;
  const body = target.trim().slice(1);
  const rawSegments: string[] = [];
  let current = '';
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (ch === '\\' && i + 1 < body.length) {
      current += ch + body[i + 1];
      i += 1;
      continue;
    }
    if (ch === HEADING_REF_SEPARATOR) {
      rawSegments.push(current);
      current = '';
      continue;
    }
    current += ch;
  }
  rawSegments.push(current);

  const segments: HeadingRefSegment[] = [];
  for (const raw of rawSegments) {
    // 找到末尾未转义的 `@digits`
    let markerAt = -1;
    for (let i = 0; i < raw.length; i += 1) {
      if (raw[i] === '\\') {
        i += 1;
        continue;
      }
      if (raw[i] !== '@') continue;
      const digits = raw.slice(i + 1);
      if (/^\d+$/.test(digits)) markerAt = i;
    }
    if (markerAt < 0) {
      segments.push({ text: unescapeSegmentText(raw), occurrence: 1 });
      continue;
    }
    const occurrence = Number.parseInt(raw.slice(markerAt + 1), 10);
    if (!Number.isInteger(occurrence) || occurrence < 1) return null;
    segments.push({
      text: unescapeSegmentText(raw.slice(0, markerAt)),
      occurrence,
    });
  }
  return segments.length > 0 ? segments : null;
}

/** 别名里会破坏 wikilink 语法的字符做百分号编码。 */
export function encodeHeadingRefAlias(text: string): string {
  return text.replace(/%/g, '%25').replace(/\|/g, '%7C').replace(/\]/g, '%5D');
}

/** 还原别名里的百分号编码。 */
export function decodeHeadingRefAlias(alias: string): string {
  return alias.replace(/%25/g, '%').replace(/%7C/g, '|').replace(/%5D/g, ']');
}

/**
 * 为文档大纲的每个标题生成引用路径。
 * 栈按 level 维护父级；同名序号按「同一父路径 + 同层级 + 同文字」计数。
 */
export function buildHeadingRefPaths(items: readonly HeadingRefOutlineItem[]): HeadingRefPath[] {
  const stack: HeadingRefPath[] = [];
  const counts = new Map<string, number>();
  const paths: HeadingRefPath[] = [];

  for (const item of items) {
    while (stack.length > 0 && stack[stack.length - 1].level >= item.level) {
      stack.pop();
    }
    const parent = stack[stack.length - 1];
    const text = item.text.trim() || '无标题';
    const parentTarget = parent?.target ?? '';
    const key = `${parentTarget}\u0000${item.level}\u0000${text}`;
    const occurrence = (counts.get(key) ?? 0) + 1;
    counts.set(key, occurrence);

    const segments = [...(parent?.segments ?? []), { text, occurrence }];
    const path: HeadingRefPath = {
      pos: item.pos,
      level: item.level,
      text,
      target: encodeHeadingRefPath(segments),
      segments,
    };
    paths.push(path);
    stack.push(path);
  }

  return paths;
}

function sameSegments(
  a: readonly HeadingRefSegment[],
  b: readonly HeadingRefSegment[],
  ignoreOccurrence: boolean,
): boolean {
  if (a.length !== b.length) return false;
  return a.every(
    (segment, index) =>
      segment.text === b[index].text &&
      (ignoreOccurrence || segment.occurrence === b[index].occurrence),
  );
}

/**
 * 按 target 查找当前文档的标题路径。
 * 依次尝试：完整路径精确匹配 → 忽略同名序号 → 仅末段文字匹配（标题被移动层级时的兜底）。
 */
export function findHeadingRefPath(
  target: string,
  paths: readonly HeadingRefPath[],
): HeadingRefPath | null {
  const segments = decodeHeadingRefPath(target);
  if (!segments) return null;

  const exact = paths.find((path) => sameSegments(path.segments, segments, false));
  if (exact) return exact;

  const loose = paths.find((path) => sameSegments(path.segments, segments, true));
  if (loose) return loose;

  const last = segments[segments.length - 1];
  return (
    paths.find(
      (path) =>
        path.segments[path.segments.length - 1].text === last.text &&
        path.segments[path.segments.length - 1].occurrence === last.occurrence,
    ) ?? null
  );
}
