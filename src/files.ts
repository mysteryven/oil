// Reads and changes the disk. Nothing in here ever replaces an existing file.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export interface Entry {
    name: string
    path: string
    type: 'dir' | 'file' | 'other'
    link?: string
    size: number
    mtime: number
    mode: number
}

export type SortKey = 'name' | 'size' | 'modified'

export const PARENT = '..'

const order = new Intl.Collator(undefined, { numeric: true })

function stat(file: string) {
    return fs.lstatSync(file, { throwIfNoEntry: false })
}

export function readEntry(file: string): Entry {
    const entry: Entry = { name: path.basename(file), path: file, type: 'other', size: 0, mtime: 0, mode: 0 }
    try {
        let info = fs.lstatSync(file)
        Object.assign(entry, { size: info.size, mtime: info.mtimeMs, mode: info.mode })
        if (info.isSymbolicLink()) {
            entry.link = fs.readlinkSync(file)
            info = fs.statSync(file)
        }
        entry.type = info.isDirectory() ? 'dir' : info.isFile() ? 'file' : 'other'
    } catch {
        // a broken link, or something this user may not look at: still list it
    }
    return entry
}

export function readDir(dir: string, sort: SortKey = 'name', reverse = false): Entry[] {
    const compare = {
        name: () => 0,
        size: (a: Entry, b: Entry) => b.size - a.size,
        modified: (a: Entry, b: Entry) => b.mtime - a.mtime,
    }[sort]
    return fs.readdirSync(dir).map(name => readEntry(path.join(dir, name))).sort((a, b) =>
        Number(a.name.startsWith('.')) - Number(b.name.startsWith('.'))
        || Number(b.type === 'dir') - Number(a.type === 'dir')
        || (compare(a, b) || order.compare(a.name, b.name)) * (reverse ? -1 : 1))
}

/** How many files and directories are inside, counted up to a limit. */
export function countInside(dir: string, limit = 1000): number {
    let count = 0
    const queue = [dir]
    while (queue.length && count < limit) {
        const current = queue.pop()!
        try {
            for (const child of fs.readdirSync(current, { withFileTypes: true })) {
                count++
                if (child.isDirectory()) queue.push(path.join(current, child.name))
            }
        } catch {
            // can't look inside
        }
    }
    return Math.min(count, limit)
}

/** Creates a file, a directory (`name/`) or a link (`name -> target`). Returns the topmost new path. */
export function create(dir: string, input: string): string {
    const [name, target] = input.split(' -> ')
    const file = path.resolve(dir, name)
    if (!name.trim() || file === dir) throw new Error('The name is empty')
    if (stat(file)) throw new Error(`${name} already exists`)
    let top = file
    while (!stat(path.dirname(top))) top = path.dirname(top)
    if (target) {
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.symlinkSync(target, file)
    } else if (name.endsWith('/')) {
        fs.mkdirSync(file, { recursive: true })
    } else {
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, '', { flag: 'wx' })
    }
    return top
}

function checkTarget(from: string, to: string) {
    const source = fs.lstatSync(from)
    const target = stat(to)
    // `a` and `A` are the same file on most disks of macOS and Windows
    const sameFile = target && target.ino === source.ino && target.dev === source.dev && from !== to && from.toLowerCase() === to.toLowerCase()
    if (target && !sameFile) throw new Error(`${path.basename(to)} already exists`)
    if (source.isDirectory() && to.startsWith(from + path.sep)) throw new Error(`Can't put ${path.basename(from)} inside itself`)
}

export function copy(from: string, to: string) {
    checkTarget(from, to)
    fs.cpSync(from, to, { recursive: true, errorOnExist: true, force: false, preserveTimestamps: true, verbatimSymlinks: true })
}

export function move(from: string, to: string) {
    checkTarget(from, to)
    fs.mkdirSync(path.dirname(to), { recursive: true })
    try {
        fs.renameSync(from, to)
    } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EXDEV') throw error
        // Another disk. The original goes away only after everything is copied.
        copy(from, to)
        fs.rmSync(from, { recursive: true })
    }
}

/** `a.txt`, or `a-copy.txt`, or `a-copy2.txt`: the first that is free. */
export function freeName(dir: string, name: string, suffix = (i: number) => `-copy${i === 1 ? '' : i}`): string {
    const { name: base, ext } = path.parse(name)
    let file = path.join(dir, name)
    for (let i = 1; stat(file); i++) file = path.join(dir, `${base}${suffix(i)}${ext}`)
    return file
}

