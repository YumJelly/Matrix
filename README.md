# Matrix

*do they know?*

**English** | [繁體中文](README.zh-TW.md)

Turn the work of your AI agents into a city.

![The city by day](docs/en/city-day.jpg)

| At night | Click a building for the project and the agents living in it |
| --- | --- |
| ![The city at night](docs/en/city-night.jpg) | ![Building panel](docs/en/building-panel.jpg) |

The screenshots use the sample data from `npm run demo`, not real projects.

- The **city** is all of your projects, growing outward ring by ring from **City Hall** in the centre.
- Each **project** is a building. Depending on its size it is a shophouse, an apartment block, an office tower or a skyscraper, and together they form the skyline.
- Each **agent** (one session of Claude Code, Codex CLI, Gemini CLI or any agent you connect) is a resident who lives by its real state: working, strolling, resting, going home to sleep at night.
- **You are the mayor.** When an agent needs permission it walks to City Hall and waits; you approve or deny on screen.
- Click a building for the project, click a resident to see which agent it is and its full conversation.

Matrix reads the session logs already on your machine. It does not modify your projects.

## Start

Requires Node.js 18 or later. There are no dependencies.

```bash
npm start
```

Then open <http://127.0.0.1:4317>.

To look around without any session logs, use the demo data:

```bash
npm run demo
```

## Controls

| Action | Effect |
|---|---|
| Drag | Pan |
| Scroll | Zoom |
| `Q` / `E`, or ⟲ ⟳ | Rotate the map 90° around City Hall, so a tall building never hides another for good |
| Click a building | Project details and the agents living there |
| Click a resident | Agent platform, model, state and conversation |
| Click City Hall | City overview, connected platforms, residents at work |
| "Time" button | Auto (follows your clock) / day / night |
| "中文" / "English" button | Switch the interface language |

## Supported agents

| Platform | How it connects | Status |
|---|---|---|
| Claude Code | Reads `~/.claude/projects` | Tested against real sessions |
| Codex CLI | Reads `~/.codex/sessions` | Tested against sample files only (see note) |
| Gemini CLI | Reads `~/.gemini/tmp/*/chats` | Tested against sample files only (see note) |
| Anything else | Sends events to `POST /api/ingest` | Tested |

Sessions from different platforms that work in the same folder live in the same building. Each resident wears a cap in its platform's colour.

> **Note on Codex and Gemini.** Neither tool publishes a specification for its session files, and the formats change between versions. The readers here follow community descriptions of those formats and were checked with hand-written sample files, not with files produced by the real tools. They skip anything they do not understand instead of failing, so the worst case is a missing title or message. If something looks wrong with your version, please open an issue.

### Connect any other agent

Any program that can make an HTTP request can put a resident in the city. Send one event per message or tool call:

```bash
curl -X POST http://127.0.0.1:4317/api/ingest \
  -H "Content-Type: application/json" \
  -d '{"source":"my-agent","sessionId":"run-1","project":"inventory-bot","model":"local-llm","role":"user","text":"Count the stock"}'
```

| Field | Required | Meaning |
|---|---|---|
| `source` | yes | Name of the platform, shown on the resident |
| `sessionId` | yes | One resident per session id |
| `project` or `cwd` | no | Which building. `cwd` (a folder path) merges with other platforms working in that folder |
| `title` | no | Session title |
| `model` | no | Model name |
| `role` | no | `user` or `assistant` |
| `text` | no | Message text |
| `tool` | no | `{"name": "...", "summary": "..."}` for a tool call |

Events are stored in `~/.matrix/ingest`.

To add a reader for another tool's log files, add a file in `server/providers/` that exports `id`, `label`, `scan()` and `read()`, and list it in `server/city.js`. `claude.js` is the reference.

## City rules

**Building names.** A building is named after its folder. If the folder name is machine-generated (for example `scratch-2026-10-24-ee7320`), the building is named after its latest conversation instead. Two folders with the same name get their parent folder appended. To choose a name yourself, click the building and press the pencil next to its name (Enter saves, Esc cancels, an empty name goes back to the automatic one); your names are kept in `~/.matrix/names.json`.

**Demolishing.** When a project is finished, click its building and press **Demolish this building** (it asks once more before doing it). This only removes the building from the city: no conversation is deleted and nothing in the project changes. The lot stays empty and the other buildings stay where they are; the next new project is built on the empty lot. A demolished building comes back on its own when its project becomes active again, and you can rebuild it by hand from the City Hall panel.

**Building size** comes from a score: total log size in MB plus half the number of sessions.

