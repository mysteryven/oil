// The state of oil, and what each key does to it. Knows nothing about drawing.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { KEYS, PREFIXES, helpLines, type Command } from './commands.ts'
import * as files from './files.ts'
import { PARENT, type Entry, type Preview, type SortKey } from './files.ts'
import { search, walk, type Found } from './find.ts'
import type { Key } from './keys.ts'
import * as system from './system.ts'
import type { Program, Where } from './system.ts'

/**
 * Exactly one mode is active, and it alone gets the keys. So a key can't rename
 * something while a question is open, or go to another directory while typing.
 */
export type Mode =
    | { name: 'normal' }
    | { name: 'input', kind: 'add' | 'rename' | 'filter' | 'command' | 'find', text: string, cursor: number, target?: Entry }
    | { name: 'question', text: string, yes: () => void }
    | { name: 'sort' }
    | { name: 'help', top: number }

export interface Host {
    /** Gives the terminal to another program until it ends. Returns an error, if any. */
    run(program: Program, cwd: string): string | undefined
    exit(): void
    /** Something changed by itself, without a key. */
    changed(): void
}

/** To undo, everything created goes to the trash, and everything moved goes back. */
interface Change { label: string, created: string[], moved: { from: string, to: string }[] }

const count = (entries: unknown[], word = 'entries') => `${entries.length} ${word}`

export class Oil {
    dir: string
    entries: Entry[] = []
    index = 0
    mode: Mode = { name: 'normal' }
    message = ''
    error = false
    filter = ''
    hidden = true
    details = false
    sort: SortKey = 'name'
    reverse = false
    marks = new Set<string>()
    clipboard: { paths: string[], cut: boolean } = { paths: [], cut: false }
    previewing = false
    previewTop = 0
    previewLeft = 0
    prefix = ''
    /** What `f` found so far. */
    find?: { root: string, all: Found[], results: Found[], index: number, state: 'reading' | 'done' | 'too many', stop: AbortController }

    private host: Host
    private all: Entry[] = []
    private changes: Change[] = []
    private beforeTrash = ''
    private watcher?: fs.FSWatcher
    private cached?: { key: string, preview: Preview }

    constructor(start: string, host: Host) {
        this.host = host
        const target = path.resolve(start)
        const isDir = fs.statSync(target).isDirectory()
        this.dir = isDir ? target : path.dirname(target)
        this.read()
        if (isDir) this.index = Math.min(1, this.entries.length - 1)
        else this.moveTo(path.basename(target))
        this.watch()
    }

    get current(): Entry | undefined { return this.entries[this.index] }

    /** What the cursor is on: an entry of the list, or something found. */
    get chosen(): Entry | undefined {
        if (!this.find) return this.current
        const found = this.find.results[this.find.index]
        return found && files.readEntry(path.join(this.find.root, found.path))
    }

    get inTrash() {
        const trash = files.trashDir()
        return trash !== undefined && (this.dir === trash || this.dir.startsWith(trash + path.sep))
    }

    // Reading

    private read() {
        this.all = files.readDir(this.dir, this.sort, this.reverse)
        this.show()
    }

    private show() {
        const name = this.current?.name
        const filter = this.filter.toLowerCase()
        const up: Entry = { name: PARENT, path: path.dirname(this.dir), type: 'dir', size: 0, mtime: 0, mode: 0 }
        this.entries = [up, ...this.all.filter(entry =>
            (this.hidden || !entry.name.startsWith('.')) && entry.name.toLowerCase().includes(filter))]
        const present = new Set(this.all.map(entry => entry.path))
        for (const mark of this.marks) if (!present.has(mark)) this.marks.delete(mark)
        this.index = Math.min(this.index, this.entries.length - 1)
        if (name) this.moveTo(name)
    }

    private moveTo(name: string) {
        const index = this.entries.findIndex(entry => entry.name === name)
        if (index >= 0) this.index = index
    }