/** Where deleted files go, or undefined if this system has no trash that oil knows. */
export function trashDir(): string | undefined {
    if (process.platform === 'win32') return undefined
    if (process.platform === 'darwin') return path.join(os.homedir(), '.Trash')
    return path.join(process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local/share'), 'Trash/files')
}

/** The description of a file in the trash, see https://specifications.freedesktop.org/trash-spec */
function trashInfo(file: string) {
    return path.join(path.dirname(file), '../info', `${path.basename(file)}.trashinfo`)
}

/** Moves a file to the trash, and returns where it is now. */
export function trash(file: string): string {
    const dir = trashDir()
    if (!dir) throw new Error('There is no trash on this system')
    if (dir === file || dir.startsWith(file + path.sep)) throw new Error("Can't delete the directory of the trash")
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    const target = freeName(dir, path.basename(file), i => ` ${i + 1}`)
    if (process.platform !== 'darwin') {
        const info = trashInfo(target)
        const now = new Date()
        const date = new Date(now.getTime() - now.getTimezoneOffset() * 60_000).toISOString().slice(0, 19)
        fs.mkdirSync(path.dirname(info), { recursive: true, mode: 0o700 })
        fs.writeFileSync(info, `[Trash Info]\nPath=${file.split('/').map(encodeURIComponent).join('/')}\nDeletionDate=${date}\n`)
    }
    try {
        move(file, target)
    } catch (error) {
        forgetTrashInfo(target)
        throw error
    }
    return target
}

/** After a file left the trash, its description has to go as well. */
export function forgetTrashInfo(file: string) {
    if (process.platform !== 'darwin' && path.dirname(file) === trashDir()) fs.rmSync(trashInfo(file), { force: true })
}

export function deleteForever(file: string) {
    fs.rmSync(file, { recursive: true })
    forgetTrashInfo(file)
}

/** Terminals obey control characters, so a name or a file must never bring its own. */
export function printable(text: string) {
    // oxlint-disable-next-line no-control-regex
    return text.replace(/\t/g, '    ').replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '\uFFFD')
}

export function humanSize(bytes: number) {
    if (bytes < 1024) return `${bytes}B`
    let unit = -1
    do { bytes /= 1024; unit++ } while (bytes >= 1024 && unit < 4)
    return `${bytes < 10 ? bytes.toFixed(1) : Math.round(bytes)}${'KMGTP'[unit]}`
}

export function permissions(entry: Entry) {
    const bits = [...'rwxrwxrwx'].map((letter, i) => entry.mode & (0o400 >> i) ? letter : '-').join('')
    return (entry.link !== undefined ? 'l' : entry.type === 'dir' ? 'd' : '-') + bits
}

export interface Preview { title: string, lines: string[], numbered: boolean }

const PREVIEW_BYTES = 256 * 1024

export function preview(entry: Entry): Preview {
    const plain = (...lines: string[]): Preview => ({ title: entry.name, lines, numbered: false })
    try {
        if (entry.type === 'dir') {
            const inside = readDir(entry.path)
            return plain(...inside.length ? inside.map(child => child.name + (child.type === 'dir' ? '/' : '')) : ['(empty directory)'])
        }
        // Reading a pipe or a device could wait forever
        if (entry.type === 'other') return plain(entry.link !== undefined ? `Broken link to ${entry.link}` : 'Not a regular file')
        const size = fs.statSync(entry.path).size
        const buffer = Buffer.alloc(Math.min(size, PREVIEW_BYTES))
        const file = fs.openSync(entry.path, 'r')
        let length = 0
        try {
            length = fs.readSync(file, buffer, 0, buffer.length, 0)
        } finally {
            fs.closeSync(file)
        }
        if (size === 0) return plain('(empty file)')
        const content = buffer.subarray(0, length)
        if (content.includes(0)) return plain(`Binary file, ${humanSize(size)}`, '', 'Press o to open it in its default app')
        const lines = content.toString('utf8').split(/\r?\n/)
        if (lines.at(-1) === '') lines.pop()
        if (size > length) lines.push(`… ${humanSize(size - length)} more`)
        return { title: entry.name, lines, numbered: true }
    } catch (error) {
        return plain(explain(error))
    }
}

/** A short text for a person, instead of a stack trace. */
export function explain(error: unknown): string {
    const { code, path: file, message } = error as NodeJS.ErrnoException
    const name = file ? path.basename(file) : 'it'
    switch (code) {
        case 'EACCES':
        case 'EPERM': return `No permission: ${name}`
        case 'ENOENT': return `${name} doesn't exist any more`
        case 'EEXIST': return `${name} already exists`
        case 'ENOTDIR': return `${name}: a part of this path is not a directory`
        case 'ENOSPC': return 'The disk is full'
        default: return message ?? String(error)
    }
}
