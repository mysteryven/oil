import assert from 'node:assert/strict'
import { mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { search } from '../src/find.ts'
import { KEY, open } from './terminal.ts'

const FILES = ['src/app/main.ts', 'src/app/menu.ts', 'docs/main.md', 'readme.md', '.github/main.yml']

test('goes to a file in a directory below', async t => {
    const oil = await open(t, { files: FILES })
    await oil.press('f')
    await oil.type('menu')
    await oil.sees('src/app/menu.ts')
    await oil.press(KEY.enter)
    await oil.sees('root/src/app')
    assert.equal(oil.current(), 'menu.ts')
})

test('goes to a directory', async t => {
    const oil = await open(t, { files: FILES })
    await oil.press('f')
    await oil.type('app')
    await oil.press(KEY.enter)
    assert.equal(oil.current(), 'app/')
})

test('chooses with the arrow keys, and stops at both ends', async t => {
    const oil = await open(t, { files: FILES })
    await oil.press('f')
    await oil.type('main')
    const first = oil.current()
    await oil.press(KEY.up)
    assert.equal(oil.current(), first)
    await oil.press(KEY.down)
    const second = oil.current()
    assert.notEqual(second, first)
    await oil.press(...Array(5).fill(KEY.down))
    await oil.press(KEY.up, KEY.up)
    assert.equal(oil.current(), first)
    await oil.press(KEY.down, KEY.enter)
    assert.equal(oil.current(), path.basename(second))
})

test('Escape goes back to where it was', async t => {
    const oil = await open(t, { files: FILES })
    await oil.goto('readme.md')
    await oil.press('f')
    await oil.type('menu')
    await oil.press(KEY.escape)
    assert.equal(oil.current(), 'readme.md')
})

test('letters of commands are text, and nothing on the disk changes', async t => {
    const oil = await open(t, { files: ['a.txt'] })
    await oil.press('f')
    await oil.type('dyq-r')
    await oil.sees('Nothing found')
    await oil.press(KEY.enter)
    assert.equal(oil.exitCode(), undefined)
    assert.deepEqual(oil.ls(), ['a.txt'])
})

test('previews what is chosen', async t => {
    const oil = await open(t, { files: { 'dir/a.txt': 'from a', 'dir/b.txt': 'from b' } })
    await oil.press('f')
    await oil.type('.txt')
    await oil.press(KEY.ctrl('p'))
    await oil.sees('from a')
    await oil.press(KEY.down)
    await oil.sees('from b')
})

test('opens what is chosen in the default app', async t => {
    const oil = await open(t, { files: ['dir/a.png'] })
    await oil.press('f')
    await oil.type('a.png')
    await oil.press(KEY.ctrl('o'))
    await oil.called(`open ${oil.root}/dir/a.png`)
    await oil.sees('find: a.png')
})

test('skips node_modules, .git, and hidden files when they are off', async t => {
    const oil = await open(t, { files: ['node_modules/x/main.js', '.git/main', '.github/main.yml', 'main.ts'] })
    await oil.press('f')
    await oil.type('main')
    await oil.sees('.github/main.yml')
    assert.equal(oil.row('node_modules/x'), -1)
    assert.equal(oil.row('.git/main'), -1)
    await oil.press(KEY.escape)
    await oil.type('g.f')
    await oil.type('main')
    await oil.sees('main.ts')
    assert.equal(oil.row('.github'), -1)
})

test('a link to a parent is no endless loop', async t => {
    const oil = await open(t, { files: ['dir/a.txt'] })
    symlinkSync('..', path.join(oil.root, 'dir/loop'))
    await oil.press('f')
    await oil.type('a.txt')
    await oil.sees('1 of 3')
})

test('keys work while it reads many files', async t => {
    const oil = await open(t, { files: ['zebra/needle.txt'] })
    for (let i = 0; i < 100; i++) {
        mkdirSync(path.join(oil.root, `d${i}`))
        for (let j = 0; j < 100; j++) writeFileSync(path.join(oil.root, `d${i}/file-${j}`), '')
    }
    await oil.press('f')
    await oil.type('needle')
    await oil.sees('zebra/needle.txt')
    await oil.press(KEY.enter)
    assert.equal(oil.current(), 'needle.txt')
})

test('the best match comes first', () => {
    const names = (text: string, paths: string[]) => search(text, paths.map(path => ({ path, dir: false }))).map(found => found.path)
    assert.deepEqual(names('main', ['domain/x', 'm/a/i/n', 'src/remain.ts', 'src/main.ts', 'other']), ['src/main.ts', 'src/remain.ts', 'domain/x', 'm/a/i/n'])
    // Every word has to match, in any order
    assert.deepEqual(names('ts app', ['src/app/a.ts', 'src/app/a.md', 'lib/b.ts']), ['src/app/a.ts'])
    assert.deepEqual(names('README', ['readme.md']), ['readme.md'])
    assert.equal(names('', ['a', 'b']).length, 2)
})
