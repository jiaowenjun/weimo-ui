import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

// 仅从文档站构建产物安装。临时项目不在 workspace 里，不能借用 core 的依赖。
const site = fileURLToPath(new URL('../', import.meta.url))
const read = file => readFileSync(file, 'utf8')
const json = file => JSON.parse(read(file))
const dir = join(site, 'dist/r')
const catalog = json(join(dir, 'registry.json'))
const items = new Map(catalog.items.map(item => [item.name, item]))
const server = createServer((req, res) => {
  const name = req.url.match(/^\/r\/([a-z0-9-]+)\.json$/)?.[1]
  if (name !== 'registry' && !items.has(name)) return res.writeHead(404).end()
  res.setHeader('Content-Type', 'application/json')
  res.end(read(join(dir, name + '.json')))
})
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
const base = 'http://127.0.0.1:' + server.address().port + '/r/'
const bin = name => join(site, 'node_modules/.bin', name)
const versions = names => Object.fromEntries(names.map(name =>
  [name, json(join(site, 'node_modules', name, 'package.json')).version]))

async function check(batches, direct = false) {
  const cwd = mkdtempSync(join(tmpdir(), 'weimo-registry-'))
  const write = (file, value) => writeFileSync(join(cwd, file),
    typeof value === 'string' ? value : JSON.stringify(value))
  const run = (cmd, args) => promisify(execFile)(cmd, args, {
    cwd,
    timeout: 180_000,
    maxBuffer: 4 * 1024 * 1024,
    env: {
      ...process.env,
      CI: 'true',
      npm_config_ignore_scripts: 'true',
      npm_config_audit: 'false',
      npm_config_fund: 'false',
    },
  })
  try {
    const dependencies = versions(['react', 'react-dom'])
    write('package.json', {
      name: 'registry-consumer', private: true, type: 'module', dependencies,
      devDependencies: versions(['@types/react', '@types/react-dom']),
    })
    write('tsconfig.json', {
      compilerOptions: {
        strict: true, target: 'ES2023', module: 'ESNext', moduleResolution: 'bundler',
        jsx: 'react-jsx', noEmit: true, skipLibCheck: true, paths: { '@/*': ['./src/*'] },
      },
      include: ['src'],
    })
    write('components.json', {
      style: 'new-york', rsc: false, tsx: true,
      tailwind: { config: '', css: 'src/global.css', baseColor: 'neutral', cssVariables: true },
      aliases: { components: '@/components', ui: '@/components/ui', lib: '@/lib', utils: '@/lib/utils', hooks: '@/hooks' },
      registries: direct ? {} : { '@weimo': base + '{name}.json' },
    })
    mkdirSync(join(cwd, 'src'))
    write('src/css.d.ts', 'declare module "*.css"\n')
    write('src/global.css', ':root { --background: red; }\n')
    write('index.html', '<script type="module" src="/src/main.tsx"></script>')
    await run('npm', ['install'])
    const installed = new Set()
    for (const batch of batches) {
      const addresses = batch.map(name => direct ? base + name + '.json' : '@weimo/' + name)
      await run('npx', ['--yes', 'shadcn@4.24.1', 'add', '--yes', ...addresses])
      for (const name of batch) installed.add(name)
      const selected = [...installed].map(name => items.get(name))
      const expected = new Set(selected.flatMap(item => item.files.map(f => f.target.split('/').at(-1))))
      assert.deepEqual(new Set(readdirSync(join(cwd, 'src/components/weimo'))), expected)
      const external = selected.flatMap(item => item.dependencies.map(dep => dep.slice(0, dep.lastIndexOf('@'))))
      assert.deepEqual(new Set(Object.keys(json(join(cwd, 'package.json')).dependencies)),
        new Set([...Object.keys(dependencies), ...external]))
      assert.ok(!read(join(cwd, 'package-lock.json')).includes('weimo-ui-core'))
      assert.equal(read(join(cwd, 'src/global.css')), ':root { --background: red; }\n')
    }
    const names = [...installed]
    write('src/main.tsx', names.map((name, i) =>
      "import * as item" + i + " from './components/weimo/" + name + "'").join('\n') +
      '\nconsole.log(' + names.map((_, i) => 'item' + i).join(', ') + ')\n')
    await run(bin('tsc'), ['-p', 'tsconfig.json'])
    await run(bin('vite'), ['build', '--logLevel', 'error'])
    const assets = join(cwd, 'dist/assets')
    const css = readdirSync(assets).filter(f => f.endsWith('.css')).map(f => read(join(assets, f))).join('')
    assert.match(css, /--weimo-background:/)
    assert.doesNotMatch(css, /@theme|[{\s;]--background:/)
    if (installed.has('slider')) assert.match(css, /\.slider__thumb/)
    if (installed.has('text-button')) assert.match(css, /\.text-button/)
    if (installed.has('action-dialog')) assert.match(css, /\.coss-dialog__popup/)
    console.log('shadcn add + tsc + vite build passed:', names.join(', '))
  } finally {
    rmSync(cwd, { recursive: true, force: true })
  }
}

try {
  await check([['text-button']], true)
  await check([['slider'], ['text-button'], ['action-dialog'], ['frosted-icon-button']])
  await check([[...items.keys()]])
  if (process.argv.includes('--all')) {
    for (const name of items.keys()) {
      if (name !== 'text-button') await check([[name]])
    }
  }
} finally {
  server.close()
}
