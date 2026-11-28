// SPDX-License-Identifier: MIT
// Copyright (C) 2026 Olaf Reitmaier

import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderElement, RenderSurface } from 'claude-code'

import type { CopyResult, Pending, SortKey } from '../types'
import {
  baseName,
  entryFolder,
  entryName,
  fitCrumbs,
  shotName,
  isHiddenEntry,
  pageSizeFor,
  fitStart,
  formatClock,
  namePrefix,
  hasNamePrefix,
  withNamePrefix,
  humanSize,
  itemCount,
  parsePaths,
  isSafeEntry,
  parseSkipList,
  parseZone,
  toFieldText,
  viewEntries,
  sessionMarkdown,
  isNewerVersion,
} from './paths'

// The mod's version, read from its own plugin.json at session start.
const version = atom({ plugin: 'file-copy-macos', key: 'version' } as const, null)
// The clock: the minute on show (ms since the epoch, 0 before the first
// tick), and the local zone's offset from UTC in minutes and its name.
const clockNow = atom({ plugin: 'file-copy-macos', key: 'clockNow' } as const, 0)
const zoneOffset = atom({ plugin: 'file-copy-macos', key: 'zoneOffset' } as const, 0)
const zoneName = atom({ plugin: 'file-copy-macos', key: 'zoneName' } as const, 'UTC')
const draft = atom({ plugin: 'file-copy-macos', key: 'draft' } as const, '')
// The field is not controlled: the mod never writes text into it, so a redraw
// cannot replace what the person pasted. A new id draws a new, empty field.
const fieldId = atom({ plugin: 'file-copy-macos', key: 'fieldId' } as const, 0)
// The text a new field starts with: set when an untick rewrites the paths.
// Each change of it comes with a new field id, so a field is never handed
// another text while the person types in it.
const seed = atom({ plugin: 'file-copy-macos', key: 'seed' } as const, '')
// A short message under the field, such as Enter pressed with no path.
const hint = atom({ plugin: 'file-copy-macos', key: 'hint' } as const, null)
// Whether the Delete of the "Copied:" row waits for its confirmation.
const isConfirmingLast = atom({ plugin: 'file-copy-macos', key: 'isConfirmingLast' } as const, false)
// Which pasted paths are folders, checked on disk when the field changes,
// so the list under it can show 📁 for them.
const pastedDirs = atom({ plugin: 'file-copy-macos', key: 'pastedDirs' } as const, [])
const busy = atom({ plugin: 'file-copy-macos', key: 'busy' } as const, false)
const last = atom({ plugin: 'file-copy-macos', key: 'last' } as const, null)
const pending = atom({ plugin: 'file-copy-macos', key: 'pending' } as const, null)
// The file list: what is in the project folder, what the person ticked, and
// whether the delete question is open.
const isListOpen = atom({ plugin: 'file-copy-macos', key: 'isListOpen' } as const, false)
const entries = atom({ plugin: 'file-copy-macos', key: 'entries' } as const, [])
// Each file's size in bytes, by name; folders have none.
const sizes = atom({ plugin: 'file-copy-macos', key: 'sizes' } as const, {})
// Each folder's number of items, by its name ("docs/"): all of them, and those
// shown with .files hidden, so the 👻 switch needs no new listing.
const counts = atom({ plugin: 'file-copy-macos', key: 'counts' } as const, {})
const selected = atom({ plugin: 'file-copy-macos', key: 'selected' } as const, [])
const isConfirming = atom({ plugin: 'file-copy-macos', key: 'isConfirming' } as const, false)
// The page of the file list on show, 0 for the first.
const page = atom({ plugin: 'file-copy-macos', key: 'page' } as const, 0)
// The file list's filter text, and the field's id: a new id draws it empty.
const filter = atom({ plugin: 'file-copy-macos', key: 'filter' } as const, '')
const filterId = atom({ plugin: 'file-copy-macos', key: 'filterId' } as const, 0)
// A search in subfolders (Find): the paths found below the target, null while
// the list shows the target alone; their sizes; a warning when a limit was
// hit; and whether a search runs.
const searchHits = atom({ plugin: 'file-copy-macos', key: 'searchHits' } as const, null)
const searchSizes = atom({ plugin: 'file-copy-macos', key: 'searchSizes' } as const, {})
const searchNote = atom({ plugin: 'file-copy-macos', key: 'searchNote' } as const, null)
const isSearching = atom({ plugin: 'file-copy-macos', key: 'isSearching' } as const, false)
// The file list's order: by name or size, ascending or descending.
const sortBy = atom({ plugin: 'file-copy-macos', key: 'sortBy' } as const, 'name')
const isSortDesc = atom({ plugin: 'file-copy-macos', key: 'isSortDesc' } as const, false)
// The target folder, relative to the project root ('' is the root itself),
// and the "New folder" field: open or not, and what was wrong with a name.
const subdir = atom({ plugin: 'file-copy-macos', key: 'subdir' } as const, '')
const isNamingFolder = atom({ plugin: 'file-copy-macos', key: 'isNamingFolder' } as const, false)
const folderError = atom({ plugin: 'file-copy-macos', key: 'folderError' } as const, null)
// The file in Content whose name is being edited, and what was wrong with
// the new name.
const renaming = atom({ plugin: 'file-copy-macos', key: 'renaming' } as const, null)
// The text the rename field starts with, when not the name itself (📅 Date).
const renameValue = atom({ plugin: 'file-copy-macos', key: 'renameValue' } as const, null)
// Whether the row under the table asks before 📅 Date renames the ticked items.
const isConfirmingDate = atom({ plugin: 'file-copy-macos', key: 'isConfirmingDate' } as const, false)
const renameError = atom({ plugin: 'file-copy-macos', key: 'renameError' } as const, null)
const isHidden = atom({ plugin: 'file-copy-macos', key: 'isHidden' } as const, false)
// Whether the list shows hidden names (starting with "."), as Finder's
// Cmd+Shift+. does; saved in the store. Off by default, as in Finder.
const dotsAtom = atom({ plugin: 'file-copy-macos', key: 'showDotfiles' } as const, false)
const DOTS_KEY = 'showDotfiles'
// Whether the help tips show (📋 Paste, 🧲 Desktop, 🧲 Downloads, the 💡
// tip); saved in the store. Off by default: the app shows a tip at once, with
// no delay, so they are for learning, not for every day.
const tipsAtom = atom({ plugin: 'file-copy-macos', key: 'tipsOn' } as const, false)
// Folded with the bar's own ↙️ button: one line with ↗️ to open it again. It
// works on every surface; the desktop has no [-] of its own.
const isFolded = atom({ plugin: 'file-copy-macos', key: 'isFolded' } as const, false)
// The newest version on GitHub (see checkLatest); null before it is known.
const latest = atom({ plugin: 'file-copy-macos', key: 'latest' } as const, null as string | null)
// The look the look button set (see LOOKS); App after a reload, as the engine
// removes a mod's theme when the mod unloads.
const lookAtom = atom({ plugin: 'file-copy-macos', key: 'look' } as const, 'app' as Look)
const TIPS_KEY = 'tipsOn'

const toggleTips = async ($: EngineInterface) => {
  const isOn = !(await read($, tipsAtom))

  await update($, tipsAtom, () => isOn)
  await $.store.set(TIPS_KEY, isOn)
}

const toggleDotfiles = async ($: EngineInterface) => {
  const isShown = !(await read($, dotsAtom))

  await update($, dotsAtom, () => isShown)
  await update($, page, () => 0)

  // Hidden again: a tick on an item no longer shown would act unseen.
  if (!isShown) {
    await update($, selected, list => list.filter(name => !isHiddenEntry(name)))
  }

  await $.store.set(DOTS_KEY, isShown)
}
// Copies each source into the folder given first. The mode decides what
// happens when the name is already taken there:
//   check      copy nothing, list the taken names (CONFLICT lines)
//   keep       copy as "name 2.ext", "name 3.ext"
//   overwrite  move the existing file to the Trash, then copy
//   skip       leave the existing file, copy nothing
// One line per source: OK<tab>source<tab>new name<tab>replaced?,
// CONFLICT<tab>source<tab>name, SKIP or FAIL<tab>source<tab>reason.
type Mode = 'check' | 'keep' | 'overwrite' | 'skip'

const COPY_SCRIPT = `
dest=$1; mode=$2; shift 2
destReal=$(cd "$dest" && pwd -P) || exit 2
for src in "$@"; do
  case "$src" in
    "~/"*) src="$HOME/\${src#??}" ;;
    /*) ;;
    *) printf 'FAIL\\t%s\\tonly a name, not a full path; in Finder use Option+Cmd+C\\n' "$src"; continue ;;
  esac
  src=\${src%/}
  if [ ! -e "$src" ]; then printf 'FAIL\\t%s\\tnot found\\n' "$src"; continue; fi
  srcDir=$(cd "$(dirname "$src")" && pwd -P)
  name=$(basename "$src")
  if [ "$srcDir" = "$destReal" ]; then printf 'SKIP\\t%s\\tthe file is already in this folder\\n' "$src"; continue; fi
  target="$dest/$name"; replaced=""
  if [ -e "$target" ]; then
    case "$mode" in
      check) printf 'CONFLICT\\t%s\\t%s\\n' "$src" "$name"; continue ;;
      skip) printf 'SKIP\\t%s\\tkept the existing file\\n' "$src"; continue ;;
      overwrite)
        if ! /usr/bin/trash "$target" 2>/dev/null; then
          printf 'FAIL\\t%s\\tcould not move the old file to the Trash\\n' "$src"; continue
        fi
        replaced="replaced" ;;
      *)
        case "$name" in
          ?*.*) stem=\${name%.*}; ext=".\${name##*.}" ;;
          *) stem=$name; ext="" ;;
        esac
        n=2
        while [ -e "$target" ]; do target="$dest/$stem $n$ext"; n=$((n+1)); done ;;
    esac
  fi
  [ "$mode" = check ] && continue
  if cp -R "$src" "$target" 2>/dev/null; then
    printf 'OK\\t%s\\t%s\\t%s\\n' "$src" "\${target##*/}" "$replaced"
  else
    printf 'FAIL\\t%s\\tcopy failed\\n' "$src"
  fi
done
`

// The native macOS picker, for files or for folders (one window cannot offer
// both); prints one POSIX path per line, exit 1 on cancel.
type PickKind = 'files' | 'folders'

const pickScript = (kind: PickKind): string[] => [
  kind === 'files'
    ? 'set picked to choose file with prompt "Files to copy into the project" with multiple selections allowed'
    : 'set picked to choose folder with prompt "Folders to copy into the project" with multiple selections allowed',
  'set out to ""',
  'repeat with f in picked',
  'set out to out & POSIX path of f & linefeed',
  'end repeat',
  'return out',
]

// Where the version links to: the README on GitHub. On the desktop only.
const HELP_URL = 'https://github.com/olafrv/file-copy-macos#readme'
// The newest release: plugin.json on main. A newer version than the one
// loaded shows as 🆕 after the clock, a link to the CHANGELOG.
const LATEST_URL = 'https://raw.githubusercontent.com/olafrv/file-copy-macos/main/.claude-plugin/plugin.json'
const CHANGELOG_URL = 'https://github.com/olafrv/file-copy-macos/blob/main/CHANGELOG.md'
const UPDATE_TIP = 'New version. Update: claude plugin update file-copy-macos, then /reload-plugins'

// The backgrounds that tell table rows apart. Terminal: the theme's faint
// background behind the person's own messages (a theme key, so it follows
// the light or dark theme). Desktop: that key is drawn almost black there,
// but the desktop draws colors with transparency, so a mid gray at 12% (a
// stripe) and 22% (the row under the pointer) lightens a dark background and
// darkens a light one alike.
const ROW_STRIPE = 'userMessageBackground'
const DESKTOP_STRIPE = '#8080801f'
// The desktop's grid lines: a see-through gray, like the stripes, that works
// in light and dark mode.
const DESKTOP_GRID = '#80808059'
// About a pixel each: a row is about twice as high as a cell is wide.
const GRID_LINE = 0.15
const GRID_ROW_LINE = 0.1
// A table row on the desktop: as high as its buttons, which are taller than a
// row of text.
const TABLE_ROW_HEIGHT = 1.4
const DESKTOP_HOVER = '#80808038'

// The file list's columns, in terminal cells: the tick box, the size
// ("999 KB"), the actions ("↗️ Open 📝 Ren 📅 Date 💬 Ask 📋 Copy 📌 Locate") and
// the least the name gets.
const TICK_WIDTH = 2
// The desktop draws a Button with its own padding: the tick box needs more room.
const DESKTOP_TICK_WIDTH = 5
const SIZE_WIDTH = 9
const ACTIONS_WIDTH = 47
// The actions as icons alone ("↗️ 📝 📅 💬 📋 📌"), below NARROW_COLUMNS. The
// desktop draws each as a native button with its own padding, about 37 pixels,
// so the six take about 24 of its cells.
const ACTIONS_ICON_WIDTH = 17
const DESKTOP_ACTIONS_ICON_WIDTH = 26
const MIN_NAME_WIDTH = 16

