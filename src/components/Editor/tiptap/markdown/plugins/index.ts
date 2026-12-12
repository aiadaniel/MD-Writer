import type { Schema } from '@tiptap/pm/model';
import type Token from 'markdown-it/lib/token.mjs';
import type { MarkdownParseState, TokenHandler } from '../parser';
import type { NodeSerializer } from '../serializer';
import { calloutMarkdownPlugin } from './callout';
import { deflistMarkdownPlugin } from './deflist';
import { footnoteMarkdownPlugin } from './footnote';
import { frontmatterMarkdownPlugin } from './frontmatter';
import { mathMarkdownPlugin } from './math';
import { mermaidMarkdownPlugin } from './mermaid';
import { wikilinkMarkdownPlugin } from './wikilink';
import { abbreviationMarkdownPlugin } from './abbr';
import { tocMarkdownPlugin } from './toc';
import { tableWidthMarkdownPlugin } from './table-width';
import { tableMergeMarkdownPlugin } from './table-merge';
import { emojiMarkdownPlugin } from './emoji';

export interface PreprocessContext {
  content: string;
}

export type PreprocessResult<T = unknown> = {
  content: string;
  data?: T;
};

export interface Preprocessor<T = unknown> {
  name: string;
  preprocess(context: PreprocessContext): PreprocessResult<T>;
  beforeParse?(state: MarkdownParseState, data: T): void;
}

export type FenceHandler = (
  state: MarkdownParseState,
  token: Token,
  language: string | null,
  content: string,
) => boolean;

export type TokenInterceptor = (
  state: MarkdownParseState,
  token: Token,
  tokens: Token[],
  index: number,
) => boolean;

/** 行内占位拦截：处理 paragraph inline children 里的 html_inline 占位
 *  （如脚注引用注释），命中则返回 true 表示已由插件消费该 token。 */
export type InlineInterceptor = (state: MarkdownParseState, token: Token) => boolean;

export interface MarkdownSyntaxPlugin {
  name: string;
  preprocessor?: (schema: Schema) => Preprocessor | null;
  fenceHandler?: (schema: Schema) => FenceHandler | null;
  tokenInterceptor?: (schema: Schema) => TokenInterceptor | null;
  inlineInterceptor?: (schema: Schema) => InlineInterceptor | null;
  tokenHandlers?: (schema: Schema) => Record<string, TokenHandler>;
  nodeSerializers?: Record<string, NodeSerializer>;
}

export const markdownSyntaxPlugins = [
  frontmatterMarkdownPlugin,
  calloutMarkdownPlugin,
  mathMarkdownPlugin,
  mermaidMarkdownPlugin,
  wikilinkMarkdownPlugin,
  deflistMarkdownPlugin,
  footnoteMarkdownPlugin,
  abbreviationMarkdownPlugin,
  tocMarkdownPlugin,
  tableWidthMarkdownPlugin,
  tableMergeMarkdownPlugin,
  emojiMarkdownPlugin,
] satisfies MarkdownSyntaxPlugin[];

export function getPluginTokenHandlers(schema: Schema): Record<string, TokenHandler> {
  return Object.assign(
    {},
    ...markdownSyntaxPlugins.map((plugin) => plugin.tokenHandlers?.(schema) ?? {}),
  );
}

export function getPluginNodeSerializers(): Record<string, NodeSerializer> {
  return Object.assign(
    {},
    ...markdownSyntaxPlugins.map((plugin) => plugin.nodeSerializers ?? {}),
  );
}

export function getPluginFenceHandlers(schema: Schema): FenceHandler[] {
  return markdownSyntaxPlugins.flatMap((plugin) => {
    const handler = plugin.fenceHandler?.(schema);
    return handler ? [handler] : [];
  });
}

export function getPluginTokenInterceptors(schema: Schema): TokenInterceptor[] {
  return markdownSyntaxPlugins.flatMap((plugin) => {
    const interceptor = plugin.tokenInterceptor?.(schema);
    return interceptor ? [interceptor] : [];
  });
}

export function getPluginInlineInterceptors(schema: Schema): InlineInterceptor[] {
  return markdownSyntaxPlugins.flatMap((plugin) => {
    const interceptor = plugin.inlineInterceptor?.(schema);
    return interceptor ? [interceptor] : [];
  });
}

export function getPluginPreprocessors(schema: Schema): Preprocessor[] {
  return markdownSyntaxPlugins.flatMap((plugin) => {
    const preprocessor = plugin.preprocessor?.(schema);
    return preprocessor ? [preprocessor] : [];
  });
}
