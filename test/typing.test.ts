import assert from 'node:assert/strict'
import test from 'node:test'
import { createDecoder } from '../src/keys.ts'
import { KEY, open } from './terminal.ts'

test('filter: narrows the list while typing', async t => {
    const oil = await open(t, { files: ['apple.txt', 'Banana.txt', 'cherry.txt'] })
    await oil.press('/')
    await oil.type('ban')
    assert.equal(oil.row('apple.txt'), -1)
    await oil.press(KEY.enter)
    assert.equal(oil.current(), 'Banana.txt')
    await oil.press(KEY.escape)
    await oil.sees('apple.txt')
    assert.equal(oil.current(), 'Banana.txt')
})

test('filter: ends when going to another directory', async t => {
    const oil = await open(t, { files: ['dir/other', 'x'] })
    await oil.press('/')
    await oil.type('dir')
    await oil.press(KEY.enter, KEY.enter)
    await oil.sees('other')
})

test('gg and G', async t => {
    const oil = await open(t, { files: ['a', 'b', 'c'] })
    await oil.press('G')
    assert.equal(oil.current(), 'c')
    await oil.type('gg')
    assert.equal(oil.current(), '..')
})

test('edits in the middle of a name', async t => {
    const oil = await open(t, { files: ['ac.txt'] })
    await oil.press('r', KEY.ctrl('a'), '\x1b[C')
    await oil.type('b')
    await oil.press(KEY.enter)
    assert.deepEqual(oil.ls(), ['abc.txt'])
})

test('names can have emoji and Chinese', async t => {
    const oil = await open(t)
    await oil.press('a')
    await oil.type('文件👍x')
    await oil.press(KEY.backspace, KEY.backspace)
    await oil.type('夹')
    await oil.press(KEY.enter)
    assert.deepEqual(oil.ls(), ['文件夹'])
    await oil.sees('文件夹')
})

test('pasted text runs no commands, but can be a name', async t => {
    const oil = await open(t, { files: ['a.txt'] })
    await oil.press('\x1b[200~dyq\x1b[201~')
    assert.deepEqual(oil.ls(), ['a.txt'])
    await oil.press('a', '\x1b[200~pasted.txt\n\x1b[201~', KEY.enter)
    assert.deepEqual(oil.ls(), ['a.txt', 'pasted.txt'])
})

test('d and y that arrive together do not delete', async t => {
    const oil = await open(t, { files: ['a.txt'] })
    await oil.press('dy')
    assert.deepEqual(oil.ls(), ['a.txt'])
    await oil.sees('Delete a.txt?')
})

test('decodes keys, also in one chunk', () => {
    const decode = createDecoder()
    assert.deepEqual(decode('j\x1b[B\x1b[B\r\x10'), [{ text: 'j' }, { name: 'down' }, { name: 'down' }, { name: 'enter' }, { name: 'ctrl-p' }])
    assert.deepEqual(decode('\x1b'), [{ name: 'escape' }])
    assert.deepEqual(decode('\x1b[1;5C'), [])
    assert.deepEqual(decode('\x1b[200~a'), [])
    assert.deepEqual(decode('b\x1b[201~c'), [{ paste: 'ab' }, { text: 'c' }])
})
