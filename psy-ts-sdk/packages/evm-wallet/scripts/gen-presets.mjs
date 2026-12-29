#!/usr/bin/env node
/**
 * Regenerate src/config/presets/{testnet,localhost}.ts from:
 *   - psy-genesis/config.json                      (networks.testnet, networks.localhost)
 *   - <deployments>/<net>/deployed-contracts.json  (L1 addresses)
 *
 * Usage: node scripts/gen-presets.mjs [path/to/psy-genesis/config.json] [path/to/deployments]
 */
import { readFileSync, mkdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { writeGeneratedFiles } from '../../../scripts/generated-files.cjs'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const configPath = resolve(
  process.argv[2] ?? join(here, '../../../../psy-genesis/config.json'),
)
const deploymentsDir = resolve(
  process.argv[3] ?? join(here, '../../../../../psy-contracts/deployments'),
)

const config = JSON.parse(readFileSync(configPath, 'utf8'))

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1', '[::1]'])

const seenNetworkMagics = new Map()
for (const [netName, netCfg] of Object.entries(config.networks ?? {})) {
  const rawMagic = netCfg?.magic
  if (typeof rawMagic !== 'string' || !/^0x[0-9a-fA-F]{16}$/.test(rawMagic)) {
    throw new Error(`networks.${netName}.magic must be a 16-hex-digit 0x string, got: ${String(rawMagic)}`)
  }
  const normalized = rawMagic.toUpperCase()
  const existing = seenNetworkMagics.get(normalized)
  if (existing) {
    throw new Error(`duplicate network magic ${rawMagic} shared by '${existing}' and '${netName}' in ${configPath}`)
  }
  seenNetworkMagics.set(normalized, netName)
}

const TARGETS = [
  {
    preset: 'testnet',
    network: 'testnet',
    deployment: 'sepolia',
    chainName: 'Sepolia',
    shortName: 'sepolia',
    explorerUrl: 'https://sepolia.etherscan.io',
  },
  {
    preset: 'localhost',
    network: 'localhost',
    deployment: 'localhost',
    chainName: 'Localhost',
    shortName: 'localhost',
    explorerUrl: '',
  },
]

function loadDeployment(deployment) {
  const path = join(deploymentsDir, deployment, 'deployed-contracts.json')
  try {
    return JSON.parse(readFileSync(path, 'utf8'))
  } catch (err) {
    throw new Error(
      `Failed to read deployment file ${path}. Pass [path/to/deployments] as the second argument. (${err.message})`,
    )
  }
}

function first(value) {
  if (Array.isArray(value)) return value.find((v) => typeof v === 'string' && v.trim()) ?? ''
  return typeof value === 'string' ? value.trim() : ''
}

function toUrlList(value) {
  if (Array.isArray(value)) {
    return value.filter((v) => typeof v === 'string' && v.trim()).map((v) => v.trim())
  }
  return typeof value === 'string' && value.trim() ? [value.trim()] : []
}

// Only timestamp characters may enter the generated block comment.
function timestamp(value) {
  if (value == null) return 'unknown'
  if (typeof value !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) ||
      !Number.isFinite(Date.parse(value))) {
    throw new Error('Invalid deployment generatedAt')
  }
  return value
}

// In a TypeScript object literal this key changes the prototype instead of defining data.
function presetData(key, value) {
  if (key === '__proto__') throw new Error('Invalid preset property')
  return value
}

const outputDir = join(here, '../src/config/presets')
const outputs = []
for (const target of TARGETS) {
  const { preset, network, deployment, chainName, shortName, explorerUrl } = target
  const rawPsy = config.networks?.[network]
  if (!rawPsy) throw new Error(`${configPath} has no networks.${network}`)

  const psy = { ...rawPsy }
  if (!Array.isArray(psy.nostr_relay_urls)) {
    const relay = first(rawPsy.nostr_relay_url)
    if (relay) psy.nostr_relay_urls = [relay]
  }
  if (typeof psy.magic !== 'string' || !/^0x[0-9a-fA-F]{16}$/.test(psy.magic)) {
    throw new Error(`networks.${network}.magic must be a 16-hex-digit 0x string, got: ${String(psy.magic)}`)
  }
  if (toUrlList(psy.prove_proxy_url).length === 0) {
    throw new Error(`networks.${network}.prove_proxy_url must not be empty`)
  }
  if (preset === 'testnet') {
    for (const field of ['prove_proxy_url', 'system_prove_proxy_url']) {
      for (const url of toUrlList(psy[field])) {
        let parsed
        try { parsed = new URL(url) } catch { throw new Error(`Invalid URL in preset config: ${url}`) }
        if (LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase())) {
          throw new Error(`networks.${network}.${field} must not point to loopback for testnet: ${url}`)
        }
      }
    }
  }

  const dep = loadDeployment(deployment)
  const core = dep.core ?? {}
  const tokens = dep.protocol?.tokens ?? {}
  const chainId = typeof dep.chainId === 'string' ? Number(dep.chainId) : dep.chainId
  if (!Number.isSafeInteger(chainId) || chainId <= 0) throw new Error('Invalid deployment chainId')

  const chain = {
    chainId,
    name: chainName,
    shortName,
    psyIndex: 0,
    nativeCurrency: { name: 'Ether', symbol: 'ETH', decimals: 18 },
    explorerUrl,
    rpcUrls: psy.l1_rpc_urls ?? [],
    routerAddress: core.Router ?? '',
    bridgeAddress: core.Bridge ?? '',
    stateManagerAddress: core.StateManager ?? '',
    erc20GatewayAddress: core.ERC20Gateway ?? '',
    wethAddress: core.WETH9 ?? core.WETH ?? '',
    stateManager: core.StateManager ?? '',
    erc20Gateway: core.ERC20Gateway ?? '',
    mockUSDT: tokens.USDT?.l1Address ?? '',
    psyToken: tokens.PSY?.l1Address ?? '',
    deployed: Boolean(core.Router && core.Bridge),
  }

  const body = `/**
 * GENERATED preset — do not edit by hand.
 * Source: psy-genesis/config.json networks.${network}
 *       + psy-contracts/deployments/${deployment}/deployed-contracts.json
 *       (generatedAt: ${timestamp(dep.generatedAt)})
 * Regenerate: node scripts/gen-presets.mjs [path/to/psy-genesis/config.json] [path/to/deployments]
 * Live consumers can always pass fresher values via createPsyWallet overrides.
 */
import type { PsyNetworkDefinition } from '../types'

export const ${preset}: PsyNetworkDefinition = ${JSON.stringify(
    { name: preset, psy, l1: { chainId, chain } },
    presetData,
    2,
  )} as unknown as PsyNetworkDefinition
`
  const out = join(outputDir, `${preset}.ts`)
  outputs.push({ out, body, chainId, routerAddress: chain.routerAddress })
}

// Validate all networks before replacing any preset.
mkdirSync(outputDir, { recursive: true })
writeGeneratedFiles(outputs.map(({ out, body }) => ({ path: out, data: body })))
for (const { out, chainId, routerAddress } of outputs) {
  console.log(`wrote ${out} (chainId ${chainId}, router ${routerAddress.slice(0, 10)}…)`)
}