// An icon and a name cut to `width` cells with "…"; the icon takes 2 cells.
// The cut is in the middle: the start and the end (a date, the extension)
// stay readable.
const fitName = (label: string, width: number): string => {
  const chars = [...label]

  if (chars.length + 1 <= width) {
    return label
  }

  const tail = Math.floor((width - 2) / 2)

  return `${chars.slice(0, width - 2 - tail).join('')}…${chars.slice(chars.length - tail).join('')}`
}

// A header button sorts by its column; again, the other way round.
const sortOn = async ($: EngineInterface, by: SortKey) => {
  const isSame = (await read($, sortBy)) === by

  await update($, isSortDesc, desc => (isSame ? !desc : false))
  await update($, sortBy, () => by)
  await update($, page, () => 0)
}

const endSearch = async ($: EngineInterface) => {
  await update($, searchHits, () => null)
  await update($, searchSizes, () => ({}))
  await update($, searchNote, () => null)
}

const clearFilter = async ($: EngineInterface) => {
  await update($, filter, () => '')
  await update($, page, () => 0)
  await update($, filterId, id => id + 1)
  await endSearch($)
}

// Below this many columns (the band's), a terminal draws short labels.
const NARROW_COLUMNS = 100

// The label column: wide enough for "📎 Source:" (an icon is 2 columns),
// one cell less in the desktop's narrower font, and the icon alone in a
// narrow terminal.
const LABEL_WIDTH = 10
const DESKTOP_LABEL_WIDTH = 9
const ICON_LABEL_WIDTH = 2

// The two ways from Finder: files on the clipboard, or their paths as text.
// The row's label says "Finder:".
const FINDER_TIP = '⌥⌘C ⌘V 📎 > 🧲 · ⌘C > 📋'
// The terminal can also take files dragged into the 📎 field.
const FINDER_TIP_TERMINAL = `Drag or ${FINDER_TIP}`
// A narrow terminal: shorter still, so the clock fits the row.
const FINDER_TIP_NARROW = `Drag/${FINDER_TIP}`
// The same in words, shown while the pointer is over the short tip.
const FINDER_TIP_LONG =
  '⌘ = Command, ⌥ = Option. Copy files in Finder and press 📋 Paste, or copy their ' +
  'paths with Option+Command+C, paste them into 📎 Source and press 🧲 Add'

const NO_PATH_HINT = 'No path yet. Paste one or more paths first, or use 📄 Files or 🗂️ Folders.'

const shortPath = (path: string): string =>
  path.replace(/^\/Users\/[^/]+/, '~')

// Where copies go: the project root, or the folder opened in Content.
const targetDir = async ($: EngineInterface): Promise<string> => {
  const root = await $.session.root()
  const dir = await read($, subdir)

  return dir === '' ? root : `${root}/${dir}`
}

// "1 file", "2 folders", "1 file and 2 folders"; a folder name ends in "/".
const countItems = (names: readonly string[]): string => {
  const folders = names.filter(n => n.endsWith('/')).length
  const files = names.length - folders
  const parts = [
    files > 0 ? `${files} file${files === 1 ? '' : 's'}` : '',
    folders > 0 ? `${folders} folder${folders === 1 ? '' : 's'}` : '',
  ].filter(p => p !== '')

  return parts.join(' and ')
}

const deleteQuestion = (names: readonly string[]): string => {
  const hasFolder = names.some(n => n.endsWith('/'))
  const what =
    names.length === 1
      ? `the selected ${hasFolder ? 'folder' : 'file'}`
      : countItems(names)

  return `Delete ${what}?${hasFolder ? ' Folders go to the Trash with all their contents.' : ''}`
}

const tellClaude = async (
  $: EngineInterface,
  root: string,
  names: string[],
  isRemoved = false,
) => {
  const list = names.map(name => `- ${name}`).join('\n')
  const what = isRemoved
    ? `moved ${countItems(names)} from the folder ${root} to the Trash (a name ending in "/" is a folder with all its contents)`
    : `copied ${names.length} file(s) into the folder ${root}`
  const note =
    `FYI from the file-copy-macos mod: the user ${what}:\n${list}\n\n` +
    'This is information only. Do not open, read or change these files and ' +
    'do not reply to this note. Wait for the next request from the user.'
  const notice = isRemoved
    ? `Moved to Trash from ${shortPath(root)}: ${names.join(', ')}`
    : `Copied to ${shortPath(root)}: ${names.join(', ')}`

  await $.session.append({
    message: { type: 'user', content: [{ type: 'text', text: note }] },
  })
  await $.session.append({
    message: { type: 'system', content: [{ type: 'text', text: notice }] },
  })
}

const tellClaudeRename = async (
  $: EngineInterface,
  dir: string,
  from: string,
  to: string,
  isFolder: boolean,
) => {
  const note =
    `FYI from the file-copy-macos mod: the user renamed the ${isFolder ? 'folder' : 'file'} ${from} to ${to} ` +
    `in the folder ${dir}.\n\n` +
    'This is information only. Do not act on it and do not reply to this note. ' +
    'Wait for the next request from the user.'

  await $.session.append({
    message: { type: 'user', content: [{ type: 'text', text: note }] },
  })
  await $.session.append({
    message: {
      type: 'system',
      content: [{ type: 'text', text: `Renamed in ${shortPath(dir)}: ${from} to ${to}` }],
    },
  })
}

const tellClaudeFolder = async ($: EngineInterface, path: string) => {
  const note =
    `FYI from the file-copy-macos mod: the user created the folder ${path}.\n\n` +
    'This is information only. Do not act on it and do not reply to this note. ' +
    'Wait for the next request from the user.'

  await $.session.append({
    message: { type: 'user', content: [{ type: 'text', text: note }] },
  })
  await $.session.append({
    message: { type: 'system', content: [{ type: 'text', text: `Created folder ${shortPath(path)}` }] },
  })
}

// The project folder's top-level entries, folders with a trailing "/".
const loadEntries = async ($: EngineInterface) => {
  const dir = await targetDir($)
  // $.fs.list gives each real name with its kind and size: nothing to parse,
  // so no name can split into a fake entry.
  const listing = await $.fs.list(dir).catch(() => null)

  // The folder is gone (deleted or renamed outside): back to the project root.
  if (listing === null) {
    if ((await read($, subdir)) !== '') {
      await update($, subdir, () => '')
      await loadEntries($)
    }

    return
  }

  const shown = listing.filter(e => e.name !== '.DS_Store' && isSafeEntry(e.name))
  // Folders first, then files. A link counts as a file: it is not followed.
  const names = [
    ...shown.filter(e => e.kind === 'dir').map(e => `${e.name}/`),
    ...shown.filter(e => e.kind !== 'dir').map(e => e.name),
  ]
  const bytes: { [name: string]: number } = {}

  for (const e of shown) {
    if (e.kind === 'file') {
      bytes[e.name] = e.size
    }
  }

  // The first level of each folder, as Finder counts; a folder that cannot be
  // read gets no count.
  const folders = shown.filter(e => e.kind === 'dir')
  const inside = await Promise.all(folders.map(e => $.fs.list(`${dir}/${e.name}`).catch(() => null)))
  const items: { [name: string]: { all: number; shown: number } } = {}

  folders.forEach((e, i) => {
    const kept = (inside[i] ?? []).filter(n => n.name !== '.DS_Store' && isSafeEntry(n.name))

    if (inside[i] !== null) {
      items[`${e.name}/`] = { all: kept.length, shown: kept.filter(n => !isHiddenEntry(n.name)).length }
    }
  })

  const hits = (await read($, searchHits)) ?? []

  await update($, entries, () => names)
  await update($, selected, list => list.filter(name => names.includes(name) || hits.includes(name)))
  await update($, sizes, () => bytes)
  await update($, counts, () => items)
}

// Each file's size in bytes, by its name or path below `dir`; folders have none.
const sizesOf = async ($: EngineInterface, dir: string, names: readonly string[]) => {
  const bytes: { [name: string]: number } = {}
  const files = names.filter(n => !n.endsWith('/'))
  const stats = await Promise.all(files.map(name => $.fs.stat(`${dir}/${name}`).catch(() => null)))

  files.forEach((name, i) => {
    const stat = stats[i]

    if (stat?.kind === 'file' && !stat.isLink) {
      bytes[name] = stat.size
    }
  })

  return bytes
}

// Moves the named files of the project folder to the macOS Trash, so a delete
// can be undone, and tells Claude. Answers the names it could not move.
const trashNames = async ($: EngineInterface, root: string, names: string[]) => {
  await update($, busy, () => true)

  try {
    const removed: string[] = []
    const kept: string[] = []

    for (const name of names) {
      const path = `${root}/${name.replace(/\/$/, '')}`
      const { exitCode } = await $.process.run(['/usr/bin/trash', path])
      ;(exitCode === 0 ? removed : kept).push(name)
    }

    await update($, last, result => {
      if (result === null) {
        return null
      }

      const gone = removed.map(name => name.replace(/\/$/, ''))
      const copied = result.copied.filter(name => !gone.includes(name))

      return copied.length > 0 ? { ...result, copied, skipped: [], failed: [] } : null
    })

    await update($, searchHits, hits => (hits === null ? null : hits.filter(h => !removed.includes(h))))

    if (removed.length > 0) {
      // No toast: the items leave the table.
      await tellClaude($, root, removed, true)
    }

    if (kept.length > 0) {
      $.ui.toast(`Could not move to the Trash: ${kept.join(', ')}`)
    }

    return kept
  } finally {
    await update($, busy, () => false)

    if (await read($, isListOpen)) {
      await loadEntries($)
    }
  }
}

const trashLastCopy = async ($: EngineInterface, result: CopyResult) => {
  await trashNames($, result.root, result.copied)
}

const openFolder = async ($: EngineInterface, dir: string) => {
  await update($, subdir, () => dir)
  await update($, page, () => 0)
  await clearFilter($)
  await update($, selected, () => [])
  await update($, isConfirming, () => false)
  await update($, isConfirmingDate, () => false)
  await update($, isNamingFolder, () => false)
  await startRename($, null)
  await loadEntries($)
}

const parentOf = (dir: string): string => dir.split('/').slice(0, -1).join('/')

// A new folder's name: one or more parts ("q1" or "2026/q1"), none of them
// empty, "." or "..", so the folder always stays inside the target.
const folderNameError = (name: string): string | null => {
  const parts = name.split('/')

  if (name === '' || parts.some(part => part.trim() === '')) {
    return 'Type a folder name.'
  }

  if (parts.some(part => part === '.' || part === '..')) {
    return 'A folder name cannot be "." or "..".'
  }

  return null
}

// Opens a file or folder of the target as a double-click in Finder would:
// macOS `open` picks the default app for a file and shows a folder in Finder.
// An empty name opens the target folder itself.
const openWithDefaultApp = async ($: EngineInterface, name: string) => {
  const dir = await targetDir($)
  const path = name === '' ? dir : `${dir}/${name.replace(/\/$/, '')}`
  const { exitCode, stderr } = await $.process.run(['/usr/bin/open', path])

  if (exitCode !== 0) {
    const what = name === '' ? shortPath(dir) : name
    $.ui.toast(`Could not open ${what}: ${stderr.trim() || 'no app for this file type'}`)
  }
}

const startRename = async ($: EngineInterface, name: string | null, value: string | null = null) => {
  await update($, renameError, () => null)
  await update($, renameValue, () => value)
  await update($, renaming, () => name)
}

// 📅 Date on one row: the rename field opens with the click time before the
// name, so Enter confirms it and a click by mistake changes nothing.
const startDate = async ($: EngineInterface, name: string) => {
  const prefix = namePrefix(await $.clock.now(), await read($, zoneOffset))

  await startRename($, name, withNamePrefix(entryName(name).replace(/\/$/, ''), prefix))
}

// Renames a file or folder of the target, or, in a search, below it. Never
// overwrites: a name already taken is refused. The item stays in its own
// folder (no "/" in the new name). `entry` is the name or path as Content
// lists it; a folder's ends in "/".
const renameFile = async ($: EngineInterface, entry: string, raw: string) => {
  const isFolder = entry.endsWith('/')
  const kind = isFolder ? 'folder' : 'file'
  const from = entry.replace(/\/$/, '')
  const parent = entryFolder(entry)
  const oldName = entryName(entry).replace(/\/$/, '')
  const to = raw.trim()

  if (to === oldName) {
    await startRename($, null)
    return
  }

  const error =
    to === ''
      ? `Type a ${kind} name.`
      : to.includes('/')
        ? `A ${kind} name cannot contain "/".`
        : to === '.' || to === '..'
          ? `A ${kind} name cannot be "." or "..".`
          : null

  if (error !== null) {
    await update($, renameError, () => error)
    return
  }

  const dir = await targetDir($)
  const toPath = parent === '' ? to : `${parent}/${to}`
  if (await $.fs.exists(`${dir}/${toPath}`)) {
    await update($, renameError, () => `"${to}" already exists here.`)
    return
  }

  const moved = await $.process.run(['/bin/mv', '-n', `${dir}/${from}`, `${dir}/${toPath}`])
  // macOS `mv -n` exits 0 even when it skipped the move: check the old name is gone.
  if (moved.exitCode !== 0 || (await $.fs.exists(`${dir}/${from}`))) {
    await update($, renameError, () => `Could not rename "${oldName}".`)
    return
  }

  await startRename($, null)
  await followRename($, dir, entry, toPath)
  // No toast: the table shows the new name.
  await loadEntries($)
}