    /** Reads the directory again, or the nearest parent that still exists. */
    private reload() {
        while (!fs.existsSync(this.dir) && path.dirname(this.dir) !== this.dir) this.dir = path.dirname(this.dir)
        this.read()
        this.watch()
    }

    private enter(dir: string, name?: string) {
        // Read first: when that fails, stay here
        const entries = files.readDir(dir, this.sort, this.reverse)
        this.dir = dir
        this.all = entries
        this.filter = ''
        this.marks.clear()
        this.index = 0
        this.entries = []
        this.show()
        this.index = Math.min(1, this.entries.length - 1)
        if (name) this.moveTo(name)
        this.resetPreview()
        this.watch()
    }

    /** Shows what other programs change here. */
    private watch() {
        this.watcher?.close()
        this.watcher = undefined
        const dir = this.dir
        let timer: NodeJS.Timeout | undefined
        try {
            this.watcher = fs.watch(dir, { persistent: false }, () => {
                clearTimeout(timer)
                timer = setTimeout(() => {
                    if (this.dir !== dir) return
                    try { this.reload() } catch { return }
                    this.host.changed()
                }, 100)
                timer.unref()
            })
            this.watcher.on('error', () => { })
        } catch {
            // some file systems can't be watched, and there is ctrl-l
        }
    }

    // Preview

    get preview(): Preview | undefined {
        const entry = this.previewing ? this.chosen : undefined
        if (!entry) return undefined
        const key = `${entry.path}\0${entry.mtime}\0${entry.size}`
        if (this.cached?.key !== key) this.cached = { key, preview: files.preview(entry) }
        return this.cached.preview
    }

    private resetPreview() {
        this.previewTop = this.previewLeft = 0
        this.cached = undefined
    }

    // Keys

    press(keys: Key[]) {
        for (const key of keys) {
            const before = this.mode
            try {
                this.pressOne(key)
            } catch (error) {
                this.fail(files.explain(error))
            }
            // Only a key that is pressed after the question can be read may answer it
            if (this.mode.name === 'question' && this.mode !== before) return
        }
    }

    private say(message: string) { this.message = message; this.error = false }
    private fail(message: string) { this.message = message; this.error = true }

    private pressOne(key: Key) {
        const mode = this.mode
        if (mode.name === 'input') return this.type(mode, key)
        // Pasted text is not meant as commands
        if ('paste' in key) return
        const pressed = 'name' in key ? key.name : key.text === ' ' ? 'space' : key.text
        this.say('')
        if (mode.name === 'question') {
            this.mode = { name: 'normal' }
            if (pressed === 'y' || pressed === 'Y') mode.yes()
            else this.say('Nothing was deleted')
            return
        }
        if (mode.name === 'sort') return this.chooseSort(pressed)
        if (mode.name === 'help') return this.scrollHelp(mode, pressed)

        const full = this.prefix + pressed
        if (!this.prefix && PREFIXES.has(pressed)) {
            this.prefix = pressed
            return
        }
        this.prefix = ''
        if (pressed === 'escape') {
            this.marks.clear()
            this.filter = ''
            this.show()
            return
        }
        const command = KEYS.get(full)
        if (command) this.do(command)
    }

