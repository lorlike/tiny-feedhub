import { describe, expect, it } from 'vitest'
import { definePlugin, type RoutePlugin, type RuntimeEnv } from '@tiny-feedhub/core'
import { createRegistry } from '../src/registry'

const pluginA: RoutePlugin = {
  name: 'a/x',
  path: '/a/:id',
  load: async () => ({ title: 'a', link: '', items: [] }),
}

const pluginB = definePlugin({
  name: 'b/y',
  path: '/b',
  needSecrets: ['FOO_TOKEN'],
  load: async () => ({ title: 'b', link: '', items: [] }),
})

const env: RuntimeEnv = { secrets: {}, cache: null, kv: null, waitUntil: () => {}, renderer: null }

describe('Registry', () => {
  it('matches static and param segments', () => {
    const registry = createRegistry()
    registry.use(pluginA)
    registry.use(pluginB)
    expect(registry.match('/a/42')?.params).toEqual({ id: '42' })
    expect(registry.match('/b')).not.toBeNull()
    expect(registry.match('/b/extra')).toBeNull()
    expect(registry.match('/missing')).toBeNull()
  })

  it('decodes path params and tolerates trailing slashes', () => {
    const registry = createRegistry()
    registry.use(pluginA)
    expect(registry.match('/a/hello%20world/')?.params.id).toBe('hello world')
  })

  it('reports missing declared secrets', () => {
    const registry = createRegistry()
    registry.use(pluginB)
    expect(registry.missingSecrets(env)).toEqual(['FOO_TOKEN'])
    expect(registry.missingSecrets({ ...env, secrets: { FOO_TOKEN: 'x' } })).toEqual([])
  })
})
