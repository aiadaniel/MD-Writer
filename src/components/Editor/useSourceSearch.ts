import { ref } from 'vue';

interface UseSourceSearchOptions {
  /** 获取 textarea 元素 */
  getTextarea: () => HTMLTextAreaElement | null;
  /** 获取当前文本内容 */
  getContent: () => string;
  /** 文本变更后同步回父组件 */
  onContentChange: (content: string) => void;
  /** 跳转时让打字机滚动让位 */
  onBeforeNavigate?: () => void;
  /** 跳转后回调，参数为匹配所在行号（1-based），调用方用 gotoLine 跳转 */
  onAfterNavigate?: (line: number) => void;
}

interface SearchMatch {
  from: number;
  to: number;
}

export function useSourceSearch(options: UseSourceSearchOptions) {
  const isSearchVisible = ref(false);
  const searchMatchCount = ref(0);
  const searchCurrentIndex = ref(0);
  const searchRegexError = ref(false);

  let searchQuery = '';
  let caseSensitive = false;
  let useRegex = false;
  const currentMatches = ref<SearchMatch[]>([]);

  function findMatches(query: string): SearchMatch[] {
    if (!query) return [];
    const content = options.getContent();
    if (!content) return [];

    if (useRegex) {
      let regex: RegExp;
      try {
        regex = new RegExp(query, caseSensitive ? 'g' : 'gi');
      } catch {
        searchRegexError.value = true;
        return [];
      }
      searchRegexError.value = false;

      const results: SearchMatch[] = [];
      let m: RegExpExecArray | null;
      regex.lastIndex = 0;
      while ((m = regex.exec(content)) !== null) {
        results.push({ from: m.index, to: m.index + m[0].length });
        if (m[0].length === 0) regex.lastIndex++;
      }
      return results;
    }

    const searchText = caseSensitive ? query : query.toLowerCase();
    const contentSearch = caseSensitive ? content : content.toLowerCase();
    const results: SearchMatch[] = [];
    let index = 0;
    while ((index = contentSearch.indexOf(searchText, index)) !== -1) {
      results.push({ from: index, to: index + query.length });
      index += 1;
    }
    return results;
  }

  function expandReplacement(replacement: string, match: RegExpExecArray | string[]): string {
    return replacement.replace(/\$\$|\$(\d|&)/g, (token, group) => {
      if (token === '$$') return '$';
      if (group === '&') return match[0];
      return match[Number(group)] ?? '';
    });
  }

  function resolveReplacement(replacement: string, match: SearchMatch): string {
    if (!useRegex) return replacement;
    const content = options.getContent();
    const matchedText = content.slice(match.from, match.to);
    let m: RegExpExecArray | null;
    try {
      m = new RegExp(searchQuery, caseSensitive ? 'g' : 'gi').exec(matchedText);
    } catch {
      m = null;
    }
    return expandReplacement(replacement, m ?? ['']);
  }

  function scrollToMatch(index: number) {
    if (index < 0 || index >= currentMatches.value.length) return;
    const ta = options.getTextarea();
    if (!ta) return;

    const match = currentMatches.value[index];
    options.onBeforeNavigate?.();

    // 计算匹配所在行号，交给调用方用 gotoLine 跳转
    const before = ta.value.slice(0, match.from);
    const line = before.split('\n').length + 1;
    options.onAfterNavigate?.(line);
  }

  function onSearchQuery(query: string) {
    searchQuery = query;
    currentMatches.value = findMatches(query);
    searchMatchCount.value = currentMatches.value.length;
    searchCurrentIndex.value = currentMatches.value.length > 0 ? 1 : 0;
    if (currentMatches.value.length > 0) scrollToMatch(0);
  }

  function onSearchCaseSensitive(sensitive: boolean) {
    caseSensitive = sensitive;
    onSearchQuery(searchQuery);
  }

  function onSearchUseRegex(enabled: boolean) {
    useRegex = enabled;
    onSearchQuery(searchQuery);
  }

  function onSearchNext() {
    if (searchMatchCount.value === 0) return;
    searchCurrentIndex.value =
      searchCurrentIndex.value >= searchMatchCount.value ? 1 : searchCurrentIndex.value + 1;
    scrollToMatch(searchCurrentIndex.value - 1);
  }

  function onSearchPrev() {
    if (searchMatchCount.value === 0) return;
    searchCurrentIndex.value =
      searchCurrentIndex.value <= 1 ? searchMatchCount.value : searchCurrentIndex.value - 1;
    scrollToMatch(searchCurrentIndex.value - 1);
  }

  function onSearchReplace(replacement: string) {
    if (currentMatches.value.length === 0) return;
    const ta = options.getTextarea();
    if (!ta) return;
    const idx = searchCurrentIndex.value - 1;
    if (idx < 0 || idx >= currentMatches.value.length) return;
    const match = currentMatches.value[idx];

    const resolved = resolveReplacement(replacement, match);
    ta.setRangeText(resolved, match.from, match.to, 'end');
    options.onContentChange(ta.value);

    currentMatches.value = findMatches(searchQuery);
    searchMatchCount.value = currentMatches.value.length;
    if (searchCurrentIndex.value > currentMatches.value.length) {
      searchCurrentIndex.value = currentMatches.value.length > 0 ? 1 : 0;
    }
    if (currentMatches.value.length > 0) scrollToMatch(searchCurrentIndex.value - 1);
  }

  function onSearchReplaceAll(replacement: string) {
    if (currentMatches.value.length === 0) return;
    const ta = options.getTextarea();
    if (!ta) return;

    // 从后往前替换，避免位置偏移
    const sorted = [...currentMatches.value].sort((a, b) => b.from - a.from);
    for (const match of sorted) {
      const resolved = resolveReplacement(replacement, match);
      ta.setRangeText(resolved, match.from, match.to, 'end');
    }
    options.onContentChange(ta.value);

    currentMatches.value = findMatches(searchQuery);
    searchMatchCount.value = currentMatches.value.length;
    searchCurrentIndex.value = 0;
  }

  function openSearch() {
    isSearchVisible.value = true;
  }

  function closeSearch() {
    isSearchVisible.value = false;
    searchMatchCount.value = 0;
    searchCurrentIndex.value = 0;
    searchRegexError.value = false;
    searchQuery = '';
    currentMatches.value = [];
  }

  return {
    isSearchVisible,
    searchMatchCount,
    searchCurrentIndex,
    searchRegexError,
    currentMatches,
    onSearchQuery,
    onSearchCaseSensitive,
    onSearchUseRegex,
    onSearchNext,
    onSearchPrev,
    onSearchReplace,
    onSearchReplaceAll,
    openSearch,
    closeSearch,
  };
}