    private type(mode: Mode & { name: 'input' }, key: Key) {
        const insert = (text: string) => {
            mode.text = mode.text.slice(0, mode.cursor) + text + mode.text.slice(mode.cursor)
            mode.cursor += text.length
        }
        if (mode.kind === 'find' && 'name' in key && this.pressInFind(key.name)) return
        const before = mode.text
        // How long the character next to the cursor is, as an emoji has more than one unit
        const left = () => Array.from(mode.text.slice(0, mode.cursor)).at(-1)?.length ?? 0
        const right = () => Array.from(mode.text.slice(mode.cursor))[0]?.length ?? 0
        const cut = (from: number, to: number) => {
            mode.text = mode.text.slice(0, from) + mode.text.slice(to)
            mode.cursor = from
        }
        if ('text' in key) insert(key.text)
        else if ('paste' in key) insert(key.paste.replace(/[\r\n]+/g, ' ').trim())
        else switch (key.name) {
            case 'enter': return this.finish(mode)
            case 'escape':
            case 'ctrl-c':
                this.mode = { name: 'normal' }
                this.say('')
                if (mode.kind === 'filter') { this.filter = ''; this.show() }
                this.stopFind()
                return
            case 'left': mode.cursor -= left(); break
            case 'right': mode.cursor += right(); break
            case 'home':
            case 'ctrl-a': mode.cursor = 0; break
            case 'end':
            case 'ctrl-e': mode.cursor = mode.text.length; break
            case 'ctrl-h':
            case 'backspace': cut(mode.cursor - left(), mode.cursor); break
            case 'delete': cut(mode.cursor, mode.cursor + right()); break
            case 'ctrl-u': cut(0, mode.cursor); break
            case 'ctrl-w': cut(mode.text.slice(0, mode.cursor).replace(/[^\s/]*[\s/]*$/, '').length, mode.cursor); break
        }
        if (mode.kind === 'find' && this.find && mode.text !== before) {
            this.find.results = search(mode.text, this.find.all)
            this.find.index = 0
            this.resetPreview()
        }
        if (mode.kind === 'filter' && mode.text !== before) {
            this.filter = mode.text
            this.show()
            // `..` always stays, but it's never what someone looks for
            if (this.index === 0 && this.entries.length > 1) this.index = 1
        }
    }

    private startFind() {
        this.stopFind()
        const stop = new AbortController()
        const find: NonNullable<Oil['find']> = { root: this.dir, all: [], results: [], index: 0, state: 'reading', stop }
        this.find = find
        const mode: Mode & { name: 'input' } = { name: 'input', kind: 'find', text: '', cursor: 0 }
        this.mode = mode
        this.resetPreview()
        const update = () => {
            find.results = search(mode.text, find.all)
            this.host.changed()
        }
        const timer = setInterval(update, 200)
        void walk(find.root, this.hidden, find.all, stop.signal).then(complete => {
            clearInterval(timer)
            if (stop.signal.aborted) return
            find.state = complete ? 'done' : 'too many'
            update()
        })
        stop.signal.addEventListener('abort', () => clearInterval(timer))
    }

    private stopFind() {
        if (!this.find) return
        this.find.stop.abort()
        this.find = undefined
        this.resetPreview()
    }

    /** The keys that don't change the text. Returns false for all others. */
    private pressInFind(key: string): boolean {
        const find = this.find!
        const step = { up: -1, down: 1 }[key]
        if (step) {
            find.index = Math.max(0, Math.min(find.results.length - 1, find.index + step))
            this.resetPreview()
        } else if (key === 'ctrl-p') this.do('preview')
        else if (key === 'ctrl-o') this.do('open_external')
        else if (key === 'pageup' && this.previewing) this.do('preview_scroll_up')
        else if (key === 'pagedown' && this.previewing) this.do('preview_scroll_down')
        else return false
        return true
    }

    private finish(mode: Mode & { name: 'input' }) {
        const { kind, text, target } = mode
        // When this fails the text stays, so that it can be corrected
        if (kind === 'add') {
            const top = files.create(this.dir, text)
            this.changes.push({ label: `adding ${text}`, created: [top], moved: [] })
            this.mode = { name: 'normal' }
            this.say(`Added ${text}`)
            this.reload()
            this.moveTo(path.relative(this.dir, top).split(path.sep)[0])
        } else if (kind === 'find') {
            const chosen = this.chosen
            if (!chosen) return
            this.mode = { name: 'normal' }
            this.stopFind()
            this.enter(path.dirname(chosen.path), chosen.name)
        } else if (kind === 'rename' && target) {
            const to = path.resolve(this.dir, text)
            if (!text.trim()) throw new Error('The name is empty')
            this.mode = { name: 'normal' }
            this.say('')
            if (to === target.path) return
            try {
                files.move(target.path, to)
            } catch (error) {
                this.mode = mode
                throw error
            }
            this.changes.push({ label: `renaming ${target.name}`, created: [], moved: [{ from: target.path, to }] })
            this.say(`Renamed ${target.name} to ${text}`)
            this.reload()
            this.moveTo(path.relative(this.dir, to).split(path.sep)[0])
        } else {
            this.mode = { name: 'normal' }
            this.say('')
            if (kind === 'command' && text.trim()) this.run(system.commandLine(text))
        }
    }

