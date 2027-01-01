Right-click menus for places in BB that had none: the sidebar's project and section headers, the sidebar's empty areas and New-thread button, an open thread's header, and chat messages.

## What you get

- **Project group headers** (project grouping): New thread here, New project…, Rename project…, Delete project… (with a confirmation that lists the consequences).
- **Section headers**: New thread in this section, New section…, Rename section…, Delete section…. Deleting a section keeps its threads — they return to the loose "Threads" bucket, and the confirmation says so.
- **The New-thread button and empty sidebar areas**: New thread, New project…, New section….
- **An open thread's header**: the full set of thread actions BB offers — rename, pin, notifications, move to section, archive, delete — without aiming at the small buttons.
- **Chat messages**: Copy message, Copy thread link.
- **Every thread menu**: a "Duplicate thread" action (fork and open the copy), added through BB's thread-action slot.

Menus open at the click point and flip only by their own height when they would leave the viewport. Sidebar thread rows keep BB's native menu; text inputs, links, and images keep the system menu; everywhere else the empty system "Select All" menu is suppressed instead of shown.

## How it works

The plugin renders an app-wide overlay that listens for contextmenu events. Actions run through BB's public plugin SDK — the same operations the `bb project` and `bb thread section` CLI commands expose — so the sidebar updates live in every window. Creating a project asks for a name, a machine (when several are enrolled), and a folder; the folder picker uses the native macOS dialog when the machine is the local one.

## Requirements

No external services, accounts, or paid APIs. The native folder picker is available only on the machine running the BB window; on remote machines enter the folder path manually.