// The table's actions, in their order: as on the Target row, Open first and
// Locate last. [id, icon, word, tip with icons alone, tip in the header].
// The 🧰 Tools list: its first entry is the list's own name, the rest make
// something new with or for the target, or open another app. Short words: the
// open list is as wide as its longest entry, and takes that from the path.
const TOOLS = [
  ['tools', '🧰', 'Tools'],
  ['shot', '📸', 'Shot'],
  ['save-chat', '💾', 'Chat'],
  ['claude-target', '✴️', 'Claude'],
  ['calendar', '📅', 'Calendar'],
  ['calculator', '🧮', 'Calculator'],
] as const

// The look button beside 🧰 Tools: its label is the current look, a click
// moves to the next one: 🌗 App > ☀️ Light > 🌙 Dark > 🌗 App. Light and Dark
// hold for this session only (for example, so text copied from the desktop
// pastes in black). The session has one theme: a set replaces another
// plugin's, and App clears it, back to the app's own setting. A failed change
// keeps the state.
const LOOKS = {
  app: { icon: '🌗', word: 'App', next: 'light' },
  light: { icon: '☀️', word: 'Light', next: 'dark' },
  dark: { icon: '🌙', word: 'Dark', next: 'app' },
} as const
type Look = keyof typeof LOOKS

const nextLook = async ($: EngineInterface) => {
  const next = LOOKS[await read($, lookAtom)].next

  if (next === 'app') {
    await $.theme.clear()
    await update($, lookAtom, () => next)
    return
  }

  const result = await $.theme.set({ overrideColorScheme: next })

  // No toast on success: the look and the button's label show it.
  if (result.isDrawn) {
    await update($, lookAtom, () => next)
  } else {
    $.ui.toast(`Could not change the look: ${result.reason}`)
  }
}

const runTool = async ($: EngineInterface, id: string, isTerminal: boolean) => {
  if (id === 'shot') {
    await takeShot($, isTerminal)
  } else if (id === 'save-chat') {
    await saveSession($)
  } else if (id === 'claude-target') {
    await openClaude($)
  } else if (id === 'calendar') {
    await openApp($, 'Calendar')
  } else if (id === 'calculator') {
    await openApp($, 'Calculator')
  }
}

const ACTIONS = [
  ['open', '↗️', 'Open', 'Open', 'Open the ticked items'],
  ['rename', '📝', 'Ren', 'Rename', 'Rename the ticked item'],
  ['date', '📅', 'Date', 'Add the date to the name', 'Add the date to the ticked items'],
  ['mention', '💬', 'Ask', 'Ask Claude about it', 'Ask Claude about the ticked items'],
  ['copy', '📋', 'Copy', 'Copy to the clipboard, then Cmd+V in Finder', 'Copy the ticked items to the clipboard, then Cmd+V in Finder'],
  ['show', '📌', 'Locate', 'Show in Finder', 'Show the ticked item in Finder'],
] as const
type ActionId = (typeof ACTIONS)[number][0]

// An action on one item (its row) or, from the header, on the ticked items.
// Ren and Locate take one item; Date on several asks first.
const runAction = async ($: EngineInterface, id: ActionId, names: readonly string[], isHeader: boolean) => {
  const [one] = names

  if (one === undefined) {
    $.ui.toast('Tick items first')
    return
  }

  if ((id === 'rename' || id === 'show') && names.length > 1) {
    $.ui.toast(`${id === 'rename' ? 'Ren' : 'Locate'} works on one item. Tick only one.`)
    return
  }

  switch (id) {
    case 'open':
      for (const name of names) {
        await openWithDefaultApp($, name)
      }
      return
    case 'rename':
      await startRename($, one)
      return
    case 'date':
      if (isHeader && names.length > 1) {
        await update($, isConfirmingDate, () => true)
      } else {
        await startDate($, one)
      }
      return
    case 'mention':
      await mention($, names)
      return
    case 'copy':
      await copyToClipboard($, names)
      return
    case 'show':
      await showInFinder($, one)
  }
}

// After a rename: ticks, search results, the Copied line and Claude follow the
// new name.
const followRename = async ($: EngineInterface, dir: string, entry: string, toPath: string) => {
  const isFolder = entry.endsWith('/')
  const from = entry.replace(/\/$/, '')
  const newEntry = isFolder ? `${toPath}/` : toPath

  await update($, selected, list => list.map(n => (n === entry ? newEntry : n)))
  await update($, searchHits, hits => (hits === null ? null : hits.map(h => (h === entry ? newEntry : h))))
  await update($, searchSizes, bytes =>
    bytes[entry] === undefined ? bytes : { ...bytes, [newEntry]: bytes[entry] ?? 0 },
  )
  await update($, last, result =>
    result === null || result.root !== dir
      ? result
      : { ...result, copied: result.copied.map(n => (n === from ? toPath : n)) },
  )
  await tellClaudeRename($, dir, from, toPath, isFolder)
}

// 📅 Date for the ticked items, once confirmed: the time of the confirmation
// before each name ("2026-10-13_143215 - report.pdf"), the same text a click
// on the clock copies. A name that has one already, or whose new name exists,
// stays as it is; an item is never overwritten.
const addDate = async ($: EngineInterface, list: readonly string[]) => {
  const dir = await targetDir($)
  const prefix = namePrefix(await $.clock.now(), await read($, zoneOffset))
  // The new names, and the entries left as they were ("docs/" counts as a
  // folder).
  const renamed: string[] = []
  const dated: string[] = []
  const failed: string[] = []

  for (const entry of list) {
    const from = entry.replace(/\/$/, '')
    const parent = entryFolder(entry)
    const oldName = entryName(entry).replace(/\/$/, '')

    if (hasNamePrefix(oldName)) {
      dated.push(entry)
      continue
    }

    const to = `${prefix}${oldName}`
    const toPath = parent === '' ? to : `${parent}/${to}`

    if (await $.fs.exists(`${dir}/${toPath}`)) {
      failed.push(entry)
      continue
    }

    const moved = await $.process.run(['/bin/mv', '-n', `${dir}/${from}`, `${dir}/${toPath}`])
    // macOS `mv -n` exits 0 even when it skipped the move: check the old name is gone.
    if (moved.exitCode !== 0 || (await $.fs.exists(`${dir}/${from}`))) {
      failed.push(entry)
      continue
    }

    await followRename($, dir, entry, toPath)
    renamed.push(entry.endsWith('/') ? `${to}/` : to)
  }

  await loadEntries($)

  const one = (list: readonly string[]) => `"${entryName(list[0] ?? '').replace(/\/$/, '')}"`
  // Only what the table does not show: names that had a date, and failures.
  const notes = [
    dated.length > 0 ? `${dated.length === 1 ? `${one(dated)} has` : `${countItems(dated)} have`} a date already` : null,
    failed.length > 0
      ? `Could not add the date to ${failed.length === 1 ? one(failed) : countItems(failed)}`
      : null,
  ]

  const shown = notes.filter(note => note !== null)

  if (shown.length > 0) {
    $.ui.toast(shown.join('. '))
  }
}

const createFolder = async ($: EngineInterface, raw: string) => {
  const name = raw.trim().replace(/^\/+|\/+$/g, '')
  const error = folderNameError(name)

  if (error !== null) {
    await update($, folderError, () => error)
    return
  }

  const parent = await targetDir($)
  const path = `${parent}/${name}`
  if (await $.fs.exists(path)) {
    await update($, folderError, () => `"${name}" already exists here.`)
    return
  }

  const made = await $.process.run(['/bin/mkdir', '-p', path])

  if (made.exitCode !== 0) {
    await update($, folderError, () => `Could not create "${name}".`)
    return
  }

  await update($, folderError, () => null)
  await update($, isNamingFolder, () => false)
  await tellClaudeFolder($, path)

  const dir = await read($, subdir)
  await openFolder($, dir === '' ? name : `${dir}/${name}`)
  $.ui.toast(`Created folder ${name}`)
}

const toggleList = async ($: EngineInterface) => {
  const isOpen = !(await read($, isListOpen))

  await update($, isListOpen, () => isOpen)
  await update($, isConfirming, () => false)
  await update($, isConfirmingDate, () => false)

  if (isOpen) {
    await update($, page, () => 0)
    await loadEntries($)
  } else {
    await update($, selected, () => [])
    await clearFilter($)
  }
}

// The filter field is always drawn: typing in it shows the list. Typing
// ends a search in subfolders: the filter applies to the target alone.
const filterBy = async ($: EngineInterface, value: string) => {
  await update($, filter, () => value)
  await update($, page, () => 0)

  if ((await read($, searchHits)) !== null) {
    await endSearch($)
  }

  if (value.trim() !== '' && !(await read($, isListOpen))) {
    await toggleList($)
  }
}

// Ticks every item shown (all pages, the filter applied), or, when all of
// them are ticked, unticks them.
const toggleAll = async ($: EngineInterface, shown: readonly string[]) => {
  await update($, isConfirming, () => false)
  await update($, isConfirmingDate, () => false)
  await update($, selected, list =>
    shown.every(n => list.includes(n))
      ? list.filter(n => !shown.includes(n))
      : [...list, ...shown.filter(n => !list.includes(n))],
  )
}

// Puts "@path" for each item, relative to the project, at the cursor in the
// prompt, so the person can ask Claude about them. A path with a space is
// quoted.
const mention = async ($: EngineInterface, names: readonly string[]) => {
  const dir = await read($, subdir)

  await mentionPaths($, names.map(name => (dir === '' ? name : `${dir}/${name}`)))
}

// The copied items, after a copy: the folder they went to, from the project.
const mentionCopied = async ($: EngineInterface, result: CopyResult) => {
  const root = await $.session.root()
  const dir = result.root === root ? '' : result.root.startsWith(`${root}/`) ? result.root.slice(root.length + 1) : result.root

  await mentionPaths($, result.copied.map(name => (dir === '' ? name : `${dir}/${name}`)))
}

const mentionPaths = async ($: EngineInterface, paths: readonly string[]) => {
  const text = paths.map(path => (/\s/.test(path) ? `@"${path}"` : `@${path}`)).join(' ')
  const filled = await $.prompt.fill({ text: `${text} `, mode: 'insert' })

  if (!filled.isFilled) {
    $.ui.toast('Could not write into the prompt now')
  }
}

// JavaScript for Automation: puts the files given on the clipboard as files,
// so Cmd+V pastes them in Finder, Mail or Slack; the mod cannot drag them out.
// After the write, the script reads every item back: without that, macOS kept
// only the first file once the script ended (tested on macOS 26). Prints how
// many files the clipboard holds.
const CLIPBOARD_SCRIPT = `function run(argv) {
  ObjC.import('AppKit')
  const board = $.NSPasteboard.generalPasteboard
  board.clearContents
  const urls = $.NSMutableArray.alloc.init
  argv.forEach(p => urls.addObject($.NSURL.fileURLWithPath(p)))
  board.writeObjects(urls)
  const items = board.pasteboardItems
  let count = 0
  for (let i = 0; i < items.count; i++) {
    if (ObjC.unwrap(items.objectAtIndex(i).stringForType('public.file-url'))) count++
  }
  return String(count)
}`

// Prints the path of each file or folder on the clipboard, one per line: what
// Cmd+C in Finder put there. Text on the clipboard gives nothing.
const PASTE_SCRIPT = `function run() {
  ObjC.import('AppKit')
  const items = $.NSPasteboard.generalPasteboard.pasteboardItems
  const paths = []
  for (let i = 0; i < items.count; i++) {
    const url = ObjC.unwrap(items.objectAtIndex(i).stringForType('public.file-url'))
    if (url) paths.push(ObjC.unwrap($.NSURL.URLWithString(url).path))
  }
  return paths.join('\\n')
}`

// Saves the image on the clipboard as a PNG at the path given and prints
// "saved"; nothing when there is no image. macOS keeps screenshots and copied
// images as PNG or TIFF; a TIFF is converted (4 is NSBitmapImageFileTypePNG).
const PASTE_IMAGE_SCRIPT = `function run(argv) {
  ObjC.import('AppKit')
  const board = $.NSPasteboard.generalPasteboard
  let data = board.dataForType('public.png')
  if (data.isNil()) {
    const tiff = board.dataForType('public.tiff')
    if (tiff.isNil()) return ''
    data = $.NSBitmapImageRep.imageRepWithData(tiff).representationUsingTypeProperties(4, $.NSDictionary.dictionary)
  }
  return data.writeToFileAtomically(argv[0], true) ? 'saved' : ''
}`

const pasteFromClipboard = async ($: EngineInterface) => {
  const { stdout } = await $.process.run(['/usr/bin/osascript', '-l', 'JavaScript', '-e', PASTE_SCRIPT])
  const paths = stdout.split('\n').filter(path => path.startsWith('/'))

  // No files: an image (a screenshot to the clipboard, a copied picture) is
  // saved into the target as a PNG.
  if (paths.length === 0) {
    const dir = await targetDir($)
    const name = await freeImageName($, dir, 'Pasted')
    const path = `${dir}/${name}`
    const image = await $.process.run(['/usr/bin/osascript', '-l', 'JavaScript', '-e', PASTE_IMAGE_SCRIPT, path])

    if (image.stdout.trim() === 'saved' && (await $.fs.exists(path))) {
      await showSaved($, dir, name)
      return
    }

    $.ui.toast('No files or image on the clipboard. Copy files in Finder with Cmd+C, or copy an image.')
    return
  }

  await update($, hint, () => null)
  await copyIntoProject($, paths)
}