    private chooseSort(pressed: string) {
        this.mode = { name: 'normal' }
        const sort = ({ n: 'name', s: 'size', m: 'modified' } as Record<string, SortKey>)[pressed]
        if (!sort) return
        this.reverse = this.sort === sort && !this.reverse
        this.sort = sort
        this.read()
        this.say(`Sorted by ${sort}${this.reverse ? ', reversed' : ''}`)
    }

    private scrollHelp(mode: Mode & { name: 'help' }, pressed: string) {
        const command = KEYS.get(pressed)
        if (command === 'down') mode.top = Math.min(mode.top + 1, helpLines().length - 1)
        else if (command === 'up') mode.top = Math.max(mode.top - 1, 0)
        else this.mode = { name: 'normal' }
    }

    // Commands

    /** The marked entries, or else the current one. Never `..`. */
    private targets(): Entry[] {
        if (this.marks.size) return this.all.filter(entry => this.marks.has(entry.path))
        return this.current && this.current.name !== PARENT ? [this.current] : []
    }

    private describe(entries: Entry[]) {
        if (entries.length > 1) return count(entries)
        const [entry] = entries
        const isDir = entry.type === 'dir' && entry.link === undefined
        if (!isDir) return entry.name
        const inside = files.countInside(entry.path)
        return `${entry.name}/ with ${inside >= 1000 ? 'more than 1000' : inside} ${inside === 1 ? 'item' : 'items'}`
    }

    private run(program: Program) {
        const problem = this.host.run(program, this.dir)
        this.resetPreview()
        this.reload()
        if (problem) this.fail(problem)
    }

    private go(offset: number) {
        const index = Math.max(0, Math.min(this.entries.length - 1, this.index + offset))
        if (index !== this.index) this.resetPreview()
        this.index = index
    }

    private select() {
        const entry = this.current
        if (!entry) return
        if (entry.name === PARENT) return this.do('parent')
        if (entry.type === 'dir') return this.enter(entry.path)
        const chosen = this.targets().filter(target => target.type === 'file')
        if (!chosen.length) throw new Error(entry.link !== undefined ? `${entry.name} is a broken link` : `${entry.name} is not a regular file`)
        this.run(system.editor(chosen.map(target => target.path)))
    }

    private split(where: Where) {
        for (const entry of this.targets()) {
            const program = entry.type === 'dir'
                ? { command: process.execPath, args: [process.argv[1], entry.path] }
                : system.editor([entry.path])
            system.openInTmux(where, this.dir, program)
        }
    }

    private notInTrash() {
        if (this.inTrash) throw new Error("This doesn't work in the trash. To restore a file, cut it here and paste it somewhere else")
    }

    /** Does something with every entry. When one fails, the ones before it are still done and can be undone. */
    private change(label: string, work: (change: Change) => void) {
        const change: Change = { label, created: [], moved: [] }
        try {
            work(change)
        } finally {
            if (change.created.length || change.moved.length) this.changes.push(change)
            this.reload()
        }
    }

    private askToDelete() {
        const entries = this.targets()
        if (!entries.length) return
        const what = this.describe(entries)
        const forever = this.inTrash || !files.trashDir()
        const text = forever ? `Delete ${what} forever? This can't be undone.` : `Delete ${what}? It goes to the trash.`
        // The answer is about these entries, whatever happens on the screen until then
        const yes = () => {
            this.marks.clear()
            this.change(`deleting ${what}`, change => {
                for (const entry of entries) {
                    if (forever) files.deleteForever(entry.path)
                    else change.moved.push({ from: entry.path, to: files.trash(entry.path) })
                }
                this.say(forever ? `Deleted ${what}` : `Deleted ${what}. Press u to undo`)
            })
        }
        this.mode = { name: 'question', text, yes }
    }