| Score | Building |
|---|---|
| under 2 | Shophouse (two or three floors with an awning) |
| 2 to 20 | Apartment block (5 to 11 floors) |
| 20 to 120 | Office tower (glass curtain wall; taller with a higher score) |
| 120 and up | Skyscraper (three setbacks and a spire; the crown glows at night) |

A project always gets the same building: colour, setbacks and roof are derived from its identity. A building with an agent at work has more lit windows, and they flicker.

**Placement** follows the order in which projects first appeared; older ones are closer to City Hall. An axis in front of City Hall (a plaza, then lawn) is kept clear.

**Resident state** comes from when the session was last written to:

| Since last activity | State | Behaviour |
|---|---|---|
| under 90 seconds | Working | Stands at the door with a laptop; a bubble shows the tool in use |
| under 30 minutes | Idle | Strolls the nearby streets |
| under 24 hours | Resting | Stays close to home |
| over 24 hours | Asleep | Not on the street, but listed in the building panel |

At night, residents who are not working go home to sleep and "Zz" appears by the building.

## Enable mayor approval

For Claude Code, Matrix receives permission requests through the `PermissionRequest` hook. Add this to `~/.claude/settings.json` (or a project's `.claude/settings.json`), with the path to where you put this repository:

```json
{
  "hooks": {
    "PermissionRequest": [
      {
        "matcher": "*",
        "hooks": [
          {
            "type": "command",
            "command": "node \"C:/path/to/matrix/hooks/matrix-approve.js\"",
            "timeout": 600
          }
        ]
      }
    ]
  }
}
```

From then on, when an agent needs permission:

1. The request appears on the Mayor's desk and the resident walks to City Hall.
2. You press **Approve** or **Deny**, and the decision goes back to Claude Code.
3. If Matrix is not running, or you do not decide within ten minutes, Claude Code shows its own permission dialog as usual. Nothing gets stuck.

> The hook script was tested with simulated requests (approve, deny, server not running). It has not yet been verified against a real Claude Code permission request.

Other platforms can use the same desk: `POST /api/hook/permission` with `{"session_id", "cwd", "tool_name", "tool_input"}`. The response is held until you decide and is `{"decision": "allow" | "deny" | "pass", "message"}`.

## Privacy and security

- By default the server binds to `127.0.0.1` only and rejects requests coming from other websites.
- Session logs are read, never written. Nothing leaves your machine.
- Conversations can contain secrets. Mind this before sharing your screen or a screenshot.

## Let other devices on your network watch

By default only this computer can see the city. To let a phone or another computer on the same local network watch too, start with:

```
npm run lan
```

It prints the address for other devices (for example `http://192.168.1.20:4317`) and a password. The password is regenerated on every start; set the `MATRIX_PASSWORD` environment variable to keep one.

- Other devices are view-only: approving, renaming and demolishing only work on the computer that runs Matrix.
- Only private-network addresses are opened (`192.168.x.x`, `10.x.x.x`, `172.16–31.x.x`). If the computer also has a public IP, that side stays closed.
- The connection is not encrypted, so the password and the conversations travel in plain text. Use it only on a network you trust, never on public Wi-Fi.
- With "Remember this device" ticked at login (the default), that browser on that device never needs the password again, even after a restart or a password change. Remembered devices are listed in `~/.matrix/devices.json`; delete that file and restart to revoke them all. Clearing the browser's cookies also makes the device forgotten.
- Five wrong passwords in a row lock that device out for 5 minutes.
- On Windows the firewall may ask the first time; allow "Private networks" or other devices cannot connect.

## Configuration

| Environment variable | Default | Purpose |
|---|---|---|
| `MATRIX_PORT` | `4317` | Server port (the hook script reads it too) |
| `MATRIX_HOME` | `~/.matrix` | Matrix's own data: building names, demolished buildings, lot assignments, ingested events |
| `MATRIX_CLAUDE_DIR` | `~/.claude/projects` | Claude Code session logs |
| `CODEX_HOME` | `~/.codex` | Codex CLI home |
| `GEMINI_HOME` | `~/.gemini` | Gemini CLI home |
| `MATRIX_DEMO` | unset | Set to `1` for demo data |

## Layout

```
server/index.js          Local server, API, approval queue
server/city.js           Groups sessions from all providers into a city
server/providers/        One reader per platform (claude, codex, gemini, ingest)
server/demo.js           Demo data
hooks/matrix-approve.js  Claude Code PermissionRequest hook
public/                  The city (Canvas 2D, no image files, no build step)
```

## Not done yet

- Subagents are not shown as separate residents.
- Codex CLI and Gemini CLI readers are unverified against real installations.
- You cannot reply to an agent or assign a new task from the city.
- Comments in the source code are in Chinese.
