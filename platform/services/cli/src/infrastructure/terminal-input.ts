import { createInterface } from 'node:readline';

/** Terminal input used by the initialization commands. */
export interface TerminalInput {
  readonly isTerminal: boolean;
  readLine(): Promise<string>;
}

export const stdinInput: TerminalInput = {
  get isTerminal() {
    return process.stdin.isTTY === true;
  },

  /** Preserve spaces in the first line and allow a pipe to stay open after the newline. */
  async readLine() {
    const lines = createInterface({ input: process.stdin, crlfDelay: Infinity, terminal: false });
    try {
      for await (const line of lines) return line;
      return '';
    } finally {
      lines.close();
    }
  },
};