    private paste(paths: string[], cut: boolean) {
        if (!paths.length) throw new Error('Nothing to paste. Copy with y or cut with x first')
        this.notInTrash()
        let last = ''
        this.change(`pasting ${count(paths)}`, change => {
            for (const from of paths) {
                if (cut) {
                    const to = path.join(this.dir, path.basename(from))
                    files.move(from, to)
                    files.forgetTrashInfo(from)
                    change.moved.push({ from, to })
                    last = to
                } else {
                    const to = files.freeName(this.dir, path.basename(from))
                    files.copy(from, to)
                    change.created.push(to)
                    last = to
                }
            }
            this.say(`${cut ? 'Moved' : 'Copied'} ${paths.length === 1 ? path.basename(paths[0]) : count(paths)} here`)
        })
        this.moveTo(path.basename(last))
    }

    private undo() {
        const change = this.changes.pop()
        if (!change) throw new Error('Nothing to undo')
        const back = change.moved.at(-1)?.from
        try {
            for (let file; (file = change.created.at(-1)); change.created.pop()) {
                if (fs.existsSync(file)) files.trash(file)
            }
            for (let move; (move = change.moved.at(-1)); change.moved.pop()) {
                files.move(move.to, move.from)
                files.forgetTrashInfo(move.to)
            }
        } catch (error) {
            // What is left can be undone later, when nothing is in the way any more
            this.changes.push(change)
            throw error
        } finally {
            this.reload()
        }
        if (back && path.dirname(back) === this.dir) this.moveTo(path.basename(back))
        this.say(`Undid ${change.label}`)
    }

