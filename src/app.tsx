import os from 'node:os'
import React from 'react'
import { Box, Text } from 'ink'
import { helpLines } from './commands.ts'
import { PARENT, humanSize, permissions, printable, type Entry, type Preview } from './files.ts'
import type { Mode, Oil } from './oil.ts'

const HINT = 'a add  r rename  d delete  y copy  x cut  p paste  ^P preview  o open  / filter  ? help  q exit'

/** The part of a long list that shows the current line, as near to its middle as possible. */
function windowTop(length: number, active: number, height: number) {
    return Math.max(0, Math.min(active - Math.floor(height / 2), length - height))
}

const color = (entry: Entry) =>
    entry.link !== undefined ? 'cyan' : entry.type === 'dir' ? 'blue' : entry.type === 'file' && entry.mode & 0o111 ? 'green' : undefined

function details(entry: Entry) {
    if (entry.name === PARENT) return ''.padEnd(34)
    const time = new Date(entry.mtime)
    const pad = (value: number) => String(value).padStart(2, '0')
    const date = `${time.getFullYear()}-${pad(time.getMonth() + 1)}-${pad(time.getDate())} ${pad(time.getHours())}:${pad(time.getMinutes())}`
    return `${permissions(entry)} ${(entry.type === 'dir' ? '-' : humanSize(entry.size)).padStart(5)} ${date}`.padEnd(33) + ' '
}

const Input = ({ mode, hint }: { mode: Mode & { name: 'input' }, hint?: string }) => {
    const at = Array.from(mode.text.slice(mode.cursor))[0] ?? ' '
    return <Text wrap="truncate-start">
        {printable(mode.text.slice(0, mode.cursor))}
        <Text inverse>{printable(at)}</Text>
        {printable(mode.text.slice(mode.cursor + at.length))}
        {hint && !mode.text ? <Text dimColor>{hint}</Text> : null}
    </Text>
}

const Row = ({ oil, entry, active, wide }: { oil: Oil, entry: Entry, active: boolean, wide: boolean }) => {
    const cut = oil.clipboard.cut && oil.clipboard.paths.includes(entry.path)
    return <Text wrap="truncate">
        <Text color="yellow">{oil.marks.has(entry.path) ? '*' : ' '}</Text>
        {oil.details && wide ? <Text dimColor>{details(entry)}</Text> : null}
        <Text inverse={active} color={color(entry)} dimColor={cut}>
            {printable(entry.name)}{entry.type === 'dir' && entry.name !== PARENT ? '/' : ''}
        </Text>
        {entry.link !== undefined ? <Text dimColor>{` -> ${printable(entry.link)}`}</Text> : null}
    </Text>
}

const List = ({ oil, height, width }: { oil: Oil, height: number, width: number }) => {
    const { mode } = oil
    const input = mode.name === 'input' ? mode : undefined
    const rows = oil.entries.map((entry, i) => {
        const renaming = input?.kind === 'rename' && input.target?.path === entry.path
        return <Box key={entry.path + i} height={1}>
            {renaming ? <><Text> </Text><Input mode={input} /></> : <Row oil={oil} entry={entry} wide={width >= 55} active={i === oil.index && input?.kind !== 'add'} />}
        </Box>
    })
    let active = oil.index
    if (input?.kind === 'add') {
        active++
        rows.splice(active, 0, <Box key="add" height={1}><Text> </Text><Input mode={input} hint=" file, directory/ or link -> target" /></Box>)
    }
    const top = windowTop(rows.length, active, height)
    return <>{rows.slice(top, top + height)}</>
}

const FindList = ({ find, height }: { find: NonNullable<Oil['find']>, height: number }) => {
    const top = windowTop(find.results.length, find.index, height)
    if (!find.results.length) return <Text dimColor>{find.state === 'reading' ? ' Reading…' : ' Nothing found'}</Text>
    return <>{find.results.slice(top, top + height).map((found, i) => <Box key={found.path} height={1}>
        <Text> </Text>
        <Text wrap="truncate-start" inverse={top + i === find.index} color={found.dir ? 'blue' : undefined}>
            {printable(found.path)}{found.dir ? '/' : ''}
        </Text>
    </Box>)}</>
}

