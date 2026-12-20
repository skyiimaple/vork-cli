declare module 'marked-terminal' {
  import type { MarkedExtension } from 'marked'

  export interface TerminalRendererOptions {
    reflowText?: boolean
    showSectionPrefix?: boolean
    width?: number
  }

  export function markedTerminal(
    options?: TerminalRendererOptions,
    highlightOptions?: Record<string, unknown>,
  ): MarkedExtension
}
