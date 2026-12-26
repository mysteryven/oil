// The commands of oil.nvim, https://github.com/stevearc/oil.nvim/blob/master/doc/oil.txt
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { COMMANDS, KEYS } from '../src/commands.ts'
import { KEY, open } from './terminal.ts'

const OIL_NVIM = [
    'cd', 'change_sort', 'close', 'copy_to_system_clipboard', 'open_cmdline', 'open_cwd', 'open_external',
    'open_terminal', 'parent', 'paste_from_system_clipboard', 'preview', 'preview_scroll_down',
    'preview_scroll_left', 'preview_scroll_right', 'preview_scroll_up', 'refresh', 'select', 'send_to_qflist',
    'show_help', 'toggle_hidden', 'toggle_trash', 'yank_entry',
]

test('has every command of oil.nvim', () => {
    const names = COMMANDS.flatMap(([, commands]) => commands.map(([name]) => name as string))
    assert.deepEqual(OIL_NVIM.filter(name => !names.includes(name)), [])
})

test('no key has two meanings', () => {
    const keys = COMMANDS.flatMap(([, commands]) => commands.flatMap(([, keys]) => [...keys] as string[]))
    assert.deepEqual(keys.filter((key, i) => keys.indexOf(key) !== i), [])
    assert.deepEqual(keys.filter(key => key === 'g' || key === 'z'), [])
})

