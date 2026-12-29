import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

test('preset generator validates comments and preserves JSON data before writing either network', () => {
  const root = mkdtempSync(join(tmpdir(), 'psy-presets-'))
  const wallet = join(root, 'packages/evm-wallet')
  const script = join(wallet, 'scripts/gen-presets.mjs')
  const generate = () => spawnSync(process.execPath, [script, root], { encoding: 'utf8' })
  const save = (file: string, value: unknown) => {
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, JSON.stringify(value))
  }
  const deployment = (network: string) => join(root, 'psy-contracts/deployments', network, 'deployed-contracts.json')
  const preset = (name: string) => join(wallet, 'src/config/presets', name + '.ts')
  try {
    mkdirSync(dirname(script), { recursive: true })
    mkdirSync(join(root, 'scripts'))
    copyFileSync('../../scripts/generated-files.cjs', join(root, 'scripts/generated-files.cjs'))
    copyFileSync('scripts/gen-presets.mjs', script)
    const label = 'quoted "value"\nnext line'
    const config = join(root, 'client_prover/config.json')
    save(config, { networks: { sepolia: { label }, localhost: {} } })
    save(deployment('sepolia'), { chainId: 11155111 })
    save(deployment('localhost'), { chainId: 31337, generatedAt: 'invalid */\n' })
    expect(generate().stderr).toContain('Invalid deployment generatedAt')
    expect(existsSync(preset('testnet'))).toBe(false)

    save(deployment('localhost'), { chainId: true })
    expect(generate().stderr).toContain('Invalid deployment chainId')
    expect(existsSync(preset('testnet'))).toBe(false)

    const generatedAt = '2026-07-08T17:05:04.534Z'
    save(deployment('localhost'), { chainId: 31337, generatedAt })
    expect(generate().status).toBe(0)
    const source = readFileSync(preset('testnet'), 'utf8')
    expect(source).toContain(JSON.stringify(label))
    expect(source).toContain('generatedAt: unknown')
    expect(readFileSync(preset('localhost'), 'utf8')).toContain(generatedAt)

    const failRename = join(root, 'fail-rename.cjs')
    writeFileSync(failRename, `
      const fs = require('node:fs')
      const rename = fs.renameSync
      fs.renameSync = (from, to) => {
        if (to.endsWith('localhost.ts')) throw new Error('preset rename failed')
        rename(from, to)
      }
    `)
    save(config, { networks: { sepolia: { label: 'changed' }, localhost: {} } })
    const failed = spawnSync(process.execPath, ['--require', failRename, script, root], { encoding: 'utf8' })
    expect(failed.stderr).toContain('preset rename failed')
    expect(readFileSync(preset('testnet'), 'utf8')).toBe(source)
    expect(readFileSync(preset('localhost'), 'utf8')).toContain(generatedAt)

    save(config, { networks: { sepolia: {}, localhost: { ['__proto__']: {} } } })
    expect(generate().stderr).toContain('Invalid preset property')
    expect(readFileSync(preset('testnet'), 'utf8')).toBe(source)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
