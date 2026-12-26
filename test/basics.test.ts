// What the README has always promised.
import assert from 'node:assert/strict'
import { chmodSync, symlinkSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { KEY, open } from './terminal.ts'

const many = Array.from({ length: 30 }, (_, i) => `file-${String(i).padStart(2, '0')}`)

test('lists directories, then files, then hidden ones', async t => {
    const oil = await open(t, { files: ['b.txt', 'a.txt', 'z/', '.env'] })
    const order = ['..', 'z/', 'a.txt', 'b.txt', '.env'].map(oil.row)
    assert.deepEqual(order, order.toSorted((a, b) => a - b))
    assert.ok(!order.includes(-1), oil.text())
})

test('starts on the first entry', async t => {
    const oil = await open(t, { files: ['a.txt', 'b.txt'] })
    assert.equal(oil.current(), 'a.txt')
})

test('opens the directory given as an argument', async t => {
    const oil = await open(t, { files: ['dir/inside.txt'], args: ['dir'] })
    await oil.sees('inside.txt')
})

test('says so when the argument does not exist', async t => {
    const oil = await open(t, { args: ['nope'] })
    await oil.exited()
    assert.equal(oil.exitCode(), 1)
    assert.match(oil.text(), /nope/)
    assert.doesNotMatch(oil.text(), /node:internal|at .*\.mjs/)
})

test('q exits', async t => {
    const oil = await open(t)
    await oil.press('q')
    await oil.exited()
    assert.equal(oil.exitCode(), 0)
})

for (const [down, up, name] of [['j', 'k', 'j and k'], [KEY.down, KEY.up, 'arrow keys']]) {
    test(`moves with ${name}, and stops at both ends`, async t => {
        const oil = await open(t, { files: ['a', 'b'] })
        await oil.press(down)
        assert.equal(oil.current(), 'b')
        await oil.press(down, down)
        assert.equal(oil.current(), 'b')
        await oil.press(up, up, up, up)
        assert.equal(oil.current(), '..')
    })
}

test('keeps up when keys arrive together', async t => {
    const oil = await open(t, { files: ['a', 'b', 'c', 'd'] })
    await oil.press('jjj')
    assert.equal(oil.current(), 'd')
})

test('the current entry stays visible in a long list', async t => {
    const oil = await open(t, { files: many, rows: 15 })
    for (let i = 1; i < many.length; i++) {
        await oil.press('j')
        assert.equal(oil.current(), many[i])
    }
    for (let i = many.length - 2; i >= 0; i--) {
        await oil.press('k')
        assert.equal(oil.current(), many[i])
    }
})

test('shows the top of a directory after leaving a long list', async t => {
    const oil = await open(t, { files: [...many.map(name => `long/${name}`), 'long/a-dir/x', 'long/a-dir/y'], cwd: 'long', rows: 15 })
    await oil.press('j'.repeat(25))
    await oil.press('-')
    assert.equal(oil.current(), 'long/')
})

test('fits in a small terminal', async t => {
    const oil = await open(t, { files: many, rows: 12, cols: 40 })
    assert.equal(oil.current(), 'file-00')
    await oil.press('j'.repeat(28))
    assert.equal(oil.current(), 'file-28')
})

test('enters a directory with Enter and with =', async t => {
    for (const key of [KEY.enter, '=']) {
        const oil = await open(t, { files: ['dir/inside.txt'] })
        await oil.press(key)
        await oil.sees('inside.txt')
    }
})

test('goes to the parent with -, and lands on the directory it left', async t => {
    const oil = await open(t, { files: ['a/', 'b/c/', 'd/'], cwd: 'b' })
    await oil.press('-')
    assert.equal(oil.current(), 'b/')
})

test('.. goes to the parent with Enter and with =', async t => {
    for (const key of [KEY.enter, '=']) {
        // Two levels down from where it started, so that `..` can't mean the wrong place
        const oil = await open(t, { files: ['one/two/three.txt'] })
        await oil.press(KEY.enter, KEY.enter)
        await oil.sees('three.txt')
        await oil.press('k', key)
        await oil.sees('two/')
        assert.equal(oil.current(), 'two/')
    }
})

test('stays at the root of the file system', async t => {
    const oil = await open(t, { args: ['/'] })
    await oil.press('-', '-')
    await oil.sees('usr/')
})

test('adds a file, with its directories', async t => {
    const oil = await open(t, { files: ['a.txt'] })
    await oil.press('a')
    await oil.type('x/y/z.txt')
    await oil.press(KEY.enter)
    await oil.sees('x/')
    assert.equal(oil.read('x/y/z.txt'), '')
})

test('adds a directory when the name ends with /', async t => {
    const oil = await open(t)
    await oil.press('a')
    await oil.type('x/y/')
    await oil.press(KEY.enter)
    await oil.sees('x/')
    assert.deepEqual(oil.ls('x/y'), [])
})

test('names may contain the letters of commands', async t => {
    const oil = await open(t)
    for (const name of ['my-file=1', 'aqdrynjk?']) {
        await oil.press('a')
        await oil.type(name)
        await oil.press(KEY.enter)
        assert.ok(oil.exists(name), `${name} is missing from ${oil.ls()}`)
    }
    assert.equal(oil.ls().length, 2)
})

test('Escape cancels adding', async t => {
    const oil = await open(t, { files: ['a.txt'] })
    await oil.press('a')
    await oil.type('new')
    await oil.press(KEY.escape)
    assert.deepEqual(oil.ls(), ['a.txt'])
    assert.equal(oil.current(), 'a.txt')
})

test('renames with r', async t => {
    const oil = await open(t, { files: { 'a.txt': 'hello' } })
    await oil.press('r', ...Array(4).fill(KEY.backspace))
    await oil.type('-1.md')
    await oil.press(KEY.enter)
    await oil.sees('a-1.md')
    assert.deepEqual(oil.ls(), ['a-1.md'])
    assert.equal(oil.read('a-1.md'), 'hello')
})

test('Escape cancels renaming, and forgets the typed name', async t => {
    const oil = await open(t, { files: ['a.txt'] })
    await oil.press('r')
    await oil.type('zzz')
    await oil.press(KEY.escape, 'r', KEY.enter)
    assert.deepEqual(oil.ls(), ['a.txt'])
})

test('shows a broken link, and can delete it', async t => {
    const oil = await open(t, { files: ['dir/'] })
    symlinkSync('nowhere', path.join(oil.root, 'dir/broken'))
    await oil.press(KEY.enter)
    await oil.sees('broken')
    await oil.press('d', 'y')
    assert.deepEqual(oil.ls('dir'), [])
})

test('a directory that may not be read is no crash', { skip: process.getuid?.() === 0 }, async t => {
    const oil = await open(t, { files: ['secret/x', 'z.txt'] })
    chmodSync(path.join(oil.root, 'secret'), 0)
    await oil.press(KEY.enter)
    chmodSync(path.join(oil.root, 'secret'), 0o755)
    assert.equal(oil.exitCode(), undefined, oil.text())
    await oil.sees(/permission|EACCES/i)
    await oil.sees('z.txt')
})