const pathsOf = async ($: EngineInterface, names: readonly string[]) => {
  const dir = await targetDir($)

  return names.map(name => `${dir}/${name.replace(/\/$/, '')}`)
}

const copyToClipboard = async ($: EngineInterface, names: readonly string[]) => {
  const paths = await pathsOf($, names)
  const { stdout } = await $.process.run([
    '/usr/bin/osascript',
    '-l',
    'JavaScript',
    '-e',
    CLIPBOARD_SCRIPT,
    ...paths,
  ])

  // A toast only if it failed: the 📋 Copy tip says to paste with Cmd+V.
  if (Number(stdout.trim()) !== paths.length) {
    $.ui.toast('Could not copy to the clipboard')
  }
}

// Opens Finder at the item's folder with the item selected, as "Show in
// Finder" does; for a folder too (Finder's reveal script did not do that).
// An empty name shows the target folder itself.
const showInFinder = async ($: EngineInterface, name: string) => {
  const [path = ''] = name === '' ? [await targetDir($)] : await pathsOf($, [name])
  const { exitCode } = await $.process.run(['/usr/bin/open', '-R', path])

  if (exitCode !== 0) {
    $.ui.toast(`Could not show ${name === '' ? shortPath(path) : name} in Finder`)
  }
}

// 📅 Calendar and 🧮 Calculator in 🧰 Tools: macOS's own apps.
const openApp = async ($: EngineInterface, app: 'Calendar' | 'Calculator') => {
  const { exitCode } = await $.process.run(['/usr/bin/open', '-a', app])

  if (exitCode !== 0) {
    $.ui.toast(`Could not open ${app}`)
  }
}

// The moment of the click, to the second (the clock shows only the minute).
const copyClock = async ($: EngineInterface, surface: RenderSurface) => {
  const text = namePrefix(await $.clock.now(), await read($, zoneOffset))
  const { isCopied } = await $.ui.copy({ text, surface })

  // A tip on the clock says what a click copies; a toast only if it failed.
  if (!isCopied) {
    $.ui.toast('Could not copy to the clipboard')
  }
}

// A new Terminal window in the target, running Claude Code. The folder and the
// program come in as arguments and are quoted by AppleScript, never put into
// the script. 110 × 35: the bar's full labels (from 100 columns) and room for
// the file list (from 35 rows). A Terminal that was not running opens its own
// first window when it starts: Claude Code runs in that one (after at most
// 5 s of waiting for it), not in a second window. "is running" is asked
// before "tell", because "tell" itself starts Terminal.
const CLAUDE_SCRIPT = [
  'on run argv',
  'set cmd to "cd " & quoted form of (item 1 of argv) & " && " & quoted form of (item 2 of argv)',
  'set wasRunning to application "Terminal" is running',
  'tell application "Terminal"',
  'if wasRunning then',
  'set t to do script cmd',
  'else',
  'activate',
  'repeat 50 times',
  'if (count of windows) > 0 then exit repeat',
  'delay 0.1',
  'end repeat',
  'set t to do script cmd in window 1',
  'end if',
  'set number of columns of t to 110',
  'set number of rows of t to 35',
  'activate',
  'end tell',
  'end run',
]

// Where the installers put the claude program, first match wins: the native
// installer, the older local install, Homebrew and npm. Run by its full path,
// it needs no PATH.
const CLAUDE_PLACES = ['~/.local/bin/claude', '~/.claude/local/claude', '/opt/homebrew/bin/claude', '/usr/local/bin/claude']

const openClaude = async ($: EngineInterface) => {
  const path = await targetDir($)
  let program: string | undefined

  for (const place of CLAUDE_PLACES) {
    const full = await expandHome($, place)

    if (await $.fs.exists(full)) {
      program = full
      break
    }
  }

  if (program === undefined) {
    $.ui.toast('Claude Code is not installed for the terminal. See claude.com/claude-code')
    return
  }

  const argv = ['/usr/bin/osascript', ...CLAUDE_SCRIPT.flatMap(l => ['-e', l]), path, program]
  const { exitCode } = await $.process.run(argv)

  if (exitCode !== 0) {
    $.ui.toast(`Could not open Claude Code in ${shortPath(path)}`)
  }
}

// The most results a search shows, and how long it may run.
const SEARCH_LIMIT = 500
const SEARCH_SECONDS = 5

// The home folder, for "~/" in pasted paths and for ~/Downloads.
const homeDir = async ($: EngineInterface): Promise<string> => (await $.env.get('HOME')) ?? ''

const expandHome = async ($: EngineInterface, path: string): Promise<string> =>
  path.startsWith('~/') ? `${await homeDir($)}/${path.slice(2)}` : path

// Folder names a search skips, from the "Search: skip folders" setting.
let skipFolders: string[] = parseSkipList('.git, .svn, .hg, node_modules, bower_components')

// Whether a name holds the search text, case ignored ("ÄP" finds "Äpfel").
const nameHolds = (name: string, query: string): boolean =>
  name.toLowerCase().includes(query.toLowerCase())

type Found = { paths: string[]; isTimedOut: boolean; isCut: boolean }

// In a git project: what git tracks, and new files .gitignore lets through.
// Git runs with fsmonitor off, so a repository's config cannot start a
// program; -z gives each path as it is, with no quoting to undo.
const searchGit = async ($: EngineInterface, dir: string, query: string): Promise<Found | null> => {
  const git = ['/usr/bin/git', '-c', 'core.fsmonitor=false']
  const inside = await $.process
    .run([...git, 'rev-parse', '--is-inside-work-tree'], { cwd: dir })
    .catch(() => null)

  if (inside === null || inside.exitCode !== 0 || inside.stdout.trim() !== 'true') {
    return null
  }

  const listed = await $.process
    .run([...git, 'ls-files', '-z', '-co', '--exclude-standard'], {
      cwd: dir,
      timeoutMs: SEARCH_SECONDS * 1000,
    })
    .catch(() => null)

  if (listed === null) {
    return { paths: [], isTimedOut: true, isCut: false }
  }

  const skip = new Set(skipFolders)
  const seen = new Set<string>()
  const paths: string[] = []
  const add = (path: string) => {
    const parts = path.replace(/\/$/, '').split('/')

    if (
      !seen.has(path) &&
      isSafeEntry(path) &&
      !parts.some(part => skip.has(part)) &&
      parts[parts.length - 1] !== '.DS_Store' &&
      nameHolds(parts[parts.length - 1] ?? '', query)
    ) {
      paths.push(path)
    }

    seen.add(path)
  }

  for (const file of listed.stdout.split('\0')) {
    if (file === '') {
      continue
    }

    // Each folder above the file, then the file.
    const parts = file.split('/')

    for (let i = 1; i < parts.length; i += 1) {
      add(`${parts.slice(0, i).join('/')}/`)
    }

    add(file)
  }

  return { paths, isTimedOut: false, isCut: listed.isStdoutTruncated }
}

// Elsewhere: the mod walks the folders itself with $.fs.list, shallow first.
// It reads names only, never follows a link, skips the setting's folders, and
// stops after one result more than the limit or after the time limit.
const searchWalk = async ($: EngineInterface, dir: string, query: string): Promise<Found> => {
  const skip = new Set(skipFolders)
  const deadline = (await $.clock.now()) + SEARCH_SECONDS * 1000
  const paths: string[] = []
  const queue = ['']

  while (queue.length > 0 && paths.length <= SEARCH_LIMIT) {
    if ((await $.clock.now()) > deadline) {
      return { paths, isTimedOut: true, isCut: false }
    }

    const folder = queue.shift() ?? ''
    const listing = await $.fs.list(folder === '' ? dir : `${dir}/${folder}`).catch(() => [])

    for (const e of listing) {
      const path = folder === '' ? e.name : `${folder}/${e.name}`

      if (skip.has(e.name) || e.name === '.DS_Store' || !isSafeEntry(path)) {
        continue
      }

      if (nameHolds(e.name, query)) {
        paths.push(e.kind === 'dir' ? `${path}/` : path)
      }

      if (e.kind === 'dir') {
        queue.push(path)
      }
    }
  }

  return { paths, isTimedOut: false, isCut: false }
}

// Find: searches the target and every folder below it for names that hold
// the text; an empty text shows the target alone again.
const runSearch = async ($: EngineInterface, text: string) => {
  const query = text.trim()

  await update($, filter, () => text)
  await update($, page, () => 0)

  if (query === '') {
    await endSearch($)
    return
  }

  if (!(await read($, isListOpen))) {
    await toggleList($)
  }

  await update($, isSearching, () => true)

  try {
    const dir = await targetDir($)
    const found = (await searchGit($, dir, query)) ?? (await searchWalk($, dir, query))
    const hits = found.paths.slice(0, SEARCH_LIMIT)
    const note =
      found.paths.length > SEARCH_LIMIT || found.isCut
        ? `More than ${SEARCH_LIMIT} results: showing the first ${SEARCH_LIMIT}. Use a longer search text.`
        : found.isTimedOut
          ? `The search stopped after ${SEARCH_SECONDS} seconds: the results may be incomplete.`
          : null

    await update($, searchHits, () => hits)
    await update($, searchNote, () => note)
    await update($, searchSizes, () => ({}))
    const bytes = await sizesOf($, dir, hits)
    await update($, searchSizes, () => bytes)
  } catch {
    await update($, searchHits, () => [])
    await update($, searchNote, () => 'The search failed.')
  } finally {
    await update($, isSearching, () => false)
  }
}

// ♻️ Refresh: reads the list again (names and sizes), for changes made
// outside the bar; during a search it runs the search again. A closed list
// opens.
const refreshList = async ($: EngineInterface) => {
  if (!(await read($, isListOpen))) {
    await toggleList($)
    return
  }

  if ((await read($, searchHits)) !== null) {
    await runSearch($, await read($, filter))
    return
  }

  await loadEntries($)
}

const toggleSelected = async ($: EngineInterface, name: string) => {
  await update($, isConfirming, () => false)
  await update($, isConfirmingDate, () => false)
  await update($, selected, list =>
    list.includes(name) ? list.filter(n => n !== name) : [...list, name],
  )
}

const deleteSelected = async ($: EngineInterface) => {
  const root = await targetDir($)
  const names = await read($, selected)

  await update($, isConfirming, () => false)
  await update($, selected, () => [])
  await trashNames($, root, names)
}

const runScript = async ($: EngineInterface, root: string, mode: Mode, sources: string[]) =>
  $.process.run(['/bin/sh', '-c', COPY_SCRIPT, 'file-copy-macos', root, mode, ...sources], {
    timeoutMs: 600_000,
  })

const copyWith = async ($: EngineInterface, sources: string[], mode: Mode) => {
  await update($, busy, () => true)

  try {
    const root = await targetDir($)
    const { stdout, exitCode } = await runScript($, root, mode, sources)
    const result: CopyResult = { root, copied: [], skipped: [], failed: [] }
    const notes: string[] = []

    if (exitCode === 2) {
      result.failed.push(`target folder not found: ${root}`)
    }

    for (const line of stdout.split('\n')) {
      const [kind, src = '', detail = '', replaced = ''] = line.split('\t')

      if (kind === 'OK') {
        result.copied.push(detail)
        notes.push(replaced === 'replaced' ? `${detail} (replaced the old file)` : detail)
      } else if (kind === 'SKIP') {
        result.skipped.push(`${baseName(src)} (${detail})`)
      } else if (kind === 'FAIL') {
        result.failed.push(`${baseName(src)} (${detail})`)
      }
    }

    await update($, last, () => result)
    await update($, isHidden, () => false)
    await update($, isConfirmingLast, () => false)

    if (await read($, isListOpen)) {
      await loadEntries($)
    }

    // No toast: the copy result line under the table shows what was copied
    // and what failed, and a toast would cover its buttons.
    if (result.copied.length > 0) {
      await tellClaude($, root, notes)
    }
  } finally {
    await update($, busy, () => false)
  }
}

// Copies at once when no name is taken; otherwise asks first (the band
// draws the question from `pending`).
const copyIntoProject = async ($: EngineInterface, sources: string[]) => {
  if (sources.length === 0) {
    return
  }

  const root = await targetDir($)
  const { stdout } = await runScript($, root, 'check', sources)
  const conflicts = stdout
    .split('\n')
    .filter(line => line.startsWith('CONFLICT\t'))
    .map(line => line.split('\t')[2] ?? '')

  if (conflicts.length === 0) {
    await copyWith($, sources, 'keep')
    return
  }

  await update($, pending, () => ({ sources, conflicts }))
}

const answer = async ($: EngineInterface, ask: Pending, mode: Mode | null) => {
  await update($, pending, () => null)

  if (mode !== null) {
    await copyWith($, ask.sources, mode)
  }
}

const pickPaths = async ($: EngineInterface, kind: PickKind): Promise<string[]> => {
  const argv = ['/usr/bin/osascript', ...pickScript(kind).flatMap(l => ['-e', l])]
  const { exitCode, stdout } = await $.process.run(argv, { timeoutMs: 600_000 })

  if (exitCode !== 0) {
    return []
  }

  return stdout.split('\n').filter(l => l !== '')
}

