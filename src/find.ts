// Finds files by name in a directory and everything below it.
import fs from 'node:fs/promises'
import path from 'node:path'

/** `path` is relative to where the search began. */
export interface Found { path: string, dir: boolean }

const SKIPPED = new Set(['.git', 'node_modules'])
const LIMIT = 200_000

/** Reads the nearest directories first, and lets keys through in between. Returns false if there was too much. */
export async function walk(root: string, hidden: boolean, found: Found[], signal: AbortSignal): Promise<boolean> {
    let level = ['']
    while (level.length) {
        const next: string[] = []
        for (let i = 0; i < level.length; i += 16) {
            const lists = await Promise.all(level.slice(i, i + 16).map(async dir => {
                // A directory that may not be read has nothing to find
                const children = await fs.readdir(path.join(root, dir), { withFileTypes: true }).catch(() => [])
                return { dir, children }
            }))
            if (signal.aborted) return true
            for (const { dir, children } of lists) {
                for (const child of children) {
                    if (SKIPPED.has(child.name) || (!hidden && child.name.startsWith('.'))) continue
                    if (found.length >= LIMIT) return false
                    const file = path.join(dir, child.name)
                    // A link is not a directory here, so links can't make a loop
                    found.push({ path: file, dir: child.isDirectory() })
                    if (child.isDirectory()) next.push(file)
                }
            }
        }
        level = next
    }
    return true
}

/** How well a word matches: 0 is best, and undefined is not at all. */
function rank(word: string, file: string, name: string): number | undefined {
    if (name.startsWith(word)) return 0
    if (name.includes(word)) return 1
    if (file.includes(word)) return 2
    let from = 0
    for (const letter of word) {
        from = file.indexOf(letter, from) + 1
        if (!from) return undefined
    }
    return 3
}

/** The files that match every word of the text, the best first. */
export function search(text: string, files: Found[]): Found[] {
    const words = text.toLowerCase().split(/\s+/).filter(Boolean)
    if (!words.length) return files
    const matches: { found: Found, score: number }[] = []
    for (const found of files) {
        const file = found.path.toLowerCase()
        const name = path.basename(file)
        let score: number | undefined = 0
        for (const word of words) {
            const one = rank(word, file, name)
            if (one === undefined) { score = undefined; break }
            score += one
        }
        if (score !== undefined) matches.push({ found, score })
    }
    return matches.sort((a, b) => a.score - b.score || a.found.path.length - b.found.path.length).map(match => match.found)
}
