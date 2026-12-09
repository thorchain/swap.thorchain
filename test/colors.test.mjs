#!/usr/bin/env node
// Guards the brand green (issue #243): the green is #33FF99. These retired
// values must not come back in any tracked file, in hex or rgb() form:
//   #31FD9D  the old, slightly-off --green-100
//   #00FFA3, #00A76B, #009C52  the removed --lg-d, --lg-l and --green-0 tokens
// The light-mode green #00CB95 (--green-50) is intended and allowed.
//
//   npm run test:colors

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFileSync } from 'node:child_process'

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..')
const SELF = 'test/colors.test.mjs'

const RETIRED = [
  { hex: '31fd9d', rgb: [49, 253, 157], use: '#33FF99 (var(--green-100))' },
  { hex: '00ffa3', rgb: [0, 255, 163], use: '#33FF99 (var(--green-100))' },
  { hex: '00a76b', rgb: [0, 167, 107], use: '#00CB95 (var(--green-50))' },
  { hex: '009c52', rgb: [0, 156, 82], use: '#00CB95 (var(--green-50))' },
]

const SKIP_EXT = ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.woff', '.woff2', '.ttf', '.otf', '.pdf']
const SKIP_FILE = [SELF, 'package-lock.json', 'bun.lock', 'bun.lockb', 'yarn.lock', 'pnpm-lock.yaml']

const files = execFileSync('git', ['ls-files', '-z'], { cwd: REPO, encoding: 'utf8' })
  .split('\0')
  .filter(f => f && !SKIP_FILE.includes(f) && !SKIP_EXT.some(ext => f.toLowerCase().endsWith(ext)))

const rgbPattern = ([r, g, b]) => new RegExp(`rgba?\\(\\s*${r}\\s*,\\s*${g}\\s*,\\s*${b}\\b`)

const failures = []
for (const file of files) {
  let text
  try {
    text = readFileSync(join(REPO, file), 'utf8')
  } catch {
    continue // listed but missing from the working tree (e.g. deleted, not yet staged)
  }
  const lines = text.split('\n')
  lines.forEach((line, i) => {
    const lower = line.toLowerCase()
    for (const color of RETIRED) {
      if (lower.includes(color.hex) || rgbPattern(color.rgb).test(lower)) {
        failures.push(`${file}:${i + 1}: retired green #${color.hex.toUpperCase()}; use ${color.use}`)
      }
    }
  })
}

if (failures.length) {
  console.error(failures.join('\n'))
  console.error(`\n${failures.length} retired green value(s) found (issue #243).`)
  process.exit(1)
}
console.log(`ok: no retired green values in ${files.length} tracked files`)