// Removes one pasted path: the field is drawn again with the paths left.
const checkPastedDirs = async ($: EngineInterface, text: string) => {
  const paths = parsePaths(text)

  if (paths.length === 0) {
    await update($, pastedDirs, () => [])
    return
  }

  // A path that leads to a folder, a link to one included.
  const kinds = await Promise.all(
    paths.map(async path => (await $.fs.stat(await expandHome($, path)).catch(() => null))?.kind),
  )
  const dirs = paths.filter((_, i) => kinds[i] === 'dir')

  // A later edit may have changed the field meanwhile: keep only its paths.
  const now = parsePaths(await read($, draft))
  await update($, pastedDirs, () => dirs.filter(d => now.includes(d)))
}

const untick = async ($: EngineInterface, paths: string[], path: string) => {
  const text = toFieldText(paths.filter(p => p !== path))

  await update($, draft, () => text)
  await update($, pastedDirs, dirs => dirs.filter(d => d !== path))
  await update($, seed, () => text)
  await update($, fieldId, id => id + 1)
}

// Whether the macOS picker is open, and when it closed: see the field's onSubmit.
let isPicking = false
let pickEndedAt = 0

const pickAndCopy = async ($: EngineInterface, kind: PickKind) => {
  isPicking = true
  await update($, hint, () => null)

  try {
    const sources = await pickPaths($, kind)
    pickEndedAt = await $.clock.now()
    isPicking = false
    await copyIntoProject($, sources)
  } finally {
    isPicking = false
  }
}

// 📸 Shot: macOS's own capture (drag an area, Space then click a window,
// Esc to cancel) saves a PNG straight into the target, named by the local
// time. -x: no camera sound. Like a copy, it shows in Copied and Claude
// gets a note. The first time, macOS asks to allow Screen Recording for the
// app that runs Claude Code.
const takeShot = async ($: EngineInterface, isTerminal: boolean) => {
  const dir = await targetDir($)
  const name = await freeImageName($, dir, 'Screenshot')
  const path = `${dir}/${name}`

  const shot = await $.process.run(['/usr/sbin/screencapture', '-i', '-x', path], {
    timeoutMs: 600_000,
  })

  if (!(await $.fs.exists(path))) {
    // macOS refuses without Screen Recording permission ("could not create
    // image from display"); Esc saves nothing and says nothing.
    if (shot.exitCode !== 0) {
      // The capture runs inside the app that runs Claude Code: the desktop
      // app, or the terminal app for a terminal session.
      const app = isTerminal ? 'your terminal app' : 'Claude'
      $.ui.toast(
        `Could not take the screenshot. Allow Screen Recording for ${app}: ` +
          'System Settings > Privacy & Security > Screen & System Audio Recording.',
      )
    }

    return
  }

  await showSaved($, dir, name)
}

// A new file's name in the target, by the local time: the first one free.
const freeImageName = async ($: EngineInterface, dir: string, word: string, ext = 'png') => {
  const now = await $.clock.now()
  const offset = await read($, zoneOffset)
  let n = 1

  while (await $.fs.exists(`${dir}/${shotName(now, offset, n, word, ext)}`)) {
    n += 1
  }

  return shotName(now, offset, n, word, ext)
}

// 💾 Chat: the conversation so far (the newest 4096 messages, text only) as a
// Markdown file in the target, named like a screenshot.
const saveSession = async ($: EngineInterface) => {
  const dir = await targetDir($)
  const name = await freeImageName($, dir, 'Session', 'md')
  const title = `Claude Code session, ${formatClock(await $.clock.now(), await read($, zoneOffset), await read($, zoneName))}`
  const messages = await $.session.messages()

  try {
    await $.fs.write(`${dir}/${name}`, sessionMarkdown(title, messages))
  } catch {
    $.ui.toast('Could not save the session')
    return
  }

  await showSaved($, dir, name)
}

// A file the bar made in the target: shown in Copied, and Claude gets a note.
const showSaved = async ($: EngineInterface, dir: string, name: string) => {
  await update($, last, () => ({ root: dir, copied: [name], skipped: [], failed: [] }))
  await update($, isHidden, () => false)

  if (await read($, isListOpen)) {
    await loadEntries($)
  }

  await tellClaude($, dir, [name])
}

// Downloads still in progress, and Finder's own files: never the newest item.
const isNotDownloaded = (name: string): boolean =>
  name === '.DS_Store' ||
  name === '.localized' ||
  /\.(crdownload|download|part|partial)$/.test(name)

// The newest file or folder in a folder of the home folder (~/Downloads,
// ~/Desktop), copied into the target. A listing knows a file's time; a
// folder's comes from $.fs.stat.
const copyNewestFrom = async ($: EngineInterface, folder: 'Downloads' | 'Desktop') => {
  const from = `${await homeDir($)}/${folder}`
  const listing = await $.fs.list(from).catch(() => [])
  const items = listing.filter(e => !isNotDownloaded(e.name) && isSafeEntry(e.name))
  const times = await Promise.all(
    items.map(async e =>
      e.kind === 'file'
        ? e.mtimeMs
        : ((await $.fs.stat(`${from}/${e.name}`).catch(() => null))?.mtimeMs ?? 0),
    ),
  )
  const newest = items
    .map((e, i) => ({ name: e.name, time: times[i] ?? 0 }))
    .sort((a, b) => b.time - a.time)[0]

  if (newest === undefined) {
    $.ui.toast(`Nothing to copy in ~/${folder}`)
    return
  }

  await update($, hint, () => null)
  await copyIntoProject($, [`${from}/${newest.name}`])
}

const loadVersion = async ($: EngineInterface) => {
  try {
    const manifest = JSON.parse(await $.fs.read(`${$.plugin.root}/.claude-plugin/plugin.json`))

    if (typeof manifest.version === 'string') {
      await update($, version, () => manifest.version)
    }
  } catch {
    // No version shown: the band works the same without it.
  }
}

// The mod has no time zone of its own: macOS names the local one.
const loadZone = async ($: EngineInterface) => {
  const { stdout, exitCode } = await $.process.run(['/bin/date', '+%z %Z'])
  const zone = parseZone(exitCode === 0 ? stdout : '')

  await update($, zoneOffset, () => zone.offset)
  await update($, zoneName, () => zone.name)
}

const MINUTE = 60_000
const HOUR = 3_600_000
const DAY = 86_400_000

// Reads the newest version from GitHub; it sends nothing of the person. No
// network or another answer: nothing shows, the band works the same.
const checkLatest = async ($: EngineInterface) => {
  try {
    const { ok, text } = await $.http.fetch(LATEST_URL)
    const found = ok ? JSON.parse(text).version : null

    if (typeof found === 'string') {
      await update($, latest, () => found)
    }
  } catch {
    // Checked again tomorrow.
  }
}

// Stores the time once a minute, on the minute, so the band redraws the
// clock only then; the zone is asked again each hour, for summer time.
const startClock = async ($: EngineInterface) => {
  const tick = async () => {
    const now = await $.clock.now()

    if (now % HOUR < MINUTE) {
      await loadZone($)
    }

    await update($, clockNow, () => now - (now % MINUTE))
  }

  await loadZone($)
  await tick()
  const now = await $.clock.now()

  $.clock.after(MINUTE - (now % MINUTE), () => {
    void tick()
    $.clock.every(MINUTE, () => void tick())
  })
}

