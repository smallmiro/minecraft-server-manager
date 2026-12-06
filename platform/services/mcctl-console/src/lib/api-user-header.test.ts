import { describe, it, expect } from 'vitest';
import { apiUserHeader } from './api-user-header';

describe('apiUserHeader', () => {
  it('uses the name when it is printable ASCII', () => {
    expect(apiUserHeader({ name: 'bob', email: 'bob@example.com' })).toBe('bob');
  });

  it('falls back to the email for an empty or non-ASCII name', () => {
    expect(apiUserHeader({ name: '', email: 'carol@example.com' })).toBe('carol@example.com');
    expect(apiUserHeader({ name: '오준환', email: 'dave@example.com' })).toBe('dave@example.com');
    expect(apiUserHeader({ name: 'Zoë', email: 'zoe@example.com' })).toBe('zoe@example.com');
  });
});
