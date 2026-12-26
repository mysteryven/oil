// Copying, moving, undo and the trash. The cases follow the tests of oil.nvim.
import assert from 'node:assert/strict'
import { lstatSync, readlinkSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { KEY, open } from './terminal.ts'

const TRASH = process.platform === 'darwin' ? '../home/.Trash' : '../home/.local/share/Trash/files'

test('copies a file to another directory', async t => {
    const oil = await open(t, { files: { 'a.txt': 'A', 'dir/': '' } })
    await oil.goto('a.txt')
    await oil.press('y')
    await oil.goto('dir/')
    await oil.press(KEY.enter, 'p')
    assert.equal(oil.read('dir/a.txt'), 'A')
    assert.equal(oil.read('a.txt'), 'A')
})

test('copies a directory with everything in it', async t => {
    const oil = await open(t, { files: { 'one/two/three.txt': '3', 'z/': '' } })
    await oil.press('y')
    await oil.goto('z/')
    await oil.press(KEY.enter, 'p')
    assert.equal(oil.read('z/one/two/three.txt'), '3')
    assert.equal(oil.read('one/two/three.txt'), '3')
})

test('a copy can be pasted many times, each with its own name', async t => {
    const oil = await open(t, { files: { 'a.txt': 'A' } })
    await oil.press('y', 'p', 'p')
    assert.deepEqual(oil.ls(), ['a-copy.txt', 'a-copy2.txt', 'a.txt'])
    assert.equal(oil.read('a-copy2.txt'), 'A')
})

test('moves with cut and paste', async t => {
    const oil = await open(t, { files: { 'a.txt': 'A', 'dir/sub/x': '' } })
    await oil.goto('a.txt')
    await oil.press('x')
    assert.ok(oil.exists('a.txt'), 'only the paste moves it')
    await oil.goto('dir/')
    await oil.press(KEY.enter, 'p')
    assert.equal(oil.read('dir/a.txt'), 'A')
    assert.ok(!oil.exists('a.txt'))
})

test('moving never replaces another file', async t => {
    const oil = await open(t, { files: { 'a.txt': 'A', 'dir/a.txt': 'other' } })
    await oil.goto('a.txt')
    await oil.press('x')
    await oil.goto('dir/')
    await oil.press(KEY.enter, 'p')
    await oil.sees('already exists')
    assert.equal(oil.read('a.txt'), 'A')
    assert.equal(oil.read('dir/a.txt'), 'other')
})

test("a directory can't go inside itself", async t => {
    for (const key of ['x', 'y']) {
        const oil = await open(t, { files: ['dir/a'] })
        await oil.press(key, KEY.enter, 'p')
        await oil.sees('inside itself')
        assert.deepEqual(oil.ls('dir'), ['a'])
    }
})

test('renaming to a path moves', async t => {
    const oil = await open(t, { files: { 'a.txt': 'A' } })
    await oil.press('r', KEY.ctrl('u'))
    await oil.type('new/b.txt')
    await oil.press(KEY.enter)
    assert.equal(oil.read('new/b.txt'), 'A')
    assert.ok(!oil.exists('a.txt'))
})

test('adds a link', async t => {
    const oil = await open(t, { files: ['a.txt'] })
    await oil.press('a')
    await oil.type('link -> a.txt')
    await oil.press(KEY.enter)
    assert.equal(readlinkSync(path.join(oil.root, 'link')), 'a.txt')
    await oil.sees('link -> a.txt')
})

test('copies a link as a link', async t => {
    const oil = await open(t, { files: ['a.txt'] })
    await oil.press('a')
    await oil.type('link -> a.txt')
    await oil.press(KEY.enter, 'y', 'p')
    assert.ok(lstatSync(path.join(oil.root, 'link-copy')).isSymbolicLink())
})

test('marks: deletes only the marked entries, and undo brings all back', async t => {
    const oil = await open(t, { files: ['a', 'b', 'c', 'd'] })
    await oil.press(' ', 'j', ' ', 'd')
    await oil.sees('Delete 2 entries')
    await oil.press('y')
    assert.deepEqual(oil.ls(), ['b', 'd'])
    await oil.press('u')
    assert.deepEqual(oil.ls(), ['a', 'b', 'c', 'd'])
})

test('marks: Escape removes them', async t => {
    const oil = await open(t, { files: ['a', 'b', 'c'] })
    await oil.press(' ', ' ', KEY.escape, 'd', 'y')
    assert.deepEqual(oil.ls(), ['a', 'b'])
})

test('undo: rename, move, add and copy', async t => {
    const oil = await open(t, { files: { 'a.txt': 'A' } })
    await oil.press('r')
    await oil.type('2')
    await oil.press(KEY.enter, 'y', 'p', 'a')
    await oil.type('new/file')
    await oil.press(KEY.enter)
    assert.deepEqual(oil.ls(), ['a-copy.txt2', 'a.txt2', 'new'])
    await oil.press('u')
    assert.deepEqual(oil.ls(), ['a-copy.txt2', 'a.txt2'])
    await oil.press('u', 'u')
    assert.deepEqual(oil.ls(), ['a.txt'])
    assert.equal(oil.read('a.txt'), 'A')
    await oil.press('u')
    await oil.sees('Nothing to undo')
})

test('undo keeps what was written to a new file since', async t => {
    const oil = await open(t)
    await oil.press('a')
    await oil.type('new')
    await oil.press(KEY.enter)
    writeFileSync(path.join(oil.root, 'new'), 'work')
    await oil.press('u')
    assert.deepEqual(oil.ls(), [])
    assert.equal(oil.read(path.join(TRASH, 'new')), 'work')
})

test('undo never replaces another file, and works once that is gone', async t => {
    const oil = await open(t, { files: { 'a': 'old' } })
    await oil.press('d', 'y')
    writeFileSync(path.join(oil.root, 'a'), 'new')
    await oil.press('u')
    await oil.sees('already exists')
    assert.equal(oil.read('a'), 'new')
    await oil.goto('a')
    await oil.press('r')
    await oil.type('2')
    await oil.press(KEY.enter, 'u', 'u')
    assert.equal(oil.read('a'), 'new')
})

test('trash: can have many files with the same name', async t => {
    const oil = await open(t, { files: { 'a.txt': '1', 'b/a.txt': '2' } })
    await oil.goto('a.txt')
    await oil.press('d', 'y')
    await oil.goto('b/')
    await oil.press(KEY.enter, 'd', 'y')
    assert.deepEqual(oil.ls(TRASH), ['a 2.txt', 'a.txt'])
    assert.equal(oil.read(path.join(TRASH, 'a.txt')), '1')
})

test('trash: restores a file with cut and paste', async t => {
    const oil = await open(t, { files: { 'a.txt': 'A' } })
    await oil.press('d', 'y')
    await oil.type('g\\')
    await oil.sees('trash')
    await oil.goto('a.txt')
    await oil.press('x')
    await oil.type('g\\')
    await oil.press('p')
    assert.equal(oil.read('a.txt'), 'A')
    assert.deepEqual(oil.ls(TRASH), [])
})

test('trash: deleting there is forever, and the question says so', async t => {
    const oil = await open(t, { files: ['a.txt'] })
    await oil.press('d', 'y')
    await oil.type('g\\')
    await oil.goto('a.txt')
    await oil.press('d')
    await oil.sees('forever')
    await oil.press('n')
    assert.deepEqual(oil.ls(TRASH), ['a.txt'])
    await oil.press('d', 'y')
    assert.deepEqual(oil.ls(TRASH), [])
})

test("trash: can't add, rename or paste there", async t => {
    const oil = await open(t, { files: ['a.txt', 'b.txt'] })
    await oil.press('d', 'y', 'y')
    await oil.type('g\\')
    await oil.goto('a.txt')
    for (const key of ['a', 'r', 'p']) {
        await oil.press(key)
        await oil.sees("doesn't work in the trash")
    }
    assert.deepEqual(oil.ls(TRASH), ['a.txt'])
})

test('trash: writes the description that Linux desktops need', { skip: process.platform !== 'linux' }, async t => {
    const oil = await open(t, { files: ['a b.txt'] })
    await oil.press('d', 'y')
    assert.match(oil.read('../home/.local/share/Trash/info/a b.txt.trashinfo'), /^\[Trash Info\]\nPath=.*\/a%20b\.txt\nDeletionDate=\d{4}-\d\d-\d\dT[\d:]+\n$/)
})
