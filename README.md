<h1 align="center">oil</h1>

<p align="center">Manage and navigate your files from the terminal. Like <a href="https://github.com/stevearc/oil.nvim">oil.nvim</a>, without Neovim.</p>

```
~/my-app
 src/                 ╭───────────────────────────────╮
 package.json         │ readme.md             o: open │
 readme.md            │ 1 # My app                    │
                      ╰───────────────────────────────╯
```

## Install

```sh
npm install --global oil-terminal
```

Then run `oil`, or `oil some/dir`.

## Keys

| Key | |
| --- | --- |
| `j` `k` | Move |
| `Enter` `-` | Open, go to the parent |
| `f` | Find by name, in all directories below |
| `/` | Filter this directory |
| `Ctrl-P` | Preview |
| `o` | Open in the default app |
| `a` | Add `file`, `dir/`, `new/dirs/file` or `link -> target` |
| `r` | Rename or move |
| `y` `x` `p` | Copy, cut, paste |
| `d` | Delete: asks first, then moves to the trash |
| `u` | Undo |
| `Space` | Mark, to work on many at once |
| `?` | Show all keys |
| `q` | Exit |

An existing file is never replaced. Windows has no trash support yet, so deleting there is forever.

## Change the directory of your shell

Add this to `~/.zshrc` or `~/.bashrc`. Then press `` ` `` in a directory, and your shell is there when you exit:

```sh
oil() {
  local file="$(mktemp)"
  command oil "$@" --cwd-file "$file"
  cd "$(cat "$file")"
  rm -f "$file"
}
```

## License

[MIT](./LICENSE)
