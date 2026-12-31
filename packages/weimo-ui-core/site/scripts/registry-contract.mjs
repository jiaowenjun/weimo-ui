import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { basename } from 'node:path'
import { parseSync } from 'vite'
import postcss from 'postcss'
import { coreCatalog } from '../src/docs/catalog/packages/weimo-ui-core/manifest.ts'

const read = name => JSON.parse(readFileSync(new URL('../public/r/' + name + '.json', import.meta.url)))
const items = read('registry').items
const entries = coreCatalog.pages.flatMap(page => [page, ...(page.components ?? [])])
assert.deepEqual(items.map(item => item.name), entries.map(entry => entry.registryName))

const shared = new Map()
for (const item of items) {
  const { files, dependencies } = read(item.name)
  assert.deepEqual(files.map(({ content, ...file }) => file), item.files)
  assert.deepEqual(dependencies, item.dependencies)

  // 只在单个安装项内解析引用，避免全量安装掩盖缺文件或多带依赖。
  const sources = new Map(files.map(file => [basename(file.target), file.content]))
  assert.equal(sources.size, files.length)
  const external = new Set()
  const visited = new Set()
  // --fill 由 Slider 的内联样式写入。其余无回退值的 CSS 变量必须随组件安装。
  const defined = new Set(['--fill'])
  const required = new Set()
  function visit(name) {
    if (visited.has(name)) return
    visited.add(name)
    const content = sources.get(name)
    assert.ok(content, item.name + ' 缺少 ' + name)
    assert.doesNotMatch(content, /weimo-ui-core\//)
    let imports
    if (name.endsWith('.css')) {
      imports = []
      const css = postcss.parse(content)
      css.walkDecls(decl => {
        if (decl.prop.startsWith('--')) defined.add(decl.prop)
        for (const match of decl.value.matchAll(/var\(\s*(--[\w-]+)\s*\)/g)) required.add(match[1])
      })
      css.walkAtRules('import', rule => {
        imports.push(rule.params.match(/^['"](.+?)['"]/)[1])
      })
    } else {
      const { module, errors } = parseSync(name, content)
      assert.deepEqual(errors, [])
      imports = [
        ...module.staticImports.map(i => i.moduleRequest.value),
        ...module.staticExports.flatMap(e => e.entries.map(i => i.moduleRequest?.value).filter(Boolean)),
      ]
    }
    for (const specifier of imports) {
      if (!specifier.startsWith('.')) {
        const dep = specifier.split('/').slice(0, specifier.startsWith('@') ? 2 : 1).join('/')
        if (dep !== 'react' && dep !== 'react-dom') external.add(dep)
        continue
      }
      const key = specifier.slice(2)
      const file = [key, key + '.ts', key + '.tsx'].find(candidate => sources.has(candidate))
      assert.ok(file, item.name + ' 的 ' + name + ' 缺少 ' + specifier)
      visit(file)
    }
  }
  visit(basename(files[0].target))
  for (const token of required) assert.ok(defined.has(token), item.name + ' 缺少 ' + token)
  assert.deepEqual(visited, new Set(sources.keys()), item.name)
  assert.deepEqual(external, new Set(dependencies.map(dep => dep.slice(0, dep.lastIndexOf('@')))), item.name)
  for (const file of files) {
    assert.equal(file.target, '@components/weimo/' + basename(file.path))
    if (shared.has(file.target)) assert.equal(shared.get(file.target), file.content)
    shared.set(file.target, file.content)
  }
}

const tokens = shared.get('@components/weimo/tokens.css')
assert.doesNotMatch(tokens, /@theme|color-scheme:/)
assert.match(tokens, /\.dark\s*{[^}]*--weimo-background:/)
assert.match(tokens, /@media[^{]*{\s*:root\s*{\s*--weimo-space-gutter:\s*var\(--weimo-space-gutter-normal\)/)
postcss.parse(tokens).walkDecls(decl => assert.match(decl.prop, /^--weimo-/))
assert.match(shared.get('@components/weimo/frosted-surface.tsx'), /'--weimo-frosted-surface-border'/)
assert.match(shared.get('@components/weimo/sidebar.css'), /var\(--drawer-swipe-movement-x,/)
assert.match(shared.get('@components/weimo/dialog.css'), /@import '\.\/popup-surface\.css'/)
assert.deepEqual(read('slider').dependencies, [])
assert.deepEqual(read('text-button').files.map(f => basename(f.target)).sort(),
  ['text-button.css', 'text-button.tsx', 'tokens.css', 'utils.ts'])
assert.deepEqual(read('text-button').dependencies.map(dep => dep.split('@')[0]), ['clsx', 'tailwind-merge'])
console.log('Registry contract passed for ' + items.length + ' items')
