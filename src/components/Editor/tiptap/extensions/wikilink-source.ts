/** wikilink 源码文本 `[[target|alias]]` 的解析与定位工具。 */

export interface ParsedWikilinkSource {
  target: string;
  alias: string;
  /** 在整个文本节点内的起止偏移，用于局部替换。 */
  from: number;
  to: number;
}

/**
 * 解析完整的 `[[target|alias]]` 文本（旧行为，保留给输入规则等调用方）。
 */
export function parseWikilinkSource(text: string): { target: string; alias: string } | null {
  const match = /^\[\[([^\]|]+)(?:\|([^\]]*))?\]\]$/.exec(text);
  if (!match) return null;
  const target = match[1].trim();
  if (!target) return null;
  return { target, alias: (match[2] || '').trim() };
}

/**
 * 从任意文本中找出第一个 wikilink 源码片段。
 *
 * Ctrl+单击把 atom 节点还原为源码后，光标编辑会让这个文本与前后文字处于同一个
 * text node；只匹配整节点会导致离开时无法还原，因此这里按子串定位。
 */
export function findWikilinkSourceInText(text: string): ParsedWikilinkSource | null {
  const match = /\[\[([^\]|]+)(?:\|([^\]]*))?\]\]/.exec(text);
  if (!match) return null;
  const target = match[1].trim();
  if (!target) return null;
  return {
    target,
    alias: (match[2] || '').trim(),
    from: match.index,
    to: match.index + match[0].length,
  };
}
