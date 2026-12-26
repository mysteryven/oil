export type Key = { name: string } | { text: string } | { paste: string }

const NAMES: Record<string, string> = {
    '\r': 'enter', '\n': 'enter', '\t': 'tab', '\x7f': 'backspace', '\x1b': 'escape',
    '\x1b[A': 'up', '\x1b[B': 'down', '\x1b[C': 'right', '\x1b[D': 'left',
    '\x1bOA': 'up', '\x1bOB': 'down', '\x1bOC': 'right', '\x1bOD': 'left',
    '\x1b[H': 'home', '\x1b[F': 'end', '\x1b[1~': 'home', '\x1b[4~': 'end', '\x1b[3~': 'delete',
    '\x1b[5~': 'pageup', '\x1b[6~': 'pagedown',
}

/** Turns what a terminal sends into keys. A chunk can have many keys, when someone types fast or holds a key. */
export function createDecoder() {
    let paste: string | undefined

    return (chunk: string): Key[] => {
        const keys: Key[] = []
        while (chunk) {
            if (paste !== undefined) {
                const end = chunk.indexOf('\x1b[201~')
                paste += end < 0 ? chunk : chunk.slice(0, end)
                if (end < 0) return keys
                keys.push({ paste })
                paste = undefined
                chunk = chunk.slice(end + 6)
                continue
            }
            // oxlint-disable-next-line no-control-regex
            const token = /^(?:\x1b\[[0-9;?]*[@-~]|\x1bO[A-Z]|[^])/u.exec(chunk)![0]
            chunk = chunk.slice(token.length)
            if (token === '\x1b[200~') paste = ''
            else if (NAMES[token]) keys.push({ name: NAMES[token] })
            else if (token.length === 1 && token < ' ') keys.push({ name: `ctrl-${String.fromCharCode(token.charCodeAt(0) + 96)}` })
            else if (!token.startsWith('\x1b')) keys.push({ text: token })
        }
        return keys
    }
}