const PreviewPane = ({ oil, preview, width, height }: { oil: Oil, preview: Preview, width: number, height: number }) => {
    const digits = String(preview.lines.length).length
    // The border and the title need three lines
    const lines = preview.lines.slice(oil.previewTop, oil.previewTop + height - 3)
    return <Box width={width} height={height} flexDirection="column" borderStyle="round" borderDimColor paddingX={1}>
        <Box height={1} justifyContent="space-between">
            <Text bold wrap="truncate">{printable(preview.title)}</Text>
            <Text dimColor>{oil.find ? ' ^O: open' : ' o: open'}</Text>
        </Box>
        {lines.map((line, i) => <Box key={i} height={1}>
            <Text wrap="truncate">
                {preview.numbered ? <Text dimColor>{String(oil.previewTop + i + 1).padStart(digits)} </Text> : null}
                {Array.from(printable(line.slice(0, 5000))).slice(oil.previewLeft, oil.previewLeft + width).join('')}
            </Text>
        </Box>)}
    </Box>
}

const Status = ({ oil }: { oil: Oil }) => {
    const { mode } = oil
    if (mode.name === 'question') {
        return <Text wrap="truncate-middle"><Text color="red" bold>{printable(mode.text)}</Text> <Text color="green">y: yes</Text>  other keys: no</Text>
    }
    if (mode.name === 'sort') return <Text>Sort by  n: name  s: size  m: modified  (the same again: reverse)</Text>
    if (oil.message) return <Text wrap="truncate" color={oil.error ? 'red' : 'green'}>{printable(oil.message)}</Text>
    if (mode.name === 'input') {
        if (mode.kind === 'filter') return <Box><Text>/</Text><Input mode={mode} /></Box>
        if (mode.kind === 'find') return <Box><Text>find: </Text><Input mode={mode} hint="part of a name    Up/Down: choose  Enter: go there  Esc: back" /></Box>
        if (mode.kind === 'command') return <Box><Text>:</Text><Input mode={mode} /></Box>
        return <Text dimColor>Enter: save  Esc: cancel</Text>
    }
    return <Text wrap="truncate" dimColor>{HINT}</Text>
}

export const App = ({ oil, columns, rows }: { oil: Oil, columns: number, rows: number }) => {
    // Ink clears the whole screen, with a flicker, when all lines are in use
    const height = Math.max(1, rows - 3)
    const { mode, preview, find } = oil
    const beside = columns >= 70
    const previewHeight = beside ? height : Math.floor(height / 2)
    const showPreview = preview && previewHeight >= 4
    const listWidth = showPreview && beside ? Math.floor(columns * 0.4) : columns

    const home = os.homedir()
    const dir = oil.dir === home || oil.dir.startsWith(home + '/') ? '~' + oil.dir.slice(home.length) : oil.dir
    const facts = [
        find && `${find.results.length} of ${find.all.length}${{ reading: '…', done: '', 'too many': ', there are more' }[find.state]}`,
        oil.inTrash && 'trash',
        oil.marks.size && `${oil.marks.size} marked`,
        oil.filter && `filter: ${oil.filter}`,
        !oil.hidden && 'hidden files off',
        (oil.sort !== 'name' || oil.reverse) && `by ${oil.sort}${oil.reverse ? ', reversed' : ''}`,
    ].filter(Boolean).join(' · ')

    return <Box flexDirection="column" width={columns}>
        <Box height={1} justifyContent="space-between">
            <Text bold wrap="truncate-start">{printable(dir)}</Text>
            <Text color="yellow" wrap="truncate">{facts && ' ' + printable(facts)}</Text>
        </Box>
        {mode.name === 'help'
            ? <Box height={height} flexDirection="column">
                {helpLines().slice(mode.top, mode.top + height).map((line, i) => <Text key={i} wrap="truncate">{line || ' '}</Text>)}
            </Box>
            : <Box height={height} flexDirection={beside ? 'row' : 'column'}>
                <Box width={listWidth} height={showPreview && !beside ? height - previewHeight : height} flexDirection="column">
                    {find
                        ? <FindList find={find} height={showPreview && !beside ? height - previewHeight : height} />
                        : <List oil={oil} width={listWidth} height={showPreview && !beside ? height - previewHeight : height} />}
                </Box>
                {showPreview ? <PreviewPane oil={oil} preview={preview} width={columns - (beside ? listWidth : 0)} height={previewHeight} /> : null}
            </Box>}
        <Box height={1}>{mode.name === 'help' ? <Text dimColor>j/k: scroll  other keys: back</Text> : <Status oil={oil} />}</Box>
    </Box>
}
