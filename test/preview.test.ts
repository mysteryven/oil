import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import test from 'node:test'
import { KEY, open } from './terminal.ts'

const PREVIEW = KEY.ctrl('p')
const hundred = Array.from({ length: 100 }, (_, i) => `line ${i + 1}!`).join('\n')

test('shows the file, follows the cursor, and closes again', async t => {
    const oil = await open(t, { files: { 'a.txt': 'first\nfile', 'b.txt': 'second file' } })
    await oil.press(PREVIEW)
    await oil.sees('1 first')
    await oil.press('j')
    await oil.sees('second file')
    await oil.sawGone('1 first')
    await oil.press(PREVIEW)
    await oil.sawGone('second file')
})

test('shows what is in a directory', async t => {
    const oil = await open(t, { files: ['dir/inside.txt', 'dir/sub/x'] })
    await oil.press(PREVIEW)
    await oil.sees('inside.txt')
    await oil.sees('sub/')
})

test('scrolls down, up, right and left', async t => {
    const oil = await open(t, { files: { 'a.txt': hundred } })
    await oil.press(PREVIEW)
    await oil.sees('line 1!')
    await oil.press(KEY.ctrl('d'))
    await oil.sawGone('line 1!')
    await oil.sees('line 11!')
    await oil.press(KEY.ctrl('u'))
    await oil.sees('line 1!')
    await oil.type('zl')
    await oil.sawGone('line 1!')
    await oil.type('zh')
    await oil.sees('line 1!')
})

test('stops at the last line', async t => {
    const oil = await open(t, { files: { 'a.txt': hundred } })
    await oil.press(PREVIEW, ...Array(15).fill(KEY.ctrl('d')))
    await oil.sees('line 100!')
})

test('names binary and empty files', async t => {
    const oil = await open(t, { files: { 'a.bin': 'x\0y', 'b.txt': '' } })
    await oil.press(PREVIEW)
    await oil.sees('Binary file, 3B')
    await oil.press('j')
    await oil.sees('(empty file)')
})

test('a big file opens at once', async t => {
    const oil = await open(t, { files: { 'big.txt': 'x\n'.repeat(5_000_000) } })
    const start = Date.now()
    await oil.press(PREVIEW)
    await oil.sees('1 x')
    assert.ok(Date.now() - start < 1000)
})

test('a pipe does not block', { skip: process.platform === 'win32' }, async t => {
    const oil = await open(t, { files: ['dir/'] })
    execFileSync('mkfifo', [path.join(oil.root, 'dir/pipe')])
    await oil.press(KEY.enter, PREVIEW)
    await oil.sees('Not a regular file')
})

test("a file can't control the terminal", async t => {
    const oil = await open(t, { files: { 'evil.txt': '\x1b[2J\x1b]0;hacked\x07after', 'z\x1b[2Jname': '' } })
    await oil.press(PREVIEW)
    await oil.sees('after')
    await oil.sees('evil.txt')
    await oil.sees('[2Jname')
})

test('fits below the list in a narrow terminal', async t => {
    const oil = await open(t, { files: { 'a.txt': 'hello' }, cols: 50, rows: 24 })
    await oil.press(PREVIEW)
    await oil.sees('1 hello')
    assert.ok(oil.row('a.txt') < oil.row('1 hello'))
})
