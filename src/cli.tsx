import { spawnSync } from 'node:child_process'
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import React from 'react'
import { render, type Instance } from 'ink'
import meow from 'meow'
import { App } from './app.tsx'
import { helpLines } from './commands.ts'
import { explain } from './files.ts'
import { createDecoder } from './keys.ts'
import { Oil } from './oil.ts'

const cli = meow(`
Usage
  $ oil [directory]

Options
  --cwd-file FILE   Write the working directory to FILE on exit, for a shell function
  --help            Show this help
  --version         Show the version

${helpLines().join('\n')}

More: https://github.com/mysteryven/oil
`, { importMeta: import.meta, flags: { cwdFile: { type: 'string' } } })

function stop(message: string): never {
    console.error(`oil: ${message}`)
    process.exit(1)
}

const { stdin, stdout } = process
if (!stdin.isTTY || !stdout.isTTY) stop('needs a terminal')

// A screen of its own, so that what was in the terminal before comes back,
// and marks around pasted text, so that it can't run commands
const ENTER = '\x1b[?1049h\x1b[H\x1b[?2004h'
const LEAVE = '\x1b[?2004l\x1b[?1049l\x1b[?25h'

// oil can change its working directory later
const cwdFile = cli.flags.cwdFile && path.resolve(cli.flags.cwdFile)

let ink: Instance | undefined

// A new key lays out every frame from scratch: Ink keeps the old width of a line
// when text is inserted in it. All state is in `oil`, so nothing is lost.
let frame = 0
const view = () => <App key={frame++} oil={oil} columns={stdout.columns} rows={stdout.rows} />

function draw() {
    ink?.rerender(view())
}

function start() {
    stdout.write(ENTER)
    stdin.setRawMode(true)
    stdin.resume()
    ink = render(view(), { exitOnCtrlC: false, patchConsole: false })
}

function pause() {
    ink?.unmount()
    ink = undefined
    stdin.setRawMode(false)
    stdin.pause()
    stdout.write(LEAVE)
}

let oil: Oil
try {
    oil = new Oil(cli.input[0] ?? '.', {
        run(program, cwd) {
            pause()
            const result = spawnSync(program.command, program.args, { cwd, stdio: 'inherit', shell: program.shell ?? false })
            start()
            return result.error ? `Can't run ${program.command}` : undefined
        },
        exit() {
            pause()
            if (cwdFile) writeFileSync(cwdFile, process.cwd())
            process.exit(0)
        },
        changed: draw,
    })
} catch (error) {
    stop(cli.input[0] ? `${cli.input[0]}: ${explain(error)}` : explain(error))
}

// Ctrl-C in a program that oil started must not end oil as well
process.on('SIGINT', () => { })
process.on('exit', () => { if (ink) stdout.write(LEAVE) })

const decode = createDecoder()
stdin.setEncoding('utf8')
stdin.on('data', chunk => {
    oil.press(decode(String(chunk)))
    draw()
})
stdout.on('resize', draw)
start()
