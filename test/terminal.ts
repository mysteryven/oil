// Runs the real `oil` command in a real terminal, so that the tests only depend on
// what a person can see: the keys, the screen and the disk.
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { TestContext } from 'node:test'

const require = createRequire(import.meta.url)
const { Terminal } = require('@xterm/headless') as typeof import('@xterm/headless')

// pnpm drops the executable bit of this helper of node-pty
const helper = path.join(path.dirname(require.resolve('node-pty/package.json')), `prebuilds/${process.platform}-${process.arch}/spawn-helper`)
if (existsSync(helper)) chmodSync(helper, 0o755)
const pty = require('node-pty') as typeof import('node-pty')

const BIN = path.join(import.meta.dirname, '../bin/oil.mjs')

export const KEY = {
    enter: '\r', escape: '\x1b', up: '\x1b[A', down: '\x1b[B', backspace: '\x7f',
    ctrl: (letter: string) => String.fromCharCode(letter.toUpperCase().charCodeAt(0) - 64),
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

export interface Options {
    // Files to create. A name that ends with `/` is a directory.
    files?: Record<string, string> | string[]
    // Where to start, relative to the temporary directory
    cwd?: string
    args?: string[]
    env?: Record<string, string>
    cols?: number
    rows?: number
}

export async function open(t: TestContext, options: Options = {}) {
    const sandbox = realpathSync(mkdtempSync(path.join(tmpdir(), 'oil-test-')))
    const root = path.join(sandbox, 'root')
    const home = path.join(sandbox, 'home')
    mkdirSync(root)
    mkdirSync(home)
    // Stand-ins that write down how they were called. The tests must not reach the
    // real clipboard, apps or tmux of whoever runs them.
    const bin = path.join(sandbox, 'bin')
    const calls = path.join(sandbox, 'calls')
    mkdirSync(bin)
    writeFileSync(calls, '')
    for (const name of ['open', 'xdg-open', 'tmux', 'osascript', 'pbcopy', 'xclip', 'wl-copy', 'wl-paste', 'my-editor', 'nvim']) {
        // Copying gets its text from the standard input
        const input = /copy|xclip/.test(name) ? 'case "$*" in *-o*) ;; *) cat >> "$OIL_CALLS"; echo >> "$OIL_CALLS";; esac\n' : ''
        const quickfix = name === 'nvim' ? 'cat "$2" >> "$OIL_CALLS"\n' : ''
        writeFileSync(path.join(bin, name), `#!/bin/sh\necho "${name} $*" >> "$OIL_CALLS"\n${input}${quickfix}printf "%s" "$OIL_REPLY"\n`, { mode: 0o755 })
    }
    const files = Array.isArray(options.files)
        ? Object.fromEntries(options.files.map(name => [name, '']))
        : options.files ?? {}
    for (const [name, content] of Object.entries(files)) {
        const target = path.join(root, name)
        mkdirSync(name.endsWith('/') ? target : path.dirname(target), { recursive: true })
        if (!name.endsWith('/')) writeFileSync(target, content)
    }

    const cols = options.cols ?? 100
    const rows = options.rows ?? 40
    const screen = new Terminal({ cols, rows, allowProposedApi: true })
    // A private home, so that nothing can touch the real trash or settings
    const { CI: _, ...env } = process.env
    const child = pty.spawn(process.execPath, [BIN, ...options.args ?? []], {
        cols, rows, cwd: path.join(root, options.cwd ?? '.'), name: 'xterm-256color',
        env: { ...env, HOME: home, XDG_DATA_HOME: path.join(home, '.local/share'), EDITOR: 'my-editor', VISUAL: '', TMUX: '', WAYLAND_DISPLAY: '', XDG_CURRENT_DESKTOP: '',
            PATH: `${bin}${path.delimiter}${process.env.PATH}`, OIL_CALLS: calls, OIL_REPLY: '', ...options.env,
        } as Record<string, string>,
    })
    let exitCode: number | undefined
    let lastOutput = Date.now()
    child.onData(data => { lastOutput = Date.now(); screen.write(data) })
    child.onExit(event => { exitCode = event.exitCode })
    t.after(() => {
        if (exitCode === undefined) child.kill('SIGKILL')
        rmSync(sandbox, { recursive: true, force: true })
    })

    const lines = () => {
        const buffer = screen.buffer.active
        return Array.from({ length: rows }, (_, y) => buffer.getLine(buffer.baseY + y)?.translateToString(true) ?? '')
    }

    const oil = {
        root, home,
        /** The programs that oil started. */
        calls: () => readFileSync(calls, 'utf8'),
        called: (text: string) => oil.until(`expected a call of ${text}, got:\n${readFileSync(calls, 'utf8')}`, () => readFileSync(calls, 'utf8').includes(text)),
        row: (text: string) => lines().findIndex((line, y) => y > 0 && line.includes(text)),
        text: () => lines().join('\n'),
        exitCode: () => exitCode,
        /** The highlighted text, which is the current entry. */
        current: () => {
            const buffer = screen.buffer.active
            for (let y = 0; y < rows; y++) {
                const line = buffer.getLine(buffer.baseY + y)
                let text = ''
                for (let x = 0; x < cols; x++) {
                    const cell = line?.getCell(x)
                    if (cell?.isInverse()) text += cell.getChars()
                }
                if (text.trim()) return text.trim()
            }
            return ''
        },
        async until(what: string, check: () => boolean, timeout = 4000) {
            const end = Date.now() + timeout
            while (!check()) {
                if (Date.now() > end) throw new Error(`Timed out: ${what}\nExit code: ${exitCode}\nScreen:\n${oil.text().trimEnd()}`)
                await sleep(10)
            }
        },
        sees: (text: string | RegExp) => oil.until(`expected to see ${text}`, () => typeof text === 'string' ? oil.text().includes(text) : text.test(oil.text())),
        sawGone: (text: string) => oil.until(`expected not to see ${text}`, () => !oil.text().includes(text)),
        /** Wait until nothing was drawn for a moment. */
        async settle() {
            const start = Date.now()
            while (Date.now() - Math.max(start, lastOutput) < 80) await sleep(10)
        },
        /** Press keys one at a time. */
        async press(...keys: string[]) {
            for (const key of keys) {
                if (exitCode !== undefined) throw new Error(`oil exited with ${exitCode} before ${JSON.stringify(key)}\n${oil.text().trimEnd()}`)
                child.write(key)
                await oil.settle()
            }
        },
        type: (text: string) => oil.press(...text),
        /** Move down until the entry is the current one. */
        async goto(name: string) {
            await oil.press('k'.repeat(100))
            for (let i = 0; i < 100 && oil.current() !== name; i++) await oil.press('j')
            if (oil.current() !== name) throw new Error(`Can't move to ${name}\n${oil.text().trimEnd()}`)
        },
        exited: () => oil.until('expected oil to exit', () => exitCode !== undefined),
        exists: (name: string) => existsSync(path.join(root, name)),
        read: (name: string) => readFileSync(path.join(root, name), 'utf8'),
        ls: (name = '.') => readdirSync(path.join(root, name)).sort(),
    }
    // Reading the directory takes one more drawing than the first frame
    await oil.until('expected oil to start', () => exitCode !== undefined || /\.\./.test(oil.text()))
    await oil.settle()
    return oil
}
