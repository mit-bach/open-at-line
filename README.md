# Open at Line

Open a note at a specific line from a Markdown link. This example opens line 12 of `Guides/Getting started.md` in a vault named `Reading Notes`.

```markdown
[Read line 12](obsidian://open-at-line?vault=Reading%20Notes&file=Guides%2FGetting%20started.md&line=12)
```

## Installation

Install and enable Open at Line in each vault you want to open links in. To install manually, download `main.js` and `manifest.json` from the same release. Put them in the `plugins/open-at-line/` folder under your vault’s configuration folder (normally `.obsidian/`). In **Settings → Community plugins**, refresh the installed plugin list and enable **Open at Line**.

## Link parameters

| Parameter | Value |
| --- | --- |
| `vault` | Vault name or ID. Use the ID if two vaults have the same name. |
| `file` | Vault-relative path such as `Guides/Index.md`. A bare name such as `Index.md` must be unique across the vault. Use `./Index.md` to explicitly select the file at the vault root. |
| `path` | On desktop, an absolute path to a file inside a registered vault. Use it in place of `vault` and `file`. |
| `line` | Optional line number, starting at 1. A number beyond the end takes you to the last line. Omit it to open the file without requesting a position. |

Encode each parameter value separately. For example, a space becomes `%20` and a slash in the path becomes `%2F`. Use vault-relative links when sharing across devices. Absolute paths describe the filesystem on the device where you made the link.

If a bare name matches more than one file, a notice asks for a vault-relative path and the plugin opens no file. For a resolved link, it shows the existing file tab if one is open, or opens a new tab. A line number positions a text view. For a file such as a PDF, omit the line number to open its viewer.

The plugin handles the link locally. It looks up the file in the destination vault and counts lines in the open text view.

## Development

The release attachment `main.js` is the source. Run the standalone tests from this directory with `node --test tests/open-at-line.test.js`.

Released under the [MIT License](LICENSE).
