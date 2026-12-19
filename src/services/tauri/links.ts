import { invokeCommand } from './client';
import { TAURI_COMMANDS } from './command-names';
import type { SearchBufferOverride } from './search';

export interface LinkScanOptions {
  requestId: string;
  rootPath: string;
  maxFiles?: number;
  maxFileBytes?: number;
  bufferOverrides?: SearchBufferOverride[];
}

export interface LinkOccurrence {
  sourcePath: string;
  line: number;
  column: number;
  rawTarget: string;
  alias: string;
  lineText: string;
  fromBuffer: boolean;
}

export interface LinkScanResponse {
  requestId: string;
  occurrences: LinkOccurrence[];
  scannedFiles: number;
  truncated: boolean;
  skippedLarge: number;
  elapsedMs: number;
}

export async function scanWorkspaceLinks(options: LinkScanOptions) {
  return invokeCommand<LinkScanResponse>(TAURI_COMMANDS.scanWorkspaceLinks, { options });
}
