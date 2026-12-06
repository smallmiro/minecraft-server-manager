import { afterAll, beforeAll } from 'vitest';

/** Model terminal input for tests that supply answers through interactive prompt doubles. */
export function useTerminalInput(): void {
  const descriptor = Object.getOwnPropertyDescriptor(process.stdin, 'isTTY');
  beforeAll(() => {
    Object.defineProperty(process.stdin, 'isTTY', { configurable: true, value: true });
  });
  afterAll(() => {
    if (descriptor) Object.defineProperty(process.stdin, 'isTTY', descriptor);
    else Reflect.deleteProperty(process.stdin, 'isTTY');
  });
}
