// Other programs: the editor, the default app, tmux and the clipboard.
import { spawn, spawnSync } from 'node:child_process'
import path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

export interface Program { command: string, args: string[], shell?: boolean }

const windows = process.platform === 'win32'
const mac = process.platform === 'darwin'

export const editorName = () => process.env.VISUAL || process.env.EDITOR || (windows ? 'notepad' : 'vi')

/** `$EDITOR` may have arguments, as in `code --wait`, so a shell has to read it. The files are never read by the shell. */
export function editor(files: string[], options: string[] = []): Program {
    if (windows) return { command: `${editorName()} ${[...options, ...files].map(file => `"${file}"`).join(' ')}`, args: [], shell: true }
    return { command: '/bin/sh', args: ['-c', `${editorName()} "$@"`, 'sh', ...options, ...files] }
}

export function terminal(): Program {
    return { command: process.env.SHELL || (windows ? 'cmd' : '/bin/sh'), args: [] }
}

export function commandLine(text: string): Program {
    if (windows) return { command: `${text} & pause`, args: [], shell: true }
    const script = '"$0" -c "$1"; printf "\\n[exit code %s] Press Enter to go back to oil " $?; read -r _'
    return { command: '/bin/sh', args: ['-c', script, process.env.SHELL || '/bin/sh', text] }
}

export function quote(name: string) {
    const safe = name.startsWith('-') ? `./${name}` : name
    if (/^[\w./@%+,-]+$/.test(safe)) return safe
    return windows ? `"${safe}"` : `'${safe.replaceAll("'", `'\\''`)}'`
}

export type Where = 'vertical' | 'horizontal' | 'tab'

/** Splits and tabs belong to the terminal, and tmux is the one that can be asked for them. */
export function openInTmux(where: Where, dir: string, program: Program) {
    if (!process.env.TMUX) throw new Error('Splits and tabs need tmux')
    const how = { vertical: ['split-window', '-h'], horizontal: ['split-window', '-v'], tab: ['new-window'] }[where]
    check(spawnSync('tmux', [...how, '-c', dir, program.command, ...program.args], { encoding: 'utf8' }), 'tmux')
}

export function openExternal(file: string, failed: (message: string) => void) {
    const [command, args] = mac ? ['open', [file]] : windows ? ['explorer', [file]] : ['xdg-open', [file]]
    const child = spawn(command, args, { stdio: 'ignore', detached: true })
    child.on('error', () => failed(`Can't run ${command}`))
    // explorer fails even when it worked
    child.on('exit', code => { if (code && !windows) failed(`No app could open ${path.basename(file)}`) })
    child.unref()
}

function check(result: ReturnType<typeof spawnSync>, name: string): string {
    if (result.error) throw new Error(`Can't run ${name}`)
    if (result.status !== 0) throw new Error(`${name} failed: ${String(result.stderr).trim().split('\n')[0]}`)
    return String(result.stdout ?? '')
}

function call(command: string, args: string[], input?: string) {
    return check(spawnSync(command, args, { input, encoding: 'utf8', timeout: 5000 }), command)
}

// These stay alive to serve the clipboard, so their output must not be waited for
function serve(command: string, args: string[], input: string) {
    const result = spawnSync(command, args, { input, stdio: ['pipe', 'ignore', 'ignore'], timeout: 5000 })
    if (result.error || result.status !== 0) throw new Error(`Can't use the clipboard: ${command} failed`)
}

const wayland = () => Boolean(process.env.WAYLAND_DISPLAY)

export function copyText(text: string) {
    if (mac) serve('pbcopy', [], text)
    else if (windows) serve('clip', [], text)
    else if (wayland()) serve('wl-copy', [], text)
    else serve('xclip', ['-selection', 'clipboard'], text)
}

// GNOME and its relatives have their own format for copied files
const gnome = () => /gnome|cinnamon|xfce/i.test(process.env.XDG_CURRENT_DESKTOP ?? '')
const fileType = () => gnome() ? 'x-special/gnome-copied-files' : 'text/uri-list'

/** Copies the files themselves, to paste them in Finder or another file manager. */
export function copyFiles(files: string[]) {
    if (windows) throw new Error('Copying files to the clipboard is not supported on Windows')
    if (mac) {
        if (files.length > 1) throw new Error('macOS can take only one file at a time')
        call('osascript', ['-e', 'on run argv', '-e', 'set the clipboard to POSIX file (item 1 of argv)', '-e', 'end run', files[0]])
        return
    }
    const text = (gnome() ? 'copy\n' : '') + files.map(file => pathToFileURL(file).href).join('\n')
    if (wayland()) serve('wl-copy', ['--type', fileType()], text)
    else serve('xclip', ['-selection', 'clipboard', '-t', fileType()], text)
}

export function pasteFiles(): string[] {
    if (windows) throw new Error('Pasting files from the clipboard is not supported on Windows')
    let files: string[]
    try {
        if (mac) {
            files = [call('osascript', ['-e', 'POSIX path of (the clipboard as «class furl»)']).trim()]
        } else {
            const text = wayland()
                ? call('wl-paste', ['--no-newline', '--type', fileType()])
                : call('xclip', ['-selection', 'clipboard', '-t', fileType(), '-o'])
            files = text.split(/\r?\n/).filter(line => line.startsWith('file://')).map(line => fileURLToPath(line))
        }
    } catch {
        files = []
    }
    files = files.filter(Boolean).map(file => file.length > 1 ? file.replace(/\/$/, '') : file)
    if (!files.length) throw new Error('There is no file on the clipboard')
    return files
}