    private do(command: Command): void {
        const entry = this.current
        switch (command) {
            case 'down': return this.go(1)
            case 'up': return this.go(-1)
            case 'first': return this.go(-Infinity)
            case 'last': return this.go(Infinity)
            case 'select': return this.select()
            case 'parent': {
                const parent = path.dirname(this.dir)
                if (parent !== this.dir) this.enter(parent, path.basename(this.dir))
                return
            }
            case 'open_cwd': return this.enter(process.cwd())
            case 'home': return this.enter(os.homedir())
            case 'cd':
                process.chdir(this.dir)
                return this.say(`The working directory is now ${this.dir}`)
            case 'filter':
                this.mode = { name: 'input', kind: 'filter', text: this.filter, cursor: this.filter.length }
                return
            case 'find': return this.startFind()

            case 'add':
                this.notInTrash()
                this.mode = { name: 'input', kind: 'add', text: '', cursor: 0 }
                return
            case 'rename':
                this.notInTrash()
                if (!entry || entry.name === PARENT) return
                this.mode = { name: 'input', kind: 'rename', text: entry.name, cursor: entry.name.length, target: entry }
                return
            case 'delete': return this.askToDelete()
            case 'copy':
            case 'cut': {
                const paths = this.targets().map(target => target.path)
                if (!paths.length) return
                this.clipboard = { paths, cut: command === 'cut' }
                this.say(`${command === 'cut' ? 'Cut' : 'Copied'} ${paths.length === 1 ? path.basename(paths[0]) : count(paths)}. Press p to paste`)
                this.marks.clear()
                return
            }
            case 'paste': {
                const { paths, cut } = this.clipboard
                // A cut file can be pasted once, a copied one many times
                this.paste(paths, cut)
                if (cut) this.clipboard = { paths: [], cut: false }
                return
            }
            case 'mark':
                if (!entry || entry.name === PARENT) return this.go(1)
                if (!this.marks.delete(entry.path)) this.marks.add(entry.path)
                return this.go(1)
            case 'undo': return this.undo()
            case 'toggle_trash': {
                if (this.inTrash) return this.enter(this.beforeTrash || os.homedir())
                const trash = files.trashDir()
                if (!trash) throw new Error('There is no trash on this system')
                const before = this.dir
                if (!fs.existsSync(trash)) throw new Error('The trash is empty')
                this.enter(trash)
                this.beforeTrash = before
                return
            }

            case 'preview':
                this.previewing = !this.previewing
                return this.resetPreview()
            case 'preview_scroll_down':
                if (!this.previewing) return this.go(10)
                this.previewTop = Math.max(0, Math.min(this.previewTop + 10, (this.preview?.lines.length ?? 0) - 1))
                return
            case 'preview_scroll_up':
                if (!this.previewing) return this.go(-10)
                this.previewTop = Math.max(0, this.previewTop - 10)
                return
            case 'preview_scroll_left':
                this.previewLeft = Math.max(0, this.previewLeft - 10)
                return
            case 'preview_scroll_right':
                if (this.previewing) this.previewLeft += 10
                return
            case 'toggle_hidden':
                this.hidden = !this.hidden
                this.show()
                return this.say(`Hidden files are ${this.hidden ? 'shown' : 'hidden'}`)
            case 'toggle_details':
                this.details = !this.details
                return
            case 'change_sort':
                this.mode = { name: 'sort' }
                return
            case 'refresh':
                this.resetPreview()
                this.reload()
                return this.say('Refreshed')

            case 'open_external': {
                const one = this.chosen
                if (!one) return
                const chosen = this.find ? [] : this.targets()
                for (const target of chosen.length ? chosen : [one]) {
                    system.openExternal(target.path, message => { this.fail(message); this.host.changed() })
                }
                // While finding, the last line is for the text
                if (!this.find) this.say(`Opened ${chosen.length > 1 ? count(chosen) : one.name} in the default app`)
                return
            }
            case 'select_vertical': return this.split('vertical')
            case 'select_horizontal': return this.split('horizontal')
            case 'select_tab': return this.split('tab')
            case 'open_terminal': return this.run(system.terminal())
            case 'open_cmdline':
                this.mode = {
                    name: 'input', kind: 'command', cursor: 0,
                    text: this.targets().map(target => ` ${system.quote(target.name)}`).join(''),
                }
                return
            case 'send_to_qflist': return this.quickfix()

            case 'yank_entry': {
                const chosen = this.targets()
                if (!chosen.length) return
                system.copyText(chosen.map(target => target.path).join('\n'))
                return this.say(`Copied the path of ${chosen.length > 1 ? count(chosen) : chosen[0].name}`)
            }
            case 'copy_to_system_clipboard': {
                const chosen = this.targets()
                if (!chosen.length) return
                system.copyFiles(chosen.map(target => target.path))
                return this.say(`Copied ${chosen.length > 1 ? count(chosen) : chosen[0].name} to the clipboard`)
            }
            case 'paste_from_system_clipboard': return this.paste(system.pasteFiles(), false)

            case 'show_help':
                this.mode = { name: 'help', top: 0 }
                return
            case 'close':
                this.watcher?.close()
                return this.host.exit()
        }
    }

    private quickfix() {
        if (!/vim?\b/.test(path.basename(system.editorName().split(' ')[0]))) throw new Error('The quickfix list needs Vim or Neovim as $EDITOR')
        const chosen = (this.marks.size ? this.targets() : this.entries).filter(entry => entry.type === 'file')
        if (!chosen.length) throw new Error('There are no files here')
        const temporary = fs.mkdtempSync(path.join(os.tmpdir(), 'oil-'))
        try {
            const list = path.join(temporary, 'files')
            fs.writeFileSync(list, chosen.map(entry => `${entry.path}:1:1:${entry.name}\n`).join(''))
            this.run(system.editor([], ['-q', list]))
        } finally {
            fs.rmSync(temporary, { recursive: true, force: true })
        }
    }
}
