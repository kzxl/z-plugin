# Token-diet benchmark

Generated 2026-12-27T00:29:49.017Z | fixtures are synthetic, sized like real-world enterprise files.
Token estimate: 3.6 chars/token for code, 4 for logs/prose.

| Scenario | Before (tokens) | After (tokens) | Saved |
|---|---:|---:|---:|
| Read one large C# file (whole file) | 38,749 | 1,761 | 95.5% |
| Find one symbol across the repo (grep -rn) | 9,218 | 1,698 | 81.6% |
| Read a build log (dotnet build) | 55,783 | 461 | 99.2% |

## SWElsp 5-Mode Ablation (synthetic fixture)

| Mode | Total Est. Tokens | Cache-Miss (New) Tokens | Sim. Rounds |
|---|---:|---:|---:|
| Vanilla | 38,768 | 38,749 | 5 |
| z-token Nav-only | 2,215 | 2,196 | 4 |
| +SearchEnrich | 2,337 | 2,318 | 3 |
| +FailureEnrich | 2,210 | 2,210 | 3 |
| Full | 2,332 | 2,332 | 2 |

## Guard behaviour

- Read 136 KB with no limit -> BLOCKED (103-token reason)
- `grep -rn` unbounded -> BLOCKED
- `grep -rn -m 5` (bounded) -> allowed
- Read a small 3 KB file -> allowed
- Same command repeated 3 times -> warning emitted


## Plugin permanent cost

- Skill description + agent description: ~161 tokens
- 4 MCP tool schemas: ~1396 tokens
- Total: ~1557 tokens per session

## Baseline on the generating machine (example)

```
zero-token report — estimated permanent context cost per session
formula: 4 chars/token, +90 chars per skill line

GROUP                 ITEMS   EST. TOKENS
user                     35         2682
user(.agents)            27         2173
zcode-guide@zcode-plugins-official      6         1011
z-mind@agy                9          742
z-brain@agy               5          438
token-diet@dev-token-diet      6          404
browser-use@zcode-plugins-official      2          323
z-mind@z-plugin           5          315
spreadsheets@zcode-plugins-official      2          306
pdf@zcode-plugins-official      2          300
presentations@zcode-plugins-official      2          289
documents@zcode-plugins-official      2          268
z-gate@agy                3          236
visualize@zcode-plugins-official      2          201
z-crew@agy                1          124
restore-legacy-sessions@zcode-plugins-official      1          122
z-craft@agy               1          109
z-probe@agy               1           90
skill-creator@zcode-plugins-official      1           83
plugin-creator@zcode-plugins-official      1           81
z-vision@agy              1           79
zcode-site@zcode-plugins-official      1           79
z-craft@z-plugin          1           79
z-token@agy               1           74
z-token@z-plugin          1           65
z-gate@z-plugin           1           64
z-brain@z-plugin          1           58
computer-use@zcode-plugins-official      1           55
ios-simulator@zcode-plugins-official      1           46
android-emulator@zcode-plugins-official      1           45
plugin MCP schemas      176        24213

TOTAL ~38491 tokens, every session, before you type anything (124 skills).

AGENTS.md (user): 3.4 KB (~864 tokens, always loaded)
Antigravity always-on rules (9 files): 9.7 KB (~2478 tokens, always loaded)

HEAVIEST SKILL DESCRIPTIONS
    272  sdk (user(.agents))
    222  canvas (user(.agents))
    214  pdf (pdf@zcode-plugins-official)
    208  xlsx (spreadsheets@zcode-plugins-official)
    203  refactor-feature-gate (user)
    192  web-gui-tester (browser-use@zcode-plugins-official)
    191  pptx (presentations@zcode-plugins-official)
    187  diagnosing-plugins (zcode-guide@zcode-plugins-official)
    179  openai-docs (user)
    177  diagnosing-hooks (zcode-guide@zcode-plugins-official)
    175  diagnosing-commands (zcode-guide@zcode-plugins-official)
    173  docx (documents@zcode-plugins-official)

WHAT TO DO
  - Disable plugins whose MCP tools you never use: Settings > Plugin Management > Installed.
  - Skills are discovered from disk; move rarely used ones out of ~/.gemini/config/skills or ~/.zcode/skills to a backup folder.
  - Deduplicate repeated sections across always-on rules/AGENTS.md files.
```