// oil works on real files, so a mistake here loses somebody's work.
import assert from 'node:assert/strict'
import { rmSync, symlinkSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { KEY, open } from './terminal.ts'

test('deletes only after y', async t => {
    const oil = await open(t, { files: ['a.txt', 'b.txt'] })
    await oil.press('d')
    assert.ok(oil.exists('a.txt'))
    await oil.press('y')
    assert.deepEqual(oil.ls(), ['b.txt'])
})

test('the question names what will be deleted', async t => {
    const oil = await open(t, { files: ['a.txt', 'dir/1', 'dir/2/3'] })
    await oil.press('d')
    await oil.sees(/Delete dir\/.*3 (items|entries)/)
    await oil.press('n')
    await oil.goto('a.txt')
    await oil.press('d')
    await oil.sees(/Delete a\.txt/)
})

for (const [name, key] of Object.entries({ n: 'n', Escape: KEY.escape, Enter: KEY.enter, q: 'q' })) {
    test(`${name} does not delete`, async t => {
        const oil = await open(t, { files: ['a.txt', 'b.txt'] })
        await oil.press('d', key)
        assert.deepEqual(oil.ls(), ['a.txt', 'b.txt'])
        // and the question is really gone
        if (oil.exitCode() === undefined) await oil.press('y')
        assert.deepEqual(oil.ls(), ['a.txt', 'b.txt'])
    })
}

for (const key of ['-', '=', 'j', 'k', KEY.down, KEY.up, 'r', 'a', 'd']) {
    test(`${JSON.stringify(key)} during the question can't change what is deleted`, async t => {
        const oil = await open(t, { files: ['work/a/keep.txt', 'work/b.txt', 'work/c.txt', 'other/keep.txt'], cwd: 'work' })
        await oil.goto('b.txt')
        await oil.press('d', key, 'y')
        assert.ok(oil.exists('other/keep.txt'))
        assert.ok(oil.exists('work'), 'deleted the directory it was in')
        assert.ok(oil.exists('work/a/keep.txt'))
        assert.ok(oil.exists('work/c.txt'))
    })
}

test('.. can be neither deleted nor renamed', async t => {
    const oil = await open(t, { files: ['work/a.txt'], cwd: 'work' })
    await oil.press('k')
    assert.equal(oil.current(), '..')
    await oil.press('d', 'y', 'r')
    await oil.type('zz')
    await oil.press(KEY.enter)
    assert.deepEqual(oil.ls(), ['work'])
    assert.deepEqual(oil.ls('work'), ['a.txt'])
})

test('deleting a link keeps what it points to', async t => {
    const oil = await open(t, { files: ['here/', 'target/keep.txt'] })
    symlinkSync('../target', path.join(oil.root, 'here/link'))
    await oil.press(KEY.enter)
    await oil.goto('link/')
    await oil.press('d', 'y')
    assert.deepEqual(oil.ls('here'), [])
    assert.ok(oil.exists('target/keep.txt'))
})

test('a deleted file is in the trash', async t => {
    const oil = await open(t, { files: { 'a.txt': 'precious' } })
    await oil.press('d', 'y')
    const trash = process.platform === 'darwin' ? '.Trash' : '.local/share/Trash/files'
    assert.equal(oil.read(path.join('../home', trash, 'a.txt')), 'precious')
})

test('renaming never replaces another file', async t => {
    const oil = await open(t, { files: { 'a.txt': 'A', 'b.txt': 'B' } })
    await oil.press('r', ...Array(5).fill(KEY.backspace))
    await oil.type('b.txt')
    await oil.press(KEY.enter)
    assert.equal(oil.read('b.txt'), 'B')
    assert.equal(oil.read('a.txt'), 'A')
    await oil.sees(/already exists/)
})

test('can change only the case of a name', async t => {
    const oil = await open(t, { files: { 'a.txt': 'A' } })
    await oil.press('r', ...Array(5).fill(KEY.backspace))
    await oil.type('A.txt')
    await oil.press(KEY.enter)
    assert.deepEqual(oil.ls(), ['A.txt'])
})

test('- while renaming is a letter, not a command', async t => {
    const oil = await open(t, { files: ['work/a.txt'], cwd: 'work' })
    await oil.press('r')
    await oil.type('-b')
    await oil.press(KEY.enter)
    assert.deepEqual(oil.ls(), ['work'])
    assert.deepEqual(oil.ls('work'), ['a.txt-b'])
})

test('adding an existing name keeps the file, and says so', async t => {
    const oil = await open(t, { files: { 'a.txt': 'A' } })
    await oil.press('a')
    await oil.type('a.txt')
    await oil.press(KEY.enter)
    assert.equal(oil.read('a.txt'), 'A')
    await oil.sees(/already exists/)
})

test('an empty name is no crash', async t => {
    const oil = await open(t, { files: ['a.txt'] })
    await oil.press('a', KEY.enter)
    assert.equal(oil.exitCode(), undefined, oil.text())
    assert.deepEqual(oil.ls(), ['a.txt'])
})

test('renaming to an empty name does nothing', async t => {
    const oil = await open(t, { files: ['a.txt'] })
    await oil.press('r', ...Array(5).fill(KEY.backspace), KEY.enter)
    assert.equal(oil.exitCode(), undefined, oil.text())
    assert.deepEqual(oil.ls(), ['a.txt'])
})

test('a file in the way of a directory is no crash', async t => {
    const oil = await open(t, { files: ['a.txt'] })
    await oil.press('a')
    await oil.type('a.txt/b')
    await oil.press(KEY.enter)
    assert.equal(oil.exitCode(), undefined, oil.text())
    assert.deepEqual(oil.ls(), ['a.txt'])
})

test('a file that is already gone is no crash', async t => {
    const oil = await open(t, { files: ['a.txt', 'b.txt'] })
    rmSync(path.join(oil.root, 'a.txt'))
    await oil.press('d', 'y')
    assert.equal(oil.exitCode(), undefined, oil.text())
    assert.deepEqual(oil.ls(), ['b.txt'])
})
