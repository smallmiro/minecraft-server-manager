/**
 * PROXY protocol rules (#901): which server types speak it, and which
 * mc-router images can send it (per-route label since 1.56.0). Pure.
 */
import { describe, it, expect } from 'vitest';
import {
  PROXY_PROTOCOL_SERVER_TYPES,
  MIN_PROXY_PROTOCOL_ROUTER_VERSION,
  supportsProxyProtocol,
  proxyProtocolRouterProblem,
} from '../src/domain/server-spec/proxyProtocol.js';

describe('supportsProxyProtocol', () => {
  it('lists PAPER, PURPUR and FOLIA', () => {
    expect([...PROXY_PROTOCOL_SERVER_TYPES]).toEqual(['PAPER', 'PURPUR', 'FOLIA']);
  });

  it.each(['PAPER', 'paper', 'Purpur', 'FOLIA'])('accepts %s', (type) => {
    expect(supportsProxyProtocol(type)).toBe(true);
  });

  it.each(['FABRIC', 'VANILLA', 'SPIGOT', 'FORGE', '', 'PAPERX'])('rejects %j', (type) => {
    expect(supportsProxyProtocol(type)).toBe(false);
  });
});

describe('proxyProtocolRouterProblem', () => {
  it('needs mc-router 1.56.0', () => {
    expect(MIN_PROXY_PROTOCOL_ROUTER_VERSION).toBe('1.56.0');
  });

  it.each([
    [['itzg/mc-router:1.57.2']],
    [['itzg/mc-router:1.56.0', 'itzg/mc-router:1.57.2']],
    [['itzg/mc-router:v1.56.0']],
    [['itzg/mc-router:2.0']],
    [['itzg/mc-router:latest']],
    [['itzg/mc-router']],
    [['itzg/mc-router:main', undefined]],
    [[undefined, 'registry.local:5000/itzg/mc-router:1.60.1@sha256:abc']],
  ])('passes %j', (images) => {
    expect(proxyProtocolRouterProblem(images)).toBeUndefined();
  });

  it.each([
    [['itzg/mc-router:1.55.9'], 'itzg/mc-router:1.55.9'],
    [['itzg/mc-router:1.57.2', 'itzg/mc-router:1.47.1'], 'itzg/mc-router:1.47.1'],
    [['itzg/mc-router:latest', 'itzg/mc-router:1.9'], 'itzg/mc-router:1.9'],
    [['localhost:5000/mc-router:1.20.0@sha256:abc'], 'localhost:5000/mc-router:1.20.0@sha256:abc'],
  ])('refuses %j as too old', (images, image) => {
    expect(proxyProtocolRouterProblem(images)).toEqual({ code: 'router_too_old', image });
  });

  it('refuses when no image is known', () => {
    expect(proxyProtocolRouterProblem([])).toEqual({ code: 'router_version_unknown' });
    expect(proxyProtocolRouterProblem([undefined, ''])).toEqual({ code: 'router_version_unknown' });
  });

  it('does not read a registry port as the tag', () => {
    expect(proxyProtocolRouterProblem(['localhost:1/mc-router'])).toBeUndefined();
  });
});
