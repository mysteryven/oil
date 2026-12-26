// Every command, once. The keys, the help on the screen and `oil --help` all come from here.

export const COMMANDS = [
    ['Move', [
        ['down', ['j', 'down'], 'Down'],
        ['up', ['k', 'up'], 'Up'],
        ['first', ['gg', 'home'], 'First entry'],
        ['last', ['G', 'end'], 'Last entry'],
        ['select', ['enter', '='], 'Open the directory, or the file in $EDITOR'],
        ['parent', ['-'], 'Go to the parent directory'],
        ['open_cwd', ['_'], 'Go to the working directory'],
        ['home', ['~'], 'Go to the home directory'],
        ['cd', ['`', 'g~'], 'Make this the working directory'],
        ['filter', ['/'], 'Show only names with this text'],
        ['find', ['f'], 'Find by name, here and in all directories below'],
    ]],
    ['Change', [
        ['add', ['a'], 'Add a file, a directory (name/) or a link (name -> target)'],
        ['rename', ['r'], 'Rename, or move to another path'],
        ['delete', ['d'], 'Delete, after a question'],
        ['copy', ['y'], 'Copy'],
        ['cut', ['x'], 'Cut'],
        ['paste', ['p'], 'Paste here'],
        ['mark', ['space'], 'Mark, to work on many entries at once'],
        ['undo', ['u'], 'Undo the last change'],
        ['toggle_trash', ['g\\'], 'Go to the trash, and back'],
    ]],
    ['Look', [
        ['preview', ['ctrl-p'], 'Show or hide the preview'],
        ['preview_scroll_down', ['ctrl-d', 'pagedown'], 'Scroll the preview down'],
        ['preview_scroll_up', ['ctrl-u', 'pageup'], 'Scroll the preview up'],
        ['preview_scroll_left', ['zh', 'left'], 'Scroll the preview left'],
        ['preview_scroll_right', ['zl', 'right'], 'Scroll the preview right'],
        ['toggle_hidden', ['g.'], 'Show or hide hidden files'],
        ['toggle_details', ['gd'], 'Show or hide permissions, size and time'],
        ['change_sort', ['gs'], 'Change the order'],
        ['refresh', ['ctrl-l'], 'Read the directory again'],
    ]],
    ['Open with', [
        ['open_external', ['o', 'gx'], 'Open in the default app'],
        ['select_vertical', ['ctrl-s'], 'Open in a vertical split of tmux'],
        ['select_horizontal', ['ctrl-h'], 'Open in a horizontal split of tmux'],
        ['select_tab', ['ctrl-t'], 'Open in a new window of tmux'],
        ['open_terminal', ['gt'], 'Open a shell here'],
        ['open_cmdline', [':'], 'Run a command with this entry'],
        ['send_to_qflist', ['gq'], 'Send the files to the quickfix list of Vim'],
    ]],
    ['Clipboard', [
        ['yank_entry', ['Y'], 'Copy the path as text'],
        ['copy_to_system_clipboard', ['gy'], 'Copy the file, for other apps'],
        ['paste_from_system_clipboard', ['gp'], 'Paste a file that another app copied'],
    ]],
    ['oil', [
        ['show_help', ['?', 'g?'], 'Show or hide this help'],
        ['close', ['q', 'ctrl-c'], 'Exit'],
    ]],
] as const

export type Command = typeof COMMANDS[number][1][number][0]

export const KEYS = new Map<string, Command>()
for (const [, commands] of COMMANDS) {
    for (const [command, keys] of commands) for (const key of keys) KEYS.set(key, command)
}

/** The first letters of commands with two letters, such as `g`. */
export const PREFIXES = new Set([...KEYS.keys()].filter(key => /^[gz].$/.test(key)).map(key => key[0]))

export function helpLines(): string[] {
    return COMMANDS.flatMap(([title, commands], i) => [
        ...i ? [''] : [],
        title,
        ...commands.map(([, keys, text]) => `  ${keys.join(', ').padEnd(18)}${text}`),
    ])
}