test('the keys in the README exist', () => {
    const readme = readFileSync(path.join(import.meta.dirname, '../README.md'), 'utf8')
    const cells = readme.split('\n').filter(line => line.startsWith('| `')).map(line => line.split(' | ')[0])
    const keys = cells.flatMap(cell => [...cell.matchAll(/`([^`]+)`/g)].map(match => match[1]))
    assert.ok(keys.length > 10)
    assert.deepEqual(keys.filter(key => !KEYS.has(key.toLowerCase()) && !KEYS.has(key)), [])
})

test('select: opens a file in the editor, then comes back', async t => {
    const oil = await open(t, { files: ["it's $HOME.txt"] })
    await oil.press(KEY.enter)
    await oil.called(`my-editor ${oil.root}/it's $HOME.txt\n`)
    await oil.sees('q exit')
    assert.equal(oil.current(), "it's $HOME.txt")
    await oil.press('q')
    await oil.exited()
})

test('select: the editor may have arguments', async t => {
    const oil = await open(t, { files: ['a.txt'], env: { VISUAL: 'my-editor --wait' } })
    await oil.press(KEY.enter)
    await oil.called(`my-editor --wait ${oil.root}/a.txt`)
})

test('select: opens all marked files', async t => {
    const oil = await open(t, { files: ['a.txt', 'b.txt', 'c.txt'] })
    await oil.press(' ', ' ', KEY.enter)
    await oil.called(`my-editor ${oil.root}/a.txt ${oil.root}/b.txt\n`)
})

for (const [name, key, how] of [['vertical', 's', 'split-window -h'], ['horizontal', 'h', 'split-window -v'], ['tab', 't', 'new-window']]) {
    test(`select: ${name}, with tmux`, async t => {
        const oil = await open(t, { files: ['a.txt'], env: { TMUX: 'yes' } })
        await oil.press(KEY.ctrl(key))
        await oil.called(`tmux ${how} -c ${oil.root} /bin/sh -c my-editor "$@" sh ${oil.root}/a.txt`)
    })
}

test('select: says that splits need tmux', async t => {
    const oil = await open(t, { files: ['a.txt'] })
    await oil.press(KEY.ctrl('s'))
    await oil.sees('need tmux')
})

for (const key of ['o', 'gx']) {
    test(`open_external: ${key}, also with the preview open`, async t => {
        const oil = await open(t, { files: ['a.png'] })
        await oil.type(key)
        await oil.called(`open ${oil.root}/a.png\n`)
        await oil.press(KEY.ctrl('p'))
        await oil.sees('o: open')
        await oil.type(key)
        await oil.until('expected a second call', () => oil.calls().split(`open ${oil.root}/a.png`).length === 3)
    })
}

test('open_terminal: runs the shell here', async t => {
    const oil = await open(t, { files: ['dir/x'], env: { SHELL: 'my-editor' } })
    await oil.press(KEY.enter)
    await oil.type('gt')
    await oil.called('my-editor')
    await oil.sees('q exit')
})

test('open_cmdline: runs a command with the entry', async t => {
    const oil = await open(t, { files: ['a b.txt'], env: { SHELL: '/bin/sh' } })
    await oil.press(':')
    await oil.type('cp')
    await oil.press(KEY.ctrl('e'))
    await oil.type(' new.txt')
    await oil.press(KEY.enter)
    await oil.sees('exit code 0')
    await oil.press(KEY.enter)
    await oil.sees('new.txt')
    assert.deepEqual(oil.ls(), ['a b.txt', 'new.txt'])
})

test('send_to_qflist: opens Vim with the files', async t => {
    const oil = await open(t, { files: ['a.txt', 'b.txt', 'dir/'], env: { EDITOR: 'nvim' } })
    await oil.type('gq')
    await oil.called(`${oil.root}/a.txt:1:1:a.txt\n${oil.root}/b.txt:1:1:b.txt\n`)
    assert.match(oil.calls(), /^nvim -q /)
})

test('send_to_qflist: needs Vim', async t => {
    const oil = await open(t, { files: ['a.txt'] })
    await oil.type('gq')
    await oil.sees('needs Vim')
})

test('cd and open_cwd: changes the working directory, and goes back to it', async t => {
    const oil = await open(t, { files: ['one/two/three.txt'] })
    await oil.press(KEY.enter, '`', KEY.enter)
    await oil.sees('three.txt')
    await oil.press('_')
    assert.equal(oil.current(), 'two/')
})

test('cd: tells the shell with --cwd-file', async t => {
    const oil = await open(t, { files: ['one/x'], args: ['--cwd-file', path.join('..', 'cwd')] })
    await oil.press(KEY.enter)
    await oil.type('g~')
    await oil.press('q')
    await oil.exited()
    assert.equal(oil.read('../cwd'), path.join(oil.root, 'one'))
})

test('home', async t => {
    const oil = await open(t)
    writeFileSync(path.join(oil.home, 'at-home'), '')
    await oil.press('~')
    await oil.sees('at-home')
})

test('change_sort: by size, reversed, and by time', async t => {
    const oil = await open(t, { files: { a: '1', b: '333', c: '22' } })
    const names = () => ['a', 'b', 'c'].sort((x, y) => oil.row(` ${x}`) - oil.row(` ${y}`)).join('')
    await oil.type('gss')
    await oil.sees('by size')
    assert.equal(names(), 'bca')
    await oil.type('gss')
    await oil.sees('by size, reversed')
    assert.equal(names(), 'acb')
    await oil.type('gsn')
    assert.equal(names(), 'abc')
})

test('toggle_hidden', async t => {
    const oil = await open(t, { files: ['.secret', 'a'] })
    await oil.type('g.')
    await oil.sawGone('.secret')
    await oil.type('g.')
    await oil.sees('.secret')
})

test('toggle_details', async t => {
    const oil = await open(t, { files: { a: 'x'.repeat(2048) } })
    await oil.type('gd')
    await oil.sees(/-rw-.* 2\.0K \d{4}-\d\d-\d\d \d\d:\d\d a/)
})

test('refresh: also happens by itself', async t => {
    const oil = await open(t, { files: ['a'] })
    writeFileSync(path.join(oil.root, 'from-outside'), '')
    await oil.sees('from-outside')
    writeFileSync(path.join(oil.root, 'second'), '')
    await oil.press(KEY.ctrl('l'))
    await oil.sees('second')
    assert.equal(oil.current(), 'a')
})

test('show_help: lists the keys, and any key closes it', async t => {
    const oil = await open(t, { files: ['a'], rows: 60 })
    for (const key of ['?', 'g?']) {
        await oil.type(key)
        await oil.sees('Undo the last change')
        await oil.press(KEY.escape)
        await oil.sawGone('Undo the last change')
    }
})

test('close: Ctrl-C exits and gives the screen back', async t => {
    const oil = await open(t, { files: ['a'] })
    await oil.press(KEY.ctrl('c'))
    await oil.exited()
    assert.equal(oil.exitCode(), 0)
    assert.equal(oil.text().trim(), '')
})

test('yank_entry: copies the path', async t => {
    const oil = await open(t, { files: ['a.txt'] })
    await oil.press('Y')
    await oil.called(`${oil.root}/a.txt`)
    await oil.sees('Copied the path')
})

test('copy_to_system_clipboard: copies the file', async t => {
    const oil = await open(t, { files: ['a.txt'] })
    await oil.type('gy')
    await oil.called(`${oil.root}/a.txt`)
    await oil.sees('to the clipboard')
})

test('paste_from_system_clipboard: keeps the original', async t => {
    const source = path.join(import.meta.dirname, 'terminal.ts')
    const reply = process.platform === 'darwin' ? source : `file://${source}`
    const oil = await open(t, { env: { OIL_REPLY: reply } })
    await oil.type('gp')
    await oil.sees('terminal.ts')
    assert.equal(oil.read('terminal.ts'), readFileSync(source, 'utf8'))
})

test('paste_from_system_clipboard: says when there is no file', async t => {
    const oil = await open(t, { files: ['a'] })
    await oil.type('gp')
    await oil.sees('no file on the clipboard')
})
