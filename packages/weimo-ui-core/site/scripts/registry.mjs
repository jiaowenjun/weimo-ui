import { existsSync, mkdirSync, readdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs'
import { posix as path } from 'node:path'
import { fileURLToPath } from 'node:url'
import postcss from 'postcss'
import { parseSync } from 'vite'
import { coreCatalog } from '../src/docs/catalog/packages/weimo-ui-core/manifest.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const read = (file) => readFileSync(path.join(root, file), 'utf8')
const pkg = JSON.parse(read('package.json'))
const homepage = 'https://jiaowenjun.github.io/weimo-ui/core/'
const tokens = 'styles/tokens.css'
const output = path.join(root, 'site/public/r')

// npm 继续发布原始样式。源码安装只带原生 CSS，避免覆盖宿主的 shadcn 主题。
const theme = postcss.parse(read('src/' + tokens))
theme.walkAtRules('theme', rule => rule.remove())
theme.walkDecls('color-scheme', decl => decl.remove())
const tokenNames = new Set()
theme.walkDecls(/^--/, decl => tokenNames.add(decl.prop))

function namespaceTokens(source) {
  // 同步处理 TS 的 token 映射、内联样式和 CSS，保留 BEM 类名和 Base UI 变量。
  return source.replace(/(?<![\w-])--[\w-]+/g, name =>
    tokenNames.has(name) ? '--weimo-' + name.slice(2) : name)
}

function resolveSource(file) {
  if (file.startsWith('../') || path.isAbsolute(file)) throw new Error('非法源码路径 ' + file)
  const candidates = path.extname(file) ? [file] : [file + '.ts', file + '.tsx', file + '/index.ts']
  const source = candidates.find(candidate => existsSync(path.join(root, 'src', candidate)))
  if (!source) throw new Error('缺少 Registry 源文件 ' + file)
  return source
}

function exportSource(key) {
  const entry = pkg.exports[key]
  const dist = entry?.import ?? entry?.default
  if (!dist?.startsWith('./dist/')) throw new Error('未导出 ' + key)
  return resolveSource(dist.slice('./dist/'.length).replace(/\.js$/, ''))
}

function rewriteModule(file, source, resolve) {
  const result = parseSync(file, source)
  if (result.errors.length) throw new Error(file + ': ' + result.errors[0].message)
  if (result.module.dynamicImports.length) throw new Error(file + ' 存在未处理的动态导入')
  // 从后往前替换 import、import type 和 re-export 的模块名，保留注释和格式。
  for (const node of result.program.body.toReversed()) {
    if (!node.source) continue
    const { value, start, end } = node.source
    const local = resolve(value)
    if (local !== value) source = source.slice(0, start + 1) + local + source.slice(end - 1)
  }
  if (file.endsWith('.tsx') && !/^['"]use client['"]/.test(source)) {
    source = "'use client'\n\n" + source
  }
  return source
}

function rewriteCss(file, source, resolve) {
  const css = postcss.parse(source, { from: file })
  css.walkAtRules('import', rule => {
    const match = rule.params.match(/^(['"])([^'"]+)\1(.*)$/)
    if (!match) throw rule.error('Registry 需要带引号的 CSS @import')
    rule.params = "'" + resolve(match[2]) + "'" + match[3]
  })
  return css.toString()
}

const modules = new Map()
const targets = new Map()
function load(file) {
  if (modules.has(file)) return modules.get(file)
  const children = new Set()
  const deps = new Set()
  const target = '@components/weimo/' + path.basename(file)
  const previous = targets.get(target)
  if (previous) throw new Error('Registry 安装路径冲突 ' + previous + ' / ' + file)
  targets.set(target, file)

  function resolve(specifier) {
    let child
    if (specifier.startsWith(pkg.name + '/')) {
      child = exportSource('.' + specifier.slice(pkg.name.length))
    } else if (specifier.startsWith('.')) {
      child = resolveSource(path.join(path.dirname(file), specifier))
    } else {
      const name = specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/')
      if (name === 'react' || name === 'react-dom') return specifier
      const version = pkg.dependencies[name] ?? pkg.peerDependencies[name]
      if (!version) throw new Error(file + ' 存在未声明的依赖 ' + specifier)
      deps.add(name + '@' + version)
      return specifier
    }
    children.add(child)
    return './' + path.basename(child).replace(/\.tsx?$/, '')
  }

  let content
  if (file === tokens) {
    content = '/*\n' + read('LICENSE').trim() + '\n*/\n' + theme.toString()
  } else {
    const rewrite = file.endsWith('.css') ? rewriteCss : rewriteModule
    content = rewrite(file, read('src/' + file), resolve)
    // 纯 token 查询入口（如 border-radius）没有组件样式导入。
    if (file.startsWith('styles/variants/') && file.endsWith('.ts') && !children.size) {
      content = "import './tokens.css'\n\n" + content
      children.add(tokens)
    }
  }
  content = namespaceTokens(content)
  if (content.includes(pkg.name + '/')) throw new Error(file + ' 仍然引用 ' + pkg.name)
  const payload = { path: 'src/' + file, type: 'registry:file', target, content }
  const record = { children, deps, payload }
  modules.set(file, record)
  return record
}

// 每个 JSON 都能通过 URL 独立安装。选装多个组件时 CLI 依据一致的 target 复用文件。
function buildItem(entry) {
  const visited = new Set()
  const dependencies = new Set()
  const files = []
  function visit(file) {
    if (visited.has(file)) return
    visited.add(file)
    const { children, deps, payload } = load(file)
    files.push(payload)
    for (const dep of deps) dependencies.add(dep)
    for (const child of children) visit(child)
  }
  visit(exportSource(entry.packageExport))
  const name = entry.registryName
  if (!/^[a-z0-9-]+$/.test(name) || !files[0].target.startsWith('@components/weimo/' + name + '.')) {
    throw new Error('Registry 名称与入口文件不一致 ' + name)
  }
  return {
    name,
    type: 'registry:ui',
    title: entry.exportName ?? entry.name,
    dependencies: [...dependencies].sort(),
    files,
  }
}

const entries = coreCatalog.pages.flatMap(page => [page, ...(page.components ?? [])])
const items = entries.map(buildItem)
const outputs = new Map(items.map(item => [item.name, {
  $schema: 'https://ui.shadcn.com/schema/registry-item.json',
  ...item,
}]))
if (outputs.size !== items.length || outputs.has('registry')) throw new Error('Registry 名称冲突')
outputs.set('registry', {
  $schema: 'https://ui.shadcn.com/schema/registry.json',
  name: 'weimo',
  homepage,
  items: items.map(item => ({
    ...item,
    files: item.files.map(({ content, ...file }) => file),
  })),
})

mkdirSync(output, { recursive: true })
for (const name of readdirSync(output)) {
  if (name.endsWith('.json') && !outputs.has(name.slice(0, -5))) unlinkSync(path.join(output, name))
}
for (const [name, item] of outputs) {
  writeFileSync(path.join(output, name + '.json'), JSON.stringify(item, null, 2) + '\n')
}
console.log('Generated ' + items.length + ' shadcn items in site/public/r/')
