import { execFileSync } from 'node:child_process'
import { readFileSync, writeFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

const read = (f) =>
  readFileSync(f, 'utf8')
    .replace(/^\uFEFF/, '')
    .trim()
    .replaceAll('\r\n', '\n')
    .replace(/[ \t]+$/gm, '')
const target =
  process.argv[2] ??
  execFileSync('rustc', ['-vV'], { encoding: 'utf8' })
    .match(/^host: (.+)$/m)[1]
    .trim()
const manifest = JSON.parse(
  execFileSync(
    'cargo',
    [
      'metadata',
      '--locked',
      '--format-version',
      '1',
      '--manifest-path',
      'src-tauri/Cargo.toml',
      '--filter-platform',
      target,
    ],
    { maxBuffer: 32000000, encoding: 'utf8', windowsHide: true }
  )
)
const crates = manifest.packages.filter((p) => p.source).sort((a, b) => a.id.localeCompare(b.id, 'en'))
const outputs = new Map(),
  index = []
function add(title, license, url, files) {
  let body = files.map((f) => read(f)).join('\n\n')
  if (!body) throw Error('Missing notice for ' + title)
  if (body.includes('\uFFFD')) throw Error('Please check file encoding for ' + title)
  if (!outputs.has(body)) outputs.set(body, { titles: [], number: outputs.size + 1 })
  const entry = outputs.get(body)
  entry.titles.push(title)
  index.push('[' + entry.number + '] ' + title + ' · ' + license + '\n    ' + url)
}
function licenses(dir) {
  return readdirSync(dir, { withFileTypes: true })
    .filter(
      (i) => i.isFile() && /^(licen[sc]es?|notice|copyright|copying|unlicense)(?:[. _-]|$)/i.test(i.name)
    )
    .map((i) => join(dir, i.name))
    .sort()
}
const extra = JSON.parse(read('licenses/sources.json'))
for (const p of crates) {
  let files = licenses(dirname(p.manifest_path))
  if (!files.length) {
    if (p.name.startsWith('webview2-com')) files = ['licenses/webview2-com.txt']
    else if (p.name === 'selectors')
      files = licenses(dirname(crates.find((c) => c.name === 'cssparser').manifest_path))
    else if (p.name === 'libappindicator-sys')
      files = licenses(dirname(crates.find((c) => c.name === 'libappindicator').manifest_path))
    else if (p.repository === 'https://github.com/madsmtm/objc2') files = ['licenses/objc2.txt']
    else if (p.name === 'dlopen2_derive') files = ['licenses/dlopen2.txt']
    else if (extra[p.name]) files = ['licenses/' + p.name + '.txt']
  }
  add(
    'Rust · ' + p.name + ' ' + p.version,
    p.license,
    'https://crates.io/crates/' + p.name + '/' + p.version,
    files
  )
}
const npm = JSON.parse(read('package-lock.json')).packages
for (const [dir, p] of Object.entries(npm)) {
  if (!dir || p.dev) continue
  const n = dir.split('node_modules/').at(-1)
  // Compiler-only tools that do not ship and publish no standalone license file.
  if (['is-reference', 'locate-character'].includes(n)) continue
  add(
    'npm · ' + n + ' ' + p.version,
    p.license,
    'https://www.npmjs.com/package/' + n + '/v/' + p.version,
    licenses(dir)
  )
}
if (target.includes('windows')) {
  add(
    'WebView2 SDK 1.0.3800.47 · WebView2Loader',
    'Microsoft',
    'https://www.nuget.org/packages/Microsoft.Web.WebView2/1.0.3800.47',
    ['licenses/WebView2-LICENSE.txt', 'licenses/WebView2-NOTICE.txt']
  )
  add('NSIS 3.13 · Windows installer', 'NSIS', 'https://nsis.sourceforge.io/', ['licenses/NSIS-3.13.txt'])
}
const body = [
  'Clefbound · Уведомления сторонних авторов',
  'Clefbound · GNU GPL v3 · https://github.com/Gorbachevvv/Clefbound',
  read('LICENSE'),
  'Модель рук MAOTESTE (MAO_LP3) и четыре карты материала принадлежат автору Clefbound. Модель преобразована из FBX в GLB.',
  'В комплекте также есть отдельные тексты лицензий FreePats (CC0) и Inter (OFL).',
  `Здесь указаны зависимости сборки под ${target}, в том числе средства, использованные при компиляции. Одинаковые тексты лицензий объединены. Цифры в скобках отсылают к текстам ниже.`,
  'Исходный код каждой неизменённой зависимости Rust под Mozilla Public License 2.0 доступен по ссылке на её точную версию на crates.io (Download). Воспроизводимая привязка приведена в Cargo.lock.\n',
  ...index,
  '\n\nТЕКСТЫ ЛИЦЕНЗИЙ\n',
  ...[...outputs].map(
    ([body, item]) =>
      '\n──────────────────────────────────────────\n[' +
      item.number +
      '] ' +
      item.titles.join(', ') +
      '\n\n' +
      body +
      '\n'
  ),
].join('\n')
writeFileSync('src-tauri/resources/ThirdParty.txt', body)
console.log(
  crates.length,
  'crates,',
  index.length,
  'entries in total,',
  outputs.size,
  'distinct license groups'
)