export const register: Register = (on, options) => {
  if (typeof options.searchSkip === 'string') {
    skipFolders = parseSkipList(options.searchSkip)
  }

  // A result from an earlier session says nothing about the folder now.
  on('session.start', async ($, e, next) => {
    await update($, version, () => null)
    await loadVersion($)
    const savedDots = await $.store.get(DOTS_KEY).catch(() => undefined)
    await update($, dotsAtom, () => savedDots === true)
    const savedTips = await $.store.get(TIPS_KEY).catch(() => undefined)
    await update($, tipsAtom, () => savedTips === true)
    await startClock($)
    // At the start and once a day; the session does not wait for it.
    await update($, latest, () => null)
    void checkLatest($)
    $.clock.every(DAY, () => void checkLatest($))
    await update($, last, () => null)
    await update($, subdir, () => '')
    await endSearch($)
    await update($, isSearching, () => false)
    // The content shows from the start; 🫣 Hide closes it for this session.
    await update($, selected, () => [])
    await update($, page, () => 0)
    await update($, isListOpen, () => true)
    await loadEntries($)

    return next(e)
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) {
      return next(e)
    }

    // Only where the bar is made and tested: the terminal and the desktop app.
    // Mobile draws no Input; VS Code's panel is too narrow for the rows.
    if (e.surface !== 'terminal' && e.surface !== 'desktop') {
      return next(e)
    }

    const { Box, Button, Input, Link, Select, Text } = $.ui.resolve(e)

    // Collapsed ([-] or ctrl+x ctrl+a): nothing of the bar is on screen, so
    // it reads no state and builds no rows until it is opened again.
    if (e.props.isCollapsed) {
      return <Box />
    }

    const root = await $.session.root()
    const dir = await read($, subdir)

    // Folded with ↙️: one line, the target folder and, at the right end where
    // ↙️ was (the bar's last row sits on the prompt), the ↗️ button.
    if (await read($, isFolded)) {
      const folded = shortPath(dir === '' ? root : `${root}/${dir}`)
      return (
        <Box flexDirection="row" gap={1} alignItems="center">
          <Text dimColor>{`📁 ${fitName(folded, Math.max(12, e.props.bodyColumns - 20))}`}</Text>
          <Box flexGrow={1} />
          <Box flexShrink={0}>
            <Button key="unfold" label="File copy ↗️" plain onPress={() => update($, isFolded, () => false)} />
          </Box>
        </Box>
      )
    }
    const modVersion = await read($, version)
    const newest = await read($, latest)
    const newer = modVersion !== null && newest !== null && isNewerVersion(newest, modVersion) ? newest : null
    const shownMinute = await read($, clockNow)
    const offset = await read($, zoneOffset)
    const zone = await read($, zoneName)
    // A narrow terminal (as for the labels) shows the time alone.
    const isShortClock = e.surface === 'terminal' && e.props.bodyColumns < NARROW_COLUMNS
    const clock = shownMinute === 0 ? null : formatClock(shownMinute, offset, zone, isShortClock)
    const target = dir === '' ? root : `${root}/${dir}`
    const naming = await read($, isNamingFolder)
    const editing = await read($, renaming)
    const editValue = await read($, renameValue)
    const editError = await read($, renameError)
    const nameError = await read($, folderError)
    const isBusy = await read($, busy)
    const result = await read($, last)
    const hidden = await read($, isHidden)
    const ask = await read($, pending)
    const listOpen = await read($, isListOpen)
    // During a search the list shows the paths found below the target.
    const hits = listOpen ? await read($, searchHits) : null
    const showFolder = hits !== null
    const searching = await read($, isSearching)
    const note = listOpen ? await read($, searchNote) : null
    const names = listOpen ? (hits ?? (await read($, entries))) : []
    const ticked = listOpen ? await read($, selected) : []
    const sizeOf = !listOpen ? {} : showFolder ? await read($, searchSizes) : await read($, sizes)
    // Search results have no counts: counting every folder found could take long.
    const countOf = !listOpen || showFolder ? {} : await read($, counts)
    const confirming = listOpen && ticked.length > 0 && (await read($, isConfirming))
    const confirmingDate = listOpen && ticked.length > 0 && !confirming && (await read($, isConfirmingDate))
    const filterText = await read($, filter)
    const by = await read($, sortBy)
    const desc = await read($, isSortDesc)
    // The search already matched the names; the live filter is for the target alone.
    const showDots = await read($, dotsAtom)
    const tipsOn = await read($, tipsAtom)
    const look = await read($, lookAtom)
    const view = viewEntries(
      showDots ? names : names.filter(name => !isHiddenEntry(name)),
      sizeOf,
      showFolder ? '' : filterText,
      by,
      desc,
    )
    const arrow = (key: SortKey) => (by === key ? (desc ? ' ▼' : ' ▲') : '')
    // Items per page: what the band's rows leave after its other rows. They
    // are Source with its hint and pasted list; Target; Content with the New
    // folder field; the table's frame, header and header line
    // (terminal); a search's note and "Searching..."; the selection row (kept
    // free, so ticking does not change the page); the Finder row, which may
    // wrap; the overwrite question; and on the desktop the
    // small gaps between the rows with buttons.
    const isTerminal = e.surface === 'terminal'
    const otherRows =
      1 +
      ((await read($, hint)) !== null ? 1 : 0) +
      parsePaths(await read($, draft)).length +
      1 +
      1 +
      (naming ? 2 : 0) +
      3 +
      (isTerminal ? 1 : 0) +
      (note !== null ? 1 : 0) +
      (searching ? 1 : 0) +
      (confirming ? 2 : 1) +
      2 +
      (ask !== null ? (isTerminal ? 2 : 3) : 0) +
      // The copy result's line, on the desktop with a space line.
      (result !== null && !hidden && !isBusy && ask === null ? (isTerminal ? 1 : 2) : 0) +
      (isTerminal ? 0 : 1)
    const pageSize = pageSizeFor(e.props.maxRows, otherRows)
    // A page past the end (after a delete) shows the last page.
    const pageCount = Math.max(1, Math.ceil(view.length / pageSize))
    const shownPage = Math.min(listOpen ? await read($, page) : 0, pageCount - 1)
    const pageNames = view.slice(shownPage * pageSize, (shownPage + 1) * pageSize)
    // The "│" and "─┼─" lines only meet the columns in the terminal's monospace
    // font; the desktop draws text in another font, so it gets the frame alone.
    const lines = e.surface === 'terminal'
    // A line between two columns: "│" in the terminal; on the desktop a box a
    // fraction of a cell wide (about a pixel; sizes are cells, not pixels), as
    // tall as the row. It never shrinks, or a full row squeezes it away.
    const columnLine = () =>
      lines ? (
        <Text dimColor>│</Text>
      ) : (
        <Box width={GRID_LINE} height={TABLE_ROW_HEIGHT} flexShrink={0} backgroundColor={DESKTOP_GRID} />
      )
    // The Name cell. The terminal counts cells exactly: a fixed width. The
    // desktop draws buttons and text in its own sizes, so there the cell takes
    // what the other cells leave (they keep their own width). Both show a long
    // name cut in the middle, in the label: the desktop draws a Button's label,
    // not its children, and cuts neither itself.
    const nameButton = (key: string, text: string, onPress: () => unknown): RenderElement => (
      <Button key={key} label={fitName(text, nameWidth)} plain onPress={onPress} />
    )
    // The desktop's buttons are taller than a row: a table row as high as they
    // are, its cells centered in it.
    const tableRow = lines ? {} : ({ height: TABLE_ROW_HEIGHT, alignItems: 'center' } as const)
    // Each column has a cell of padding on both sides (on the desktop, not the
    // tick box), the frame 2 sides, and in the terminal 3 "│" between them.
    const tickWidth = lines ? TICK_WIDTH : DESKTOP_TICK_WIDTH
    // A narrow terminal (the standard 80 columns leave about 75): the rows'
    // labels and the Source and Content buttons shorten to their icons, so
    // each row stays on one line. 🧲🖥️ and 🧲⬇️ keep Desktop and Downloads
    // apart; 👻 .files shows its state by brightness.
    const narrow = lines && e.props.bodyColumns < NARROW_COLUMNS
    // Below NARROW_COLUMNS, on both surfaces, the table's actions show their
    // icons alone, so the Name column keeps room.
    const iconOnly = e.props.bodyColumns < NARROW_COLUMNS
    const actionsWidth = iconOnly ? (lines ? ACTIONS_ICON_WIDTH : DESKTOP_ACTIONS_ICON_WIDTH) : ACTIONS_WIDTH
    // A button that shows its icon alone says what it does in a tip, while 💤
    // Tips is on: shown while the pointer is over it, below it (`top` 1) or,
    // in the table, above it (-1). `tip` null: the label says enough.
    const withTip = (key: string, tip: string | null, button: RenderElement, top = 1): RenderElement =>
      tip === null || !tipsOn ? (
        button
      ) : (
        <Box key={`tip:${key}`}>
          {button}
          <Box position="absolute" top={top} left={0} display="none" hover={{ display: 'flex' }}>
            <Text inverse={lines}>{` ${tip} `}</Text>
          </Box>
        </Box>
      )
    const labelWidth = narrow ? ICON_LABEL_WIDTH : lines ? LABEL_WIDTH : DESKTOP_LABEL_WIDTH
    const label = (icon: string, word: string) => (narrow ? icon : `${icon} ${word}:`)
    // The Target path: what is left of the row after the label and the three
    // buttons (with their padding on the desktop).
    const pathParts = [baseName(root), ...(dir === '' ? [] : dir.split('/'))]
    // The part above the project never changes while one works in it: "…/"
    // stands for it; pointing at the path shows it whole.
    const pathWidth =
      // The buttons "[ ↗️ Open ]", "[ 📌 Locate ]" and "[ 📁 New folder ]" with
      // their gaps in the terminal (narrow: "[ 📁 New ]"), and the 🧰 Tools
      // list (about 15); about the same with the desktop's padding. On the
      // desktop also the look button: "☀️ Light" with its frame and padding,
      // about 22.
      e.props.bodyColumns - labelWidth - 1 - 27 - (narrow ? 11 : 18) - 15 - (lines ? 0 : 22)
    const crumbExtra = lines ? 0 : 2
    const path = fitCrumbs('…/', pathParts, pathWidth, crumbExtra)
    // fitCrumbs keeps the last folder whole; a long name alone can still be
    // too wide (for example a project folder with a long name). Then that
    // name is cut in the middle with "…" to the room that is left.
    const lastCrumb = path.crumbs[path.crumbs.length - 1]
    const otherCells = path.crumbs
      .slice(0, -1)
      .reduce<number>((sum, c) => sum + 1 + (c === 'gap' ? 1 : [...(pathParts[c] ?? '')].length + crumbExtra), 0)
    const lastRoom = Math.max(8, pathWidth - [...path.above].length - otherCells - crumbExtra)
    const crumbLabel = (crumb: number) =>
      crumb === lastCrumb ? fitName(pathParts[crumb] ?? '', lastRoom) : (pathParts[crumb] ?? '')
    // The desktop's buttons have a frame: buttons in rows one above the other
    // touched (they are taller than a row). A whole row keeps them apart; the
    // terminal needs none. On the desktop a row that does not fit wraps its
    // buttons to a next line (the same space apart) instead of cutting them off.
    const rowSpace = lines ? 0 : 1
    // The desktop draws "☐" from a text font, narrow and cut at the left;
    // color emoji fill their square there.
    const tick = (isOn: boolean) => (lines ? (isOn ? '☑' : '☐') : isOn ? '✅' : '⬜')
    // The Folder column, during a search, adds its padding and a "│".
    const frame =
      tickWidth + SIZE_WIDTH + actionsWidth + (lines ? 13 : 8) + (showFolder ? (lines ? 3 : 2) : 0)
    // The table takes the whole width of the band; Name and Folder share what
    // the other columns leave, Folder 40 percent of it.
    const textWidth = Math.max(MIN_NAME_WIDTH, e.props.bodyColumns - frame)
    const folderWidth = showFolder ? Math.floor(textWidth * 0.4) : 0
    const nameWidth = textWidth - folderWidth
    const nameCell = lines
      ? ({ width: nameWidth + 2, flexShrink: 0 } as const)
      : ({ flexGrow: 1, flexShrink: 1, minWidth: 0, overflow: 'hidden' } as const)
    const tableWidth = textWidth + frame
    // ⤴️ and the parent folder's name: one level up.
    const upLabel = `⤴️ ${parentOf(dir) === '' ? baseName(root) : baseName(parentOf(dir))}/`
    const upButton = (text: string): RenderElement => (
      <Button key="up" label={text} plain onPress={() => openFolder($, parentOf(dir))} />
    )
    // In the Name header: what "Name ▲" and the gap leave.
    const headUpLabel = fitName(upLabel, nameWidth - `Name${arrow('name')}`.length - 1)
    const showResult = result !== null && !hidden && !isBusy && ask === null
    const confirmingLast = await read($, isConfirmingLast)
    // The copy result's lists (Copied, Skipped, Failed) share what their
    // labels and the buttons leave of the line (❌ Delete, 💬 Ask and 🫣 Hide, or
    // the delete question with its two buttons), each cut in the middle.
    const resultKinds = result === null ? 0 : [result.copied, result.skipped, result.failed].filter(l => l.length > 0).length
    const resultButtons = result !== null && result.copied.length > 0 ? (confirmingLast ? 50 : 33) : 12
    const resultWidth = Math.max(
      12,
      Math.floor((e.props.bodyColumns - resultButtons - resultKinds * (labelWidth + 2)) / Math.max(1, resultKinds)),
    )
    // One list of the copy result: its label (never squeezed) and its names,
    // whole while the pointer is over them when they are cut.
    const resultPart = (kind: string, title: RenderElement, items: readonly string[], isDim: boolean): RenderElement[] => {
      const whole = items.join(', ')
      const shown = fitName(whole, resultWidth)

      return [
        <Box key={`result-label:${kind}`} flexShrink={0}>
          {title}
        </Box>,
        <Box key={`result:${kind}`} flexShrink={1}>
          <Text dimColor={isDim} wrap="truncate-end">
            {shown}
          </Text>
          {shown !== whole && (
            <Box position="absolute" top={-1} left={0} display="none" hover={{ display: 'flex' }}>
              <Text inverse={lines}>{` ${whole} `}</Text>
            </Box>
          )}
        </Box>,
      ]
    }
    const text = await read($, draft)
    const paths = parsePaths(text)
    const dirs = await read($, pastedDirs)
    const message = await read($, hint)
    const startText = await read($, seed)
    const count = paths.length

    // Enter in the 📎 field, or 🧲 Add: copy the paths in it.
    const submitSource = async (value: string) => {
      const sources = parsePaths(value)

      if (sources.length === 0) {
        // An empty Enter while the picker is open, or just after it
        // closed (its Open key), is not the person's Enter here.
        const isFromPicker = isPicking || (await $.clock.now()) < pickEndedAt + 1000

        if (!isFromPicker) {
          await update($, hint, () => NO_PATH_HINT)
        }

        return
      }

      await update($, hint, () => null)
      await update($, draft, () => '')
      await update($, seed, () => '')
      await update($, pastedDirs, () => [])
      await update($, fieldId, id => id + 1)
      await copyIntoProject($, sources)
    }

    return (
      <Box flexDirection="column">
        <Box flexDirection="row" gap={1} alignItems="center">
          <Box width={labelWidth} flexShrink={0}>
            <Text>{label('📎', 'Source')}</Text>
          </Box>
          {/* The row's buttons: on the desktop they wrap to a next line, which
              starts under the first of them, not under the label. */}
          <Box flexDirection="row" gap={1} alignItems="center" flexGrow={1} flexShrink={1} flexWrap={lines ? undefined : 'wrap'} rowGap={rowSpace}>
            {/* The desktop draws the field at its own width: a growing box there
                would leave a gap before the buttons. In the terminal it takes
                what the buttons leave (width 0, then grown), never the width of
                a long pasted path, which would squeeze the buttons; at least 20
                columns. */}
            <Box flexGrow={lines ? 1 : 0} width={lines ? 0 : undefined} minWidth={lines ? 20 : undefined}>
              <Input
                key={`source-${await read($, fieldId)}`}
                value={startText === '' ? undefined : startText}
                // The terminal draws its own "↩" after the field.
                placeholder={isBusy ? 'Copying...' : lines ? 'Paths' : 'Paths ↵'}
                // While focused the terminal draws "↩" and this label after a
                // cut path, and the label wraps: none there, the 🧲 Add button
                // after the field says it.
                submitLabel={lines ? '' : '🧲 Add'}
                onInput={async (value: string) => {
                  await update($, draft, () => value)
                  await checkPastedDirs($, value)

                  if (message !== null) {
                    await update($, hint, () => null)
                  }

                  if (!hidden) {
                    await update($, isHidden, () => true)
                  }
                }}
                onSubmit={submitSource}
              />
            </Box>
            {/* The terminal's Input cuts a long path without room for its own
                Add label, which then wraps; there Add is a button of its own. */}
            {lines && <Button key="add-source" label="🧲 Add" onPress={() => submitSource(text)} />}
            {withTip(
              'pick',
              narrow ? 'Pick files to copy into the target' : null,
              <Button
                key="pick"
                label={narrow ? '📄' : '📄 File'}
                onPress={() => pickAndCopy($, 'files')}
              />,
            )}
            {withTip(
              'pick-folder',
              narrow ? 'Pick folders to copy into the target' : null,
              <Button
                key="pick-folder"
                label={narrow ? '🗂️' : '🗂️ Folder'}
                onPress={() => pickAndCopy($, 'folders')}
              />,
            )}
            <Box key="tip:latest-desktop">
              <Button key="latest-desktop" label={narrow ? '🧲🖥️' : '🧲 Desktop'} onPress={() => copyNewestFrom($, 'Desktop')} />
              {tipsOn && (
                <Box position="absolute" top={1} right={0} display="none" hover={{ display: 'flex' }}>
                  <Text inverse={lines}>{` Copy newest item of ~/Desktop, for example a screenshot `}</Text>
                </Box>
              )}
            </Box>
            <Box key="tip:latest-download">
              <Button
                key="latest-download"
                label={narrow ? '🧲⬇️' : '🧲 Downloads'}
                onPress={() => copyNewestFrom($, 'Downloads')}
              />
              {tipsOn && (
                <Box position="absolute" top={1} right={0} display="none" hover={{ display: 'flex' }}>
                  <Text inverse={lines}>{` Copy newest item of ~/Downloads `}</Text>
                </Box>
              )}
            </Box>
          </Box>
        </Box>
        {message !== null && (
          <Box flexDirection="row" gap={1}>
            <Box width={labelWidth} flexShrink={0} />
            <Text color="yellow">{message}</Text>
          </Box>
        )}
        {count > 0 && (
          <Box flexDirection="row" gap={1}>
            <Box width={labelWidth} flexShrink={0} />
            <Box flexDirection="column" flexGrow={1}>
              {paths.map(path => (
                <Button
                  key={`paste:${path}`}
                  label={`☑ ${dirs.includes(path) ? '📁' : '📄'} ${baseName(path)}`}
                  plain
                  onPress={() => untick($, paths, path)}
                />
              ))}
            </Box>
          </Box>
        )}
        <Box flexDirection="row" alignItems="flex-start" gap={1} marginTop={rowSpace}>
          <Box width={labelWidth} flexShrink={0}>
            <Text>{label('🎯', 'Target')}</Text>
          </Box>
          {/* The row's buttons: on the desktop they wrap to a next line, which
              starts under the first of them, not under the label. */}
          {/* In the terminal the open Tools list makes the row taller: the
              path and the buttons stay on its first line. */}
          <Box flexDirection="row" gap={1} alignItems={lines ? 'flex-start' : 'center'} flexGrow={1} flexShrink={1} flexWrap={lines ? undefined : 'wrap'} rowGap={rowSpace}>
            {/* The path: the part above the project as text, then one button per
                folder from the project down; a click makes it the target. */}
            {/* The path from the project down, shortened to fit the row (see
                fitCrumbs); a keyed Box, so pointing at it shows the full path. */}
            {/* Never squeezed: fitCrumbs already made it fit, and squeezed it
                would wrap, for example while the Tools list is open. */}
            <Box key="target-path" flexDirection="row" flexShrink={0}>
              <Box position="absolute" top={-1} left={0} display="none" hover={{ display: 'flex' }}>
                <Text inverse={lines}>{` ${shortPath(target)} `}</Text>
              </Box>
              <Text dimColor>{path.above}</Text>
              {path.crumbs.map((crumb, at) => (
                <Box key={`crumb-box:${crumb}`} flexDirection="row">
                  {at > 0 && <Text dimColor>/</Text>}
                  {crumb === 'gap' ? (
                    <Text dimColor>…</Text>
                  ) : (
                    <Button
                      key={`crumb:${crumb}`}
                      label={crumbLabel(crumb)}
                      plain
                      dimColor={crumb < pathParts.length - 1}
                      onPress={() => openFolder($, pathParts.slice(1, crumb + 1).join('/'))}
                    />
                  )}
                </Box>
              ))}
            </Box>
            {/* Real buttons, as Files and Folder in the row above: Open and Locate
                show the folder, New folder and Shot make something new in it. */}
            <Button key="open-target" label="↗️ Open" onPress={() => openWithDefaultApp($, '')} />
            <Button key="finder-target" label="📌 Locate" onPress={() => showInFinder($, '')} />
            {!naming && (
              <Button
                key="new-folder"
                label={narrow ? '📁 New' : '📁 New folder'}
                onPress={() => update($, isNamingFolder, () => true)}
              />
            )}
            {/* The tools, used less often than the buttons: one list. It always
                shows "🧰 Tools"; a pick runs the tool. */}
            <Select
              key="tools"
              options={TOOLS.map(([value, icon, word]) => ({ value, label: `${icon} ${word}` }))}
              value="tools"
              onSelect={(value: string) => runTool($, value, lines)}
            />
            {/* Desktop only: the terminal draws in its own colors, and a look
                there only shows a message. */}
            {!lines && withTip(
              'look',
              'Look of this session: App, Light or Dark. Click for the next',
              <Button
                key="look"
                label={`${LOOKS[look].icon} ${LOOKS[look].word}`}
                onPress={() => nextLook($)}
              />,
            )}
          </Box>
        </Box>
        {/* The target's content, filtered: the row's label is the filter's. */}
        <Box flexDirection="row" alignItems="flex-start" gap={1} marginTop={rowSpace}>
          <Box width={labelWidth} flexShrink={0}>
            <Text>{label('🏷️', 'Filter')}</Text>
          </Box>
          {/* The row's buttons: on the desktop they wrap to a next line, which
              starts under the first of them, not under the label. */}
          <Box flexDirection="row" gap={1} alignItems="center" flexGrow={1} flexShrink={1} flexWrap={lines ? undefined : 'wrap'} rowGap={rowSpace}>
            {/* The terminal draws the field as wide as its box; the desktop at its
                own width, so a fixed box there would push Clear away. */}
            <Box width={lines ? (narrow ? 24 : 38) : undefined}>
              <Input
                key={`filter-${await read($, filterId)}`}
                placeholder="Name (↵ recursive)"
                submitLabel="🔍 Find"
                onInput={(value: string) => filterBy($, value)}
                onSubmit={(value: string) => runSearch($, value)}
              />
            </Box>
            {filterText !== '' && (
              <Button key="clear-filter" label="🧹 Clear" plain dimColor onPress={() => clearFilter($)} />
            )}
            {/* Files or an image from the clipboard into the target's content. */}
            <Box key="tip:paste-files">
              <Button
                key="paste-files"
                label={narrow ? '📋' : '📋 Paste'}
                onPress={() => pasteFromClipboard($)}
              />
              {tipsOn && (
                <Box position="absolute" top={1} right={0} display="none" hover={{ display: 'flex' }}>
                  <Text inverse={lines}>{` Copy files you copied in Finder with Cmd+C, or a copied image `}</Text>
                </Box>
              )}
            </Box>
            {/* The view: after the filter, used less often. */}
            {withTip(
              'refresh',
              narrow ? 'Read the list again' : null,
              <Button
                key="refresh"
                label={narrow ? '♻️' : '♻️ Refresh'}
                plain
                onPress={() => refreshList($)}
              />,
            )}
            {withTip(
              'list',
              narrow ? (listOpen ? 'Hide the list' : 'Show the list') : null,
              <Button
                key="list"
                label={narrow ? (listOpen ? '🫣' : '👁️') : listOpen ? '🫣 Hide' : '👁️ Show'}
                plain
                onPress={() => toggleList($)}
              />,
            )}
            <Button
              key="dotfiles"
              label={narrow ? '👻 .files' : showDots ? '👻 Hide .files' : '👻 Show .files'}
              plain
              dimColor={!showDots}
              onPress={() => toggleDotfiles($)}
            />
          </Box>
        </Box>
        {naming && (
          <Box flexDirection="row" gap={1}>
            <Box width={labelWidth} flexShrink={0} />
            <Box flexDirection="column" flexGrow={1}>
              <Box flexDirection="row" gap={1}>
                {/* On the desktop the field keeps its own width, so Cancel
                    follows it directly. */}
                <Box flexGrow={lines ? 1 : 0}>
                  <Input
                    key="folder-name"
                    label="📁 New folder"
                    placeholder="Name, then Enter"
                    submitLabel="📁 Create"
                    autoFocus
                    onInput={() => (nameError === null ? undefined : update($, folderError, () => null))}
                    onSubmit={(value: string) => createFolder($, value)}
                  />
                </Box>
                <Button
                  key="cancel-folder"
                  label="⏹️ Cancel"
                  plain
                  onPress={async () => {
                    await update($, folderError, () => null)
                    await update($, isNamingFolder, () => false)
                  }}
                />
              </Box>
              {nameError !== null && <Text color="yellow">{nameError}</Text>}
            </Box>
          </Box>
        )}
        {listOpen && (
          <Box flexDirection="row" gap={1}>
            <Box flexDirection="column" flexGrow={1}>
              {/* Without a table, ⤴️ has its own line; with one, it sits in the
                  Name header. */}
              {dir !== '' && view.length === 0 && upButton(upLabel)}
              {names.length === 0 && !searching && (
                <Text dimColor>
                  {showFolder
                    ? `Nothing found for "${filterText.trim()}" in this folder and below.`
                    : 'The folder is empty.'}
                </Text>
              )}
              {names.length > 0 && view.length === 0 && (
                <Text dimColor>{`No name contains "${filterText.trim()}".`}</Text>
              )}
              {view.length > 0 && (
                <Box
                  key="table"
                  flexDirection="column"
                  width={lines ? tableWidth : '100%'}
                  borderStyle="single"
                  borderDimColor
                >
                  <Box key="table-head" flexDirection="row" {...tableRow}>
                    <Box flexShrink={0} width={lines ? tickWidth + 2 : tickWidth} paddingX={lines ? 1 : 0}>
                      <Button
                        key="tick-all"
                        label={tick(view.every(n => ticked.includes(n)))}
                        plain
                        onPress={() => toggleAll($, view)}
                      />
                    </Box>
                    {columnLine()}
                    {/* ⤴️ goes up one level, next to Name: no line of its own. */}
                    <Box {...nameCell} paddingX={1} flexDirection="row" gap={1} alignItems="center">
                      <Box flexShrink={0}>
                        <Button
                          key="sort-name"
                          label={`Name${arrow('name')}`}
                          plain
                          onPress={() => sortOn($, 'name')}
                        />
                      </Box>
                      {dir !== '' && (
                        <Box flexShrink={1} minWidth={0} overflow="hidden">
                          {lines
                            ? withTip(
                                'up',
                                headUpLabel === upLabel ? null : upLabel,
                                upButton(headUpLabel),
                                -1,
                              )
                            : upButton(headUpLabel)}
                        </Box>
                      )}
                    </Box>
                    {showFolder && columnLine()}
                    {showFolder && (
                      <Box flexShrink={0} width={folderWidth + 2} paddingX={1}>
                        <Button
                          key="sort-folder"
                          label={`Folder${arrow('folder')}`}
                          plain
                          onPress={() => sortOn($, 'folder')}
                        />
                      </Box>
                    )}
                    {columnLine()}
                    <Box flexShrink={0} width={SIZE_WIDTH + 2} paddingX={1}>
                      <Button
                        key="sort-size"
                        label={`Size${arrow('size')}`}
                        plain
                        onPress={() => sortOn($, 'size')}
                      />
                    </Box>
                    {columnLine()}
                    {/* The header's actions: the rows' buttons, so the column is as
                        wide here as in every row (the desktop sizes it by its
                        buttons); they act on the ticked items, bright while
                        there are any. */}
                    <Box
                      flexShrink={0}
                      width={lines ? actionsWidth + 2 : undefined}
                      paddingX={1}
                      flexDirection="row"
                      gap={lines ? 1 : 0}
                    >
                      {ACTIONS.map(([id, icon, word, , headerTip]) =>
                        withTip(
                          `${id}-selected`,
                          headerTip,
                          <Button
                            key={`${id}-selected`}
                            label={iconOnly ? icon : `${icon} ${word}`}
                            plain
                            dimColor={ticked.length === 0}
                            onPress={() => runAction($, id, ticked, true)}
                          />,
                        ),
                      )}
                    </Box>
                  </Box>
                  {lines ? (
                    <Text key="table-line" dimColor>
                      {[tickWidth, nameWidth, ...(showFolder ? [folderWidth] : []), SIZE_WIDTH, actionsWidth]
                        .map(width => '─'.repeat(width + 2))
                        .join('┼')}
                    </Text>
                  ) : (
                    <Box key="table-line" height={GRID_ROW_LINE} backgroundColor={DESKTOP_GRID} />
                  )}
                  {pageNames.map((name, index) =>
                    editing === name ? (
                      <Box key={`edit:${name}`} flexDirection="column" paddingX={1}>
                        <Box flexDirection="row" gap={1}>
                          {/* On the desktop the field keeps its own width, so
                              Cancel follows it directly. */}
                          <Box flexGrow={lines ? 1 : 0}>
                            <Input
                              key={`rename-field:${name}`}
                              label="📝 Rename to"
                              value={editValue ?? entryName(name).replace(/\/$/, '')}
                              submitLabel="📝 Rename"
                              autoFocus
                              onInput={() =>
                                editError === null ? undefined : update($, renameError, () => null)
                              }
                              onSubmit={(value: string) => renameFile($, name, value)}
                            />
                          </Box>
                          <Button
                            key="cancel-rename"
                            label="⏹️ Cancel"
                            plain
                            onPress={() => startRename($, null)}
                          />
                        </Box>
                        {editError !== null && <Text color="yellow">{editError}</Text>}
                      </Box>
                    ) : (
                      // Rows told apart: in the terminal every other row is striped
                      // (it needs no pointer); on the desktop the row under the
                      // pointer lights up (a keyed Box is a hover scope).
                      <Box
                        key={`row:${name}`}
                        flexDirection="row"
                        {...tableRow}
                        backgroundColor={
                          index % 2 === 1 ? (lines ? ROW_STRIPE : DESKTOP_STRIPE) : undefined
                        }
                        hover={lines ? undefined : { backgroundColor: DESKTOP_HOVER }}
                      >
                        <Box flexShrink={0} width={lines ? tickWidth + 2 : tickWidth} paddingX={lines ? 1 : 0}>
                          <Button
                            key={`tick:${name}`}
                            label={tick(ticked.includes(name))}
                            plain
                            onPress={() => toggleSelected($, name)}
                          />
                        </Box>
                        {columnLine()}
                        {/* A keyed Box is a hover scope: a name cut with "…" shows
                            whole above the row while the pointer is over it. */}
                        <Box key={`name-cell:${name}`} {...nameCell} paddingX={1}>
                          {name.endsWith('/')
                            ? nameButton(`dir:${name}`, `📁 ${entryName(name)}`, () =>
                                openFolder($, `${dir === '' ? '' : `${dir}/`}${name.slice(0, -1)}`),
                              )
                            : nameButton(`file:${name}`, `📄 ${entryName(name)}`, () => openWithDefaultApp($, name))}
                          {fitName(`📄 ${entryName(name)}`, nameWidth) !== `📄 ${entryName(name)}` && (
                            <Box position="absolute" top={-1} left={1} display="none" hover={{ display: 'flex' }}>
                              <Text inverse={lines}>{` ${entryName(name)} `}</Text>
                            </Box>
                          )}
                        </Box>
                        {showFolder && columnLine()}
                        {showFolder && (
                          // A keyed Box is a hover scope: the pointer over the cell
                          // reveals the full folder above it, over the row before,
                          // without moving anything.
                          <Box flexShrink={0} key={`folder-cell:${name}`} width={folderWidth + 2} paddingX={1}>
                            <Button
                              key={`folder:${name}`}
                              label={fitStart(entryFolder(name) === '' ? '.' : entryFolder(name), folderWidth)}
                              plain
                              dimColor
                              onPress={() =>
                                openFolder(
                                  $,
                                  [dir, entryFolder(name)].filter(part => part !== '').join('/'),
                                )
                              }
                            />
                            <Box
                              position="absolute"
                              top={-1}
                              left={1}
                              display="none"
                              hover={{ display: 'flex' }}
                            >
                              <Text inverse={lines}>
                                {` ${shortPath([target, entryFolder(name)].filter(p => p !== '').join('/'))} `}
                              </Text>
                            </Box>
                          </Box>
                        )}
                        {columnLine()}
                        <Box flexShrink={0} width={SIZE_WIDTH + 2} paddingX={1}>
                          {countOf[name] !== undefined && (
                            <Text dimColor>{itemCount(countOf[name][showDots ? 'all' : 'shown'])}</Text>
                          )}
                          {sizeOf[name] !== undefined && (
                            <Text dimColor>{humanSize(sizeOf[name])}</Text>
                          )}
                        </Box>
                        {columnLine()}
                        {/* The desktop draws each Button with its own padding: no gap
                            needed there. The terminal needs one cell between labels. */}
                        <Box
                          // On the desktop as wide as its buttons need: they
                          // are drawn larger than the terminal's cells count.
                          width={lines ? actionsWidth + 2 : undefined}
                          flexShrink={0}
                          paddingX={1}
                          flexDirection="row"
                          gap={lines ? 1 : 0}
                        >
                          {ACTIONS.map(([id, icon, word, tip]) =>
                            withTip(
                              `${id}:${name}`,
                              iconOnly ? tip : null,
                              <Button
                                key={`${id}:${name}`}
                                label={iconOnly ? icon : `${icon} ${word}`}
                                plain
                                dimColor
                                onPress={() => runAction($, id, [name], false)}
                              />,
                              -1,
                            ),
                          )}
                        </Box>
                      </Box>
                    ),
                  )}
                </Box>
              )}
              {searching && <Text dimColor>Searching...</Text>}
              {note !== null && <Text color="yellow">{`⚠ ${note}`}</Text>}
              {/* Under the table: the ticked items' Delete. */}
              {ticked.length > 0 && !confirming && !confirmingDate && (
                <Box flexDirection="row" gap={1} alignItems="center">
                  <Text dimColor>{`${ticked.length} selected:`}</Text>
                  <Button
                    key="delete-selected"
                    label="❌ Delete"
                    onPress={() => update($, isConfirming, () => true)}
                  />
                </Box>
              )}
              {/* The question and its buttons on one line. */}
              {confirmingDate && (
                <Box flexDirection="row" gap={1} alignItems="center">
                  <Text color="yellow">{`Add the date and time before the name of ${countItems(ticked)}?`}</Text>
                  <Box flexDirection="row" gap={1}>
                    <Button
                      key="confirm-date"
                      label="📅 Add date"
                      onPress={async () => {
                        await update($, isConfirmingDate, () => false)
                        await addDate($, ticked)
                      }}
                    />
                    <Button
                      key="cancel-date"
                      label="⏹️ Cancel"
                      plain
                      onPress={() => update($, isConfirmingDate, () => false)}
                    />
                  </Box>
                </Box>
              )}
              {confirming && (
                <Box flexDirection="row" gap={1} alignItems="center">
                  <Text color="yellow">
                    {deleteQuestion(ticked)}
                  </Text>
                  <Box flexDirection="row" gap={1}>
                    <Button
                      key="confirm-delete"
                      label="❌ Delete"
                      onPress={() => deleteSelected($)}
                    />
                    <Button
                      key="cancel-delete"
                      label="⏹️ Cancel"
                      plain
                      onPress={() => update($, isConfirming, () => false)}
                    />
                  </Box>
                </Box>
              )}
            </Box>
          </Box>
        )}
        {/* After a copy, its result on one line, as "1 selected: ❌ Delete":
            the names, then Delete or its question, and Hide. */}
        {showResult && (
          <Box
            flexDirection="row"
            gap={1}
            alignItems="center"
            marginTop={rowSpace && listOpen && ticked.length > 0 ? rowSpace : 0}
          >
            {result.copied.length > 0 &&
              resultPart('copied', <Text color="green">{label('✅', 'Copied')}</Text>, result.copied, false)}
            {result.copied.length > 0 && !confirmingLast && (
              <Box flexShrink={0}>
                <Button
                  key="trash"
                  label="❌ Delete"
                  onPress={() => update($, isConfirmingLast, () => true)}
                />
              </Box>
            )}
            {/* The question and its buttons on one line, as for the ticked items. */}
            {result.copied.length > 0 && confirmingLast && (
              <Text color="yellow">
                {result.copied.length === 1
                  ? 'Delete the copied file?'
                  : `Delete the ${result.copied.length} copied files?`}
              </Text>
            )}
            {result.copied.length > 0 && confirmingLast && (
              <Button
                key="confirm-trash"
                label="❌ Delete"
                onPress={async () => {
                  await update($, isConfirmingLast, () => false)
                  await trashLastCopy($, result)
                }}
              />
            )}
            {result.copied.length > 0 && confirmingLast && (
              <Button
                key="cancel-trash"
                label="⏹️ Cancel"
                plain
                onPress={() => update($, isConfirmingLast, () => false)}
              />
            )}
            {result.skipped.length > 0 &&
              resultPart('skipped', <Text dimColor>{label('⏭️', 'Skipped')}</Text>, result.skipped, true)}
            {result.failed.length > 0 &&
              resultPart('failed', <Text color="yellow">{label('⚠', 'Failed')}</Text>, result.failed, false)}
            {/* Ask Claude about what was just copied, as 💬 Ask in the table. */}
            {result.copied.length > 0 && !confirmingLast && (
              <Box flexShrink={0}>
                <Button key="ask-copied" label="💬 Ask" onPress={() => mentionCopied($, result)} />
              </Box>
            )}
            {!confirmingLast && (
              <Box flexShrink={0}>
                <Button key="hide" label="🫣 Hide" onPress={() => update($, isHidden, () => true)} />
              </Box>
            )}
          </Box>
        )}
        {/* A keyed Box: with tips on, pointing at the short tip explains it. */}
        {/* On the desktop, a space line above it when buttons end the part
            above (the Filter row, ⤴️, Delete, a copy result or a question); the table's frame
            keeps them apart otherwise. */}
        <Box
          flexDirection="row"
          gap={1}
          alignItems="center"
          marginTop={
            !listOpen || view.length === 0 || ticked.length > 0 || confirming || confirmingDate || showResult
              ? rowSpace
              : 0
          }
        >
          <Box width={labelWidth} flexShrink={0}>
            <Text>{label('💡', 'Finder')}</Text>
          </Box>
          {/* The page control first: right under the table, at its left. */}
          {/* On the desktop the buttons' padding alone keeps the parts apart. */}
          {listOpen && pageCount > 1 && (
            <Box flexShrink={0} flexDirection="row" gap={lines ? 1 : 0}>
              {shownPage > 0 && (
                <Button
                  key="page-prev"
                  label="◀"
                  plain
                  onPress={() => update($, page, () => shownPage - 1)}
                />
              )}
              <Text dimColor>{`${shownPage + 1}/${pageCount} (${view.length})`}</Text>
              {shownPage < pageCount - 1 && (
                <Button
                  key="page-next"
                  label="▶"
                  plain
                  onPress={() => update($, page, () => shownPage + 1)}
                />
              )}
              <Text dimColor>{lines || shownPage < pageCount - 1 ? '·' : ' ·'}</Text>
            </Box>
          )}
          <Box key="tip:finder-tip" flexShrink={1}>
            <Text dimColor wrap="wrap">
              {e.surface === 'terminal'
                ? narrow
                  ? FINDER_TIP_NARROW
                  : FINDER_TIP_TERMINAL
                : FINDER_TIP}
            </Text>
            {tipsOn && (
              <Box position="absolute" top={-1} left={0} display="none" hover={{ display: 'flex' }}>
                <Text inverse={lines}>{` ${FINDER_TIP_LONG} `}</Text>
              </Box>
            )}
          </Box>
          {/* The help switch, right after the tip: sleeping 💤 while the tips are
              off, green ✅ while they show. On the desktop a Button has its own
              padding, so the parts around one sit in a Box with no gap: the
              padding alone keeps them apart, as wide as the row's gap. */}
          <Box flexDirection="row" gap={lines ? 1 : 0}>
            <Text dimColor>·</Text>
            {withTip(
              'tips',
              narrow ? (tipsOn ? 'Tips are on' : 'Turn tips on') : null,
              <Button
                key="tips"
                label={narrow ? (tipsOn ? '✅' : '💤') : tipsOn ? '✅ Tips' : '💤 Tips'}
                plain
                dimColor={!tipsOn}
                onPress={() => toggleTips($)}
              />,
            )}
          </Box>
          {/* Pushes the clock to the right end. */}
          <Box flexGrow={1} />
          {(clock !== null || e.surface === 'desktop' || modVersion !== null) && (
            // Never wrapped or cut: the clock and the version keep their room;
            // the tip wraps instead.
            <Box flexShrink={0} flexDirection="row" gap={lines ? 1 : 0}>
              {/* A click on the clock puts the date and time on the clipboard
                  as the start of a file name. */}
              {clock !== null && (
                <Box key="tip:clock">
                  <Button
                    key="clock"
                    label={clock}
                    plain
                    dimColor
                    onPress={press => copyClock($, press.surface)}
                  />
                  {tipsOn && (
                    <Box position="absolute" top={-1} right={0} display="none" hover={{ display: 'flex' }}>
                      <Text inverse={lines}>{` Click to copy the date and time as the start of a file name, for example "2026-11-27_143215 - " `}</Text>
                    </Box>
                  )}
                </Box>
              )}
              {/* The desktop links the version to the README, after the clock
                  button's padding and "· "; the terminal shows it as plain text
                  (a link there did not show), the row's gap around the dot. */}
              {e.surface === 'desktop' ? (
                <Text dimColor wrap="truncate">
                  {clock !== null && '· '}
                  <Link href={HELP_URL}>{modVersion === null ? 'Help' : `v${modVersion}`}</Link>
                </Text>
              ) : (
                modVersion !== null && <Text dimColor>{clock === null ? `v${modVersion}` : `· v${modVersion}`}</Text>
              )}
              {/* A newer version on GitHub: "→ 🆕" and its number, the desktop a link to
                  the CHANGELOG; pointing at it shows how to update. */}
              {newer !== null && (
                <Box key="tip:update" flexShrink={0}>
                  {e.surface === 'desktop' ? (
                    <Text>
                      {' → '}
                      <Link href={CHANGELOG_URL}>{`🆕 v${newer}`}</Link>
                    </Text>
                  ) : (
                    <Text>{`→ 🆕 v${newer}`}</Text>
                  )}
                  <Box position="absolute" top={-1} right={0} display="none" hover={{ display: 'flex' }}>
                    <Text inverse={lines}>{` ${UPDATE_TIP} `}</Text>
                  </Box>
                </Box>
              )}
            </Box>
          )}
          {/* Folds the bar to one line (see isFolded), at the bar's end. */}
          <Box key="tip:fold" flexShrink={0}>
            <Button key="fold" label="↙️" plain onPress={() => update($, isFolded, () => true)} />
            {tipsOn && (
              <Box position="absolute" top={-1} right={0} display="none" hover={{ display: 'flex' }}>
                <Text inverse={lines}>{` Fold the bar to one line `}</Text>
              </Box>
            )}
          </Box>
        </Box>
        {/* On the desktop a space line above it, as between the rows above. */}
        {ask !== null && (
          <Box flexDirection="row" gap={1} marginTop={rowSpace}>
            <Box width={labelWidth} flexShrink={0}>
              <Text color="yellow">{label('⚠', 'Exists')}</Text>
            </Box>
            <Box flexDirection="column" flexGrow={1} flexShrink={1}>
              <Text color="yellow" wrap="wrap">
                {`${ask.conflicts.join(', ')} already in the target. Overwrite?`}
              </Text>
              <Box flexDirection="row" gap={1}>
                <Button key="overwrite" label="🔁 Overwrite" onPress={() => answer($, ask, 'overwrite')} />
                <Button key="keep" label="👯 Keep both" onPress={() => answer($, ask, 'keep')} />
                <Button key="skip" label="⏭️ Copy only new" onPress={() => answer($, ask, 'skip')} />
                <Button key="cancel" label="⏹️ Cancel" plain onPress={() => answer($, ask, null)} />
              </Box>
            </Box>
          </Box>
        )}
      </Box>
    )
  })
}
